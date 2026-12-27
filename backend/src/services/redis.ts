import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';

type MatchEventHandler = (matchId: string, event: any) => void;

const localEmitter = new EventEmitter();
localEmitter.setMaxListeners(100);

let pubClient: Redis | null = null;
let subClient: Redis | null = null;
let redisAvailable = false;

const CHANNEL_PREFIX = 'match:';

function initRedis(): void {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) {
    return;
  }

  try {
    pubClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 1,
      retryStrategy: (times) => (times > 3 ? null : Math.min(times * 200, 1000)),
      lazyConnect: true,
    });

    subClient = new Redis(redisUrl, {
      maxRetriesPerRequest: 1,
      retryStrategy: (times) => (times > 3 ? null : Math.min(times * 200, 1000)),
      lazyConnect: true,
    });

    pubClient.on('error', () => {
      redisAvailable = false;
    });

    subClient.on('error', () => {
      redisAvailable = false;
    });

    subClient.on('ready', () => {
      redisAvailable = true;
      subClient?.psubscribe(`${CHANNEL_PREFIX}*`).catch(() => {
        redisAvailable = false;
      });
    });

    subClient.on('pmessage', (_pattern, channel, message) => {
      const matchId = channel.slice(CHANNEL_PREFIX.length);
      try {
        const event = JSON.parse(message);
        localEmitter.emit('match_event', matchId, event);
      } catch {
        // Ignore malformed JSON
      }
    });

    Promise.all([pubClient.connect(), subClient.connect()]).catch(() => {
      redisAvailable = false;
    });
  } catch {
    redisAvailable = false;
  }
}

initRedis();

export async function publishMatchEvent(matchId: string, event: unknown): Promise<void> {
  if (redisAvailable && pubClient) {
    try {
      await pubClient.publish(`${CHANNEL_PREFIX}${matchId}`, JSON.stringify(event));
      return;
    } catch {
      redisAvailable = false;
    }
  }
  localEmitter.emit('match_event', matchId, event);
}

export function subscribeMatchEvents(handler: MatchEventHandler): () => void {
  localEmitter.on('match_event', handler);
  return () => {
    localEmitter.off('match_event', handler);
  };
}

export async function tryAcquireLock(key: string, ttlMs: number): Promise<boolean> {
  if (redisAvailable && pubClient) {
    try {
      const result = await pubClient.set(key, '1', 'PX', ttlMs, 'NX');
      return result === 'OK';
    } catch {
      return true;
    }
  }
  return true;
}

export function isRedisConnected(): boolean {
  return redisAvailable;
}

const BALLS_CACHE_PREFIX = 'krikbuzz:balls:';

export async function cacheBallInRedis(matchId: string, ball: any): Promise<void> {
  if (!redisAvailable || !pubClient) return;
  try {
    const seq = Number(ball.seq);
    const key = `${BALLS_CACHE_PREFIX}${matchId}`;
    await pubClient.zremrangebyscore(key, seq, seq);
    await pubClient.zadd(key, seq, JSON.stringify({ ...ball, seq }));
  } catch {
    // Cache write is best-effort
  }
}

export async function cacheBallsBatchInRedis(matchId: string, balls: any[]): Promise<void> {
  if (!redisAvailable || !pubClient || balls.length === 0) return;
  try {
    const key = `${BALLS_CACHE_PREFIX}${matchId}`;
    const pipeline = pubClient.pipeline();
    for (const b of balls) {
      const seq = Number(b.seq);
      pipeline.zremrangebyscore(key, seq, seq);
      pipeline.zadd(key, seq, JSON.stringify({ ...b, seq }));
    }
    await pipeline.exec();
  } catch {
    // Cache warm is best-effort
  }
}

export async function getCachedBallsSince(matchId: string, since: number): Promise<any[] | null> {
  if (!redisAvailable || !pubClient) return null;
  try {
    const key = `${BALLS_CACHE_PREFIX}${matchId}`;
    const earliest = await pubClient.zrange(key, 0, 0);
    if (earliest.length === 0) return null;

    const firstBall = JSON.parse(earliest[0]);
    if (Number(firstBall.seq) > since + 1) {
      return null;
    }

    const raw = await pubClient.zrangebyscore(key, `(${since}`, '+inf');
    return raw.map((item) => JSON.parse(item));
  } catch {
    return null;
  }
}

export async function updateCachedBallCommentary(
  matchId: string,
  seq: number,
  commentary: string
): Promise<void> {
  if (!redisAvailable || !pubClient) return;
  try {
    const key = `${BALLS_CACHE_PREFIX}${matchId}`;
    const existing = await pubClient.zrangebyscore(key, seq, seq);
    if (existing.length === 0) return;
    const updated = { ...JSON.parse(existing[0]), commentary };
    await pubClient.zremrangebyscore(key, seq, seq);
    await pubClient.zadd(key, seq, JSON.stringify(updated));
  } catch {
    // Best-effort
  }
}

export async function clearMatchBallCache(matchId: string): Promise<void> {
  if (!redisAvailable || !pubClient) return;
  try {
    await pubClient.del(`${BALLS_CACHE_PREFIX}${matchId}`);
  } catch {
    // Best-effort
  }
}

export async function getMaxCachedBallSeq(matchId: string): Promise<number | null> {
  if (!redisAvailable || !pubClient) return null;
  try {
    const key = `${BALLS_CACHE_PREFIX}${matchId}`;
    const latest = await pubClient.zrange(key, -1, -1, 'WITHSCORES');
    if (latest.length < 2) return null;
    return Number(latest[1]);
  } catch {
    return null;
  }
}
