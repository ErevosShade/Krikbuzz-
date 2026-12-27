# 📊 Krikbuzz Live — Benchmarks, Verification & Resume Points

**Live Production URL**: `https://krikbuzz-live-ft7w.onrender.com`  
**Stack**: React 19, Vite 6, Tailwind v4, TypeScript, Node.js/Express, Native WebSockets (`ws`), PostgreSQL 16 (Supabase Singapore `ap-southeast-1`), Redis 7 (Render Key Value Singapore), Gemini 2.5 Flash (`@google/genai`)

---

## 1. Live Production Benchmark Results (`https://krikbuzz-live-ft7w.onrender.com`)

### End-to-End Performance Across Optimization Stages

| Metric | Stage 1: Oregon Web + Mumbai DB (Unoptimized) | Stage 2: Oregon Web + Mumbai DB (Optimized Code) | Stage 3: Singapore Co-located (Web + Redis + DB) | Total Speedup |
| :--- | :---: | :---: | :---: | :---: |
| **50-Client `wss://` Delivery (E2E from `POST /simulate`)** | `2,238.8 ms` max | `2,091.0 ms` max | **`118.4 ms` min / `126.8 ms` p50 / `129.0 ms` p95 / `136.0 ms` max** | **16.5× faster** *(target `< 1,000 ms`)* |
| **50-Client WS Broadcast Spread (`50th - 1st`)** | — | `36.3 ms` | **`17.5 ms`** | Sub-20 ms fan-out |
| **`POST /api/matches/demo/simulate`** | `3,622.9 ms` | `2,067.3 ms` | **`129.5 ms`** *(live bench)* / `244.0 ms` *(403+200 test)* | **~28× faster** |
| **`GET /api/matches/demo/balls?since=0`** | `1,099.4 ms` | `396.9 ms` | **`113.0 ms`** | **9.7× faster** |
| **`POST /api/matches/demo/chat` (`clean + 422 + 429`)** | `22,628.4 ms` *(missed 10s window)* | `3,956.7 ms` *(passed)* | **`912.2 ms`** *(passed)* | **24.8× faster** |
| **`POST /api/matches/demo/predictions` (`201 + 409 + 400`)** | `4,029.2 ms` | `3,884.3 ms` | **`485.1 ms`** | **8.3× faster** |
| **`POST /api/matches/demo/ask`** | `2,094.1 ms` | `2,255.1 ms` | **`282.5 ms`** | **7.4× faster** |
| **`GET /api/matches/demo/leaderboard`** | `528.1 ms` | `721.7 ms` | **`134.0 ms`** | **3.9× faster** |
| **`GET /api/health`** | `445.1 ms` | `431.8 ms` | **`206.8 ms`** | **2.2× faster** |
| **Reconnect Replay (`since=23 → 28`)** | `1,445.1 ms` | `1,126.1 ms` | **`388.5 ms`** (`[24..29]` strict seq order) | **3.7× faster** |
| **Full 11-Test API Contract Suite** | `40.16 s` *(9/11)* | `17.89 s` *(11/11)* | **`4.64 s`** *(11/11)* | **8.7× faster** |

### Local Multi-Instance & Unit Benchmarks (`concurrency_and_scale.test.ts` + `unit.test.ts`)
- **50 concurrent WS clients** (local): **`99.9 ms`**
- **2-Instance Redis Pub/Sub cross-node fan-out** (`localhost:3101` → Redis 7 → `localhost:3102`): **`37.1 ms`**
- **Reconnect replay** (`since=<seq>`): **`16.3 ms`**
- **5 concurrent colliding `POST /simulate` calls** (under `pg_advisory_xact_lock`): **`86.5 ms`**, `0` sequence collisions
- **Unit tests** (legal-ball overs, prediction buckets, `10`/`3`/`0` scoring, chat moderation filter): **4/4 passed**

---

## 2. Requirements Verification Checklist (`https://krikbuzz-live-ft7w.onrender.com`)

