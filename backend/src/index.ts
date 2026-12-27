import "./env.js";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import { initDb, pool } from "./db/pool.js";
import { seedDb } from "./db/seed.js";
import { authRouter } from "./routes/auth.js";
import { matchesRouter } from "./routes/matches.js";
import { predictionsRouter } from "./routes/predictions.js";
import { chatRouter } from "./routes/chat.js";
import { askRouter } from "./routes/ask.js";
import { setupWebSocketHub } from "./ws/hub.js";
import { startDemoSimulator } from "./services/simulator.js";
import { handleBallCreated } from "./services/ballHandler.js";
import { clearMatchBallCache, getMaxCachedBallSeq } from "./services/redis.js";

const PORT = Number(process.env.PORT ?? 3001);

const app = express();
app.use(cors());
app.use(express.json());

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.use("/api/auth", authRouter);
app.use("/api/matches", matchesRouter);
app.use("/api/matches", predictionsRouter);
app.use("/api/matches", chatRouter);
app.use("/api/matches", askRouter);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDist = path.resolve(__dirname, "../../frontend/dist");
if (fs.existsSync(path.join(frontendDist, "index.html"))) {
  app.use(express.static(frontendDist));
  app.get("*", (req, res, next) => {
    if (req.path.startsWith("/api/") || req.path === "/api" || req.path.startsWith("/ws")) {
      next();
      return;
    }
    res.sendFile(path.join(frontendDist, "index.html"));
  });
}

const server = http.createServer(app);
setupWebSocketHub(server);

async function bootstrap(): Promise<void> {
  await initDb();
  await seedDb();

  const cachedMax = await getMaxCachedBallSeq("demo");
  if (cachedMax !== null) {
    const { rows } = await pool.query<{ max_seq: string }>(
      `SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = 'demo'`
    );
    if (Number(rows[0]?.max_seq ?? 0) !== cachedMax) {
      await clearMatchBallCache("demo");
    }
  }

  startDemoSimulator(handleBallCreated);

  server.listen(PORT, () => {
    console.log(`Krikbuzz backend listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error("Failed to start Krikbuzz backend:", err);
  process.exit(1);
});
