import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EmbeddingError } from '../../src/ai/embeddings/embedder.js';
import { getDefaultEmbedder } from '../../src/ai/embeddings/ollamaEmbedder.js';
import { createApp } from '../../src/app.js';
import { getPool } from '../../src/db/pool.js';
import type { Principal } from '../../src/modules/auth/auth.types.js';
import { createDocument } from '../../src/modules/ingestion/ingestion.service.js';
import { createFixtures, resetDatabase, type Fixtures } from './fixtures.js';

// Never call a real Ollama from API tests: the application's embedder becomes a fake.
vi.mock('../../src/ai/embeddings/ollamaEmbedder.js', async () => {
  const { createFakeEmbedder } = await import('../helpers/fakeEmbedder.js');
  const embedder = createFakeEmbedder();
  return { getDefaultEmbedder: () => embedder, createOllamaEmbedder: () => embedder };
});

const app = createApp();
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });
const query = (text: string, params?: unknown[]) => getPool().query(text, params);
const search = (key: string, body: unknown) =>
  request(app)
    .post('/api/v1/search')
    .set(bearer(key))
    .send(body as object);

const HANDBOOK = Buffer.from(
  '# Employee Handbook\n\nEffective Date: 1 March 2026\n\n## Annual Leave\n\nFull-time employees receive 25 days of paid annual leave per year.',
);
const PAYROLL = Buffer.from(
  '# Payroll Procedures\n\nEffective Date: 1 March 2026\n\n## Overtime\n\nApproved overtime is paid at 1.5 times the hourly rate on Sundays.',
);

let fx: Fixtures;

async function ingest(file: Buffer, visibility: 'company' | 'restricted'): Promise<void> {
  const hr: Principal = {
    apiKeyId: 'test',
    userId: fx.users.hrUser.id,
    role: 'admin',
    teamId: fx.teams.hr.id,
    teamSlug: 'hr',
  };
  await createDocument(
    {
      principal: hr,
      file: { buffer: file, originalName: 'doc.md' },
      category: 'policy',
      visibility,
      sharedWith: [],
    },
    { audit: { userId: hr.userId, teamId: hr.teamId }, embedder: getDefaultEmbedder() },
  );
}

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetDatabase();
  fx = await createFixtures();
  await query('DELETE FROM documents');
  await ingest(HANDBOOK, 'company');
  await ingest(PAYROLL, 'restricted');
  await query('TRUNCATE audit_logs RESTART IDENTITY');
});

describe('POST /api/v1/search', () => {
  it('requires authentication', async () => {
    const res = await request(app).post('/api/v1/search').send({ query: 'annual leave' });
    expect(res.status).toBe(401);
    const bad = await request(app)
      .post('/api/v1/search')
      .set(bearer('ska_not-a-real-key'))
      .send({ query: 'annual leave' });
    expect(bad.status).toBe(401);
  });

  it('returns sections with citation metadata for an authorized question', async () => {
    const res = await search(fx.keys.hr, { query: 'annual leave days employees receive per year' });

    expect(res.status).toBe(200);
    expect(res.body.results[0]).toMatchObject({
      content: expect.stringContaining('25 days'),
      citation: {
        documentName: 'Employee Handbook',
        sectionTitle: 'Annual Leave',
        sectionPath: 'Annual Leave',
        version: 1,
        effectiveDate: '2026-03-01',
      },
    });
    expect(res.body.meta).toMatchObject({ mode: 'hybrid', returned: res.body.results.length });
  });

  it('returns an empty list for restricted content, indistinguishable from "no answer"', async () => {
    const restricted = await search(fx.keys.engineering, {
      query: 'approved overtime paid hourly rate on Sundays',
    });
    const nothing = await search(fx.keys.engineering, { query: 'zebra quantum helicopter' });

    expect(restricted.status).toBe(200);
    expect(restricted.body.results).toEqual([]);
    expect({ ...restricted.body, query: '' }).toEqual({ ...nothing.body, query: '' });
    expect(JSON.stringify({ ...restricted.body, query: '' })).not.toMatch(/payroll|overtime/i);

    // The owner team sees it, proving the data was there to be found.
    const owner = await search(fx.keys.hr, {
      query: 'approved overtime paid hourly rate on Sundays',
    });
    expect(owner.body.results[0].citation.documentName).toBe('Payroll Procedures');
  });

  it('validates the request body', async () => {
    for (const body of [
      {},
      { query: '' },
      { query: '   ' },
      { query: 'x'.repeat(1001) },
      { query: 'ok', limit: 0 },
      { query: 'ok', limit: 51 },
      { query: 'ok', limit: 'many' },
      { query: 'ok', teamId: 'someone-elses-team' }, // the team always comes from the API key
    ]) {
      const res = await search(fx.keys.hr, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('answers 503 (not an empty result) when embedding is unavailable', async () => {
    vi.spyOn(getDefaultEmbedder(), 'embedQuery').mockRejectedValueOnce(
      new EmbeddingError('ollama is down at http://localhost:11434'),
    );

    const res = await search(fx.keys.hr, { query: 'annual leave' });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toMatch(/ollama|localhost/i);
  });

  it('audits the search with the caller identity', async () => {
    await search(fx.keys.hr, { query: 'annual leave' });
    const { rows } = await query(
      `SELECT action, outcome, team_id, user_id FROM audit_logs WHERE action = 'search.performed'`,
    );
    expect(rows).toEqual([
      {
        action: 'search.performed',
        outcome: 'success',
        team_id: fx.teams.hr.id,
        user_id: fx.users.hrUser.id,
      },
    ]);
  });
});
