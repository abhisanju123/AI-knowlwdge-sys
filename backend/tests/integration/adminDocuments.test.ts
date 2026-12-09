import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { getPool } from '../../src/db/pool.js';
import { buildDocx, buildPdf } from '../helpers/documentFiles.js';
import { createAdminKey, createFixtures, resetDatabase, type Fixtures } from './fixtures.js';

// Never call a real Ollama from API tests: the application's embedder becomes a fake.
vi.mock('../../src/ai/embeddings/ollamaEmbedder.js', async () => {
  const { createFakeEmbedder } = await import('../helpers/fakeEmbedder.js');
  const embedder = createFakeEmbedder();
  return { getDefaultEmbedder: () => embedder, createOllamaEmbedder: () => embedder };
});

const app = createApp();
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });
const query = (text: string, params?: unknown[]) => getPool().query(text, params);

const GUIDE = Buffer.from(
  '# Travel Guide\n\nEffective Date: 15 January 2026\n\n## Flights\n\nBook economy class.\n\n## Hotels\n\nStay within the limit.',
);
const GUIDE_V2 = Buffer.from(
  '# Travel Guide\n\nEffective Date: 1 June 2026\n\n## Flights\n\nBook business class for long flights.\n\n## Hotels\n\nStay within the limit.',
);

let fx: Fixtures;
let financeAdminKey: string;
let engineeringAdminKey: string;

function upload(
  key: string,
  file: Buffer = GUIDE,
  filename = 'guide.md',
  fields: Record<string, string> = {},
) {
  const req = request(app)
    .post('/api/v1/admin/documents')
    .set(bearer(key))
    .attach('file', file, filename);
  for (const [name, value] of Object.entries(fields)) req.field(name, value);
  return req;
}

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  await query('DELETE FROM documents');
  financeAdminKey = (await createAdminKey('finance', 'finance.admin@test.example')).key;
  engineeringAdminKey = (await createAdminKey('engineering', 'eng.admin@test.example')).key;
});

