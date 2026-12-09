import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDefaultChatModel } from '../../src/ai/llm/ollamaChatModel.js';
import { getDefaultEmbedder } from '../../src/ai/embeddings/ollamaEmbedder.js';
import { createApp } from '../../src/app.js';
import { getPool } from '../../src/db/pool.js';
import type { Principal } from '../../src/modules/auth/auth.types.js';
import { createDocument } from '../../src/modules/ingestion/ingestion.service.js';
import { ChatError } from '../../src/ai/llm/chatModel.js';
import { createFixtures, resetDatabase, type Fixtures } from './fixtures.js';

// Never call a real Ollama from API tests: the embedder and the chat model become fakes.
vi.mock('../../src/ai/embeddings/ollamaEmbedder.js', async () => {
  const { createFakeEmbedder } = await import('../helpers/fakeEmbedder.js');
  const embedder = createFakeEmbedder();
  return { getDefaultEmbedder: () => embedder, createOllamaEmbedder: () => embedder };
});
vi.mock('../../src/ai/llm/ollamaChatModel.js', async () => {
  const { createExtractiveChat } = await import('../helpers/fakeChatModel.js');
  const chat = createExtractiveChat();
  return { getDefaultChatModel: () => chat, createOllamaChatModel: () => chat };
});

const app = createApp();
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });
const query = (text: string, params?: unknown[]) => getPool().query(text, params);
const ask = (key: string, body: unknown) =>
  request(app)
    .post('/api/v1/ask')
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

describe('POST /api/v1/ask', () => {
  it('requires authentication', async () => {
    const res = await request(app).post('/api/v1/ask').send({ question: 'annual leave days' });
    expect(res.status).toBe(401);
    const bad = await request(app)
      .post('/api/v1/ask')
      .set(bearer('ska_not-a-real-key'))
      .send({ question: 'annual leave days' });
    expect(bad.status).toBe(401);
  });

  it('answers with citations: document name and section for every factual answer', async () => {
    const res = await ask(fx.keys.hr, { question: 'annual leave days employees receive per year' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      answered: true,
      answer: expect.stringContaining('25 days'),
      citations: [
        {
          documentName: 'Employee Handbook',
          sectionTitle: 'Annual Leave',
          sectionPath: 'Annual Leave',
          version: 1,
          effectiveDate: '2026-03-01',
          quote: expect.stringContaining('25 days'),
        },
      ],
      meta: { searches: 1, rewrites: 0 },
    });
  });

  it('does not expose internals: no refusal reason, trace or query text', async () => {
    const res = await ask(fx.keys.hr, { question: 'zebra quantum helicopter' });

    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(['answer', 'answered', 'citations', 'meta']);
    expect(Object.keys(res.body.meta).sort()).toEqual(['rewrites', 'searches']);
  });

  it('answers exactly "I don\'t know" with no citations when the documents have no answer', async () => {
    const res = await ask(fx.keys.hr, { question: 'zebra quantum helicopter' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ answered: false, answer: "I don't know", citations: [] });
  });

  it('answers "I don\'t know" for another team\'s restricted document, identical to a missing one', async () => {
    const restricted = await ask(fx.keys.engineering, {
      question: 'approved overtime paid hourly rate on Sundays',
    });
    const missing = await ask(fx.keys.engineering, { question: 'zebra quantum helicopter' });

    expect(restricted.status).toBe(200);
    expect(restricted.body).toEqual(missing.body);
    expect(JSON.stringify(restricted.body)).not.toMatch(/payroll|overtime|hourly/i);

    const owner = await ask(fx.keys.hr, {
      question: 'approved overtime paid hourly rate on Sundays',
    });
    expect(owner.body.citations[0].documentName).toBe('Payroll Procedures');
  });

  it('validates the request body and takes the team only from the API key', async () => {
    for (const body of [
      {},
      { question: '' },
      { question: '   ' },
      { question: 'x'.repeat(1001) },
      { question: 42 },
      { question: 'ok', teamId: fx.teams.hr.id },
      { question: 'ok', team: 'hr' },
    ]) {
      const res = await ask(fx.keys.engineering, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('answers 503, not "I don\'t know", when the language model is down', async () => {
    vi.spyOn(getDefaultChatModel(), 'complete').mockRejectedValue(
      new ChatError('ollama chat is down at http://localhost:11434'),
    );

    const res = await ask(fx.keys.hr, { question: 'annual leave days employees receive per year' });

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toMatch(/ollama|localhost/i);
    expect(res.body).not.toHaveProperty('answer');
  });

  it('refuses an answer whose facts the documents do not support', async () => {
    vi.spyOn(getDefaultChatModel(), 'complete').mockResolvedValue(
      JSON.stringify({
        answerable: true,
        answer: 'Employees receive 99 days of paid annual leave [1].',
        citations: [{ source: 1, quote: 'receive 25 days of paid annual leave' }],
      }),
    );

    const res = await ask(fx.keys.hr, { question: 'annual leave days employees receive per year' });

    expect(res.body).toMatchObject({ answered: false, answer: "I don't know", citations: [] });
  });

  it('records the question in the audit log as a hash, with the caller identity', async () => {
    await ask(fx.keys.hr, { question: 'annual leave days employees receive, password hunter2' });

    const { rows } = await query(
      `SELECT outcome, team_id, user_id, metadata FROM audit_logs WHERE action = 'agent.question'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      outcome: 'success',
      team_id: fx.teams.hr.id,
      user_id: fx.users.hrUser.id,
    });
    expect(JSON.stringify(rows[0])).not.toMatch(/hunter2|password/i);
  });
});
