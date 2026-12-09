import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDefaultChatModel } from '../../src/ai/llm/ollamaChatModel.js';
import { getDefaultEmbedder } from '../../src/ai/embeddings/ollamaEmbedder.js';
import { ChatError } from '../../src/ai/llm/chatModel.js';
import { createApp } from '../../src/app.js';
import { getPool } from '../../src/db/pool.js';
import { issueApiKey } from '../../src/modules/auth/apiKey.service.js';
import type { Principal } from '../../src/modules/auth/auth.types.js';
import { WITHHELD_ANSWER } from '../../src/modules/conversations/conversations.service.js';
import {
  conversationDetailResponseSchema,
  conversationListResponseSchema,
  conversationResponseSchema,
  sendMessageResponseSchema,
} from '../../src/modules/conversations/conversations.schema.js';
import { createDocument } from '../../src/modules/ingestion/ingestion.service.js';
import { addToTeam, createFixtures, resetDatabase, type Fixtures } from './fixtures.js';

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

const HANDBOOK = Buffer.from(
  '# Employee Handbook\n\nEffective Date: 1 March 2026\n\n## Annual Leave\n\nFull-time employees receive 25 days of paid annual leave per year.',
);
const PAYROLL = Buffer.from(
  '# Payroll Procedures\n\nEffective Date: 1 March 2026\n\n## Overtime\n\nApproved overtime is paid at 1.5 times the hourly rate on Sundays.',
);
const LEAVE_QUESTION = 'annual leave days employees receive per year';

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

const create = (key: string) => request(app).post('/api/v1/conversations').set(bearer(key));
const send = (key: string, id: string, body: unknown) =>
  request(app)
    .post(`/api/v1/conversations/${id}/messages`)
    .set(bearer(key))
    .send(body as object);
const open = (key: string, id: string) =>
  request(app).get(`/api/v1/conversations/${id}`).set(bearer(key));

