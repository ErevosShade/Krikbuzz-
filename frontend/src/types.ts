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
  target_runs?: number | null;
  created_at?: string;
}

export interface Ball {
  id?: string;
  match_id: string;
  seq: number;
  innings: number;
  over: number;
  ball_in_over: number;
  runs: number;
  extras?: number;
  is_wicket: boolean;
  wicket_type?: string | null;
  batter: string;
  bowler: string;
  commentary?: string | null;
  created_at?: string;
}

export interface InningsScoreboard {
  match_id: string;
  innings: number;
  batting_team: string;
  bowling_team: string;
  runs: number;
  wickets: number;
  overs: string;
  run_rate: string;
  current_batters?: string[];
  current_bowler?: string | null;
  target_runs?: number | null;
}

export type PredictionBucket = "0-5" | "6-10" | "11+";

export interface Prediction {
  id?: string;
  match_id: string;
  user_id?: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  is_correct?: boolean | null;
  points?: number;
}

export interface LeaderboardEntry {
  user_id: string;
  name: string;
  points: number;
  correct_predictions?: number;
}

export interface ChatMessage {
  id: string;
  match_id: string;
  user_id: string;
  user_name: string;
  text: string;
  created_at: string;
}

export interface InningsSummary {
  match_id: string;
  innings: number;
  summary: string;
  highlights?: string[];
  created_at?: string;
}
