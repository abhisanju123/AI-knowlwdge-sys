import { logger } from '../shared/logger.js';
import type { DatabaseCheck } from '../modules/health/health.types.js';
import { getPool } from './pool.js';

/** Verifies PostgreSQL is reachable and that the pgvector extension is installed. */
export async function checkDatabase(): Promise<DatabaseCheck> {
  const startedAt = performance.now();
  try {
    const pool = getPool();
    await pool.query('SELECT 1');
    const latencyMs = Math.round(performance.now() - startedAt);

    const extension = await pool.query(`SELECT 1 FROM pg_extension WHERE extname = 'vector'`);
    return { status: 'up', latencyMs, pgvectorInstalled: extension.rowCount === 1 };
  } catch (err) {
    // Details stay in the server log; the API only reports "down".
    logger.warn({ err }, 'Database health check failed');
    return { status: 'down', latencyMs: null, pgvectorInstalled: null };
  }
}
