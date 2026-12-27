import type {
  Ball,
  ChatMessage,
  InningsScoreboard,
  InningsSummary,
  LeaderboardEntry,
  Match,
  Prediction,
  PredictionBucket,
  PredictionResult,
  User,
} from "./types";

function resolveApiBase(): string {
  if (import.meta.env.VITE_API_URL) {
    return import.meta.env.VITE_API_URL;
  }
  if (
    import.meta.env.PROD &&
    typeof window !== "undefined" &&
    window.location.port !== "5173" &&
    window.location.port !== "4173"
  ) {
    return window.location.origin;
  }
  return "http://localhost:3001";
}

const API_BASE = resolveApiBase();
const TOKEN_KEY = "krikbuzz_token";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      (data as { error?: string; message?: string }).error ||
      (data as { message?: string }).message ||
      `Request failed (${res.status})`;
    throw new ApiError(msg, res.status);
  }
  return data as T;
}

export async function signup(
  email: string,
  password: string,
  name: string
): Promise<{ token: string; user: User }> {
  return request("/api/auth/signup", {
    method: "POST",
    body: JSON.stringify({ email, password, name }),
  });
}

export async function login(
  email: string,
  password: string
): Promise<{ token: string; user: User }> {
  return request("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export async function getMatches(): Promise<{ matches: Match[] }> {
  return request("/api/matches");
}

export async function getScorecard(matchId: string): Promise<{
  match: Match;
  scoreboard: InningsScoreboard[];
  summaries: InningsSummary[];
}> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/scorecard`);
}

export async function getBalls(
  matchId: string,
  since = 0
): Promise<{ balls: Ball[] }> {
  return request(
    `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`
  );
}

export async function submitPrediction(
  matchId: string,
  innings: number,
  over: number,
  bucket: PredictionBucket
): Promise<{ prediction: Prediction }> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
    method: "POST",
    body: JSON.stringify({ innings, over, bucket }),
  });
}

export async function getMyPredictions(
  matchId: string
): Promise<{ predictions: PredictionResult[] }> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/predictions`);
}

export async function getLeaderboard(
  matchId: string
): Promise<{ leaderboard: LeaderboardEntry[] }> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`);
}

export async function getChat(
  matchId: string
): Promise<{ messages: ChatMessage[] }> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/chat`);
}

export async function sendChat(
  matchId: string,
  text: string
): Promise<{ message: ChatMessage }> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}

export async function askMatch(
  matchId: string,
  question: string
): Promise<{ answer: string }> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
    method: "POST",
    body: JSON.stringify({ question }),
  });
}

export async function simulateBall(matchId: string): Promise<{ ball: Ball }> {
  return request(`/api/matches/${encodeURIComponent(matchId)}/simulate`, {
    method: "POST",
  });
}
