import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { pool } from '../db/index.js';
import { subscribeMatchEvents } from '../services/redis.js';

interface ClientState {
  ws: WebSocket;
  matchId: string;
  lastSentSeq: number;
}

export function setupWebSocketHub(server: Server): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const clients = new Set<ClientState>();

  subscribeMatchEvents((matchId, event) => {
    if (!event || typeof event !== 'object') return;
    const seq = typeof event.seq === 'number' ? event.seq : Number(event.seq);

    for (const client of clients) {
      if (client.ws.readyState !== WebSocket.OPEN || client.matchId !== matchId) {
        continue;
      }
      if (event.type === 'ball' && !Number.isNaN(seq)) {
        if (seq <= client.lastSentSeq) {
          continue;
        }
        client.lastSentSeq = seq;
      }
      client.ws.send(JSON.stringify({ ...event, ...(Number.isNaN(seq) ? {} : { seq }) }));
    }
  });

  wss.on('connection', async (ws, req) => {
    const url = new URL(req.url || '/', 'http://localhost');
    const matchId = url.searchParams.get('matchId');
    const sinceParam = url.searchParams.get('since');
    const since = sinceParam ? Math.max(0, parseInt(sinceParam, 10) || 0) : 0;

    if (!matchId) {
      ws.close(1008, 'matchId query parameter is required');
      return;
    }

    const client: ClientState = {
      ws,
      matchId,
      lastSentSeq: since,
    };
    clients.add(client);

    ws.on('close', () => {
      clients.delete(client);
    });

    try {
      const { rows } = await pool.query(
        `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`,
        [matchId, since]
      );

      for (const ball of rows) {
        if (ws.readyState !== WebSocket.OPEN) break;
        const seq = Number(ball.seq);
        if (seq > client.lastSentSeq) {
          client.lastSentSeq = seq;
        }
        ws.send(JSON.stringify({ type: 'ball', ...ball, seq }));
      }
    } catch (err) {
      console.error('WS initial catch-up error:', err);
    }
  });

  return wss;
}
