import { Router, Request, Response } from 'express';
import { pool } from '../db/pool.js';
import { requireAuth, AuthRequest } from '../middleware/auth.js';
import { moderateChatMessage } from '../services/ai.js';
import { publishMatchEvent } from '../services/redis.js';

export const chatRouter = Router();

const RATE_LIMIT_WINDOW_MS = 10_000;
const RATE_LIMIT_MAX = 5;
const userTimestamps = new Map<string, number[]>();

function isRateLimited(userId: string): boolean {
  const now = Date.now();
  const recent = (userTimestamps.get(userId) ?? []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (recent.length >= RATE_LIMIT_MAX) {
    userTimestamps.set(userId, recent);
    return true;
  }
  recent.push(now);
  userTimestamps.set(userId, recent);
  return false;
}

chatRouter.get('/:id/chat', async (req: Request, res: Response): Promise<void> => {
  const matchId = req.params.id;
  try {
    const result = await pool.query(
      `SELECT c.id, c.match_id AS "matchId", c.user_id AS "userId", u.name AS "userName", c.text, c.created_at AS "createdAt"
       FROM chat_messages c
       JOIN users u ON u.id = c.user_id
       WHERE c.match_id = $1
       ORDER BY c.created_at DESC
       LIMIT 50`,
      [matchId]
    );
    res.json({ messages: result.rows.reverse() });
  } catch (err) {
    console.error('Get chat error:', err);
    res.status(500).json({ error: 'Failed to load chat messages' });
  }
});

chatRouter.post(
  '/:id/chat',
  requireAuth,
  async (req: AuthRequest, res: Response): Promise<void> => {
    const matchId = String(req.params.id);
    const userId = req.user?.id;
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';

    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    if (!text || text.length > 500) {
      res.status(400).json({ error: 'Message text is required (max 500 chars)' });
      return;
    }

    if (isRateLimited(userId)) {
      res.status(429).json({ error: 'Rate limit exceeded: max 5 messages per 10 seconds' });
      return;
    }

    const moderation = await moderateChatMessage(text);
    if (!moderation.allowed) {
      res.status(422).json({
        error: 'Message blocked by moderation',
        reason: moderation.reason,
      });
      return;
    }

    try {
      const userName = req.user?.name ?? 'Fan';
      const insertRes = await pool.query(
        `INSERT INTO chat_messages (match_id, user_id, user_name, text)
         VALUES ($1, $2, $3, $4)
         RETURNING id, match_id AS "matchId", user_id AS "userId", user_name AS "userName", text, created_at AS "createdAt"`,
        [matchId, userId, userName, text]
      );

      const message = insertRes.rows[0];

      await publishMatchEvent(matchId, {
        type: 'chat',
        matchId,
        message,
      });

      res.status(201).json({ message });
    } catch (err) {
      console.error('Post chat error:', err);
      res.status(500).json({ error: 'Failed to send chat message' });
    }
  }
);
