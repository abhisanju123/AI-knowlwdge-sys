import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ZodObject } from 'zod';
import { ChatError } from '../../src/ai/llm/chatModel.js';
import { getDefaultChatModel } from '../../src/ai/llm/ollamaChatModel.js';
import { createApp } from '../../src/app.js';
import { getPool } from '../../src/db/pool.js';
import { askResponseSchema } from '../../src/modules/agent/agent.schema.js';
import {
  documentListResponseSchema,
  documentResponseSchema,
  sectionOutlineResponseSchema,
  sectionResponseSchema,
} from '../../src/modules/documents/documents.schema.js';
import { searchResponseSchema } from '../../src/modules/retrieval/retrieval.schema.js';
import { sourceListResponseSchema } from '../../src/modules/sources/sources.schema.js';
import { errorResponseSchema } from '../../src/shared/errors/errorResponse.schema.js';
import { createAdminKey, createFixtures, resetDatabase, type Fixtures } from './fixtures.js';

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
  '# Employee Handbook\n\nEffective Date: 1 March 2026\n\n## Annual Leave\n\nFull-time employees receive 25 days of paid annual leave per year.\n\n## Remote Work\n\nEmployees may work remotely two days per week.',
);
const HANDBOOK_V2 = Buffer.from(
  '# Employee Handbook\n\nEffective Date: 1 June 2026\n\n## Annual Leave\n\nFull-time employees receive 27 days of paid annual leave per year.\n\n## Remote Work\n\nEmployees may work remotely three days per week.',
);
const PAYROLL = Buffer.from(
  '# Payroll Procedures\n\nEffective Date: 1 March 2026\n\n## Overtime\n\nApproved overtime is paid at 1.5 times the hourly rate on Sundays.',
);
const BUDGET = Buffer.from(
  '# Budget Guidelines\n\nEffective Date: 1 March 2026\n\n## Limits\n\nDepartment budgets are reviewed every quarter.',
);

const TRAVEL = Buffer.from('# Travel Guide\n\n## Flights\n\nBook economy class.');

/** Fails with a readable list of problems if a real response differs from its documented shape. */
function expectShape(schema: ZodObject, body: unknown): void {
  const result = schema.strict().safeParse(body);
  expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
}

type Fields = Record<string, string>;

function upload(key: string, file: Buffer, fields: Fields = {}, filename = 'doc.md') {
  const req = request(app)
    .post('/api/v1/documents')
    .set(bearer(key))
    .attach('file', file, filename);
  for (const [name, value] of Object.entries(fields)) req.field(name, value);
  return req;
}

async function ingest(key: string, file: Buffer, fields: Fields = {}): Promise<string> {
  const res = await upload(key, file, fields);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.document.id as string;
}

interface Ingested {
  handbook: string; // company-wide, owned by HR
  payroll: string; // restricted to HR
  budget: string; // restricted to Finance
  financeAdminKey: string;
}

/** Replaces the fixture documents with three really ingested ones. */
async function ingestScenario(fx: Fixtures): Promise<Ingested> {
  await query('DELETE FROM documents');
  const financeAdminKey = (await createAdminKey('finance', 'finance.admin@test.example')).key;
  const handbook = await ingest(fx.keys.hrAdmin, HANDBOOK, { visibility: 'company' });
  const payroll = await ingest(fx.keys.hrAdmin, PAYROLL, { visibility: 'restricted' });
  const budget = await ingest(financeAdminKey, BUDGET, { visibility: 'restricted' });
  await query('TRUNCATE audit_logs RESTART IDENTITY');
  return { handbook, payroll, budget, financeAdminKey };
}

async function sectionIds(key: string, documentId: string): Promise<string[]> {
  const res = await request(app).get(`/api/v1/documents/${documentId}/sections`).set(bearer(key));
  expect(res.status).toBe(200);
  return res.body.sections.map((s: { id: string }) => s.id);
}

let fx: Fixtures;

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetDatabase();
  fx = await createFixtures();
});

