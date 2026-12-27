import { GoogleGenAI } from '@google/genai';
import { pool } from '../db/pool.js';
import { publishMatchEvent, updateCachedBallCommentary } from './redis.js';
import { computeScoreboard } from './scoreboard.js';

const MODEL = 'gemini-2.5-flash';
const MODERATION_CACHE_TTL_MS = 5 * 60 * 1000;
const moderationCache = new Map<string, { allowed: boolean; reason?: string; expiresAt: number }>();

function getClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim() === '') return null;
  return new GoogleGenAI({ apiKey });
}

export interface BallInput {
  id?: string;
  matchId: string;
  seq: number;
  innings: number;
  overNum: number;
  ballNum: number;
  batsman: string;
  bowler: string;
  runs: number;
  extras?: number;
  extraType?: string | null;
  isWicket?: boolean;
  wicketType?: string | null;
  dismissedPlayer?: string | null;
  shotType?: string | null;
}

function fallbackBallCommentary(ball: BallInput): string {
  const overLabel = `${ball.overNum}.${ball.ballNum}`;
  if (ball.isWicket) {
    const how = ball.wicketType ? ` (${ball.wicketType})` : '';
    const who = ball.dismissedPlayer || ball.batsman;
    return `${overLabel} WICKET! ${ball.bowler} removes ${who}${how}.`;
  }
  if (ball.runs === 6) {
    return `${overLabel} SIX! ${ball.batsman} launches ${ball.bowler} over the ropes!`;
  }
  if (ball.runs === 4) {
    return `${overLabel} FOUR! ${ball.batsman} finds the boundary off ${ball.bowler}.`;
  }
  if (ball.extras && ball.extras > 0) {
    return `${overLabel} ${ball.extraType || 'Extra'}! ${ball.runs + ball.extras} run(s) added.`;
  }
  if (ball.runs === 0) {
    return `${overLabel} Dot ball. ${ball.bowler} keeps ${ball.batsman} quiet.`;
  }
  return `${overLabel} ${ball.runs} run(s) taken by ${ball.batsman} off ${ball.bowler}.`;
}

export async function generateBallCommentary(ball: BallInput): Promise<void> {
  let commentary = fallbackBallCommentary(ball);
  const client = getClient();

  if (client) {
    try {
      const prompt = `Generate a punchy 1-line cricket commentary (max 25 words) using ONLY this ball data. Do not invent any player stats, weather, or context not present.\nData: ${JSON.stringify(ball)}`;
      const res = await client.models.generateContent({
        model: MODEL,
        config: { thinkingConfig: { thinkingBudget: 0 } },
        contents: prompt,
      });
      const text = res.text?.trim();
      if (text) commentary = text.split('\n')[0].trim();
    } catch (err) {
      console.error('Gemini ball commentary error, using fallback:', err);
    }
  }

  try {
    await pool.query(
      'UPDATE balls SET commentary = $1 WHERE match_id = $2 AND seq = $3',
      [commentary, ball.matchId, ball.seq]
    );
    void updateCachedBallCommentary(ball.matchId, ball.seq, commentary);
    await publishMatchEvent(ball.matchId, {
      type: 'commentary_update',
      matchId: ball.matchId,
      seq: ball.seq,
      commentary,
    });
  } catch (err) {
    console.error('Failed to persist/publish ball commentary:', err);
  }
}

const BLOCKED_TERMS = [
  'fuck',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'dick',
  'cunt',
  'slut',
  'whore',
  'nigger',
  'faggot',
  'retard',
  'kill yourself',
  'kys',
];

export function fallbackModerate(text: string): { allowed: boolean; reason?: string } {
  const lower = text.toLowerCase();
  for (const term of BLOCKED_TERMS) {
    const regex = new RegExp(`\\b${term.replace(/\s+/g, '\\s+')}\\b`, 'i');
    if (regex.test(lower)) {
      return { allowed: false, reason: 'Contains profanity or abusive language' };
    }
  }
  return { allowed: true };
}

export async function moderateChatMessage(
  text: string
): Promise<{ allowed: boolean; reason?: string }> {
  const localCheck = fallbackModerate(text);
  if (!localCheck.allowed) return localCheck;

  const cacheKey = text.trim().toLowerCase();
  const cached = moderationCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { allowed: cached.allowed, reason: cached.reason };
  }

  const client = getClient();
  if (!client) return { allowed: true };

  try {
    const res = await Promise.race([
      client.models.generateContent({
        model: MODEL,
        config: { thinkingConfig: { thinkingBudget: 0 } },
        contents: `Classify whether this cricket live-chat message contains abuse, hate speech, harassment, or severe profanity. Reply with JSON only: {"allowed": boolean, "reason": string}.\nMessage: ${JSON.stringify(text)}`,
      }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
    ]);
    const raw = res?.text?.trim() || '';
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      if (typeof parsed.allowed === 'boolean') {
        const verdict = {
          allowed: parsed.allowed,
          reason: typeof parsed.reason === 'string' ? parsed.reason : undefined,
        };
        if (moderationCache.size >= 500) moderationCache.clear();
        moderationCache.set(cacheKey, {
          ...verdict,
          expiresAt: Date.now() + MODERATION_CACHE_TTL_MS,
        });
        return verdict;
      }
    }
  } catch (err) {
    console.error('Gemini moderation error, using fallback:', err);
  }

  return localCheck;
}

