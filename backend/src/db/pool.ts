import pg from 'pg';

const { Pool } = pg;

function resolveSslConfig(): pg.PoolConfig['ssl'] {
  const url = process.env.DATABASE_URL || '';
  if (!url || url.includes('localhost') || url.includes('127.0.0.1') || url.includes('sslmode=disable')) {
    return undefined;
  }
  if (
    process.env.DATABASE_SSL === 'true' ||
    url.includes('sslmode=require') ||
    url.includes('supabase.') ||
    url.includes('neon.tech') ||
    url.includes('render.com')
  ) {
    return { rejectUnauthorized: false };
  }
  return undefined;
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: resolveSslConfig(),
});

export async function initDb(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'fan',
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      team_a TEXT NOT NULL,
      team_b TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'live',
      current_innings INT NOT NULL DEFAULT 1,
      total_overs INT NOT NULL DEFAULT 20,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS balls (
      id SERIAL PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      seq INT NOT NULL,
      innings INT NOT NULL,
      over_num INT NOT NULL,
      ball_num INT NOT NULL,
      is_legal BOOLEAN NOT NULL DEFAULT TRUE,
      batsman TEXT NOT NULL,
      bowler TEXT NOT NULL,
      runs_off_bat INT NOT NULL DEFAULT 0,
      extras INT NOT NULL DEFAULT 0,
      extra_type TEXT,
      is_wicket BOOLEAN NOT NULL DEFAULT FALSE,
      wicket_type TEXT,
      dismissed_player TEXT,
      commentary TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(match_id, seq)
    );

    CREATE TABLE IF NOT EXISTS predictions (
      id SERIAL PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      innings INT NOT NULL,
      over_num INT NOT NULL,
      bucket TEXT NOT NULL,
      points INT NOT NULL DEFAULT 0,
      scored BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(match_id, user_id, innings, over_num)
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id SERIAL PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_name TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id SERIAL PRIMARY KEY,
      match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
      innings INT NOT NULL,
      summary TEXT NOT NULL,
      highlights JSONB NOT NULL DEFAULT '[]',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(match_id, innings)
    );
  `);
}
