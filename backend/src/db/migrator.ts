import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Pool } from 'pg';

/** SQL migrations live in backend/migrations (same relative path from src/ and dist/). */
export const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../../migrations');

// Arbitrary constant: serialises concurrent migrators (e.g. two containers starting together).
const ADVISORY_LOCK_KEY = 727_001;

const MIGRATION_FILE_PATTERN = /^\d{4}_[a-z0-9_]+\.sql$/;

export interface MigrationResult {
  applied: string[];
  alreadyApplied: string[];
}

function checksum(sql: string): string {
  // Normalise line endings so Windows/Linux checkouts produce the same checksum.
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

/**
 * Applies pending SQL migrations in filename order.
 * - Each file runs in its own transaction and is recorded in schema_migrations.
 * - A migration that was edited after being applied is rejected (history must stay immutable).
 */
export async function runMigrations(
  pool: Pool,
  directory: string = MIGRATIONS_DIR,
): Promise<MigrationResult> {
  const files = (await readdir(directory)).filter((name) => MIGRATION_FILE_PATTERN.test(name));
  files.sort();

  const client = await pool.connect();
  const result: MigrationResult = { applied: [], alreadyApplied: [] };

  try {
    await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name       text PRIMARY KEY,
        checksum   text        NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    const existing = await client.query<{ name: string; checksum: string }>(
      'SELECT name, checksum FROM schema_migrations',
    );
    const recorded = new Map(existing.rows.map((row) => [row.name, row.checksum]));

    for (const name of files) {
      const sql = await readFile(path.join(directory, name), 'utf8');
      const hash = checksum(sql);
      const previous = recorded.get(name);

      if (previous !== undefined) {
        if (previous !== hash) {
          throw new Error(`Migration ${name} was modified after it was applied`);
        }
        result.alreadyApplied.push(name);
        continue;
      }

      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [
          name,
          hash,
        ]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${name} failed: ${(err as Error).message}`, { cause: err });
      }
      result.applied.push(name);
    }

    return result;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}