describe('GET /api/v1/documents', () => {
  it('lists the documents the team may read, with pagination, in the documented shape', async () => {
    const res = await request(app).get('/api/v1/documents').set(bearer(fx.keys.hr));

    expect(res.status).toBe(200);
    expectShape(documentListResponseSchema, res.body);
    expect(res.body.pagination).toEqual({ page: 1, limit: 20, total: 3, totalPages: 1 });
    expect(res.body.documents.map((d: { title: string }) => d.title)).toEqual([
      'Compensation Policy',
      'Employee Handbook',
      'Payroll Procedures',
    ]);
  });

  it('pages through the list without gaps or repeats', async () => {
    const get = (page: number) =>
      request(app).get(`/api/v1/documents?limit=2&page=${page}`).set(bearer(fx.keys.hr));
    const [first, second, beyond] = [await get(1), await get(2), await get(3)];

    expect(first.body.documents).toHaveLength(2);
    expect(second.body.documents).toHaveLength(1);
    expect(first.body.pagination).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(second.body.pagination).toEqual({ page: 2, limit: 2, total: 3, totalPages: 2 });
    const ids = [...first.body.documents, ...second.body.documents].map(
      (d: { id: string }) => d.id,
    );
    expect(new Set(ids).size).toBe(3);

    // A page past the end is empty, not an error, and still reports the real total.
    expect(beyond.status).toBe(200);
    expect(beyond.body.documents).toEqual([]);
    expect(beyond.body.pagination.total).toBe(3);
  });

  it('counts and pages only documents the team may read', async () => {
    const eng = await request(app)
      .get('/api/v1/documents?limit=1')
      .set(bearer(fx.keys.engineering));

    // Engineering may read 2 of the 6 documents; the total must not reveal the other 4.
    expect(eng.body.pagination).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
  });

  it('filters by category', async () => {
    await query(`UPDATE documents SET category = 'handbook' WHERE id = $1`, [
      fx.documents.handbook,
    ]);

    const res = await request(app)
      .get('/api/v1/documents?category=handbook')
      .set(bearer(fx.keys.hr));

    expect(res.body.documents.map((d: { title: string }) => d.title)).toEqual([
      'Employee Handbook',
    ]);
    expect(res.body.pagination.total).toBe(1);
  });

  it.each([
    ['page=0'],
    ['page=-1'],
    ['page=abc'],
    ['limit=0'],
    ['limit=101'],
    ['limit=2.5'],
    ['category=nonsense'],
    ['unknown=1'],
    ['teamId=anything'],
  ])('rejects the invalid query "%s" with 400 and the problem listed', async (qs) => {
    const res = await request(app).get(`/api/v1/documents?${qs}`).set(bearer(fx.keys.hr));

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0]).toMatchObject({ location: 'query' });
  });
});

