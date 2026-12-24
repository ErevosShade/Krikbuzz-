import { useEffect, useRef, useState } from "react";
import type { Ball, ChatMessage, InningsSummary } from "../types";

export type SocketStatus = "connecting" | "connected" | "disconnected";

interface UseMatchSocketOptions {
  matchId: string | null;
  lastSeq: number;
  notificationsEnabled: boolean;
  onBall: (ball: Ball) => void;
  onCommentaryUpdate: (seq: number, commentary: string) => void;
  onChat: (message: ChatMessage) => void;
  onInningsSummary: (summary: InningsSummary) => void;
}

const WS_BASE = import.meta.env.VITE_WS_URL || "ws://localhost:3001/ws";

export function useMatchSocket({
  matchId,
  lastSeq,
  notificationsEnabled,
  onBall,
  onCommentaryUpdate,
  onChat,
  onInningsSummary,
}: UseMatchSocketOptions): { status: SocketStatus } {
  const [status, setStatus] = useState<SocketStatus>("disconnected");
  const seenSeqsRef = useRef<Set<number>>(new Set());
  const lastSeqRef = useRef<number>(lastSeq);
  const notifRef = useRef<boolean>(notificationsEnabled);

  const callbacksRef = useRef({
    onBall,
    onCommentaryUpdate,
    onChat,
    onInningsSummary,
  });

  useEffect(() => {
    lastSeqRef.current = lastSeq;
  }, [lastSeq]);

  useEffect(() => {
    notifRef.current = notificationsEnabled;
  }, [notificationsEnabled]);

  useEffect(() => {
    callbacksRef.current = {
      onBall,
      onCommentaryUpdate,
      onChat,
      onInningsSummary,
    };
  }, [onBall, onCommentaryUpdate, onChat, onInningsSummary]);

  useEffect(() => {
    if (!matchId) {
      setStatus("disconnected");
      return;
    }

    seenSeqsRef.current.clear();
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      setStatus("connecting");

      const url = `${WS_BASE}?matchId=${encodeURIComponent(matchId)}&since=${lastSeqRef.current}`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        if (disposed) return;
        attempt = 0;
        setStatus("connected");
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const payload = JSON.parse(event.data);
          switch (payload.type) {
            case "ball": {
              const ball = (payload.ball ?? payload) as Ball;
              if (typeof ball.seq !== "number") return;
              if (seenSeqsRef.current.has(ball.seq)) return;
              seenSeqsRef.current.add(ball.seq);
              if (ball.seq > lastSeqRef.current) {
                lastSeqRef.current = ball.seq;
              }
              callbacksRef.current.onBall(ball);

              if (
                ball.is_wicket &&
                notifRef.current &&
                typeof Notification !== "undefined" &&
                Notification.permission === "granted"
              ) {
                new Notification("WICKET! Krikbuzz Live", {
                  body: `${ball.batter} out (${ball.over}.${ball.ball_in_over}) — bowled by ${ball.bowler}`,
                });
              }
              break;
            }
            case "commentary_update": {
              const seq = Number(payload.seq);
              const commentary = String(payload.commentary ?? "");
              if (!Number.isNaN(seq) && commentary) {
                callbacksRef.current.onCommentaryUpdate(seq, commentary);
              }
              break;
            }
            case "chat": {
              const msg = (payload.message ?? payload) as ChatMessage;
              if (msg && msg.id) {
                callbacksRef.current.onChat(msg);
              }
              break;
            }
            case "innings_summary": {
              const summary = (payload.summary_data ?? payload) as InningsSummary;
              if (summary && summary.summary) {
                callbacksRef.current.onInningsSummary(summary);
              }
              break;
            }
          }
        } catch {
          // Ignore malformed WS frames
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setStatus("disconnected");
        const delay = Math.min(1000 * Math.pow(2, attempt), 15000);
        attempt += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      ws?.close();
    };
  }, [matchId]);

  return { status };
}
