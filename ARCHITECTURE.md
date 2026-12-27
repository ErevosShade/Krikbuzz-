# Krikbuzz Live — Architecture

## System Overview

```mermaid
flowchart LR
    Client["React + Tailwind v4 Client (PWA / WS / REST)"]
    API["Express API & Auth (JWT)"]
    WSHub["Native WebSocket Hub (ws)"]
    PG["PostgreSQL 16 (Source of Truth)"]
    Redis["Redis 7 (Pub/Sub Fan-out)"]
    Gemini["Gemini 2.5 Flash (@google/genai)"]
    Sim["Ball Simulator (Admin)"]

    Client -->|"REST /api/*"| API
    Client <-->|"WS /ws?matchId=...&since=..."| WSHub
    API -->|"Read / Write"| PG
    API -->|"Publish events"| Redis
    Sim -->|"Insert ball + Publish"| PG
    Sim -->|"Publish ball"| Redis
    Redis -->|"Subscribe & Broadcast"| WSHub
    API -->|"Moderation / Grounded Q&A"| Gemini
    Sim -->|"Async Commentary / Summary"| Gemini
```

## Data Model Summary

- **`users`**: `id`, `email`, `password_hash`, `name`, `role` (`fan` | `admin`), `created_at`
- **`matches`**: `id`, `title`, `team_a`, `team_b`, `status`, `current_innings`, `total_overs`, `created_at`
- **`balls`**: `id`, `match_id`, `seq` (monotonic per match), `innings`, `over_num`, `ball_num`, `is_legal`, `batsman`, `bowler`, `runs_off_bat`, `extras`, `extra_type`, `is_wicket`, `wicket_type`, `dismissed_player`, `commentary`, `created_at`
- **`predictions`**: `id`, `match_id`, `user_id`, `innings`, `over_num`, `bucket` (`0-5` | `6-10` | `11+`), `points`, `scored`, `created_at`
- **`chat_messages`**: `id`, `match_id`, `user_id`, `user_name`, `text`, `created_at`
- **`innings_summaries`**: `id`, `match_id`, `innings`, `summary`, `highlights`, `created_at`

## Key Design Trade-offs & Walkthroughs

### 1. How a Reconnecting Fan Gets Missed Balls
- Every ball in a match gets a strictly increasing `seq` integer, serialized per match with a PostgreSQL transaction-scoped advisory lock (`pg_advisory_xact_lock`).
- The client tracks `lastSeqRef` (the highest `seq` it has rendered) and reconnects via `WS /ws?matchId=<id>&since=<lastSeq>` (or `GET /api/matches/:id/balls?since=<lastSeq>`).
- On connection, the WebSocket hub marks the client as `replaying = true`, buffers any concurrent Redis Pub/Sub live events into `pendingEvents`, replays `seq > since ORDER BY seq ASC` from PostgreSQL, and then flushes `pendingEvents` skipping any `seq <= lastSentSeq`.
- This guarantees missed balls are delivered strictly in order before live balls, and the client deduplicates `ball` and `commentary_update` frames by `seq`.

### 2. How We Stop the AI from Inventing Stats
- `POST /api/matches/:id/ask` never lets Gemini answer from general cricket knowledge.
- The backend first queries PostgreSQL (`matches`, `balls`, `innings_summaries`) to build a strict, factual context block (current score, wickets, overs, top/recent ball events).
- The system prompt instructs Gemini 2.5 Flash to answer **only** using the provided database context and to explicitly state when a requested stat is not available in the match record.

### 3. What Breaks First at 100,000 Fans & How to Scale It
- **What breaks first**:
  1. **Single-node WebSocket memory & file descriptors**: 100k concurrent TCP/WS connections on one Node.js process will exhaust `ulimit -n` and event-loop memory.
  2. **PostgreSQL connection pool**: Direct queries per reconnect storm (`since=<seq>`) will saturate the default `pg` pool.
  3. **Redis Pub/Sub fan-out**: A single-threaded Redis instance broadcasting every ball to many subscribers can become a CPU bottleneck.
- **How to scale it**:
  - **Horizontal WS tier**: Run multiple stateless WS/API nodes behind a Layer-7 load balancer (sticky sessions or stateless JWT), each subscribed to Redis Pub/Sub.
  - **Edge/CDN caching for catch-up**: Cache `GET /api/matches/:id/balls?since=...` or serve recent ball snapshots from Redis Sorted Sets (`ZRANGEBYSCORE`) instead of hitting Postgres on every reconnect.
  - **Connection pooling**: Place PgBouncer in front of PostgreSQL 16 and use read replicas for leaderboard/Q&A queries.
