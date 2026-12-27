import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  askMatch,
  getBalls,
  getChat,
  getLeaderboard,
  getMatches,
  getScorecard,
  getStoredToken,
  login,
  sendChat,
  setStoredToken,
  signup,
  simulateBall,
  submitPrediction,
} from "./api";
import { useMatchSocket } from "./hooks/useMatchSocket";
import type {
  Ball,
  ChatMessage,
  InningsScoreboard,
  InningsSummary,
  LeaderboardEntry,
  Match,
  PredictionBucket,
  User,
} from "./types";

type TabId = "live" | "predict" | "chat" | "ask";

const USER_KEY = "krikbuzz_user";
const CACHE_SCORECARD_KEY = "krikbuzz_cached_scorecard";
const CACHE_BALLS_KEY = "krikbuzz_cached_balls";

function getStoredUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export default function App() {
  const [user, setUser] = useState<User | null>(() => getStoredUser());
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authName, setAuthName] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);

  const [matches, setMatches] = useState<Match[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [scorecard, setScorecard] = useState<InningsScoreboard | null>(null);
  const [balls, setBalls] = useState<Ball[]>([]);
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(!navigator.onLine);
  const [usingCached, setUsingCached] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>("live");

  const [notificationsEnabled, setNotificationsEnabled] = useState(false);
  const [simulating, setSimulating] = useState(false);

  // Predict state
  const [lockedOverKey, setLockedOverKey] = useState<string | null>(null);
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [predictStatus, setPredictStatus] = useState<string | null>(null);
  const [predictError, setPredictError] = useState<string | null>(null);

  // Chat state
  const [chatInput, setChatInput] = useState("");
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatSending, setChatSending] = useState(false);
  const chatTimestampsRef = useRef<number[]>([]);

  // Ask AI state
  const [askInput, setAskInput] = useState("");
  const [askAnswer, setAskAnswer] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [askLoading, setAskLoading] = useState(false);
  const [listening, setListening] = useState(false);

  const speechSupported = useMemo(() => {
    const w = window as unknown as {
      SpeechRecognition?: unknown;
      webkitSpeechRecognition?: unknown;
    };
    return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
  }, []);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const selectedMatch = useMemo(
    () => matches.find((m) => m.id === selectedMatchId) ?? null,
    [matches, selectedMatchId]
  );

  const lastSeq = useMemo(
    () => (balls.length > 0 ? Math.max(...balls.map((b) => b.seq)) : 0),
    [balls]
  );

  // Initial matches load
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getMatches()
      .then((res) => {
        if (cancelled) return;
        setMatches(res.matches);
        if (res.matches.length > 0) {
          setSelectedMatchId(res.matches[0].id);
        }
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        // Fallback to cached scorecard/balls if offline
        try {
          const cachedSc = localStorage.getItem(CACHE_SCORECARD_KEY);
          const cachedBalls = localStorage.getItem(CACHE_BALLS_KEY);
          if (cachedSc) setScorecard(JSON.parse(cachedSc));
          if (cachedBalls) setBalls(JSON.parse(cachedBalls));
          if (cachedSc || cachedBalls) setUsingCached(true);
        } catch {
          // ignore
        }
        setError(err instanceof Error ? err.message : "Failed to load matches");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Load match details when selectedMatchId changes
  useEffect(() => {
    if (!selectedMatchId) return;
    let cancelled = false;

    Promise.all([
      getScorecard(selectedMatchId),
      getBalls(selectedMatchId, 0),
      getLeaderboard(selectedMatchId).catch(() => ({ leaderboard: [] })),
      getChat(selectedMatchId).catch(() => ({ messages: [] })),
    ])
      .then(([scRes, ballsRes, lbRes, chatRes]) => {
        if (cancelled) return;
        const activeSc = scRes.scoreboard[scRes.scoreboard.length - 1] ?? null;
        setScorecard(activeSc);
        setBalls(ballsRes.balls.slice().sort((a, b) => b.seq - a.seq));
        setSummaries(scRes.summaries ?? []);
        setLeaderboard(lbRes.leaderboard);
        setChatMessages(chatRes.messages);
        setUsingCached(false);
        if (activeSc) {
          localStorage.setItem(CACHE_SCORECARD_KEY, JSON.stringify(activeSc));
        }
        localStorage.setItem(CACHE_BALLS_KEY, JSON.stringify(ballsRes.balls.slice(-50)));
      })
      .catch(() => {
        if (cancelled) return;
        try {
          const cachedSc = localStorage.getItem(CACHE_SCORECARD_KEY);
          const cachedBalls = localStorage.getItem(CACHE_BALLS_KEY);
          if (cachedSc) setScorecard(JSON.parse(cachedSc));
          if (cachedBalls) setBalls(JSON.parse(cachedBalls));
          if (cachedSc || cachedBalls) setUsingCached(true);
        } catch {
          // ignore
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedMatchId]);

  const scorecardTimerRef = useRef<number | null>(null);
  const authDialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = authDialogRef.current;
    if (!dialog) return;
    if (authModalOpen && !dialog.open) {
      dialog.showModal();
    } else if (!authModalOpen && dialog.open) {
      dialog.close();
    }
  }, [authModalOpen]);

  useEffect(() => {
    return () => {
      if (scorecardTimerRef.current !== null) {
        window.clearTimeout(scorecardTimerRef.current);
      }
    };
  }, []);

  const refreshScorecard = useCallback((matchId: string) => {
    if (scorecardTimerRef.current !== null) {
      window.clearTimeout(scorecardTimerRef.current);
    }
    scorecardTimerRef.current = window.setTimeout(() => {
      getScorecard(matchId)
        .then((res) => {
          const activeSc = res.scoreboard[res.scoreboard.length - 1] ?? null;
          setScorecard(activeSc);
          if (activeSc) {
            localStorage.setItem(CACHE_SCORECARD_KEY, JSON.stringify(activeSc));
          }
        })
        .catch(() => {});
    }, 150);
  }, []);

  const handleBall = useCallback((ball: Ball) => {
    setBalls((prev) => {
      if (prev.some((b) => b.seq === ball.seq)) return prev;
      const next = [ball, ...prev].sort((a, b) => b.seq - a.seq);
      localStorage.setItem(CACHE_BALLS_KEY, JSON.stringify(next.slice(0, 50)));
      return next;
    });
    if (selectedMatchId) {
      refreshScorecard(selectedMatchId);
    }
  }, [selectedMatchId, refreshScorecard]);

  const handleCommentaryUpdate = useCallback((seq: number, commentary: string) => {
    setBalls((prev) =>
      prev.map((b) => (b.seq === seq ? { ...b, commentary } : b))
    );
  }, []);

  const handleChat = useCallback((msg: ChatMessage) => {
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === msg.id)) return prev;
      return [...prev, msg];
    });
  }, []);

  const handleInningsSummary = useCallback((summary: InningsSummary) => {
    setSummaries((prev) => [
      summary,
      ...prev.filter((s) => s.innings !== summary.innings),
    ]);
  }, []);

  const handleLeaderboardUpdate = useCallback(() => {
    if (!selectedMatchId) return;
    getLeaderboard(selectedMatchId)
      .then((res) => setLeaderboard(res.leaderboard))
      .catch(() => {});
  }, [selectedMatchId]);

  const handleMatchReset = useCallback(() => {
    setBalls([]);
    setSummaries([]);
    setLeaderboard([]);
    setScorecard(null);
    setLockedOverKey(null);
    setSelectedBucket(null);
    setPredictStatus(null);
    localStorage.removeItem(CACHE_BALLS_KEY);
    localStorage.removeItem(CACHE_SCORECARD_KEY);
    if (selectedMatchId) {
      refreshScorecard(selectedMatchId);
    }
  }, [selectedMatchId, refreshScorecard]);

  const { status: wsStatus } = useMatchSocket({
    matchId: selectedMatchId,
    lastSeq,
    notificationsEnabled,
    onBall: handleBall,
    onCommentaryUpdate: handleCommentaryUpdate,
    onChat: handleChat,
    onInningsSummary: handleInningsSummary,
    onLeaderboardUpdate: handleLeaderboardUpdate,
    onMatchReset: handleMatchReset,
  });

  const toggleNotifications = async () => {
    if (notificationsEnabled) {
      setNotificationsEnabled(false);
      return;
    }
    if (typeof Notification === "undefined") return;
    if (Notification.permission === "granted") {
      setNotificationsEnabled(true);
    } else if (Notification.permission !== "denied") {
      const perm = await Notification.requestPermission();
      if (perm === "granted") setNotificationsEnabled(true);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthLoading(true);
    try {
      const res =
        authMode === "login"
          ? await login(authEmail, authPassword)
          : await signup(authEmail, authPassword, authName);
      setStoredToken(res.token);
      localStorage.setItem(USER_KEY, JSON.stringify(res.user));
      setUser(res.user);
      setAuthModalOpen(false);
      setAuthEmail("");
      setAuthPassword("");
      setAuthName("");
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = () => {
    setStoredToken(null);
    localStorage.removeItem(USER_KEY);
    setUser(null);
  };

  const handleSimulateBall = async () => {
    if (!selectedMatchId) return;
    setSimulating(true);
    try {
      await simulateBall(selectedMatchId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to simulate ball");
    } finally {
      setSimulating(false);
    }
  };

  const currentInnings = scorecard?.innings ?? selectedMatch?.current_innings ?? 1;
  const totalOvers = selectedMatch?.total_overs ?? 20;
  const currentInningsBalls = useMemo(
    () => balls.filter((b) => b.innings === currentInnings),
    [balls, currentInnings]
  );
  const nextOverNum = useMemo(() => {
    if (currentInningsBalls.length === 0) return 0;
    return Math.max(...currentInningsBalls.map((b) => b.over_num)) + 1;
  }, [currentInningsBalls]);
  const noOversLeft = nextOverNum >= totalOvers;
  const overKey = `${currentInnings}-${nextOverNum}`;
  const isOverLocked = lockedOverKey === overKey || noOversLeft;
  const battingTeam =
    currentInnings === 1
      ? (selectedMatch?.team_a ?? "Team A")
      : (selectedMatch?.team_b ?? "Team B");
  const bowlingTeam =
    currentInnings === 1
      ? (selectedMatch?.team_b ?? "Team B")
      : (selectedMatch?.team_a ?? "Team A");

  const handlePredict = async (bucket: PredictionBucket) => {
    if (!selectedMatchId || noOversLeft) return;
    if (!getStoredToken()) {
      setAuthModalOpen(true);
      return;
    }
    setPredictError(null);
    setPredictStatus(null);
    try {
      await submitPrediction(selectedMatchId, currentInnings, nextOverNum, bucket);
      setSelectedBucket(bucket);
      setLockedOverKey(overKey);
      setPredictStatus(
        `Locked in "${bucket}" for Over ${nextOverNum + 1} (${nextOverNum}.1–${nextOverNum}.6)`
      );
      const lb = await getLeaderboard(selectedMatchId);
      setLeaderboard(lb.leaderboard);
    } catch (err) {
      setPredictError(err instanceof Error ? err.message : "Prediction failed");
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMatchId || !chatInput.trim()) return;
    if (!getStoredToken()) {
      setAuthModalOpen(true);
      return;
    }

    const now = Date.now();
    chatTimestampsRef.current = chatTimestampsRef.current.filter(
      (t) => now - t < 10000
    );
    if (chatTimestampsRef.current.length >= 5) {
      setChatError("Rate limit: max 5 messages per 10 seconds. Please wait.");
      return;
    }

    setChatError(null);
    setChatSending(true);
    try {
      const res = await sendChat(selectedMatchId, chatInput.trim());
      chatTimestampsRef.current.push(now);
      setChatInput("");
      if (res.message) handleChat(res.message);
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        setChatError(`Message blocked by AI moderation: ${err.message}`);
      } else {
        setChatError(err instanceof Error ? err.message : "Failed to send message");
      }
    } finally {
      setChatSending(false);
    }
  };

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMatchId || !askInput.trim()) return;
    setAskError(null);
    setAskLoading(true);
    try {
      const res = await askMatch(selectedMatchId, askInput.trim());
      setAskAnswer(res.answer);
    } catch (err) {
      setAskError(err instanceof Error ? err.message : "Failed to ask match");
    } finally {
      setAskLoading(false);
    }
  };

  const handleVoiceInput = () => {
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
    };
    const Rec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Rec) return;
    const recognition = new Rec();
    recognition.lang = "en-US";
    recognition.interimResults = false;
    setListening(true);
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript ?? "";
      if (transcript) setAskInput(transcript);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognition.start();
  };

  const wsBadgeColor =
    wsStatus === "connected"
      ? "bg-emerald-500"
      : wsStatus === "connecting"
        ? "bg-amber-400 animate-pulse"
        : "bg-rose-500";

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 pb-20">
      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-neutral-800 bg-neutral-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold tracking-tight text-emerald-400">
                KRIKBUZZ
              </span>
              {selectedMatch?.status === "live" && (
                <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-rose-400">
                  Live
                </span>
              )}
              <span
                className={`inline-block h-2 w-2 rounded-full ${wsBadgeColor}`}
                title={`WebSocket: ${wsStatus}`}
                aria-label={`Connection status: ${wsStatus}`}
              />
            </div>
            <h1 className="truncate text-sm font-semibold text-neutral-100">
              {selectedMatch?.title ?? "Match Centre"}
            </h1>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleNotifications}
              aria-label={
                notificationsEnabled
                  ? "Disable wicket notifications"
                  : "Enable wicket notifications"
              }
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                notificationsEnabled
                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                  : "border-neutral-800 bg-neutral-900 text-neutral-400 hover:text-neutral-200"
              }`}
            >
              {notificationsEnabled ? "Alerts On" : "Alerts"}
            </button>

            {user ? (
              <button
                type="button"
                onClick={handleLogout}
                aria-label="Log out"
                className="rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-1.5 text-xs font-medium text-neutral-300 hover:bg-neutral-800"
              >
                {user.name} · Out
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                aria-label="Open login or signup modal"
                className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-neutral-950 hover:bg-emerald-400"
              >
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-4 px-4 pt-4">
        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
          >
            {error}
          </div>
        )}

        {/* Live Scoreboard Card */}
        <section
          aria-live="polite"
          aria-label="Live Scoreboard"
          className="rounded-2xl border border-neutral-800 bg-neutral-900/70 p-4 shadow-lg"
        >
          {(isOffline || usingCached) && (
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-300">
              Offline · Showing cached scorecard
            </div>
          )}

          {loading ? (
            <div className="animate-pulse space-y-2">
              <div className="h-4 w-32 rounded bg-neutral-800" />
              <div className="h-8 w-44 rounded bg-neutral-800" />
            </div>
          ) : scorecard ? (
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-neutral-400">
                  {battingTeam} vs {bowlingTeam} · Inn{" "}
                  {scorecard.innings}
                </p>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-3xl font-bold tracking-tight text-white">
                    {scorecard.runs}/{scorecard.wickets}
                  </span>
                  <span className="text-sm font-medium text-neutral-400">
                    ({scorecard.overs} ov)
                  </span>
                </div>
                <p className="mt-1 text-xs text-neutral-400">
                  CRR:{" "}
                  <span className="font-semibold text-neutral-200">
                    {scorecard.runRate}
                  </span>
                </p>
                {(scorecard.batsmen?.length > 0 || scorecard.bowlers?.length > 0) && (
                  <p className="mt-2 text-xs text-neutral-400">
                    {scorecard.batsmen.filter((b) => !b.out).length > 0
                      ? `Bat: ${scorecard.batsmen
                          .filter((b) => !b.out)
                          .slice(-2)
                          .map((b) => `${b.name} ${b.runs}(${b.balls})`)
                          .join(", ")}`
                      : ""}
                    {(() => {
                      const latestBowlerName = balls[0]?.bowler;
                      const activeBowler =
                        (latestBowlerName &&
                          scorecard.bowlers.find((bw) => bw.name === latestBowlerName)) ||
                        scorecard.bowlers[scorecard.bowlers.length - 1];
                      return activeBowler
                        ? ` · Bowl: ${activeBowler.name} (${activeBowler.wickets}/${activeBowler.runs})`
                        : "";
                    })()}
                  </p>
                )}
              </div>

              {user?.role === "admin" && (
                <button
                  type="button"
                  onClick={handleSimulateBall}
                  disabled={simulating}
                  aria-label="Simulate next ball"
                  className="shrink-0 rounded-xl bg-emerald-500 px-3 py-2 text-xs font-semibold text-neutral-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  {simulating ? "Simulating..." : "+ Sim Ball"}
                </button>
              )}
            </div>
          ) : (
            <p className="text-sm text-neutral-400">No active match selected.</p>
          )}
        </section>

        {/* Mobile Tab Bar */}
        <nav
          aria-label="Match sections"
          className="grid grid-cols-4 gap-1 rounded-xl border border-neutral-800 bg-neutral-900 p-1"
        >
          {(
            [
              ["live", "Live"],
              ["predict", "Predict"],
              ["chat", "Chat"],
              ["ask", "Ask AI"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              aria-current={activeTab === id ? "page" : undefined}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                activeTab === id
                  ? "bg-emerald-500 text-neutral-950"
                  : "text-neutral-400 hover:text-neutral-200"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        {/* Tab 1: Live Ball-by-Ball */}
        {activeTab === "live" && (
          <section aria-label="Live ball by ball feed" className="space-y-3">
            {summaries.map((s) => (
              <div
                key={s.innings}
                className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3.5"
              >
                <p className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                  AI Innings {s.innings} Summary
                </p>
                <p className="mt-1 text-sm text-neutral-200">{s.summary}</p>
                {s.highlights && s.highlights.length > 0 && (
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-neutral-300">
                    {s.highlights.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}

            {balls.length === 0 ? (
              <div className="rounded-xl border border-neutral-800 bg-neutral-900/50 p-6 text-center text-sm text-neutral-400">
                Waiting for the first ball...
              </div>
            ) : (
              balls.map((ball) => {
                const runs = ball.runs_off_bat ?? 0;
                const badgeClass = ball.is_wicket
                  ? "bg-rose-500/20 text-rose-400 border-rose-500/40"
                  : runs === 6
                    ? "bg-violet-500/20 text-violet-300 border-violet-500/40"
                    : runs === 4
                      ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                      : "bg-neutral-800 text-neutral-200 border-neutral-700";
                return (
                  <article
                    key={ball.seq}
                    className="flex gap-3 rounded-xl border border-neutral-800 bg-neutral-900/60 p-3.5"
                  >
                    <div className="flex flex-col items-center gap-1">
                      <span
                        className={`flex h-9 w-9 items-center justify-center rounded-lg border text-xs font-bold ${badgeClass}`}
                      >
                        {ball.is_wicket ? "W" : ball.extra_type ? `${runs + (ball.extras ?? 0)}${ball.extra_type[0].toUpperCase()}` : runs}
                      </span>
                      <span className="text-[11px] font-medium text-neutral-500">
                        {ball.over_num}.{ball.ball_num}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-neutral-300">
                        {ball.bowler} to {ball.batsman}
                      </p>
                      <p className="mt-1 text-sm text-neutral-200">
                        {ball.commentary ??
                          (ball.is_wicket
                            ? "WICKET! Big breakthrough!"
                            : `${runs} run${runs === 1 ? "" : "s"} scored.`)}
                      </p>
                    </div>
                  </article>
                );
              })
            )}
          </section>
        )}

        {/* Tab 2: Predict */}
        {activeTab === "predict" && (
          <section aria-label="Over predictions and leaderboard" className="space-y-4">
            <div className="rounded-2xl border border-neutral-800 bg-neutral-900/60 p-4">
              <h2 className="text-sm font-semibold text-white">
                {noOversLeft
                  ? `Innings ${currentInnings} Final Over In Progress`
                  : `Predict Over ${nextOverNum + 1} (${nextOverNum}.1–${nextOverNum}.6) · Inn ${currentInnings}`}
              </h2>
              <p className="mt-1 text-xs text-neutral-400">
                {noOversLeft
                  ? "All overs in this innings have started."
                  : "Pick the total runs scored in the upcoming over (10 pts exact, 3 pts adjacent)."}
              </p>

              <div className="mt-3 grid grid-cols-3 gap-2">
                {(["0-5", "6-10", "11+"] as const).map((bucket) => (
                  <button
                    key={bucket}
                    type="button"
                    disabled={isOverLocked}
                    onClick={() => handlePredict(bucket)}
                    className={`rounded-xl border py-3 text-sm font-bold transition ${
                      selectedBucket === bucket && isOverLocked
                        ? "border-emerald-500 bg-emerald-500/20 text-emerald-300"
                        : "border-neutral-700 bg-neutral-800 text-neutral-200 hover:border-emerald-500/50 disabled:opacity-50"
                    }`}
                  >
                    {bucket}
                  </button>
                ))}
              </div>

              {predictStatus && isOverLocked && (
                <p className="mt-2 text-xs font-medium text-emerald-400">
                  {predictStatus}
                </p>
              )}
              {predictError && (
                <p className="mt-2 text-xs font-medium text-rose-400">
                  {predictError}
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-neutral-800 bg-neutral-900/60 p-4">
              <h2 className="text-sm font-semibold text-white">Live Leaderboard</h2>
              {leaderboard.length === 0 ? (
                <p className="mt-2 text-xs text-neutral-400">
                  No predictions scored yet.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-neutral-800">
                  {leaderboard.map((entry, idx) => (
                    <li
                      key={entry.userId}
                      className="flex items-center justify-between py-2 text-sm"
                    >
                      <span className="text-neutral-200">
                        <span className="mr-2 text-xs text-neutral-500">
                          #{idx + 1}
                        </span>
                        {entry.name}
                      </span>
                      <span className="font-semibold text-emerald-400">
                        {entry.points} pts
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}

        {/* Tab 3: Chat */}
        {activeTab === "chat" && (
          <section aria-label="Fan chat" className="space-y-3">
            {chatError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
              >
                {chatError}
              </div>
            )}

            <div className="max-h-80 space-y-2 overflow-y-auto rounded-2xl border border-neutral-800 bg-neutral-900/60 p-3">
              {chatMessages.length === 0 ? (
                <p className="py-6 text-center text-xs text-neutral-400">
                  No messages yet. Start the banter!
                </p>
              ) : (
                chatMessages.map((msg) => (
                  <div key={msg.id} className="text-sm">
                    <span className="font-semibold text-emerald-400">
                      {msg.userName}:{" "}
                    </span>
                    <span className="text-neutral-200">{msg.text}</span>
                  </div>
                ))
              )}
            </div>

            <form onSubmit={handleSendChat} className="flex gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Say something..."
                aria-label="Chat message"
                className="flex-1 rounded-xl border border-neutral-800 bg-neutral-900 px-3.5 py-2.5 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={chatSending || !chatInput.trim()}
                className="rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-neutral-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                Send
              </button>
            </form>
          </section>
        )}

        {/* Tab 4: Ask AI */}
        {activeTab === "ask" && (
          <section aria-label="Ask the match AI" className="space-y-3">
            <form onSubmit={handleAsk} className="flex gap-2">
              <input
                type="text"
                value={askInput}
                onChange={(e) => setAskInput(e.target.value)}
                placeholder="Ask anything about this match..."
                aria-label="Ask the match question"
                className="flex-1 rounded-xl border border-neutral-800 bg-neutral-900 px-3.5 py-2.5 text-sm text-neutral-100 placeholder:text-neutral-500 focus:border-emerald-500 focus:outline-none"
              />
              {speechSupported && (
                <button
                  type="button"
                  onClick={handleVoiceInput}
                  aria-label="Voice input"
                  className={`rounded-xl border px-3 py-2.5 text-xs font-semibold ${
                    listening
                      ? "border-rose-500 bg-rose-500/20 text-rose-300"
                      : "border-neutral-800 bg-neutral-900 text-neutral-300 hover:bg-neutral-800"
                  }`}
                >
                  {listening ? "Listening..." : "Mic"}
                </button>
              )}
              <button
                type="submit"
                disabled={askLoading || !askInput.trim()}
                className="rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-neutral-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                {askLoading ? "..." : "Ask"}
              </button>
            </form>

            {askError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
              >
                {askError}
              </div>
            )}

            {askAnswer && (
              <div className="rounded-2xl border border-neutral-800 bg-neutral-900/60 p-4 text-sm text-neutral-200">
                {askAnswer}
              </div>
            )}
          </section>
        )}
      </main>

      {/* Auth Modal (Native <dialog> for focus management, inert page, and Esc dismissal) */}
      <dialog
        ref={authDialogRef}
        aria-labelledby="auth-modal-title"
        onClose={() => setAuthModalOpen(false)}
        onClick={(e) => {
          if (e.target === authDialogRef.current) {
            setAuthModalOpen(false);
          }
        }}
        className="m-auto w-full max-w-sm rounded-2xl border border-neutral-800 bg-neutral-900 p-5 text-neutral-100 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 id="auth-modal-title" className="text-base font-bold text-white">
            {authMode === "login" ? "Sign In" : "Create Account"}
          </h2>
          <button
            type="button"
            onClick={() => setAuthModalOpen(false)}
            aria-label="Close modal"
            className="min-h-8 min-w-8 rounded-lg text-sm text-neutral-400 hover:bg-neutral-800 hover:text-white"
          >
            ✕
          </button>
        </div>

        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={() => {
              setAuthMode("login");
              setAuthEmail("fan@krikbuzz.live");
              setAuthPassword("fan123");
            }}
            className="flex-1 rounded-lg border border-neutral-700 bg-neutral-800 py-1.5 text-xs font-medium text-neutral-200 hover:border-emerald-500/50"
          >
            Demo Fan
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthMode("login");
              setAuthEmail("admin@krikbuzz.live");
              setAuthPassword("admin123");
            }}
            className="flex-1 rounded-lg border border-neutral-700 bg-neutral-800 py-1.5 text-xs font-medium text-neutral-200 hover:border-emerald-500/50"
          >
            Demo Admin
          </button>
        </div>

        <form onSubmit={handleAuthSubmit} className="mt-4 space-y-3">
          {authMode === "signup" && (
            <div>
              <label htmlFor="auth-name" className="mb-1 block text-xs font-medium text-neutral-400">
                Name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                autoComplete="name"
                value={authName}
                onChange={(e) => setAuthName(e.target.value)}
                placeholder="Your name"
                className="w-full rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
          )}
          <div>
            <label htmlFor="auth-email" className="mb-1 block text-xs font-medium text-neutral-400">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              placeholder="fan@krikbuzz.live"
              className="w-full rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="auth-password" className="mb-1 block text-xs font-medium text-neutral-400">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              autoComplete={authMode === "login" ? "current-password" : "new-password"}
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-sm text-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {authError && (
            <p role="alert" className="text-xs text-rose-400">{authError}</p>
          )}

          <button
            type="submit"
            disabled={authLoading}
            className="w-full rounded-xl bg-emerald-500 py-2.5 text-sm font-semibold text-neutral-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {authLoading
              ? "Please wait..."
              : authMode === "login"
                ? "Sign In"
                : "Sign Up"}
          </button>
        </form>

        <button
          type="button"
          onClick={() =>
            setAuthMode((m) => (m === "login" ? "signup" : "login"))
          }
          className="mt-3 w-full text-center text-xs text-neutral-400 hover:text-emerald-400"
        >
          {authMode === "login"
            ? "Need an account? Sign up"
            : "Already have an account? Sign in"}
        </button>
      </dialog>
    </div>
  );
}
