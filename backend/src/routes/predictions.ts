import { Router, Response } from 'express';
import { pool } from '../db/pool.js';
import { requireAuth, AuthRequest } from '../middleware/auth.js';

export const predictionsRouter = Router();

const VALID_BUCKETS = ['0-5', '6-10', '11+'] as const;
type Bucket = (typeof VALID_BUCKETS)[number];

function isValidBucket(val: unknown): val is Bucket {
  return typeof val === 'string' && (VALID_BUCKETS as readonly string[]).includes(val);
}

export function getBucketForRuns(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function calculatePoints(predicted: Bucket, actual: Bucket): number {
  if (predicted === actual) return 10;
  if (
    (predicted === '0-5' && actual === '6-10') ||
    (predicted === '6-10' && (actual === '0-5' || actual === '11+')) ||
    (predicted === '11+' && actual === '6-10')
  ) {
    return 3;
  }
  return 0;
}

predictionsRouter.post(
  '/:id/predictions',
  requireAuth,
  async (req: AuthRequest, res: Response): Promise<void> => {
    const matchId = req.params.id;
    const userId = req.user?.id;
    const { innings, over, bucket } = req.body ?? {};

    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const inningsNum = Number(innings);
    const overNum = Number(over);

    if (!Number.isInteger(inningsNum) || inningsNum < 1 || !Number.isInteger(overNum) || overNum < 0) {
      res.status(400).json({ error: 'Invalid innings or over' });
      return;
    }

    if (!isValidBucket(bucket)) {
      res.status(400).json({ error: "Invalid bucket. Must be '0-5', '6-10', or '11+'" });
      return;
    }

    try {
      const startedCheck = await pool.query(
        `SELECT 1 FROM balls WHERE match_id = $1 AND innings = $2 AND over_num >= $3 LIMIT 1`,
        [matchId, inningsNum, overNum]
      );

      if (startedCheck.rowCount && startedCheck.rowCount > 0) {
        res.status(400).json({ error: 'Over already started or completed' });
        return;
      }

      const insertRes = await pool.query(
        `INSERT INTO predictions (match_id, user_id, innings, over_num, bucket)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, match_id, user_id, innings, over_num, bucket, points, created_at`,
        [matchId, userId, inningsNum, overNum, bucket]
      );

      res.status(201).json({ prediction: insertRes.rows[0] });
    } catch (err: unknown) {
      const pgErr = err as { code?: string };
      if (pgErr.code === '23505') {
        res.status(409).json({ error: 'Prediction already submitted for this over' });
        return;
      }
      console.error('Prediction error:', err);
      res.status(500).json({ error: 'Failed to submit prediction' });
    }
  }
);

predictionsRouter.get(
  '/:id/predictions',
  requireAuth,
  async (req: AuthRequest, res: Response): Promise<void> => {
    const matchId = req.params.id;
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    try {
      const result = await pool.query(
        `SELECT p.id, p.match_id AS "matchId", p.innings, p.over_num AS "overNum",
                p.bucket, p.points::int, p.scored, p.created_at AS "createdAt",
                COALESCE(SUM(b.runs_off_bat + b.extras), 0)::int AS "actualRuns"
         FROM predictions p
         LEFT JOIN balls b
           ON b.match_id = p.match_id AND b.innings = p.innings AND b.over_num = p.over_num
         WHERE p.match_id = $1 AND p.user_id = $2
         GROUP BY p.id
         ORDER BY p.innings DESC, p.over_num DESC
         LIMIT 20`,
        [matchId, userId]
      );

      const predictions = result.rows.map((r) => ({
        ...r,
        actualBucket: r.scored ? getBucketForRuns(Number(r.actualRuns)) : null,
      }));
      res.json({ predictions });
    } catch (err) {
      console.error('Get user predictions error:', err);
      res.status(500).json({ error: 'Failed to load predictions' });
    }
  }
);

predictionsRouter.get('/:id/leaderboard', async (req, res: Response): Promise<void> => {
  const matchId = req.params.id;
  try {
    const result = await pool.query(
      `SELECT p.user_id AS "userId", u.name, COALESCE(SUM(p.points), 0)::int AS points, COUNT(p.id)::int AS "predictionsCount"
       FROM predictions p
       JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1
       GROUP BY p.user_id, u.name
       ORDER BY points DESC, "predictionsCount" ASC`,
      [matchId]
    );
    res.json({ leaderboard: result.rows });
  } catch (err) {
    console.error('Leaderboard error:', err);
    res.status(500).json({ error: 'Failed to load leaderboard' });
  }
});

export async function scoreOverPredictions(
  matchId: string,
  innings: number,
  overNum: number,
  overRuns: number
): Promise<void> {
  const actualBucket = getBucketForRuns(overRuns);
  try {
    const unscored = await pool.query(
      `SELECT id, bucket FROM predictions
       WHERE match_id = $1 AND innings = $2 AND over_num = $3 AND scored = FALSE`,
      [matchId, innings, overNum]
    );

    for (const row of unscored.rows) {
      if (!isValidBucket(row.bucket)) continue;
      const pts = calculatePoints(row.bucket, actualBucket);
      await pool.query(
        `UPDATE predictions SET points = $1, scored = TRUE WHERE id = $2`,
        [pts, row.id]
      );
    }
  } catch (err) {
    console.error('Failed to score over predictions:', err);
  }
}
