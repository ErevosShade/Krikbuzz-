import { pool } from '../db/index.js';
import { publishMatchEvent } from './redis.js';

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

export async function simulateNextBall(
  matchId: string,
  onBallCreated?: (ball: any) => void
): Promise<any> {
  const { rows: lastRows } = await pool.query(
    `SELECT seq, innings, over_num, ball_num
     FROM balls
     WHERE match_id = $1
     ORDER BY seq DESC
     LIMIT 1`,
    [matchId]
  );

  const last = lastRows[0];
  let seq = last ? Number(last.seq) + 1 : 1;
  let innings = last ? Number(last.innings) : 1;

  const { rows: innStats } = await pool.query(
    `SELECT
       COUNT(*) FILTER (WHERE extra_type IS DISTINCT FROM 'wide' AND extra_type IS DISTINCT FROM 'noball') AS legal_balls,
       COUNT(*) FILTER (WHERE is_wicket = true) AS wickets
     FROM balls
     WHERE match_id = $1 AND innings = $2`,
    [matchId, innings]
  );

  let legalBalls = Number(innStats[0]?.legal_balls || 0);
  let wickets = Number(innStats[0]?.wickets || 0);

  if (legalBalls >= 120 || wickets >= 10) {
    if (innings === 1) {
      innings = 2;
      legalBalls = 0;
      wickets = 0;
    } else {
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

  const { rows: inserted } = await pool.query(
    `INSERT INTO balls (match_id, seq, innings, over_num, ball_num, is_legal, batsman, bowler, runs_off_bat, extras, extra_type, is_wicket)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING *`,
    [matchId, seq, innings, overNum, ballNum, isLegal, batsman, bowler, runsOffBat, extras, extraType, isWicket]
  );

  const ball = { ...inserted[0], seq: Number(inserted[0].seq) };
  await publishMatchEvent(matchId, { type: 'ball', ...ball });

  if (onBallCreated) {
    onBallCreated(ball);
  }

  return ball;
}

export function startDemoSimulator(onBallCreated?: (ball: any) => void): NodeJS.Timeout {
  return setInterval(async () => {
    try {
      const ball = await simulateNextBall('demo', onBallCreated);
      if (!ball) {
        await pool.query(`DELETE FROM balls WHERE match_id = 'demo'`);
        await pool.query(`DELETE FROM predictions WHERE match_id = 'demo'`).catch(() => {});
        await pool.query(`DELETE FROM innings_summaries WHERE match_id = 'demo'`).catch(() => {});
        await simulateNextBall('demo', onBallCreated);
      }
    } catch (err) {
      console.error('Demo simulator error:', err);
    }
  }, 3000);
}
