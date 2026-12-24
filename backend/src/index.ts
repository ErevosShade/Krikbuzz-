import "dotenv/config";
import http from "node:http";
import express from "express";
import cors from "cors";
import { initDb, pool } from "./db/pool.js";
import { seedDb } from "./db/seed.js";
import { authRouter } from "./routes/auth.js";
import { matchesRouter } from "./routes/matches.js";
import { predictionsRouter, scoreOverPredictions } from "./routes/predictions.js";
import { chatRouter } from "./routes/chat.js";
import { askRouter } from "./routes/ask.js";
import { setupWebSocketHub } from "./ws/hub.js";
import { startDemoSimulator } from "./services/simulator.js";
import { generateBallCommentary, generateInningsSummary } from "./services/ai.js";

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

const server = http.createServer(app);
setupWebSocketHub(server);

async function handleBallCreated(ball: any): Promise<void> {
  // Non-blocking AI commentary
  void generateBallCommentary({
    matchId: ball.match_id,
    seq: Number(ball.seq),
    innings: Number(ball.innings),
    overNum: Number(ball.over_num),
    ballNum: Number(ball.ball_num),
    batsman: ball.batsman,
    bowler: ball.bowler,
    runs: Number(ball.runs_off_bat ?? 0),
    extras: Number(ball.extras ?? 0),
    extraType: ball.extra_type ?? null,
    isWicket: Boolean(ball.is_wicket),
    wicketType: ball.wicket_type ?? null,
    dismissedPlayer: ball.dismissed_player ?? null,
  }).catch((err) => {
    console.error("Commentary generation error:", err);
  });

  // Check if over completed (6th legal ball)
  if (ball.is_legal && ball.ball_num === 6) {
    try {
      const { rows } = await pool.query<{ total: string }>(
        `SELECT COALESCE(SUM(runs_off_bat + extras), 0) AS total
         FROM balls
         WHERE match_id = $1 AND innings = $2 AND over_num = $3`,
        [ball.match_id, ball.innings, ball.over_num]
      );
      const overRuns = Number(rows[0]?.total ?? 0);
      await scoreOverPredictions(ball.match_id, ball.innings, ball.over_num, overRuns);
    } catch (err) {
      console.error("Error scoring over predictions:", err);
    }
  }

  // Check if innings ended (20 overs completed or 10 wickets)
  if (ball.is_legal && ball.over_num === 20 && ball.ball_num === 6) {
    void generateInningsSummary(ball.match_id, ball.innings).catch((err) => {
      console.error("Innings summary error:", err);
    });
  } else if (ball.is_wicket) {
    try {
      const { rows } = await pool.query<{ wkts: string }>(
        `SELECT COUNT(*) AS wkts FROM balls WHERE match_id = $1 AND innings = $2 AND is_wicket = TRUE`,
        [ball.match_id, ball.innings]
      );
      if (Number(rows[0]?.wkts ?? 0) >= 10) {
        void generateInningsSummary(ball.match_id, ball.innings).catch((err) => {
          console.error("Innings summary error:", err);
        });
      }
    } catch (err) {
      console.error("Error checking wickets for innings summary:", err);
    }
  }
}

async function bootstrap(): Promise<void> {
  await initDb();
  await seedDb();
  startDemoSimulator(handleBallCreated);

  server.listen(PORT, () => {
    console.log(`Krikbuzz backend listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error("Failed to start Krikbuzz backend:", err);
  process.exit(1);
});
