# 🏏 Krikbuzz Live — Project Summary & 15-Minute Walkthrough Guide

A plain-English explanation of everything you built, how the system handles real-time scale, and a complete 10–15 minute walkthrough script for your evaluation interview.

---

## 1. What Krikbuzz Live Actually Is (In Plain English)

**Krikbuzz Live** is a real-time, mobile-first cricket match centre built to handle thousands of fans watching the same match at the same second without refreshing the page or missing a delivery.

Instead of polling a database every second from every user's phone, the system separates **writes** from **reads & broadcasting**:

```text
  1 Writer (Simulator / Admin, ~1 ball every 3s)
        │
        ▼
  PostgreSQL 16 (Supabase)  ──▶ Durable Source of Truth (users, balls, predictions, chat)
        │
        ▼
  Redis 7 (Render Key Value)
     ├── Sorted Set (`krikbuzz:balls:<matchId>`)  ──▶ Instant `since=<seq>` replay cache
     └── Pub/Sub (`match:<matchId>`)              ──▶ Fans out events to all Node/WS servers
           │
           ▼
  Node.js + Native WebSocket Hubs (`/ws`)         ──▶ Pushes live updates in ~17 ms to all fans
```

### Why the Database Never Gets Crushed
- **PostgreSQL** only takes the single write per ball (~0.33 writes/sec) plus occasional prediction/chat writes.
- **Connected fans** receive live deliveries from the Node WebSocket servers' memory (fed by Redis Pub/Sub) → **0 Postgres queries per ball**.
- **Reconnecting fans** get missed balls from Redis Sorted Sets (`ZRANGEBYSCORE`) → **0 Postgres queries** on warm cache.
- **Scorecards** (`GET /api/matches/:id/scorecard`) are served from an in-memory `scoreboardCache` invalidated via Redis Pub/Sub on each new ball → **1 Postgres read per ball**, not 1 per fan.

---

## 2. Life of a Single Ball (Every 3 Seconds)

1. **Lock & Sequence (`backend/src/services/simulator.ts`)**:  
   `startDemoSimulator` takes a short distributed Redis lock (`tryAcquireLock`) so multiple server instances don't double-simulate, then runs `simulateNextBall('demo')`. Inside a PostgreSQL transaction, it acquires `pg_advisory_xact_lock(hashtext(matchId))` first, then reads the current innings state and inserts the next ball with a strictly monotonic `seq` (`1, 2, 3...`).
2. **Cache + Fan-Out (`backend/src/services/redis.ts`, `backend/src/ws/hub.ts`)**:  
   Right after `COMMIT`, the server invalidates `scoreboardCache`, writes the ball to the Redis Sorted Set (`cacheBallInRedis`), and publishes `{ type: "ball", ... }` over Redis Pub/Sub. Every connected WS client receives it within **~17.5 ms** spread (`118–136 ms` E2E on Singapore Render).
3. **Non-Blocking AI & Scoring (`backend/src/services/ballHandler.ts`, `backend/src/services/ai.ts`)**:  
   Without slowing down the live feed:
   - Gemini 2.5 Flash generates 1-line commentary from that ball's JSON only, saves it to Postgres + Redis, and broadcasts `commentary_update`.
   - On the 6th legal ball of an over (or 10th wicket), `scoreOverPredictions` awards `10` pts (exact bucket) or `3` pts (adjacent bucket) and broadcasts `leaderboard_update`.
   - On innings end (20 overs or 10 wickets), `generateInningsSummary` creates a 3-highlight recap and broadcasts `innings_summary`.

---

## 3. Feature-by-Feature Code Map