async function newConversation(key: string): Promise<string> {
  const res = await create(key);
  expect(res.status).toBe(201);
  return res.body.conversation.id as string;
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

describe('conversations API', () => {
  it('requires an API key on every route', async () => {
    const id = randomUUID();
    for (const call of [
      request(app).get('/api/v1/conversations'),
      request(app).post('/api/v1/conversations'),
      request(app).get(`/api/v1/conversations/${id}`),
      request(app).delete(`/api/v1/conversations/${id}`),
      request(app).post(`/api/v1/conversations/${id}/messages`).send({ question: 'hi' }),
    ]) {
      expect((await call).status).toBe(401);
    }
  });

  it('starts, lists and opens a conversation, matching the documented response shapes', async () => {
    const created = await create(fx.keys.hr);
    expect(conversationResponseSchema.parse(created.body).conversation.title).toBe(
      'New conversation',
    );

    const list = await request(app).get('/api/v1/conversations').set(bearer(fx.keys.hr));
    expect(conversationListResponseSchema.parse(list.body).conversations).toHaveLength(1);

    const detail = await open(fx.keys.hr, created.body.conversation.id);
    expect(conversationDetailResponseSchema.parse(detail.body).messages).toEqual([]);
  });

  it('answers with citations, stores both messages in order and names the conversation', async () => {
    const id = await newConversation(fx.keys.hr);

    const sent = await send(fx.keys.hr, id, { question: LEAVE_QUESTION });
    expect(sent.status).toBe(201);
    const body = sendMessageResponseSchema.parse(sent.body);
    expect(body.conversation.title).toBe(LEAVE_QUESTION);
    expect(body.userMessage).toMatchObject({ role: 'user', content: LEAVE_QUESTION });
    expect(body.assistantMessage).toMatchObject({
      role: 'assistant',
      answered: true,
      withheld: false,
      citations: [expect.objectContaining({ documentName: 'Employee Handbook' })],
    });
    expect(body.assistantMessage.content).toContain('25 days');

    const detail = conversationDetailResponseSchema.parse((await open(fx.keys.hr, id)).body);
    expect(detail.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(detail.messages[1]).toEqual(body.assistantMessage);
  });

  it('stores "I don\'t know" with no citations', async () => {
    const id = await newConversation(fx.keys.hr);

    const sent = await send(fx.keys.hr, id, { question: 'zebra quantum helicopter' });

    expect(sent.body.assistantMessage).toMatchObject({
      answered: false,
      content: "I don't know",
      citations: [],
    });
  });

  it('keeps a conversation private to its owner: others get the same 404 as for a missing id', async () => {
    const id = await newConversation(fx.keys.hr);
    await send(fx.keys.hr, id, { question: LEAVE_QUESTION });

    const missing = randomUUID();
    for (const key of [fx.keys.hrAdmin /* same team, other user */, fx.keys.finance]) {
      const foreign = await open(key, id);
      const absent = await open(key, missing);
      expect(foreign.status).toBe(404);
      expect(foreign.body.error.message).toBe(absent.body.error.message);

      expect((await send(key, id, { question: LEAVE_QUESTION })).status).toBe(404);
      expect(
        (await request(app).delete(`/api/v1/conversations/${id}`).set(bearer(key))).status,
      ).toBe(404);
      const list = await request(app).get('/api/v1/conversations').set(bearer(key));
      expect(list.body.conversations).toEqual([]);
    }
    // Still there for the owner after those attempts.
    expect((await open(fx.keys.hr, id)).status).toBe(200);
  });

  it('scopes a conversation to the team of the key: the same user as another team sees nothing', async () => {
    // hrUser also belongs to Finance and holds a Finance key.
    await addToTeam(fx.users.hrUser.id, fx.teams.finance.id);
    const financeKey = (
      await issueApiKey({
        teamSlug: 'finance',
        userEmail: fx.users.hrUser.email,
        name: 'finance-key',
      })
    ).key;

    const id = await newConversation(fx.keys.hr);
    await send(fx.keys.hr, id, { question: LEAVE_QUESTION });

    expect((await open(financeKey, id)).status).toBe(404);
    const list = await request(app).get('/api/v1/conversations').set(bearer(financeKey));
    expect(list.body.conversations).toEqual([]);
  });

  it('deletes a conversation with its messages', async () => {
    const id = await newConversation(fx.keys.hr);
    await send(fx.keys.hr, id, { question: LEAVE_QUESTION });

    const res = await request(app).delete(`/api/v1/conversations/${id}`).set(bearer(fx.keys.hr));

    expect(res.status).toBe(204);
    expect((await open(fx.keys.hr, id)).status).toBe(404);
    const { rows } = await query('SELECT count(*)::int AS n FROM conversation_messages');
    expect(rows[0]).toEqual({ n: 0 });
  });

  it('validates ids and the question, and takes no team from the request', async () => {
    const id = await newConversation(fx.keys.hr);

    expect((await open(fx.keys.hr, 'not-a-uuid')).status).toBe(400);
    for (const body of [
      {},
      { question: '' },
      { question: 'x'.repeat(1001) },
      { question: LEAVE_QUESTION, teamId: fx.teams.hr.id },
    ]) {
      const res = await send(fx.keys.hr, id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const { rows } = await query('SELECT count(*)::int AS n FROM conversation_messages');
    expect(rows[0]).toEqual({ n: 0 });
  });

  it("never answers from another team's restricted documents, as with /ask", async () => {
    const id = await newConversation(fx.keys.engineering);

    const sent = await send(fx.keys.engineering, id, {
      question: 'approved overtime paid hourly rate on Sundays',
    });

    expect(sent.body.assistantMessage).toMatchObject({ answered: false, content: "I don't know" });
    // The caller's own question is echoed back; the answer side must carry nothing restricted.
    expect(JSON.stringify(sent.body.assistantMessage)).not.toMatch(/payroll|overtime|hourly/i);
  });

  it('withholds a stored answer once the team can no longer read a source', async () => {
    const id = await newConversation(fx.keys.hr);
    const sent = await send(fx.keys.hr, id, {
      question: 'approved overtime paid hourly rate on Sundays',
    });
    expect(sent.body.assistantMessage.citations[0].documentName).toBe('Payroll Procedures');
    const original = sent.body.assistantMessage.content as string;

    await query(`DELETE FROM documents WHERE slug LIKE '%payroll%'`);

    const detail = await open(fx.keys.hr, id);
    const [question, answer] = detail.body.messages;
    expect(question.content).toBe('approved overtime paid hourly rate on Sundays');
    expect(answer).toMatchObject({ withheld: true, content: WITHHELD_ANSWER, citations: [] });
    expect(JSON.stringify(detail.body)).not.toContain(original);
  });

  it('answers 503 and stores nothing when the language model is down', async () => {
    const id = await newConversation(fx.keys.hr);
    vi.spyOn(getDefaultChatModel(), 'complete').mockRejectedValue(
      new ChatError('ollama chat is down at http://localhost:11434'),
    );

    const res = await send(fx.keys.hr, id, { question: LEAVE_QUESTION });

    expect(res.status).toBe(503);
    expect(JSON.stringify(res.body)).not.toMatch(/ollama|localhost/i);
    const detail = await open(fx.keys.hr, id);
    expect(detail.body.messages).toEqual([]);
    expect(detail.body.conversation.title).toBe('New conversation');
  });

  it('refuses to grow a conversation past its message limit', async () => {
    const id = await newConversation(fx.keys.hr);
    await query(
      `INSERT INTO conversation_messages (conversation_id, role, content)
       SELECT $1, 'user', 'filler' FROM generate_series(1, 200)`,
      [id],
    );

    const res = await send(fx.keys.hr, id, { question: LEAVE_QUESTION });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONVERSATION_FULL');
  });

  it('audits each question as the agent does (hash only) and shares the /ask rate limit', async () => {
    const limited = createApp({ rateLimits: { askMax: 2 } });
    const post = (id: string) =>
      request(limited)
        .post(`/api/v1/conversations/${id}/messages`)
        .set(bearer(fx.keys.hr))
        .send({ question: LEAVE_QUESTION });
    const id = (await request(limited).post('/api/v1/conversations').set(bearer(fx.keys.hr))).body
      .conversation.id as string;

    expect((await post(id)).status).toBe(201);
    expect((await post(id)).status).toBe(201);
    expect((await post(id)).status).toBe(429);

    const { rows } = await query(
      `SELECT team_id, user_id, metadata FROM audit_logs WHERE action = 'agent.question'`,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ team_id: fx.teams.hr.id, user_id: fx.users.hrUser.id });
    expect(JSON.stringify(rows)).not.toContain('annual leave');
  });
});
