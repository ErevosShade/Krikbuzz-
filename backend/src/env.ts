import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config();
if (!process.env.DATABASE_URL) {
  dotenv.config({ path: path.resolve(process.cwd(), '..', '.env') });
}
