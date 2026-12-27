import { Router } from 'express';
import { pool } from '../db/index.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { computeScoreboard } from '../services/scoreboard.js';
import { simulateNextBall } from '../services/simulator.js';
import { handleBallCreated } from '../services/ballHandler.js';
import { cacheBallsBatchInRedis, getCachedBallsSince } from '../services/redis.js';

export const matchesRouter = Router();

matchesRouter.get('/', async (_req, res) => {
  try {
    const { rows } = await pool.query(`SELECT * FROM matches ORDER BY id ASC`);
    res.json({ matches: rows });
  } catch (err) {
    console.error('GET /api/matches error:', err);
    res.status(500).json({ error: 'Failed to fetch matches' });
  }
});

matchesRouter.get('/:id/balls', async (req, res) => {
  try {
    const matchId = String(req.params.id);
    const since = Math.max(0, parseInt(String(req.query.since || '0'), 10) || 0);
    const cached = await getCachedBallsSince(matchId, since);
    if (cached !== null) {
      res.json({ balls: cached.map((b) => ({ ...b, seq: Number(b.seq) })) });
      return;
    }

    const { rows } = await pool.query(
      `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`,
      [matchId, since]
    );
    if (since === 0 && rows.length > 0) {
      void cacheBallsBatchInRedis(matchId, rows);
    }
    res.json({ balls: rows.map((b) => ({ ...b, seq: Number(b.seq) })) });
  } catch (err) {
    console.error('GET /api/matches/:id/balls error:', err);
    res.status(500).json({ error: 'Failed to fetch balls' });
  }
});

matchesRouter.get('/:id/scorecard', async (req, res) => {
  try {
    const { rows: matchRows } = await pool.query(
      `SELECT * FROM matches WHERE id = $1`,
      [req.params.id]
    );
    if (matchRows.length === 0) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const scoreboard = await computeScoreboard(req.params.id);
    const { rows: summaries } = await pool
      .query(`SELECT * FROM innings_summaries WHERE match_id = $1 ORDER BY innings ASC`, [
        req.params.id,
      ])
      .catch(() => ({ rows: [] }));

    res.json({
      match: matchRows[0],
      scoreboard,
      summaries,
    });
  } catch (err) {
    console.error('GET /api/matches/:id/scorecard error:', err);
    res.status(500).json({ error: 'Failed to fetch scorecard' });
  }
});

matchesRouter.post('/:id/simulate', requireAuth, requireAdmin, async (req, res) => {
  try {
    const ball = await simulateNextBall(String(req.params.id), handleBallCreated);
    if (!ball) {
      res.status(400).json({ error: 'Match innings already completed' });
      return;
    }
    res.json({ ball });
  } catch (err) {
    console.error('POST /api/matches/:id/simulate error:', err);
    res.status(500).json({ error: 'Failed to simulate ball' });
  }
});