describe('POST /api/v1/admin/documents', () => {
  it('uploads and ingests a document, returning metadata and statistics', async () => {
    const res = await upload(fx.keys.hrAdmin, GUIDE, 'guide.md', {
      title: 'Travel Guide',
      category: 'policy',
      sharedWith: 'finance',
    });

    expect(res.status).toBe(201);
    expect(res.body.document).toMatchObject({ slug: 'hr-travel-guide', title: 'Travel Guide' });
    expect(res.body.version).toMatchObject({ versionNumber: 1 });
    expect(res.body.stats).toMatchObject({ sections: 3, pages: null });
    expect(res.body.stats.chunks).toBeGreaterThanOrEqual(3);

    const row = (await query('SELECT category, visibility, owner_team_id FROM documents')).rows[0];
    expect(row).toMatchObject({
      category: 'policy',
      visibility: 'restricted',
      owner_team_id: fx.teams.hr.id,
    });
  });

  it('ingests real PDF and DOCX uploads', async () => {
    const pdf = await buildPdf([
      [{ text: 'Safety Rules', size: 18, bold: true }, { text: 'Wear a helmet at all times.' }],
    ]);
    const docx = await buildDocx([
      { kind: 'title', text: 'Lab Manual' },
      { kind: 'h1', text: 'Procedures' },
      { kind: 'p', text: 'Wash hands before starting any experiment.' },
    ]);

    const pdfRes = await upload(fx.keys.hrAdmin, pdf, 'rules.pdf');
    const docxRes = await upload(fx.keys.hrAdmin, docx, 'manual.docx');

    expect(pdfRes.status).toBe(201);
    expect(pdfRes.body.stats.pages).toBe(1);
    expect(docxRes.status).toBe(201);
    expect(docxRes.body.document.title).toBe('Lab Manual');
  });

  it('requires authentication and the admin role', async () => {
    const anonymous = await request(app)
      .post('/api/v1/admin/documents')
      .attach('file', GUIDE, 'guide.md');
    expect(anonymous.status).toBe(401);

    const member = await upload(fx.keys.hr);
    expect(member.status).toBe(403);
    expect(member.body.error.code).toBe('FORBIDDEN');

    expect((await query('SELECT 1 FROM documents')).rowCount).toBe(0);
  });

  it('takes the owner team from the API key and ignores team fields sent by the client', async () => {
    const res = await upload(fx.keys.hrAdmin, GUIDE, 'guide.md', {
      teamId: fx.teams.finance.id,
      ownerTeam: 'finance',
      owner_team_id: fx.teams.finance.id,
    });
    expect(res.status).toBe(201);
    expect((await query('SELECT owner_team_id FROM documents')).rows[0]?.owner_team_id).toBe(
      fx.teams.hr.id,
    );
  });

  it('rejects a missing file, wrong extension, mismatched content and oversized files', async () => {
    const noFile = await request(app)
      .post('/api/v1/admin/documents')
      .set(bearer(fx.keys.hrAdmin))
      .field('title', 'x');
    expect(noFile.status).toBe(400);

    expect((await upload(fx.keys.hrAdmin, Buffer.from('MZ binary'), 'tool.exe')).status).toBe(415);
    expect((await upload(fx.keys.hrAdmin, Buffer.from('plain text'), 'fake.pdf')).status).toBe(415);
    const empty = await upload(fx.keys.hrAdmin, Buffer.alloc(0), 'empty.txt');
    expect(empty.status).toBe(422);
    expect(empty.body.error.code).toBe('EMPTY_FILE');

    const tooBig = await upload(fx.keys.hrAdmin, Buffer.alloc(300 * 1024, 'a'), 'big.txt');
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error.code).toBe('PAYLOAD_TOO_LARGE');

    expect((await query('SELECT 1 FROM documents')).rowCount).toBe(0);
  });

  it('rejects a second file field and unexpected file field names', async () => {
    const two = await request(app)
      .post('/api/v1/admin/documents')
      .set(bearer(fx.keys.hrAdmin))
      .attach('file', GUIDE, 'a.md')
      .attach('file', GUIDE_V2, 'b.md');
    expect(two.status).toBe(400);

    const wrongField = await request(app)
      .post('/api/v1/admin/documents')
      .set(bearer(fx.keys.hrAdmin))
      .attach('document', GUIDE, 'a.md');
    expect(wrongField.status).toBe(400);
  });

  it('validates form fields', async () => {
    const cases: Record<string, string>[] = [
      { category: 'bogus' },
      { visibility: 'secret' },
      { effectiveDate: '2026-02-30' },
      { effectiveDate: '01/02/2026' },
      { slug: 'Bad Slug!' },
      { sharedWith: 'unknown-team' },
    ];
    for (const fields of cases) {
      const res = await upload(fx.keys.hrAdmin, GUIDE, 'guide.md', fields);
      expect(res.status, JSON.stringify(fields)).toBe(400);
    }
    expect((await query('SELECT 1 FROM documents')).rowCount).toBe(0);
  });

  it('uses a form effective date over the one found in the file', async () => {
    const res = await upload(fx.keys.hrAdmin, GUIDE, 'guide.md', { effectiveDate: '2027-01-01' });
    expect(res.status).toBe(201);
    const listed = await request(app).get('/api/v1/documents').set(bearer(fx.keys.hr));
    expect(listed.body.documents[0].effectiveDate).toBe('2027-01-01');
  });

  it('answers a duplicate upload with 409 and the existing document id', async () => {
    const first = await upload(fx.keys.hrAdmin);
    const second = await upload(fx.keys.hrAdmin, GUIDE, 'copy.md', { slug: 'copy' });

    expect(second.status).toBe(409);
    expect(second.body.error).toMatchObject({
      code: 'DUPLICATE_DOCUMENT',
      details: { documentId: first.body.document.id, versionNumber: 1 },
    });
  });

  it('never leaks internals in error responses', async () => {
    const res = await upload(fx.keys.hrAdmin, Buffer.from('plain text'), 'fake.pdf');
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/stack|node_modules|\.ts:/i);
    expect(text).not.toContain(fx.keys.hrAdmin);
  });
});

