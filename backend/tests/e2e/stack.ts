import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/**
 * Starts the application stack that the browser tests (frontend/e2e) run against:
 *
 *   - a dedicated *_e2e database (created if needed, emptied and rebuilt on every start);
 *   - the dataset in data/company-docs ingested through the real pipeline;
 *   - one API key per role, held in memory and printed once on stdout as "E2E_READY {json}" for
 *     the test runner that started this process. Nothing is written to disk;
 *   - the real backend app, listening on E2E_BACKEND_PORT (default 4311), with a random
 *     API-key pepper that exists only for this process.
 *
 * E2E_MODE=fake (default): the models behind Ollama are replaced by a deterministic stand-in, so
 *   the tests need no Ollama and give the same answers every run.
 * E2E_MODE=real: the Ollama from OLLAMA_BASE_URL is used (for README screenshots and demos).
 *
 * It never touches the development database: it refuses any database whose name does not end
 * in "_e2e".
 */

const mode = process.env.E2E_MODE === 'real' ? 'real' : 'fake';
const backendPort = Number(process.env.E2E_BACKEND_PORT ?? 4311);
const ollamaPort = Number(process.env.E2E_FAKE_OLLAMA_PORT ?? 4310);
const frontendOrigin = process.env.E2E_FRONTEND_ORIGIN ?? 'http://localhost:5174';
const DOCS_DIR = fileURLToPath(new URL('../../../data/company-docs/', import.meta.url));

function resolveDatabase(): { url: string; name: string; adminUrl: string } {
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error('DATABASE_URL is not set (backend/.env)');
  const url = new URL(base);
  let name = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!name.endsWith('_e2e')) {
    name = `${name}_e2e`;
    url.pathname = `/${name}`;
  }
  if (!/^[a-z0-9_]+_e2e$/.test(name)) {
    throw new Error(`Refusing to use database "${name}": its name must match [a-z0-9_]+_e2e`);
  }
  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  return { url: url.toString(), name, adminUrl: adminUrl.toString() };
}

async function ensureDatabase(adminUrl: string, name: string): Promise<void> {
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    // `name` was validated against /^[a-z0-9_]+_e2e$/, so quoting it is safe.
    if (exists.rowCount === 0) await admin.query(`CREATE DATABASE "${name}"`);
  } finally {
    await admin.end();
  }
}

const database = resolveDatabase();
await ensureDatabase(database.adminUrl, database.name);

// Configure the app BEFORE importing it: its environment is read once, at import time.
Object.assign(process.env, {
  NODE_ENV: 'development',
  PORT: String(backendPort),
  LOG_LEVEL: 'warn',
  DATABASE_URL: database.url,
  CORS_ORIGINS: frontendOrigin,
  API_KEY_PEPPER: randomBytes(48).toString('base64url'),
  // Browser tests ask and upload more than the production limits are meant for.
  RATE_LIMIT_ASK_MAX: '200',
  RATE_LIMIT_UPLOAD_MAX: '100',
  RATE_LIMIT_KEY_MAX: '2000',
  RATE_LIMIT_IP_MAX: '5000',
});

let fakeOllama: Server | undefined;
if (mode === 'fake') {
  const { startFakeOllama } = await import('./fakeOllama.js');
  process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${ollamaPort}`;
  fakeOllama = await startFakeOllama(ollamaPort, [
    process.env.OLLAMA_CHAT_MODEL ?? 'llama3.2',
    process.env.OLLAMA_EMBEDDING_MODEL ?? 'nomic-embed-text',
  ]);
}

const { createApp } = await import('../../src/app.js');
const { closePool, getPool } = await import('../../src/db/pool.js');
const { runMigrations } = await import('../../src/db/migrator.js');
const { seedStructure } = await import('../../src/db/seed.js');
const { issueApiKey } = await import('../../src/modules/auth/apiKey.service.js');
const { ingestManifest } = await import('../../src/modules/ingestion/manifestIngest.js');
const { createOllamaEmbedder } = await import('../../src/ai/embeddings/ollamaEmbedder.js');

const pool = getPool();
await runMigrations(pool);
await pool.query(`
  TRUNCATE audit_logs, chunk_embeddings, document_chunks, document_sections,
           document_teams, documents, document_versions, api_keys, user_teams, users, teams
  RESTART IDENTITY CASCADE
`);
await seedStructure();

const outcomes = await ingestManifest({ dir: DOCS_DIR, embedder: createOllamaEmbedder() });
const failed = outcomes.filter((outcome) => outcome.outcome === 'failed');
if (failed.length > 0) throw new Error(`Ingestion failed for ${failed.length} document(s)`);

const ROLES = {
  hrMember: { teamSlug: 'hr', userEmail: 'hr.user@secure-knowledge.example' },
  hrAdmin: { teamSlug: 'hr', userEmail: 'hr.admin@secure-knowledge.example' },
  financeMember: { teamSlug: 'finance', userEmail: 'finance.user@secure-knowledge.example' },
  financeAdmin: { teamSlug: 'finance', userEmail: 'finance.admin@secure-knowledge.example' },
  generalMember: { teamSlug: 'general', userEmail: 'general.user@secure-knowledge.example' },
} as const;

const keys: Record<string, string> = {};
for (const [role, who] of Object.entries(ROLES)) {
  keys[role] = (await issueApiKey({ ...who, name: 'e2e' })).key;
}

const server = createApp().listen(backendPort, '127.0.0.1');
await new Promise<void>((resolve, reject) => {
  server.once('listening', resolve);
  server.once('error', reject);
});

// The one line the test runner waits for. The keys live only in this process and in that runner.
process.stdout.write(`E2E_READY ${JSON.stringify({ mode, port: backendPort, keys })}\n`);

async function stop(): Promise<void> {
  server.close();
  fakeOllama?.close();
  await closePool();
  process.exit(0);
}
process.on('SIGTERM', () => void stop());
process.on('SIGINT', () => void stop());
