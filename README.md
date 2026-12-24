# Krikbuzz Live

Real-time cricket match centre with live ball-by-ball commentary, over-by-over run predictions, moderated fan chat, and grounded AI match Q&A.

## Tech Stack

- **Frontend**: React 19, Vite, TypeScript, Tailwind CSS v4, Lucide Icons, PWA (`manifest.webmanifest`, `sw.js`)
- **Backend**: Node.js, Express, TypeScript, native WebSockets (`ws`)
- **Database**: PostgreSQL 16 (`pg`)
- **Pub/Sub & Caching**: Redis 7 (`ioredis`)
- **AI**: Google Gemini 2.5 Flash (`@google/genai`)

## Quick Start

1. **Start PostgreSQL 16 and Redis 7**:
   ```bash
   docker compose up -d
   ```

2. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Set `GEMINI_API_KEY` in `.env` (optional: the app falls back to deterministic templates/rules if no key is provided).

3. **Run the backend** (auto-migrates schema and seeds demo data on startup):
   ```bash
   cd backend
   npm install
   npm run dev
   ```

4. **Run the frontend**:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

5. **Run backend contract tests** (with backend running on `http://localhost:4000`):
   ```bash
   cd backend
   npx tsx --test tests/contract.test.ts
   ```

## Test Logins

| Role | Email | Password |
| :--- | :--- | :--- |
| Fan | `fan@krikbuzz.live` | `fan123` |
| Admin | `admin@krikbuzz.live` | `admin123` |

## Feature Status Checklist

### Mandatory (M1–M7)
- [x] **M1**: Live Match Centre & Ball-by-Ball Feed (WS + REST catch-up)
- [x] **M2**: Auth (`POST /api/auth/signup`, `POST /api/auth/login` with JWT)
- [x] **M3**: Over-by-Over Predictions (`0-5`, `6-10`, `11+`) & Live Leaderboard
- [x] **M4**: Live Fan Chat with rate limiting (5 msgs / 10s) & AI moderation (HTTP 422)
- [x] **M5**: Grounded "Ask the Match" Q&A (`POST /api/matches/:id/ask`)
- [x] **M6**: Admin Ball Simulator (`POST /api/matches/:id/simulate`, admin-only)
- [x] **M7**: Mobile-first responsive UI with dark/light mode

### Good-to-Have (G1–G2)
- [x] **G1**: Async AI Ball Commentary (non-blocking generation + WS update)
- [x] **G2**: AI Innings Summaries (`innings_summaries`)

### Bonus
- [x] **PWA**: Installable `manifest.webmanifest` & service worker (`sw.js`)
- [x] **Notifications**: Browser notifications for wickets/milestones
- [x] **Voice**: Web Speech API (`speechSynthesis`) for live commentary readout

## AI Usage Log

All AI features use **Gemini 2.5 Flash** (`@google/genai`) with deterministic fallbacks when `GEMINI_API_KEY` is unset or rate-limited:

1. **Ball Commentary (Async)**: Triggered after a ball is persisted and broadcast. Generates a concise, exciting 1-sentence commentary line and broadcasts a `ball_update` over WebSocket without blocking the live feed. Fallback: template-based commentary from runs/wicket/extras.
2. **Chat Moderation**: Evaluates incoming chat messages for toxicity/spam before persistence, returning HTTP `422` if flagged. Fallback: keyword/regex profanity filter.
3. **Grounded "Ask the Match" Q&A**: Queries PostgreSQL for match state, recent balls, batting/bowling totals, and innings summaries, passing only verified DB facts to Gemini with a strict refusal instruction for unknown stats. Fallback: structured summary from DB totals.
4. **Innings Summaries**: Generates a 2–3 sentence recap at innings completion and stores it in `innings_summaries`. Fallback: computed runs/wickets/overs summary.