describe('reading uploaded documents', () => {
  it('exposes metadata to permitted teams only, and hides who a document is shared with', async () => {
    const created = await upload(fx.keys.hrAdmin, GUIDE, 'guide.md', {
      title: 'Travel Guide',
      category: 'policy',
      sharedWith: 'finance',
    });
    const id = created.body.document.id as string;

    const asHr = await request(app).get('/api/v1/documents').set(bearer(fx.keys.hr));
    expect(asHr.body.documents).toHaveLength(1);
    expect(asHr.body.documents[0]).toMatchObject({
      id,
      title: 'Travel Guide',
      category: 'policy',
      visibility: 'restricted',
      status: 'ready',
      currentVersion: 1,
      effectiveDate: '2026-01-15',
      ownerTeam: 'hr',
    });
    expect(asHr.body.documents[0].uploadedAt).toEqual(expect.any(String));
    expect(JSON.stringify(asHr.body)).not.toContain('accessTeams');
    expect(JSON.stringify(asHr.body)).not.toContain('content_hash');

    expect(
      (await request(app).get('/api/v1/documents').set(bearer(fx.keys.finance))).body.documents,
    ).toHaveLength(1);

    const asEngineering = await request(app)
      .get('/api/v1/documents')
      .set(bearer(fx.keys.engineering));
    expect(asEngineering.body.documents).toEqual([]);
    expect(
      (await request(app).get(`/api/v1/documents/${id}`).set(bearer(fx.keys.engineering))).status,
    ).toBe(404);
  });

  it('lists the heading outline of a document, protected by the same permission check', async () => {
    const id = (await upload(fx.keys.hrAdmin)).body.document.id as string;

    const ok = await request(app).get(`/api/v1/documents/${id}/sections`).set(bearer(fx.keys.hr));
    expect(ok.status).toBe(200);
    expect(ok.body.sections.map((s: { sectionPath: string }) => s.sectionPath)).toEqual([
      'Travel Guide',
      'Flights',
      'Hotels',
    ]);
    expect(ok.body.sections[0]).not.toHaveProperty('content');

    const denied = await request(app)
      .get(`/api/v1/documents/${id}/sections`)
      .set(bearer(fx.keys.engineering));
    expect(denied.status).toBe(404);
    const missing = await request(app)
      .get('/api/v1/documents/00000000-0000-4000-8000-000000000000/sections')
      .set(bearer(fx.keys.engineering));
    expect(missing.status).toBe(404);
    expect(denied.body.error.code).toBe(missing.body.error.code);
    expect(denied.body.error.message).toBe(missing.body.error.message);
  });
});

