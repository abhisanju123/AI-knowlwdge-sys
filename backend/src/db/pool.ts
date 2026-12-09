import pg from 'pg';
import { env } from '../config/env.js';
import { logger } from '../shared/logger.js';

let pool: pg.Pool | undefined;

/** Lazily creates the shared connection pool (one per process). */
export function getPool(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: env.DATABASE_URL,
      max: env.DATABASE_POOL_MAX,
      connectionTimeoutMillis: env.DATABASE_CONNECT_TIMEOUT_MS,
    });

    // Idle clients can emit errors (e.g. DB restart); log instead of crashing the process.
    pool.on('error', (err) => {
      logger.error({ err }, 'Unexpected PostgreSQL pool error');
    });
  }
  return pool;
}

/** Closes the pool during graceful shutdown. */
export async function closePool(): Promise<void> {
  if (pool) {
    const current = pool;
    pool = undefined;
    await current.end();
  }
}