export async function answerMatchQuestion(
  matchId: string,
  question: string
): Promise<string> {
  const [matchRes, scoreboard, ballsRes, summariesRes] = await Promise.all([
    pool.query(`SELECT id, title, team_a, team_b, status, current_innings, total_overs FROM matches WHERE id = $1`, [
      matchId,
    ]),
    computeScoreboard(matchId),
    pool.query(
      `SELECT seq, innings, over_num, ball_num, batsman, bowler, runs_off_bat AS runs, extras, extra_type, is_wicket, wicket_type, dismissed_player, commentary
       FROM balls
       WHERE match_id = $1
       ORDER BY seq DESC
       LIMIT 120`,
      [matchId]
    ),
    pool.query(`SELECT innings, summary, highlights FROM innings_summaries WHERE match_id = $1 ORDER BY innings ASC`, [
      matchId,
    ]),
  ]);

  const groundedData = {
    match: matchRes.rows[0] ?? null,
    scoreboard,
    inningsSummaries: summariesRes.rows,
    recentBalls: ballsRes.rows,
  };

  const client = getClient();
  if (client) {
    try {
      const systemInstruction =
        'You are a strict cricket match data assistant. Answer ONLY from the provided JSON match data. Never invent numbers, players, venues, weather, toss results, or events not present in the JSON. If the provided match data cannot answer the question, explicitly state that the match data does not have that information. Format your reply in clean, concise plain text without markdown asterisks (**), hashtags (#), or code blocks; put list items on separate lines starting with "- ".';
      const res = await client.models.generateContent({
        model: MODEL,
        config: { systemInstruction, thinkingConfig: { thinkingBudget: 0 } },
        contents: `Match Data:\n${JSON.stringify(groundedData)}\n\nQuestion: ${question}`,
      });
      const answer = res.text?.trim();
      if (answer) return answer;
    } catch (err) {
      console.error('Gemini ask-the-match error:', err);
    }
  }

  const inn = scoreboard?.[scoreboard.length - 1];
  if (!inn) {
    return 'The match data does not have any recorded deliveries yet.';
  }

  const q = question.toLowerCase();
  if (q.includes('top scorer') || q.includes('most runs') || q.includes('highest')) {
    const allBatsmen = scoreboard.flatMap((s) => s.batsmen);
    const top = allBatsmen.sort((a, b) => b.runs - a.runs)[0];
    if (top) {
      return `Based on the stored match data, the top scorer is ${top.name} with ${top.runs} runs off ${top.balls} balls.`;
    }
  }
  if (q.includes('wicket') || q.includes('bowler')) {
    const allBowlers = scoreboard.flatMap((s) => s.bowlers);
    const topBowl = allBowlers.sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
    if (topBowl) {
      return `Based on the stored match data, ${topBowl.name} leads the bowling with ${topBowl.wickets} wicket(s) for ${topBowl.runs} runs in ${topBowl.overs} overs.`;
    }
  }
  if (q.includes('score') || q.includes('run rate') || q.includes('overs')) {
    return `Innings ${inn.innings} is ${inn.runs}/${inn.wickets} in ${inn.overs} overs (CRR: ${inn.runRate}).`;
  }

  return `The match data only tracks deliveries and scoreboard stats (Innings ${inn.innings}: ${inn.runs}/${inn.wickets} in ${inn.overs} overs) and cannot answer that question.`;
}

export async function generateInningsSummary(
  matchId: string,
  innings: number
): Promise<void> {
  const ballsRes = await pool.query(
    `SELECT seq, over_num, ball_num, batsman, bowler, runs_off_bat AS runs, extras, is_wicket, wicket_type, dismissed_player
     FROM balls
     WHERE match_id = $1 AND innings = $2
     ORDER BY seq ASC`,
    [matchId, innings]
  );
  const balls = ballsRes.rows;

  const totalRuns = balls.reduce(
    (sum: number, b: { runs: number; extras?: number }) =>
      sum + (b.runs || 0) + (b.extras || 0),
    0
  );
  const totalWickets = balls.filter((b: { is_wicket: boolean }) => b.is_wicket).length;
  const fours = balls.filter((b: { runs: number }) => b.runs === 4).length;
  const sixes = balls.filter((b: { runs: number }) => b.runs === 6).length;

  let summary = `Innings ${innings} concluded at ${totalRuns}/${totalWickets} with ${fours} fours and ${sixes} sixes.`;
  let highlights: string[] = [
    `Total score: ${totalRuns}/${totalWickets}`,
    `Boundaries hit: ${fours} fours, ${sixes} sixes`,
    `Total deliveries bowled: ${balls.length}`,
  ];

  const client = getClient();
  if (client && balls.length > 0) {
    try {
      const res = await client.models.generateContent({
        model: MODEL,
        contents: `Summarize this cricket innings using ONLY the provided data. Return JSON only: {"summary": string, "highlights": [string, string, string]}.\nStats: ${totalRuns}/${totalWickets}, ${fours} fours, ${sixes} sixes.\nBalls: ${JSON.stringify(balls.slice(-40))}`,
      });
      const raw = res.text?.trim() || '';
      const match = raw.match(/\{[\s\S]*\}/);
      if (match) {
        const parsed = JSON.parse(match[0]);
        if (typeof parsed.summary === 'string' && Array.isArray(parsed.highlights)) {
          summary = parsed.summary;
          highlights = parsed.highlights.slice(0, 3).map(String);
        }
      }
    } catch (err) {
      console.error('Gemini innings summary error, using fallback:', err);
    }
  }

  try {
    await pool.query(
      `INSERT INTO innings_summaries (match_id, innings, summary, highlights)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (match_id, innings)
       DO UPDATE SET summary = EXCLUDED.summary, highlights = EXCLUDED.highlights`,
      [matchId, innings, summary, JSON.stringify(highlights)]
    );

    await publishMatchEvent(matchId, {
      type: 'innings_summary',
      matchId,
      innings,
      summary,
      highlights,
    });
  } catch (err) {
    console.error('Failed to store/publish innings summary:', err);
  }
}