describe('POST /api/v1/documents', () => {
  it("lets an admin upload a document, owned by the admin's own team and restricted by default", async () => {
    await query('DELETE FROM documents');
    const res = await upload(fx.keys.hrAdmin, HANDBOOK, {
      title: 'Handbook',
      category: 'handbook',
    });

    expect(res.status).toBe(201);
    expect(res.body.document).toMatchObject({ title: 'Handbook' });
    expect(res.body.stats.sections).toBe(3);
    const row = (await query('SELECT owner_team_id, visibility, category FROM documents')).rows[0];
    expect(row).toMatchObject({
      owner_team_id: fx.teams.hr.id,
      visibility: 'restricted',
      category: 'handbook',
    });

    const hr = await request(app).get('/api/v1/documents').set(bearer(fx.keys.hr));
    const eng = await request(app).get('/api/v1/documents').set(bearer(fx.keys.engineering));
    expect(hr.body.documents.map((d: { title: string }) => d.title)).toContain('Handbook');
    expect(eng.body.documents).toEqual([]);
  });

  it('shares the document with the teams named, and with no one else', async () => {
    await query('DELETE FROM documents');
    await ingest(fx.keys.hrAdmin, PAYROLL, { sharedWith: 'finance' });

    const titles = async (key: string) =>
      (await request(app).get('/api/v1/documents').set(bearer(key))).body.documents.map(
        (d: { title: string }) => d.title,
      );
    expect(await titles(fx.keys.finance)).toEqual(['Payroll Procedures']);
    expect(await titles(fx.keys.engineering)).toEqual([]);
  });

  it('refuses members with 403 before reading the file, and audits it', async () => {
    await query('DELETE FROM documents');
    const res = await upload(fx.keys.hr, HANDBOOK);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect((await query('SELECT 1 FROM documents')).rowCount).toBe(0);
    const audit = await query(`SELECT action, outcome, user_id FROM audit_logs`);
    expect(audit.rows).toEqual([
      { action: 'authz.role_denied', outcome: 'denied', user_id: fx.users.hrUser.id },
    ]);
  });

  it('requires an API key', async () => {
    const res = await request(app).post('/api/v1/documents').attach('file', HANDBOOK, 'doc.md');

    expect(res.status).toBe(401);
  });

  it('takes the owner team from the API key, whatever the client sends', async () => {
    await query('DELETE FROM documents');
    const financeAdmin = (await createAdminKey('finance', 'finance.admin@test.example')).key;

    const res = await upload(financeAdmin, BUDGET, {
      teamId: fx.teams.hr.id,
      ownerTeam: 'hr',
      owner_team_id: fx.teams.hr.id,
    });

    expect(res.status).toBe(201);
    expect((await query('SELECT owner_team_id FROM documents')).rows[0]?.owner_team_id).toBe(
      fx.teams.finance.id,
    );
    const hr = await request(app).get('/api/v1/documents').set(bearer(fx.keys.hr));
    expect(hr.body.documents).toEqual([]);
  });

  it('validates the upload', async () => {
    await query('DELETE FROM documents');
    const noFile = await request(app)
      .post('/api/v1/documents')
      .set(bearer(fx.keys.hrAdmin))
      .field('title', 'x');
    const badCategory = await upload(fx.keys.hrAdmin, HANDBOOK, { category: 'nonsense' });
    const badTeam = await upload(fx.keys.hrAdmin, HANDBOOK, { sharedWith: 'no-such-team' });
    const wrongType = await upload(fx.keys.hrAdmin, Buffer.from('MZ binary'), {}, 'tool.exe');
    const tooBig = await upload(fx.keys.hrAdmin, Buffer.alloc(300 * 1024, 'a'), {}, 'big.txt');

    expect(noFile.status).toBe(400);
    expect(badCategory.status).toBe(400);
    expect(badCategory.body.error.code).toBe('VALIDATION_ERROR');
    expect(badTeam.status).toBe(400);
    expect(wrongType.status).toBe(415);
    expect(tooBig.status).toBe(413);
    expect((await query('SELECT 1 FROM documents')).rowCount).toBe(0);
  });

  it('answers 409 for a file that was already uploaded', async () => {
    await query('DELETE FROM documents');
    await ingest(fx.keys.hrAdmin, HANDBOOK);

    const again = await upload(fx.keys.hrAdmin, HANDBOOK);

    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('DUPLICATE_DOCUMENT');
  });
});