| Requirement | Status | Verified Behavior |
| :--- | :---: | :--- |
| **M1 Auth & Roles** | ✅ | `POST /api/auth/signup` (`fan`), `POST /api/auth/login` (JWT Bearer); server enforces `403` for fan and `200` for admin on `/simulate`. |
| **M2 Live Feed & Scoreboard** | ✅ | Monotonic `seq` per match (`UNIQUE(match_id, seq)`); accurate runs, wickets, legal-ball overs (`X.Y`), and CRR (`GET /api/matches/demo/scorecard`). |
| **M3 Realtime & Replay** | ✅ | 50 concurrent `wss://` clients delivered in **`118–136 ms`** (`17.5 ms` spread); `since=<seq>` reconnect replay buffers live Redis events to deliver missed balls strictly before live balls. |
| **M4 Predictions & Leaderboard** | ✅ | Over-start lock (`400`), 1 prediction per fan per over (`409`), `10`/`3`/`0` scoring, live `leaderboard_update` WS broadcast, and per-over **Your Predictions** history (`GET /api/matches/:id/predictions`). |
| **M5 Fan Chat** | ✅ | Real-time WS chat (`912 ms` suite), `5 messages / 10s` sliding-window rate limit (`429`), AI + rule moderation (`422`). |
| **M6 AI Features** | ✅ | Async non-blocking 1-line ball commentary + PostgreSQL-grounded Q&A (`"Who is the top scorer?"` answered from DB; `"What is the weather?"` explicitly refused without inventing stats). |
| **M7 Product Quality** | ✅ | Mobile-first responsive UI (`0` console errors/warnings in headless Chrome), expandable full scorecard, current-over ball strip, `prefers-reduced-motion` micro-interactions, native `<dialog>` modal, `aria-live="polite"`. |
| **G1 Multi-Instance WS Hub** | ✅ | Redis 7 Pub/Sub fan-out + distributed simulator lock verified across 2 spawned Node instances (`37.1 ms` cross-instance latency). |
| **G2 Innings Summary** | ✅ | 3-highlight AI innings summary generated on innings end, stored in `innings_summaries`, and broadcast via WS. |
| **Bonus: Wicket Alerts, PWA, Voice** | ✅ | Browser `Notification` / `ServiceWorkerRegistration.showNotification` on wickets; offline scorecard PWA (`manifest.json` 200, `sw.js` 200 + `localStorage`); Web Speech API (`SpeechRecognition`) voice input. |

---

## 3. What Optimizations Drove the Gains
1. **PostgreSQL CTE Coalescing + Advisory Lock (`simulator.ts`)**: Consolidated ball state reads (`last_ball` + `inn_stats`) and `INSERT INTO balls` + conditional `UPDATE matches` into 2 CTEs inside `pg_advisory_xact_lock`, cutting write round-trips without breaking `READ COMMITTED` snapshot isolation.
2. **Redis Sorted Set Replay Cache (`redis.ts`, `hub.ts`, `matches.ts`)**: Cached sequenced deliveries in Redis (`ZADD` / `ZRANGEBYSCORE`) with boot-time DB↔Redis consistency self-healing, cutting `/balls?since=...` and reconnect replay away from cold Postgres scans.
3. **Pub/Sub-Invalidated Scoreboard Cache (`scoreboard.ts`)**: Cached computed innings scoreboards in memory and invalidated on `'ball'` and `'match_reset'` events across Redis Pub/Sub.
4. **LLM Latency Optimization (`ai.ts`)**: Disabled default reasoning tokens (`thinkingConfig: { thinkingBudget: 0 }`) on Gemini 2.5 Flash for real-time commentary/moderation/Q&A and added a 5-minute normalized chat moderation cache, cutting the chat contract suite from **22.6 s → 912 ms**.
5. **Co-located Cloud Region (`render.yaml` + Supabase `ap-southeast-1`)**: Moving Web Service, Redis, and PostgreSQL into Singapore eliminated ~280 ms cross-ocean SQL round-trips, cutting `POST /simulate` from **2,067 ms → 129.5 ms**.

---

## 4. Resume Bullet Points (Ready to Copy)

- **Built Krikbuzz Live**, a real-time cricket match centre (React 19, TypeScript, Node.js/Express, native `ws`, PostgreSQL 16, Redis 7, Gemini 2.5 Flash) sustaining **126.8 ms median (`136 ms` max)** end-to-end delivery and a **17.5 ms** broadcast spread across **50 concurrent `wss://` clients** on Render.
- **Engineered zero-loss reconnect replay & multi-instance scaling** using Redis 7 Pub/Sub (`37.1 ms` cross-node fan-out), `since=<seq>` ordered catch-up with live-event buffering, and PostgreSQL advisory locks (`pg_advisory_xact_lock`) preventing sequence collisions under concurrent writes.
- **Reduced end-to-end API latency by 8.7× overall** (`40.16 s → 4.64 s` across 11 contract checks) and **28× on live delivery simulation** (`3,623 ms → 129.5 ms`) by caching ball streams in Redis Sorted Sets (`ZRANGEBYSCORE`), coalescing SQL queries into CTEs, co-locating compute/DB in Singapore, and tuning Gemini 2.5 Flash (`thinkingBudget: 0` + TTL moderation cache, accelerating chat moderation **24.8×**).
- **Shipped grounded AI & PWA features** including non-blocking async ball commentary, SQL-grounded match Q&A with refusal guardrails, `HTTP 422` toxicity moderation, over-bucket prediction scoring, offline Service Worker scorecard caching, wicket push alerts, and Web Speech voice input.
