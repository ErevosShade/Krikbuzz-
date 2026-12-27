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
