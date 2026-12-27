import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { pool } from '../db/index.js';
import {
  cacheBallsBatchInRedis,
  getCachedBallsSince,
  subscribeMatchEvents,
} from '../services/redis.js';

interface ClientState {
  ws: WebSocket;
  matchId: string;
  lastSentSeq: number;
  replaying: boolean;
  pendingEvents: any[];
}

function sendEventToClient(client: ClientState, event: any): void {
  if (client.ws.readyState !== WebSocket.OPEN) return;

  if (event.type === 'match_reset') {
    client.lastSentSeq = 0;
    client.ws.send(JSON.stringify(event));
    return;
  }

  const seq = typeof event.seq === 'number' ? event.seq : Number(event.seq);
  if (event.type === 'ball' && !Number.isNaN(seq)) {
    if (seq <= client.lastSentSeq) {
      return;
    }
    client.lastSentSeq = seq;
  }

  client.ws.send(JSON.stringify({ ...event, ...(Number.isNaN(seq) ? {} : { seq }) }));
}

export function setupWebSocketHub(server: Server): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws' });
  const clients = new Set<ClientState>();

  subscribeMatchEvents((matchId, event) => {
    if (!event || typeof event !== 'object') return;

    for (const client of clients) {
      if (client.ws.readyState !== WebSocket.OPEN || client.matchId !== matchId) {
        continue;
      }
      if (client.replaying) {
        if (event.type === 'match_reset') {
          client.pendingEvents = [event];
        } else {
          client.pendingEvents.push(event);
        }
        continue;
      }
      sendEventToClient(client, event);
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
      replaying: true,
      pendingEvents: [],
    };
    clients.add(client);

    ws.on('close', () => {
      clients.delete(client);
    });

    try {
      let balls = await getCachedBallsSince(matchId, since);
      if (balls === null) {
        const { rows } = await pool.query(
          `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`,
          [matchId, since]
        );
        balls = rows;
        if (since === 0 && rows.length > 0) {
          void cacheBallsBatchInRedis(matchId, rows);
        }
      }

      for (const ball of balls) {
        if (ws.readyState !== WebSocket.OPEN) break;
        const seq = Number(ball.seq);
        if (seq > client.lastSentSeq) {
          client.lastSentSeq = seq;
        }
        ws.send(JSON.stringify({ type: 'ball', ...ball, seq }));
      }
    } catch (err) {
      console.error('WS initial catch-up error:', err);
    } finally {
      for (const pending of client.pendingEvents) {
        sendEventToClient(client, pending);
      }
      client.pendingEvents = [];
      client.replaying = false;
    }
  });

  return wss;
}
