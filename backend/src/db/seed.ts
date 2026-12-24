import bcrypt from 'bcryptjs';
import { pool } from './pool.js';

export async function seedDb(): Promise<void> {
  await pool.query(
    `INSERT INTO matches (id, title, team_a, team_b, status, current_innings, total_overs)
     VALUES ($1, $2, $3, $4, 'live', 1, $5)
     ON CONFLICT (id) DO NOTHING`,
    ['demo', 'IND vs AUS - Live T20', 'IND', 'AUS', 20]
  );

  const adminHash = await bcrypt.hash('admin123', 10);
  const fanHash = await bcrypt.hash('fan123', 10);

  await pool.query(
    `INSERT INTO users (id, email, password_hash, name, role)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (email) DO NOTHING`,
    ['user-admin', 'admin@krikbuzz.live', adminHash, 'Match Admin', 'admin']
  );

  await pool.query(
    `INSERT INTO users (id, email, password_hash, name, role)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (email) DO NOTHING`,
    ['user-fan', 'fan@krikbuzz.live', fanHash, 'Cricket Fan', 'fan']
  );
}
