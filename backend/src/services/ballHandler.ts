import { pool } from '../db/pool.js';
import { generateBallCommentary, generateInningsSummary } from './ai.js';
import { scoreOverPredictions } from '../routes/predictions.js';
import { publishMatchEvent } from './redis.js';

async function scoreOverAndBroadcast(
  matchId: string,
  innings: number,
  overNum: number
): Promise<void> {
  const { rows } = await pool.query<{ total: string }>(
    `SELECT COALESCE(SUM(runs_off_bat + extras), 0) AS total
     FROM balls
     WHERE match_id = $1 AND innings = $2 AND over_num = $3`,
    [matchId, innings, overNum]
  );
  const overRuns = Number(rows[0]?.total ?? 0);
  await scoreOverPredictions(matchId, innings, overNum, overRuns);
  await publishMatchEvent(matchId, { type: 'leaderboard_update', matchId });
}

/**
 * Post-insert handler for a newly simulated or recorded ball:
 * triggers non-blocking AI commentary, scores completed overs,
 * and generates an AI innings summary when an innings ends.
 */
export async function handleBallCreated(ball: any): Promise<void> {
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
    console.error('Commentary generation error:', err);
  });

  const isOverComplete = Boolean(ball.is_legal) && Number(ball.ball_num) === 6;

  if (isOverComplete) {
    try {
      await scoreOverAndBroadcast(ball.match_id, Number(ball.innings), Number(ball.over_num));
    } catch (err) {
      console.error('Error scoring over predictions:', err);
    }
  }

  let totalOvers = 20;
  try {
    const { rows: mRows } = await pool.query<{ total_overs: number }>(
      `SELECT total_overs FROM matches WHERE id = $1`,
      [ball.match_id]
    );
    if (mRows[0]?.total_overs) {
      totalOvers = Number(mRows[0].total_overs);
    }
  } catch {
    // fallback to 20
  }

  const inningsOversDone = isOverComplete && Number(ball.over_num) >= totalOvers - 1;
  let allOut = false;

  if (ball.is_wicket && !inningsOversDone) {
    try {
      const { rows } = await pool.query<{ wkts: string }>(
        `SELECT COUNT(*) AS wkts FROM balls WHERE match_id = $1 AND innings = $2 AND is_wicket = TRUE`,
        [ball.match_id, ball.innings]
      );
      allOut = Number(rows[0]?.wkts ?? 0) >= 10;
      if (allOut && !isOverComplete) {
        await scoreOverAndBroadcast(ball.match_id, Number(ball.innings), Number(ball.over_num));
      }
    } catch (err) {
      console.error('Error checking wickets for innings summary:', err);
    }
  }

  if (inningsOversDone || allOut) {
    void generateInningsSummary(ball.match_id, Number(ball.innings)).catch((err) => {
      console.error('Innings summary error:', err);
    });
  }
}
