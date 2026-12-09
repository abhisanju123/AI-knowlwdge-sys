import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'dotenv';
import pg from 'pg';
import type { TestProject } from 'vitest/node';
import { runMigrations } from '../../src/db/migrator.js';

/**
 * Runs once before the integration tests:
 *   1. works out the dedicated test database URL (never the development database),
 *   2. creates that database if needed,
 *   3. applies every migration to it.
 */

function readBaseUrl(): string {
  const fromEnv = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (fromEnv) return fromEnv;

  const envFile = path.resolve(import.meta.dirname, '../../.env');
  if (existsSync(envFile)) {
    const parsed = parse(readFileSync(envFile));
    if (parsed.DATABASE_URL) return parsed.DATABASE_URL;
  }
  throw new Error(
    'No database configured. Set DATABASE_URL in backend/.env (or TEST_DATABASE_URL) and run `npm run db:up`.',
  );
}

function resolveTestDatabase(): { url: string; name: string; adminUrl: string } {
  const explicit = process.env.TEST_DATABASE_URL !== undefined;
  const url = new URL(readBaseUrl());

  let name = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!explicit && !name.endsWith('_test')) {
    name = `${name}_test`;
    url.pathname = `/${name}`;
  }

  // Safety net: integration tests TRUNCATE tables, so refuse anything not clearly a test DB.
  if (!/^[a-z0-9_]+_test$/.test(name)) {
    throw new Error(
      `Refusing to run integration tests against database "${name}": its name must end with "_test".`,
    );
  }

  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  return { url: url.toString(), name, adminUrl: adminUrl.toString() };
}

async function ensureDatabase(adminUrl: string, name: string): Promise<void> {
  const admin = new pg.Client({ connectionString: adminUrl });
  try {
    await admin.connect();
  } catch (err) {
    throw new Error(
      `Cannot connect to PostgreSQL for integration tests (${(err as Error).message}). ` +
        'Start it with `npm run db:up`.',
      { cause: err },
    );
  }

  try {
    const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (exists.rowCount === 0) {
      // `name` is validated against /^[a-z0-9_]+_test$/ above, so quoting it is safe.
      await admin.query(`CREATE DATABASE "${name}"`);
    }
  } finally {
    await admin.end();
  }
}

export default async function setup(project: TestProject): Promise<void> {
  const { url, name, adminUrl } = resolveTestDatabase();
  await ensureDatabase(adminUrl, name);

  const pool = new pg.Pool({ connectionString: url });
  try {
    await runMigrations(pool);
  } finally {
    await pool.end();
  }

  project.provide('testDatabaseUrl', url);
}
