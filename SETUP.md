# 🛠️ Krikbuzz Live — Setup Guide

Follow this guide to run **Krikbuzz Live** locally, run the test suites, or deploy it live on Render + Supabase.

---

## 1. Prerequisites

- **Node.js 20+** and **npm**
- **Docker** & **Docker Compose** (for local PostgreSQL 16 and Redis 7)
- *(Optional)* A **Gemini API key** from [Google AI Studio](https://aistudio.google.com/) — if omitted, commentary, moderation, Q&A, and innings summaries automatically use deterministic fallbacks.

---

## 2. Local Development Setup

### Step 1: Clone the repository
```bash
git clone https://github.com/ErevosShade/Krikbuzz-.git
cd Krikbuzz-
```

### Step 2: Configure environment variables
```bash
cp .env.example .env
```
Open `.env` and update:
- `JWT_SECRET`: any random secret string
- `GEMINI_API_KEY`: your Gemini 2.5 Flash key (or leave blank to test deterministic fallback mode)

The default PostgreSQL and Redis URLs in `.env.example` already match `docker-compose.yml`.

### Step 3: Start PostgreSQL 16 & Redis 7
```bash
docker compose up -d
```
Wait a few seconds until both `krikbuzz-postgres` and `krikbuzz-redis` are healthy (`docker ps`).

### Step 4: Start the Backend (`http://localhost:3001`)
```bash
cd backend
npm install
npm run dev
```
On startup, the backend automatically:
1. Creates all tables (`users`, `matches`, `balls`, `predictions`, `chat_messages`, `innings_summaries`).
2. Seeds the `demo` match (`IND vs AUS - Live T20`) and two test accounts.
3. Starts the looping 3-second ball simulator on `demo`.

Verify it is running:
```bash
curl http://localhost:3001/api/health
# Expected: {"status":"ok"}
```

### Step 5: Start the Frontend (`http://localhost:5173`)
In a new terminal:
```bash
cd frontend
npm install
npm run dev
```
Open **http://localhost:5173** in your browser.

---

## 3. Single-Command Production Mode (Locally)

In production, the backend serves the built `frontend/dist` bundle from the same port (`3001`):

```bash
cd frontend && npm install && npm run build
cd ../backend && npm install && npm run build && npm start
```
Then open **http://localhost:3001** — both the React PWA and `/api/*` + `/ws` run on the same origin.

---

## 4. Test Accounts

| Role | Email | Password | Capabilities |
| :--- | :--- | :--- | :--- |
| **Fan** | `fan@krikbuzz.live` | `fan123` | Over predictions, live chat, Ask AI |
| **Admin** | `admin@krikbuzz.live` | `admin123` | Everything above + `+ Sim Ball` (`POST /api/matches/:id/simulate`) |

Or click **Sign In → Demo Fan / Demo Admin** in the UI modal, or create a new fan via **Sign Up**.

---

## 5. Running the Test Suites

Make sure PostgreSQL and Redis are running (`docker compose up -d`) and build the backend first (`cd backend && npm run build`):

1. **Unit tests** (overs formatting, prediction buckets/scoring, chat moderation filter):
   ```bash
   cd backend
   npx tsx --test tests/unit.test.ts
   ```
2. **Concurrency & 2-Instance Redis Pub/Sub tests** (spawns 2 backend instances on ports `3101` & `3102`, tests 50 concurrent WS clients `< 1s`, `since=<seq>` replay, and advisory locks):
   ```bash
   cd backend
   npx tsx --test tests/concurrency_and_scale.test.ts
   ```
3. **End-to-End API Contract tests** (with the backend running on `http://localhost:3001`):
   ```bash
   cd backend
   npx tsx --test tests/contract.test.ts
   ```

---

## 6. Cloud Deployment (Free Tier: Render + Supabase)

This repo includes a [`render.yaml`](render.yaml) Blueprint that deploys the unified backend + frontend Web Service alongside a free Render Key Value (Redis) instance:

1. **PostgreSQL (Supabase Free)**: Create a free Supabase project and copy the **Session Pooler** connection string (`postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`).
2. **Render Blueprint**: In Render → **New + → Blueprint**, connect this repository, paste `DATABASE_URL` and `GEMINI_API_KEY`, and click **Deploy**.
3. **Keep Awake (optional)**: Add a free UptimeRobot HTTP monitor pinging `https://<your-service>.onrender.com/api/health` every 5–10 minutes so the Render Free service doesn't sleep after 15 minutes of inactivity.

---

## 7. Troubleshooting

- **`SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be a string`**: Make sure `.env` exists at the repo root (copied from `.env.example`) and `docker compose up -d` is running.
- **Ports `3001` or `5173` already in use**: Update `PORT` / `VITE_API_URL` / `VITE_WS_URL` in `.env` or stop the conflicting process.
- **Gemini `429` rate limit on free tier**: Deterministic fallbacks automatically keep ball commentary, chat moderation, and grounded Q&A working without failing requests.
