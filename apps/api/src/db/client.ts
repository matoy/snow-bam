import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';
import { getEnv } from '../config.js';

const { Pool } = pg;

export type AppDb = NodePgDatabase<typeof schema>;

let pool: pg.Pool | null = null;
let dbInstance: AppDb | null = null;

export function getPool(): pg.Pool {
  if (!pool) {
    const env = getEnv();
    pool = new Pool({
      connectionString: env.DATABASE_URL,
      max: env.DB_POOL_MAX,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
    });
    // Without a listener, a dropped idle connection (e.g. database restart) would crash the process
    pool.on('error', (err) => console.warn('Idle PostgreSQL connection lost:', err.message));
  }
  return pool;
}

export function getDb(): AppDb {
  if (!dbInstance) {
    dbInstance = drizzle(getPool(), { schema });
  }
  return dbInstance;
}

export async function closeDb(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
    dbInstance = null;
  }
}

export async function checkDbHealth(): Promise<boolean> {
  try {
    const res = await getPool().query('SELECT 1 AS ok');
    return res.rows.length === 1;
  } catch {
    return false;
  }
}
