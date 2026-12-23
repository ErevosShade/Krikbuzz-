import "dotenv/config";
import http from "node:http";
import express from "express";
import cors from "cors";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.PORT ?? 3001);

const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "krikbuzz-backend" });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", (ws, req) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const matchId = url.searchParams.get("matchId");
  const since = url.searchParams.get("since");

  ws.send(
    JSON.stringify({
      type: "connected",
      matchId,
      since,
    })
  );
});

server.listen(PORT, () => {
  console.log(`Krikbuzz backend listening on http://localhost:${PORT}`);
});
