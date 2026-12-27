# 🏏 Krikbuzz Live

[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-Express%20%2B%20ws-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)](https://redis.io/)
[![Gemini](https://img.shields.io/badge/Gemini-2.5%20Flash-8E75B2?logo=google-gemini&logoColor=white)](https://ai.google.dev/)

A mobile-first, real-time cricket match centre engineered for sub-second WebSocket fan-out, zero-loss reconnect replay, live over-by-over predictions, moderated fan chat, and strictly data-grounded AI commentary & Q&A.

---

## ✨ Highlights

- **Sub-Second Live Feed & Zero-Loss Replay**: Sequenced deliveries (`seq`) fanned out over native WebSockets (`/ws?matchId=<id>&since=<seq>`) and Redis 7 Pub/Sub. Reconnecting clients automatically catch up on every missed ball in order before resuming live updates.
- **Over-by-Over Predictions & Leaderboard**: Fans predict runs buckets (`0-5`, `6-10`, `11+`) before an over begins—locked automatically on the first ball, one prediction per fan per over, scored `10` pts (exact) / `3` pts (adjacent).
- **Rate-Limited, AI-Moderated Fan Chat**: Real-time match chat capped at `5 messages / 10s` per user (`HTTP 429`) with Gemini 2.5 Flash toxicity filtering (`HTTP 422`).
- **Grounded AI Commentary & "Ask the Match"**: Non-blocking 1-line commentary per delivery, 3-highlight innings summaries, and natural-language Q&A strictly grounded in PostgreSQL match state (refuses unanswerable questions without hallucinating stats).
- **PWA + Wicket Alerts + Voice Q&A**: Installable offline scorecard (`manifest.json` + `sw.js`), browser push notifications on wickets, and Web Speech API (`SpeechRecognition`) voice input.

---

## 🛠 Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 19, Vite 6, TypeScript, Tailwind CSS v4, PWA (`manifest.json`, `sw.js`) |
| **Backend** | Node.js, Express, TypeScript, Native WebSockets (`ws`), JWT (`jsonwebtoken` + `bcryptjs`) |
| **Database** | PostgreSQL 16 (`pg`) |
| **Pub/Sub** | Redis 7 (`ioredis`) with automatic local `EventEmitter` fallback |
| **AI** | Google Gemini 2.5 Flash (`@google/genai`) with deterministic fallbacks |

---

## 🚀 Quick Start

See [SETUP.md](SETUP.md) for the complete local, production, and Render cloud setup guide.

### 1. Start PostgreSQL 16 & Redis 7
```bash
docker compose up -d
```

### 2. Configure Environment
```bash
cp .env.example .env
```
Add your `GEMINI_API_KEY` in `.env` (if omitted, all AI features gracefully fall back to deterministic templates/rules).

### 3. Start Backend (`http://localhost:3001`)
Auto-creates tables, seeds the `demo` match and test accounts, and starts the 3-second looping ball simulator:
```bash
cd backend
npm install
npm run dev
```

### 4. Start Frontend (`http://localhost:5173`)
```bash
cd frontend
npm install
npm run dev
```

### 5. Run Tests
```bash
cd backend
npm run build
npx tsx --test tests/unit.test.ts tests/concurrency_and_scale.test.ts
# With the backend running on http://localhost:3001:
npx tsx --test tests/contract.test.ts
```

---

## 🔑 Test Logins

| Role | Email | Password | Permissions |
| :--- | :--- | :--- | :--- |
| **Fan** | `fan@krikbuzz.live` | `fan123` | Predictions, chat, Ask AI |
| **Admin** | `admin@krikbuzz.live` | `admin123` | All fan actions + `POST /api/matches/:id/simulate` |

---

## 📡 API & WebSocket Contract

| Method / Protocol | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Health check (`{ "status": "ok" }`) |
| `POST` | `/api/auth/signup` | Register a `fan` account → `{ token, user }` |
| `POST` | `/api/auth/login` | Authenticate user → `{ token, user }` |
| `GET` | `/api/matches` | List matches |
| `GET` | `/api/matches/:id/scorecard` | Full scorecard, batting/bowling tables, & innings summaries |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Catch-up deliveries after `seq` |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Replays missed balls in order, then streams live events |
| `POST` | `/api/matches/:id/predictions` | Submit over prediction (`0-5`, `6-10`, `11+`) |
| `GET` | `/api/matches/:id/leaderboard` | Match prediction leaderboard |
| `GET` / `POST` | `/api/matches/:id/chat` | Load or send chat (`5/10s` rate limit, `422` moderation) |
| `POST` | `/api/matches/:id/ask` | Grounded Q&A over PostgreSQL match data |
| `POST` | `/api/matches/:id/simulate` | Trigger next delivery (**admin only**) |

---

## ✅ Feature Status

### Mandatory (M1–M7)
- [x] **M1 Auth & Roles**: Signup/login with JWT Bearer auth; `fan` and `admin` roles enforced server-side.
- [x] **M2 Live Feed**: Sequenced balls in PostgreSQL; accurate runs, wickets, legal-ball overs (`X.Y`), and run rate.
- [x] **M3 Realtime & Replay**: Sub-second WebSocket fan-out with `since=<seq>` ordered catch-up and `lastSentSeq` deduplication.
- [x] **M4 Predictions & Leaderboard**: Over-start locking, 1 prediction per fan per over, `10`/`3` scoring, live leaderboard.
- [x] **M5 Fan Chat**: Real-time chat, `5/10s` sliding-window rate limit (`429`), AI moderation (`422`).
- [x] **M6 AI Features**: Non-blocking 1-line ball commentary + PostgreSQL-grounded "Ask the match" with refusal guardrails.
- [x] **M7 Product Quality**: Mobile-first responsive UI, loading/empty/error states, `aria-live` & keyboard support.

### Good-to-Have & Bonus
- [x] **G1 Multi-Instance Scale**: Redis 7 Pub/Sub (`publishMatchEvent` / `subscribeMatchEvents`) across WS hub instances.
- [x] **G2 Innings Summary**: AI 3-highlight recap stored in `innings_summaries` and broadcast on innings completion.
- [x] **Bonus PWA**: Offline scorecard caching via `sw.js` + `localStorage` and installable `manifest.json`.
- [x] **Bonus Wicket Alerts**: Browser `Notification` API alerts on wickets.
- [x] **Bonus Voice Q&A**: Web Speech API (`SpeechRecognition`) voice input for "Ask the match".

---

## 🤖 AI Usage Log

All AI features run on **Gemini 2.5 Flash** (`@google/genai`) with deterministic fallbacks:

1. **Ball Commentary (Async)**: Triggered after DB insert + WS broadcast so the live feed is never blocked. Updates `balls.commentary` and broadcasts `commentary_update`.
2. **Chat Moderation**: Screens chat messages before persistence; rejects toxic/abusive content with `HTTP 422`.
3. **Grounded "Ask the Match"**: Queries PostgreSQL (`computeScoreboard` + recent `balls`) and instructs Gemini to answer strictly from that JSON payload and refuse anything not supported by the data.
4. **Innings Summaries**: Generates a summary + 3 key highlights at the end of an innings and persists to `innings_summaries`.

---

## 🏗 Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md) for the system diagram, PostgreSQL data model, reconnect replay guarantees, AI grounding strategy, and 100,000-fan scaling analysis.