| Feature | How It Works | Key Files |
| :--- | :--- | :--- |
| **Auth & Roles (M1)** | `bcryptjs` password hashes + JWT Bearer tokens; `requireAdmin` enforces `403` for fans on `/simulate`. | `backend/src/routes/auth.ts`, `backend/src/middleware/auth.ts` |
| **Live Feed & Scorecard (M2)** | Legal-ball overs (`X.Y`, ignoring wides/no-balls), runs, wickets, CRR, batting/bowling tables. | `backend/src/services/scoreboard.ts`, `backend/src/routes/matches.ts` |
| **WebSocket Hub & Replay (M3)** | `/ws?matchId=<id>&since=<seq>` replays missed balls in order before flushing buffered live events. | `backend/src/ws/hub.ts`, `frontend/src/hooks/useMatchSocket.ts` |
| **Predictions & Results (M4)** | Locked when `over_num` starts (`400`), 1 per fan per over (`409`), live leaderboard + **Your Predictions** history. | `backend/src/routes/predictions.ts`, `frontend/src/App.tsx` |
| **Moderated Chat (M5)** | `5 msgs / 10s` rate limit (`429`), keyword + Gemini moderation (`422`), 5-min moderation cache. | `backend/src/routes/chat.ts`, `backend/src/services/ai.ts` |
| **Grounded AI (M6)** | Async commentary + PostgreSQL-grounded Q&A (`thinkingBudget: 0`) with refusal guardrails. | `backend/src/services/ai.ts`, `backend/src/routes/ask.ts` |
| **UI, PWA & Bonus (M7 / G1–G2)** | Mobile-first React 19 UI, native `<dialog>`, offline SW (`sw.js`) + `localStorage`, wicket push alerts, voice Q&A. | `frontend/src/App.tsx`, `frontend/public/sw.js`, `frontend/public/manifest.json` |

---

## 4. 10–15 Minute Walkthrough Script

### Part A: Live Demo Flow (~4 minutes)
1. **Open live link (`https://krikbuzz-live-ft7w.onrender.com`) in Incognito**:
   - Point out the green WS dot (`connected`), live scoreboard updating every 3 seconds, current-over ball strip (`Over X`), and expandable **Full scorecard** table.
2. **Auth & Admin Simulate**:
   - Click **Sign In → Demo Admin**, show `+ Sim Ball` appearing only for admins (explain `403` for fans), click `+ Sim Ball`, and show the instant delivery + async commentary update.
3. **Predictions & Live Leaderboard**:
   - Switch to **Predict**, lock in a bucket for the next upcoming over, point out the disabled locked buttons (`400` once over starts, `409` on duplicate), and show **Your Predictions** + **Live Leaderboard** updating when the over finishes.
4. **Fan Chat Moderation & Rate Limit**:
   - Switch to **Chat**, send a clean message (broadcast over WS), then send a profane message to trigger the `HTTP 422` AI moderation alert.
5. **Ask AI + Guardrail + Bonus Features**:
   - Switch to **Ask AI**, click `"Who is the top scorer?"` (show DB-grounded answer), then ask `"What is the weather at the stadium?"` (show refusal guardrail).
   - Point out **Mic** (Web Speech voice input), **Alerts** (wicket notifications), and **PWA** (`manifest.json` + `sw.js` offline scorecard).

---

### Part B: The 3 Core Walkthrough Questions (~6 minutes)

#### Q1: "How does a reconnecting fan get missed balls?"
- **Short answer**: Every delivery has a strictly increasing integer `seq` per match (`UNIQUE(match_id, seq)`), generated under a PostgreSQL advisory lock (`pg_advisory_xact_lock`).
- **Client side** ([useMatchSocket.ts](frontend/src/hooks/useMatchSocket.ts)): Tracks `lastSeqRef` (the highest `seq` received) and reconnects with `WS /ws?matchId=demo&since=<lastSeq>` (with exponential backoff) and deduplicates via `seenSeqsRef`.
- **Server side** ([hub.ts](backend/src/ws/hub.ts)): Avoids the classic replay-vs-live race condition:
  1. Sets `client.replaying = true` on connect.
  2. Any live Redis Pub/Sub events arriving *while* replay is running are pushed into `client.pendingEvents` instead of sent immediately.
  3. Queries missed balls (`seq > since ORDER BY seq ASC`) from the **Redis Sorted Set (`ZRANGEBYSCORE`)** (falling back to PostgreSQL on a cold miss) and sends them in strict `seq` order.
  4. Flushes `client.pendingEvents`, skipping any `seq <= client.lastSentSeq`, then flips `replaying = false`.
