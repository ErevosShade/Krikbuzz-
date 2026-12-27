import { pool } from '../db/index.js';
import {
  cacheBallInRedis,
  clearMatchBallCache,
  publishMatchEvent,
  tryAcquireLock,
} from './redis.js';
import { invalidateScoreboardCache } from './scoreboard.js';

const BATSMEN_TEAM_1 = ['R. Sharma', 'V. Kohli', 'S. Gill', 'S. Yadav', 'H. Pandya', 'R. Jadeja', 'K. Rahul', 'R. Ashwin', 'J. Bumrah', 'M. Siraj', 'A. Singh'];
const BOWLERS_TEAM_2 = ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell'];
const BATSMEN_TEAM_2 = ['T. Head', 'M. Marsh', 'S. Smith', 'G. Maxwell', 'M. Stoinis', 'T. David', 'J. Inglis', 'P. Cummins', 'M. Starc', 'A. Zampa', 'J. Hazlewood'];
const BOWLERS_TEAM_1 = ['J. Bumrah', 'M. Siraj', 'A. Singh', 'R. Jadeja', 'H. Pandya'];

function pickOutcome(): { runsOffBat: number; extras: number; extraType: string | null; isLegal: boolean; isWicket: boolean } {
  const r = Math.random();
  if (r < 0.05) return { runsOffBat: 0, extras: 0, extraType: null, isLegal: true, isWicket: true };
  if (r < 0.09) return { runsOffBat: 0, extras: 1, extraType: 'wide', isLegal: false, isWicket: false };
  if (r < 0.11) return { runsOffBat: 0, extras: 1, extraType: 'noball', isLegal: false, isWicket: false };
  if (r < 0.35) return { runsOffBat: 0, extras: 0, extraType: null, isLegal: true, isWicket: false };
  if (r < 0.68) return { runsOffBat: 1, extras: 0, extraType: null, isLegal: true, isWicket: false };
  if (r < 0.80) return { runsOffBat: 2, extras: 0, extraType: null, isLegal: true, isWicket: false };
  if (r < 0.93) return { runsOffBat: 4, extras: 0, extraType: null, isLegal: true, isWicket: false };
  return { runsOffBat: 6, extras: 0, extraType: null, isLegal: true, isWicket: false };
}

/**
 * Atomically simulates and persists the next delivery for a match using a
 * PostgreSQL transaction-scoped advisory lock so concurrent callers never
 * collide on sequence numbers.
 */
export async function simulateNextBall(
  matchId: string,
  onBallCreated?: (ball: any) => void
): Promise<any> {
  const client = await pool.connect();
  let ball: any = null;

  try {
    await client.query('BEGIN');
    // Must acquire advisory lock in its own statement so subsequent SELECTs take a fresh snapshot after lock release
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [matchId]);

    const { rows: stateRows } = await client.query(
      `WITH last_ball AS (
         SELECT seq, innings
         FROM balls
         WHERE match_id = $1
         ORDER BY seq DESC
         LIMIT 1
       ),
       target_inn AS (
         SELECT COALESCE((SELECT innings FROM last_ball), 1) AS inn
       ),
       inn_stats AS (
         SELECT
           COUNT(*) FILTER (WHERE extra_type IS DISTINCT FROM 'wide' AND extra_type IS DISTINCT FROM 'noball') AS legal_balls,
           COUNT(*) FILTER (WHERE is_wicket = true) AS wickets
         FROM balls, target_inn
         WHERE match_id = $1 AND innings = target_inn.inn
       )
       SELECT
         COALESCE((SELECT seq FROM last_ball), 0) AS last_seq,
         (SELECT inn FROM target_inn) AS current_innings,
         (SELECT legal_balls FROM inn_stats) AS legal_balls,
         (SELECT wickets FROM inn_stats) AS wickets`,
      [matchId]
    );

    const state = stateRows[0];
    const seq = Number(state.last_seq) + 1;
    let innings = Number(state.current_innings);
    let legalBalls = Number(state.legal_balls || 0);
    let wickets = Number(state.wickets || 0);

    if (legalBalls >= 120 || wickets >= 10) {
      if (innings === 1) {
        innings = 2;
        legalBalls = 0;
        wickets = 0;
      } else {
        await client.query('COMMIT');
        return null;
      }
    }

    const overNum = Math.floor(legalBalls / 6);
    const ballNum = (legalBalls % 6) + 1;

    const batsmenList = innings === 1 ? BATSMEN_TEAM_1 : BATSMEN_TEAM_2;
    const bowlersList = innings === 1 ? BOWLERS_TEAM_2 : BOWLERS_TEAM_1;

    const batsman = batsmenList[Math.min(wickets, batsmenList.length - 1)];
    const bowler = bowlersList[overNum % bowlersList.length];

    const { runsOffBat, extras, extraType, isLegal, isWicket } = pickOutcome();

    const { rows: inserted } = await client.query(
      `WITH ins AS (
         INSERT INTO balls (match_id, seq, innings, over_num, ball_num, is_legal, batsman, bowler, runs_off_bat, extras, extra_type, is_wicket)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING *
       ),
       upd_match AS (
         UPDATE matches SET current_innings = $3 WHERE id = $1 AND current_innings <> $3
       )
       SELECT * FROM ins`,
      [matchId, seq, innings, overNum, ballNum, isLegal, batsman, bowler, runsOffBat, extras, extraType, isWicket]
    );

    await client.query('COMMIT');
    ball = { ...inserted[0], seq: Number(inserted[0].seq) };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  invalidateScoreboardCache(matchId);
  await cacheBallInRedis(matchId, ball);
  await publishMatchEvent(matchId, { type: 'ball', ...ball });

  if (onBallCreated) {
    onBallCreated(ball);
  }

  return ball;
}

export function startDemoSimulator(onBallCreated?: (ball: any) => void): NodeJS.Timeout | null {
  if (process.env.DISABLE_SIMULATOR === 'true') {
    return null;
  }

  return setInterval(async () => {
    try {
      const acquired = await tryAcquireLock('krikbuzz:demo:sim_lock', 2500);
      if (!acquired) return;

      const ball = await simulateNextBall('demo', onBallCreated);
      if (!ball) {
        await pool.query(`DELETE FROM balls WHERE match_id = 'demo'`);
        await pool.query(`DELETE FROM predictions WHERE match_id = 'demo'`).catch(() => {});
        await pool.query(`DELETE FROM innings_summaries WHERE match_id = 'demo'`).catch(() => {});
        await pool.query(`UPDATE matches SET current_innings = 1 WHERE id = 'demo'`).catch(() => {});
        await clearMatchBallCache('demo');
        await publishMatchEvent('demo', { type: 'match_reset', matchId: 'demo' });
        await simulateNextBall('demo', onBallCreated);
      }
    } catch (err) {
      console.error('Demo simulator error:', err);
    }
  }, 3000);
}