describe('managing a document: update, versions, delete', () => {
  let id: string;

  beforeEach(async () => {
    id = (await upload(fx.keys.hrAdmin, GUIDE, 'guide.md', { title: 'Travel Guide' })).body.document
      .id;
  });

  it('adds a new version and exposes the version history to the owner team admin', async () => {
    const added = await request(app)
      .post(`/api/v1/admin/documents/${id}/versions`)
      .set(bearer(fx.keys.hrAdmin))
      .field('changeNote', 'Business class for long flights')
      .attach('file', GUIDE_V2, 'guide.md');
    expect(added.status).toBe(201);
    expect(added.body.version.versionNumber).toBe(2);

    const history = await request(app)
      .get(`/api/v1/admin/documents/${id}/versions`)
      .set(bearer(fx.keys.hrAdmin));
    expect(history.status).toBe(200);
    expect(history.body.versions).toHaveLength(2);
    expect(history.body.versions[0]).toMatchObject({
      versionNumber: 2,
      isCurrent: true,
      changeNote: 'Business class for long flights',
      effectiveDate: '2026-06-01',
      sourceFilename: 'guide.md',
    });
    expect(history.body.versions[0].contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(history.body.versions[1]).toMatchObject({ versionNumber: 1, isCurrent: false });

    const listed = await request(app).get('/api/v1/documents').set(bearer(fx.keys.hr));
    expect(listed.body.documents[0]).toMatchObject({
      currentVersion: 2,
      effectiveDate: '2026-06-01',
    });
  });

  it('rejects re-uploading an unchanged file as a new version (409)', async () => {
    const res = await request(app)
      .post(`/api/v1/admin/documents/${id}/versions`)
      .set(bearer(fx.keys.hrAdmin))
      .attach('file', GUIDE, 'guide.md');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE_DOCUMENT');
  });

  it('updates title, category and sharing, and shows the share list to the admin only', async () => {
    const res = await request(app)
      .patch(`/api/v1/admin/documents/${id}`)
      .set(bearer(fx.keys.hrAdmin))
      .send({ title: 'Business Travel Guide', category: 'handbook', sharedWith: ['engineering'] });

    expect(res.status).toBe(200);
    expect(res.body.document).toMatchObject({
      title: 'Business Travel Guide',
      category: 'handbook',
    });
    expect([...res.body.document.accessTeams].sort()).toEqual(['engineering', 'hr']);

    // Engineering can now read it; Finance still cannot.
    expect(
      (await request(app).get(`/api/v1/documents/${id}`).set(bearer(fx.keys.engineering))).status,
    ).toBe(200);
    expect(
      (await request(app).get(`/api/v1/documents/${id}`).set(bearer(fx.keys.finance))).status,
    ).toBe(404);

    const adminView = await request(app)
      .get(`/api/v1/admin/documents/${id}`)
      .set(bearer(fx.keys.hrAdmin));
    expect(adminView.body.document.accessTeams).toContain('engineering');
  });

  it('validates PATCH bodies', async () => {
    const send = (body: unknown) =>
      request(app)
        .patch(`/api/v1/admin/documents/${id}`)
        .set(bearer(fx.keys.hrAdmin))
        .send(body as object);

    expect((await send({})).status).toBe(400);
    expect((await send({ category: 'nope' })).status).toBe(400);
    expect((await send({ title: '' })).status).toBe(400);
    expect((await send({ sharedWith: ['ghost-team'] })).status).toBe(400);
    expect(
      (
        await request(app)
          .patch('/api/v1/admin/documents/not-a-uuid')
          .set(bearer(fx.keys.hrAdmin))
          .send({ title: 'x' })
      ).status,
    ).toBe(400);
  });

  it('refuses members and admins of other teams, answering 404 exactly like a missing document', async () => {
    const missing = '00000000-0000-4000-8000-000000000000';
    const attempts = (key: string, docId: string) => [
      request(app).get(`/api/v1/admin/documents/${docId}`).set(bearer(key)),
      request(app).get(`/api/v1/admin/documents/${docId}/versions`).set(bearer(key)),
      request(app)
        .patch(`/api/v1/admin/documents/${docId}`)
        .set(bearer(key))
        .send({ title: 'Hacked' }),
      request(app).delete(`/api/v1/admin/documents/${docId}`).set(bearer(key)),
      request(app)
        .post(`/api/v1/admin/documents/${docId}/versions`)
        .set(bearer(key))
        .attach('file', GUIDE_V2, 'guide.md'),
    ];

    for (const key of [financeAdminKey, engineeringAdminKey]) {
      const real = await Promise.all(attempts(key, id));
      const fake = await Promise.all(attempts(key, missing));
      real.forEach((res, i) => {
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe(fake[i]?.body.error.code);
        expect(res.body.error.message).toBe(fake[i]?.body.error.message);
      });
    }

    // Members of the owner team are not admins.
    for (const res of await Promise.all(attempts(fx.keys.hr, id))) expect(res.status).toBe(403);

    const doc = (await query('SELECT title FROM documents')).rows[0];
    expect(doc?.title).toBe('Travel Guide');
    expect((await query('SELECT 1 FROM document_versions')).rowCount).toBe(1);

    const denied = await query(
      "SELECT count(*)::int AS n FROM audit_logs WHERE action = 'document.manage_denied'",
    );
    expect(denied.rows[0]?.n).toBe(10); // 5 real attempts x 2 outside admins; nothing for the missing id
  });

  it('deletes a document with everything attached to it', async () => {
    const res = await request(app)
      .delete(`/api/v1/admin/documents/${id}`)
      .set(bearer(fx.keys.hrAdmin));
    expect(res.status).toBe(204);

    expect((await request(app).get(`/api/v1/documents/${id}`).set(bearer(fx.keys.hr))).status).toBe(
      404,
    );
    for (const table of [
      'documents',
      'document_versions',
      'document_sections',
      'document_chunks',
      'chunk_embeddings',
      'document_teams',
    ]) {
      expect((await query(`SELECT 1 FROM ${table}`)).rowCount, table).toBe(0);
    }
    const audit = await query("SELECT user_id FROM audit_logs WHERE action = 'document.deleted'");
    expect(audit.rows).toEqual([{ user_id: fx.users.hrAdmin.id }]);
  });
});