describe('GET /api/v1/documents/:id/sections/:sectionId', () => {
  let scenario: Ingested;

  beforeEach(async () => {
    scenario = await ingestScenario(fx);
  });

  it('returns a section of a readable document, in the documented shape', async () => {
    const [intro, leave] = await sectionIds(fx.keys.hr, scenario.handbook);
    expect(intro).toBeDefined();

    const outline = await request(app)
      .get(`/api/v1/documents/${scenario.handbook}/sections`)
      .set(bearer(fx.keys.hr));
    expectShape(sectionOutlineResponseSchema, outline.body);
    const leaveEntry = outline.body.sections.find(
      (s: { heading: string }) => s.heading === 'Annual Leave',
    );
    expect(leaveEntry.id).toBe(leave);

    const res = await request(app)
      .get(`/api/v1/documents/${scenario.handbook}/sections/${leaveEntry.id}`)
      .set(bearer(fx.keys.hr));

    expect(res.status).toBe(200);
    expectShape(sectionResponseSchema, res.body);
    expect(res.body.section).toMatchObject({
      id: leaveEntry.id,
      documentId: scenario.handbook,
      documentName: 'Employee Handbook',
      heading: 'Annual Leave',
      sectionPath: 'Annual Leave',
      version: 1,
    });
    expect(res.body.section.passages[0].content).toContain('25 days of paid annual leave');
  });

  it('lets every team read a company-wide section and only its own restricted ones', async () => {
    const [handbookSection] = await sectionIds(fx.keys.hr, scenario.handbook);
    const [payrollSection] = await sectionIds(fx.keys.hr, scenario.payroll);
    const get = (key: string, doc: string, section: string) =>
      request(app).get(`/api/v1/documents/${doc}/sections/${section}`).set(bearer(key));

    for (const key of [fx.keys.hr, fx.keys.finance, fx.keys.engineering]) {
      expect((await get(key, scenario.handbook, handbookSection!)).status).toBe(200);
    }
    expect((await get(fx.keys.hr, scenario.payroll, payrollSection!)).status).toBe(200);
    expect((await get(fx.keys.finance, scenario.payroll, payrollSection!)).status).toBe(404);
    expect((await get(fx.keys.engineering, scenario.payroll, payrollSection!)).status).toBe(404);
  });

  it('answers a forbidden section exactly like a missing one and leaks nothing', async () => {
    const hrOverview = await sectionIds(fx.keys.hr, scenario.payroll);
    const [section] = hrOverview;

    const forbidden = await request(app)
      .get(`/api/v1/documents/${scenario.payroll}/sections/${section}`)
      .set(bearer(fx.keys.engineering));
    const missing = await request(app)
      .get(`/api/v1/documents/${randomUUID()}/sections/${randomUUID()}`)
      .set(bearer(fx.keys.engineering));

    expect(forbidden.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(forbidden.body.error.code).toBe(missing.body.error.code);
    expect(forbidden.body.error.message).toBe(missing.body.error.message);
    expect(JSON.stringify(forbidden.body)).not.toMatch(/payroll|overtime|hourly/i);
  });

  it('cannot reach a restricted section through the id of a readable document', async () => {
    const [payrollSection] = await sectionIds(fx.keys.hr, scenario.payroll);

    // Engineering may read the handbook; the section belongs to the payroll document.
    const res = await request(app)
      .get(`/api/v1/documents/${scenario.handbook}/sections/${payrollSection}`)
      .set(bearer(fx.keys.engineering));

    expect(res.status).toBe(404);
    expect(JSON.stringify(res.body)).not.toMatch(/payroll|overtime|hourly/i);
  });

  it('does not serve a section under the URL of a different document the caller can also read', async () => {
    const [payrollSection] = await sectionIds(fx.keys.hr, scenario.payroll);

    // HR may read both documents, but this section belongs to the payroll document.
    const res = await request(app)
      .get(`/api/v1/documents/${scenario.handbook}/sections/${payrollSection}`)
      .set(bearer(fx.keys.hr));

    expect(res.status).toBe(404);
    expect(res.body.error.message).toBe('Section not found');
  });

  it('serves only sections of the current version', async () => {
    const [, oldLeave] = await sectionIds(fx.keys.hr, scenario.handbook);
    const newVersion = await request(app)
      .post(`/api/v1/admin/documents/${scenario.handbook}/versions`)
      .set(bearer(fx.keys.hrAdmin))
      .attach('file', HANDBOOK_V2, 'v2.md');
    expect(newVersion.status).toBe(201);

    const old = await request(app)
      .get(`/api/v1/documents/${scenario.handbook}/sections/${oldLeave}`)
      .set(bearer(fx.keys.hr));
    expect(old.status).toBe(404);

    const [, newLeave] = await sectionIds(fx.keys.hr, scenario.handbook);
    const current = await request(app)
      .get(`/api/v1/documents/${scenario.handbook}/sections/${newLeave}`)
      .set(bearer(fx.keys.hr));
    expect(current.status).toBe(200);
    expect(current.body.section).toMatchObject({ version: 2 });
    expect(current.body.section.passages[0].content).toContain('27 days');
  });

  it('does not serve a document that is not ready', async () => {
    const [section] = await sectionIds(fx.keys.hr, scenario.handbook);
    await query(`UPDATE documents SET status = 'processing' WHERE id = $1`, [scenario.handbook]);

    const res = await request(app)
      .get(`/api/v1/documents/${scenario.handbook}/sections/${section}`)
      .set(bearer(fx.keys.hr));

    expect(res.status).toBe(404);
  });

  it('validates the ids and requires an API key', async () => {
    const [section] = await sectionIds(fx.keys.hr, scenario.handbook);

    const badDoc = await request(app)
      .get(`/api/v1/documents/nope/sections/${section}`)
      .set(bearer(fx.keys.hr));
    const badSection = await request(app)
      .get(`/api/v1/documents/${scenario.handbook}/sections/nope`)
      .set(bearer(fx.keys.hr));
    const anonymous = await request(app).get(
      `/api/v1/documents/${scenario.handbook}/sections/${section}`,
    );
    const unknownSection = await request(app)
      .get(`/api/v1/documents/${scenario.handbook}/sections/${randomUUID()}`)
      .set(bearer(fx.keys.hr));

    expect(badDoc.status).toBe(400);
    expect(badSection.status).toBe(400);
    expect(anonymous.status).toBe(401);
    expect(unknownSection.status).toBe(404);
  });

  it('audits reads and denied attempts', async () => {
    const [section] = await sectionIds(fx.keys.hr, scenario.payroll);
    await query('TRUNCATE audit_logs RESTART IDENTITY');

    await request(app)
      .get(`/api/v1/documents/${scenario.payroll}/sections/${section}`)
      .set(bearer(fx.keys.hr));
    await request(app)
      .get(`/api/v1/documents/${scenario.payroll}/sections/${section}`)
      .set(bearer(fx.keys.engineering));

    const { rows } = await query('SELECT action, outcome, team_id FROM audit_logs ORDER BY id');
    expect(rows).toEqual([
      { action: 'document.read', outcome: 'success', team_id: fx.teams.hr.id },
      { action: 'document.access_denied', outcome: 'denied', team_id: fx.teams.engineering.id },
    ]);
  });
});

describe('GET /api/v1/sources', () => {
  let scenario: Ingested;

  beforeEach(async () => {
    scenario = await ingestScenario(fx);
  });

  const names = async (key: string) =>
    (await request(app).get('/api/v1/sources').set(bearer(key))).body.sources.map(
      (s: { name: string }) => s.name,
    );

  it('lists only the sources the team may read, in the documented shape', async () => {
    const res = await request(app).get('/api/v1/sources').set(bearer(fx.keys.hr));

    expect(res.status).toBe(200);
    expectShape(sourceListResponseSchema, res.body);
    expect(res.body.sources[0]).toMatchObject({
      name: 'Employee Handbook',
      version: 1,
      effectiveDate: '2026-03-01',
      ownerTeam: 'hr',
      sectionCount: 3,
    });

    expect(await names(fx.keys.hr)).toEqual(['Employee Handbook', 'Payroll Procedures']);
    expect(await names(fx.keys.finance)).toEqual(['Budget Guidelines', 'Employee Handbook']);
    expect(await names(fx.keys.engineering)).toEqual(['Employee Handbook']);
  });

  it('counts only authorized sources and pages through them', async () => {
    const first = await request(app).get('/api/v1/sources?limit=1').set(bearer(fx.keys.hr));
    const second = await request(app).get('/api/v1/sources?limit=1&page=2').set(bearer(fx.keys.hr));
    const eng = await request(app).get('/api/v1/sources').set(bearer(fx.keys.engineering));

    expect(first.body.pagination).toEqual({ page: 1, limit: 1, total: 2, totalPages: 2 });
    expect(first.body.sources[0].name).not.toBe(second.body.sources[0].name);
    expect(eng.body.pagination.total).toBe(1);
  });

  it('leaves out documents that are not ready, but follows permission changes immediately', async () => {
    await query(`UPDATE documents SET status = 'processing' WHERE id = $1`, [scenario.payroll]);
    expect(await names(fx.keys.hr)).toEqual(['Employee Handbook']);

    await query(`UPDATE documents SET status = 'ready' WHERE id = $1`, [scenario.payroll]);
    await query(`INSERT INTO document_teams (document_id, team_id) VALUES ($1, $2)`, [
      scenario.payroll,
      fx.teams.engineering.id,
    ]);
    expect(await names(fx.keys.engineering)).toEqual(['Employee Handbook', 'Payroll Procedures']);
  });

  it('filters by category and rejects invalid or team-selecting parameters', async () => {
    await query(`UPDATE documents SET category = 'finance' WHERE id = $1`, [scenario.budget]);
    const finance = await request(app)
      .get('/api/v1/sources?category=finance')
      .set(bearer(fx.keys.finance));
    expect(finance.body.sources.map((s: { name: string }) => s.name)).toEqual([
      'Budget Guidelines',
    ]);

    for (const qs of ['limit=0', 'category=x', `team=finance`, `teamId=${fx.teams.finance.id}`]) {
      const res = await request(app).get(`/api/v1/sources?${qs}`).set(bearer(fx.keys.hr));
      expect(res.status, qs).toBe(400);
    }
  });

  it('requires an API key', async () => {
    expect((await request(app).get('/api/v1/sources')).status).toBe(401);
  });
});

describe('POST /api/v1/ask', () => {
  let scenario: Ingested;

  beforeEach(async () => {
    scenario = await ingestScenario(fx);
  });

  const ask = (key: string, question: string) =>
    request(app).post('/api/v1/ask').set(bearer(key)).send({ question });

  it('returns an answer whose citations lead to the cited section', async () => {
    const res = await ask(fx.keys.hr, 'annual leave days employees receive per year');

    expect(res.status).toBe(200);
    expectShape(askResponseSchema, res.body);
    expect(res.body.answered).toBe(true);
    const citation = res.body.citations[0];
    expect(citation.documentId).toBe(scenario.handbook);

    const section = await request(app)
      .get(`/api/v1/documents/${citation.documentId}/sections/${citation.sectionId}`)
      .set(bearer(fx.keys.hr));
    expect(section.status).toBe(200);
    expect(
      section.body.section.passages.map((p: { content: string }) => p.content).join('\n'),
    ).toContain(citation.quote);
  });

  it('never lets another team follow a citation it was not given', async () => {
    const owner = await ask(fx.keys.hr, 'approved overtime paid hourly rate on Sundays');
    const citation = owner.body.citations[0];
    expect(citation.documentName).toBe('Payroll Procedures');

    const asked = await ask(fx.keys.engineering, 'approved overtime paid hourly rate on Sundays');
    expect(asked.body).toMatchObject({ answered: false, answer: "I don't know", citations: [] });

    // Even holding the ids, engineering cannot read the section.
    const followed = await request(app)
      .get(`/api/v1/documents/${citation.documentId}/sections/${citation.sectionId}`)
      .set(bearer(fx.keys.engineering));
    expect(followed.status).toBe(404);
    expect(JSON.stringify(followed.body)).not.toMatch(/overtime|hourly/i);
  });

  it('documents the search response shape too, with ids that lead to the section', async () => {
    const res = await request(app)
      .post('/api/v1/search')
      .set(bearer(fx.keys.hr))
      .send({ query: 'annual leave days employees receive per year' });

    expect(res.status).toBe(200);
    expectShape(searchResponseSchema, res.body);
    expect(res.body.results[0].citation.sectionId).toEqual(expect.any(String));
  });
});

describe('every endpoint requires an API key', () => {
  it.each([
    ['get', '/api/v1/documents'],
    ['post', '/api/v1/documents'],
    ['get', `/api/v1/documents/${randomUUID()}`],
    ['get', `/api/v1/documents/${randomUUID()}/sections/${randomUUID()}`],
    ['get', '/api/v1/sources'],
    ['post', '/api/v1/ask'],
    ['post', '/api/v1/search'],
    ['get', '/api/v1/auth/me'],
    ['get', '/api/v1/admin/api-keys'],
  ] as const)('%s %s answers 401 without a key and with a wrong one', async (method, path) => {
    const anonymous = await request(app)[method](path);
    const wrong = await request(app)
      [method](path)
      .set(bearer(`ska_${'a'.repeat(43)}`));

    expect(anonymous.status).toBe(401);
    expect(wrong.status).toBe(401);
    expect(anonymous.headers['www-authenticate']).toMatch(/^Bearer/);
  });
});

describe('response structure', () => {
  it('gives every error the same shape and a request id that matches the header', async () => {
    const scenario = await ingestScenario(fx);
    vi.spyOn(getDefaultChatModel(), 'complete').mockRejectedValue(new ChatError('model down'));
    const [section] = await sectionIds(fx.keys.hr, scenario.payroll);

    const failing = [
      await request(app).get('/api/v1/documents'), // 401
      await request(app).get('/api/v1/documents?page=0').set(bearer(fx.keys.hr)), // 400
      await request(app) // 400 (invalid JSON)
        .post('/api/v1/ask')
        .set(bearer(fx.keys.hr))
        .set('Content-Type', 'application/json')
        .send('{"question": '),
      await upload(fx.keys.hr, HANDBOOK), // 403
      await request(app) // 404 (not permitted)
        .get(`/api/v1/documents/${scenario.payroll}/sections/${section}`)
        .set(bearer(fx.keys.engineering)),
      await request(app).get('/api/v1/no-such-route').set(bearer(fx.keys.hr)), // 404
      await upload(fx.keys.hrAdmin, Buffer.from('MZ'), {}, 'tool.exe'), // 415
      await upload(fx.keys.hrAdmin, Buffer.alloc(300 * 1024, 'a'), {}, 'big.txt'), // 413
      await upload(fx.keys.hrAdmin, TRAVEL, { visibility: 'company' }), // 201 (a success)
      await upload(fx.keys.hrAdmin, TRAVEL, { visibility: 'company' }), // 409
      await request(app)
        .post('/api/v1/ask')
        .set(bearer(fx.keys.hr))
        .send({ question: 'annual leave days employees receive per year' }), // 503
    ];

    expect(failing.map((r) => r.status)).toEqual([
      401, 400, 400, 403, 404, 404, 415, 413, 201, 409, 503,
    ]);
    for (const res of failing.filter((r) => r.status >= 400)) {
      const result = errorResponseSchema.strict().safeParse(res.body);
      expect(result.success, `${res.status} ${JSON.stringify(res.body)}`).toBe(true);
      expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
      // Nothing internal reaches the client.
      expect(JSON.stringify(res.body)).not.toMatch(/node_modules|\bat .*\(|stack|ECONN|SELECT /i);
    }
  });

  it('puts the data in a named key and the error in "error", never both', async () => {
    const ok = await request(app).get('/api/v1/documents').set(bearer(fx.keys.hr));
    const single = await request(app)
      .get(`/api/v1/documents/${fx.documents.handbook}`)
      .set(bearer(fx.keys.hr));
    const failed = await request(app).get('/api/v1/documents?page=0').set(bearer(fx.keys.hr));

    expect(Object.keys(ok.body).sort()).toEqual(['documents', 'pagination']);
    expectShape(documentResponseSchema, single.body);
    expect(Object.keys(failed.body)).toEqual(['error']);
  });

  it('echoes a sane incoming request id', async () => {
    const res = await request(app)
      .get('/api/v1/documents')
      .set(bearer(fx.keys.hr))
      .set('X-Request-Id', 'trace-1234567890');

    expect(res.headers['x-request-id']).toBe('trace-1234567890');
  });
});