- **Result**: Missed balls **always** arrive in order before live balls, with zero gaps and zero duplicates.

#### Q2: "How do you stop the AI from inventing stats?"
- **Short answer**: Grounded context injection + strict system prompt + deterministic fallback.
- **Ask the Match** ([ai.ts](backend/src/services/ai.ts)):
  1. Before calling Gemini 2.5 Flash, the backend queries PostgreSQL (`matches`, `computeScoreboard` across all balls, `innings_summaries`, and the last 120 `balls`) to construct a factual `groundedData` JSON payload.
  2. `systemInstruction` explicitly tells Gemini to answer **only** from that JSON, never invent numbers, players, venues, weather, or toss results, and state when the data cannot answer the question.
  3. If Gemini is unavailable or hits free-tier `429`, a deterministic fallback computes top scorer / top bowler / current score straight from `scoreboard` and refuses out-of-scope questions.
- **Ball Commentary**: Receives only the single delivery JSON (never full history or made-up player career stats) and runs **asynchronously** after the ball is already committed and broadcast to fans.

#### Q3: "What breaks first at 100,000 fans, and how do you scale it?"
1. **First to break — Single-node WebSocket file descriptors & memory**:
   - One Node process holding 100k concurrent TCP/WS connections hits OS `ulimit -n` limits and event-loop/GC overhead during fan-out.
   - **Fix**: Run multiple stateless Node/WS nodes behind an L7 load balancer, coordinated by our existing Redis Pub/Sub layer (`G1`, already tested across 2 instances).
2. **Second to break — PostgreSQL connection pool on reconnect storms**:
   - If 100k fans drop and reconnect after a mobile network blip, 100k `seq > since` SQL queries would saturate Postgres connections.
   - **Fix (partially already built!)**: We already moved `since=<seq>` replay onto **Redis Sorted Sets (`ZRANGEBYSCORE`)** and added an in-memory **Pub/Sub-invalidated `scoreboardCache`**. At 100k scale, add **PgBouncer** connection pooling and **PostgreSQL read replicas** for leaderboard/predictions/Q&A reads.
3. **Third to break — Single Redis Pub/Sub & in-memory chat rate limiter**:
   - A single Redis node fanning out every ball to hundreds of WS nodes becomes CPU-bound; also per-process `userTimestamps` in `chat.ts` isn't shared across multiple API nodes.
   - **Fix**: Shard channels across **Redis Cluster / Sharded Pub/Sub** (or dedicated fan-out brokers like NATS/Kafka) and move the `5/10s` sliding-window chat rate limiter into **Redis (`ZADD` + `ZREMRANGEBYSCORE`)**.

---

### Part C: Bonus Engineering Highlights to Drop in (~2 minutes)
- **PostgreSQL `READ COMMITTED` Lock Bug We Caught & Fixed**: Putting `pg_advisory_xact_lock` inside the same CTE as `SELECT` caused concurrent transactions to read a stale snapshot taken *before* waiting for the lock; moving the advisory lock to its own statement prior to the CTE `SELECT` guaranteed `0` duplicate-key collisions under concurrency.
- **Concrete Measured Optimizations ([BENCHMARK.md](BENCHMARK.md))**:
  - `POST /simulate`: **`3,623 ms → 129.5 ms`** (**~28× faster**)
  - `POST /chat` suite (`clean + 422 + 429`): **`22.6 s → 912 ms`** (**24.8× faster** via `thinkingBudget: 0` + moderation cache + Singapore co-location)
  - 50 concurrent `wss://` clients on Render: **`118–136 ms` E2E** (`17.5 ms` broadcast spread).
