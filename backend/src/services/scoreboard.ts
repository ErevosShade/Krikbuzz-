import { pool } from '../db/index.js';
import { subscribeMatchEvents } from './redis.js';

const scoreboardCache = new Map<string, { data: InningsScoreboard[]; expiresAt: number }>();

export function invalidateScoreboardCache(matchId: string): void {
  scoreboardCache.delete(matchId);
}

subscribeMatchEvents((matchId, event) => {
  if (event?.type === 'ball' || event?.type === 'match_reset') {
    scoreboardCache.delete(matchId);
  }
});

export interface BatsmanStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
}

export interface BowlerStats {
  name: string;
  overs: string;
  legalBalls: number;
  runs: number;
  wickets: number;
}

export interface InningsScoreboard {
  innings: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: string;
  batsmen: BatsmanStats[];
  bowlers: BowlerStats[];
}

export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export async function computeScoreboard(matchId: string): Promise<InningsScoreboard[]> {
  const cached = scoreboardCache.get(matchId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const { rows: balls } = await pool.query(
    `SELECT innings, over_num, ball_num, is_legal, batsman, bowler, runs_off_bat, extras, extra_type, is_wicket
     FROM balls
     WHERE match_id = $1
     ORDER BY seq ASC`,
    [matchId]
  );

  const inningsMap = new Map<number, {
    runs: number;
    wickets: number;
    legalBalls: number;
    batsmen: Map<string, BatsmanStats>;
    bowlers: Map<string, BowlerStats>;
  }>();

  for (const ball of balls) {
    const inn = Number(ball.innings) || 1;
    if (!inningsMap.has(inn)) {
      inningsMap.set(inn, {
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        batsmen: new Map(),
        bowlers: new Map(),
      });
    }

    const state = inningsMap.get(inn)!;
    const runsOffBat = Number(ball.runs_off_bat) || 0;
    const extras = Number(ball.extras) || 0;
    const totalRuns = runsOffBat + extras;
    const extraType = ball.extra_type as string | null;
    const isLegal = ball.is_legal !== undefined ? Boolean(ball.is_legal) : (extraType !== 'wide' && extraType !== 'noball');
    const isWicket = Boolean(ball.is_wicket);

    state.runs += totalRuns;
    if (isLegal) state.legalBalls += 1;
    if (isWicket) state.wickets += 1;

    const batsmanName = String(ball.batsman || 'Unknown');
    if (!state.batsmen.has(batsmanName)) {
      state.batsmen.set(batsmanName, {
        name: batsmanName,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        out: false,
      });
    }
    const bat = state.batsmen.get(batsmanName)!;
    if (extraType !== 'wide') {
      bat.balls += 1;
    }
    if (!extraType || extraType === 'noball') {
      bat.runs += runsOffBat;
      if (runsOffBat === 4) bat.fours += 1;
      if (runsOffBat === 6) bat.sixes += 1;
    }
    if (isWicket) {
      bat.out = true;
    }

    const bowlerName = String(ball.bowler || 'Unknown');
    if (!state.bowlers.has(bowlerName)) {
      state.bowlers.set(bowlerName, {
        name: bowlerName,
        overs: '0.0',
        legalBalls: 0,
        runs: 0,
        wickets: 0,
      });
    }
    const bowl = state.bowlers.get(bowlerName)!;
    if (isLegal) {
      bowl.legalBalls += 1;
      bowl.overs = formatOvers(bowl.legalBalls);
    }
    if (extraType !== 'bye' && extraType !== 'legbye') {
      bowl.runs += totalRuns;
    }
    if (isWicket) {
      bowl.wickets += 1;
    }
  }

  const result = Array.from(inningsMap.entries())
    .sort(([a], [b]) => a - b)
    .map(([innings, state]) => ({
      innings,
      runs: state.runs,
      wickets: state.wickets,
      legalBalls: state.legalBalls,
      overs: formatOvers(state.legalBalls),
      runRate: state.legalBalls > 0 ? ((state.runs / state.legalBalls) * 6).toFixed(2) : '0.00',
      batsmen: Array.from(state.batsmen.values()),
      bowlers: Array.from(state.bowlers.values()),
    }));

  scoreboardCache.set(matchId, { data: result, expiresAt: Date.now() + 2500 });
  return result;
}
