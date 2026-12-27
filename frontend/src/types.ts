export interface User {
  id: string;
  email: string;
  name: string;
  role: "fan" | "admin";
}

export interface Match {
  id: string;
  title: string;
  team_a: string;
  team_b: string;
  status: "live" | "upcoming" | "completed";
  current_innings: number;
  total_overs?: number;
  created_at?: string;
}

export interface Ball {
  id?: string | number;
  match_id: string;
  seq: number;
  innings: number;
  over_num: number;
  ball_num: number;
  is_legal?: boolean;
  batsman: string;
  bowler: string;
  runs_off_bat: number;
  extras?: number;
  extra_type?: string | null;
  is_wicket: boolean;
  wicket_type?: string | null;
  dismissed_player?: string | null;
  commentary?: string | null;
  created_at?: string;
}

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

export type PredictionBucket = "0-5" | "6-10" | "11+";

export interface Prediction {
  id?: string | number;
  match_id: string;
  user_id?: string;
  innings: number;
  over_num: number;
  bucket: PredictionBucket;
  points?: number;
}

export interface PredictionResult {
  id: string | number;
  matchId: string;
  innings: number;
  overNum: number;
  bucket: PredictionBucket;
  points: number;
  scored: boolean;
  actualRuns: number;
  actualBucket: PredictionBucket | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  userId: string;
  name: string;
  points: number;
  predictionsCount?: number;
}

export interface ChatMessage {
  id: string | number;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface InningsSummary {
  match_id?: string;
  matchId?: string;
  innings: number;
  summary: string;
  highlights?: string[];
  created_at?: string;
}
