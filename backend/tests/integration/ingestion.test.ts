import { beforeEach, describe, expect, it } from 'vitest';
import { getPool } from '../../src/db/pool.js';
import { deleteDocument, updateDocument } from '../../src/modules/admin/adminDocuments.service.js';
import type { Principal } from '../../src/modules/auth/auth.types.js';
import {
  addDocumentVersion,
  createDocument,
  type CreateDocumentInput,
} from '../../src/modules/ingestion/ingestion.service.js';
import { createFailingEmbedder, createFakeEmbedder, fakeVector } from '../helpers/fakeEmbedder.js';
import { createAdminKey, createFixtures, resetDatabase, type Fixtures } from './fixtures.js';

const query = <R extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  params?: unknown[],
) => getPool().query<R>(text, params);

const markdown = (title: string, body: string) =>
  Buffer.from(`# ${title}\n\nEffective Date: 1 March 2026\n\n${body}`, 'utf8');

const HANDBOOK = markdown(
  'Employee Handbook',
  [
    '## Leave Policy',
    '',
    '### Annual Leave',
    '',
    'Full-time employees receive 25 days of paid annual leave per year.',
    '',
    '### Sick Leave',
    '',
    'Employees receive up to 10 paid sick days per year.',
    '',
    '## Remote Work',
    '',
    'Employees may work remotely up to 3 days per week.',
  ].join('\n'),
);

let fx: Fixtures;
let hrAdmin: Principal;
let financeAdmin: Principal;
let engineeringAdmin: Principal;

const principalFor = (userId: string, teamId: string, teamSlug: string): Principal => ({
  apiKeyId: 'test',
  userId,
  role: 'admin',
  teamId,
  teamSlug,
});
const auditFor = (p: Principal) => ({ userId: p.userId, teamId: p.teamId });

function create(
  principal: Principal,
  overrides: Partial<Omit<CreateDocumentInput, 'file'>> & { file?: Buffer; name?: string } = {},
  embedder = createFakeEmbedder(),
) {
  const { file, name, ...rest } = overrides;
  return createDocument(
    {
      principal,
      file: { buffer: file ?? HANDBOOK, originalName: name ?? 'handbook.md' },
      category: 'handbook',
      visibility: 'restricted',
      sharedWith: [],
      ...rest,
    },
    { audit: auditFor(principal), embedder },
  );
}

function addVersion(
  principal: Principal,
  documentId: string,
  file: Buffer,
  embedder = createFakeEmbedder(),
) {
  return addDocumentVersion(
    {
      principal,
      documentId,
      file: { buffer: file, originalName: 'handbook.md' },
      changeNote: 'update',
    },
    { audit: auditFor(principal), embedder },
  );
}

const count = async (table: string) =>
  Number((await query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`)).rows[0]?.n);

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  await query('DELETE FROM documents'); // the standard scenario's documents are not needed here
  const finance = await createAdminKey('finance', 'finance.admin@test.example');
  const engineering = await createAdminKey('engineering', 'eng.admin@test.example');
  hrAdmin = principalFor(fx.users.hrAdmin.id, fx.teams.hr.id, 'hr');
  financeAdmin = principalFor(finance.userId, fx.teams.finance.id, 'finance');
  engineeringAdmin = principalFor(engineering.userId, fx.teams.engineering.id, 'engineering');
});

describe('creating a document (end to end)', () => {
  it('stores the document, version, sections, chunks and embeddings with metadata', async () => {
    const embedder = createFakeEmbedder();
    const result = await create(
      hrAdmin,
      { title: 'Employee Handbook', slug: 'employee-handbook' },
      embedder,
    );

    expect(result.document.slug).toBe('hr-employee-handbook'); // namespaced by owner team
    expect(result.version.versionNumber).toBe(1);
    expect(result.stats).toMatchObject({ pages: null, sections: 5 });

    const doc = (await query('SELECT * FROM documents WHERE id = $1', [result.document.id]))
      .rows[0]!;
    expect(doc).toMatchObject({
      slug: 'hr-employee-handbook',
      title: 'Employee Handbook',
      category: 'handbook',
      visibility: 'restricted',
      status: 'ready',
      owner_team_id: fx.teams.hr.id,
      created_by: hrAdmin.userId,
      current_version_id: result.version.id,
    });

    const version = (
      await query(
        `SELECT *, to_char(effective_date, 'YYYY-MM-DD') AS effective FROM document_versions WHERE id = $1`,
        [result.version.id],
      )
    ).rows[0]!;
    expect(version).toMatchObject({
      version_number: 1,
      source_filename: 'handbook.md',
      mime_type: 'text/markdown',
      status: 'ready',
      change_note: null,
      section_count: 5,
      created_by: hrAdmin.userId,
    });
    expect(version.content_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(version.effective).toBe('2026-03-01');
    expect(Number(version.file_size_bytes)).toBe(HANDBOOK.length);

    const sections = (
      await query(
        'SELECT ordinal, level, heading, section_path FROM document_sections WHERE version_id = $1 ORDER BY ordinal',
        [result.version.id],
      )
    ).rows;
    expect(sections.map((s) => s.section_path)).toEqual([
      'Employee Handbook',
      'Leave Policy',
      'Leave Policy > Annual Leave',
      'Leave Policy > Sick Leave',
      'Remote Work',
    ]);

    const chunks = (
      await query(
        'SELECT c.content, c.document_id, c.version_id, s.section_path FROM document_chunks c JOIN document_sections s ON s.id = c.section_id WHERE c.version_id = $1 ORDER BY c.ordinal',
        [result.version.id],
      )
    ).rows;
    expect(chunks).toHaveLength(result.stats.chunks);
    expect(chunks.every((c) => c.document_id === result.document.id)).toBe(true);
    expect(chunks.find((c) => c.section_path === 'Leave Policy > Annual Leave')?.content).toContain(
      '25 days',
    );

    // one embedding per chunk, 768 dimensions, tagged with the model
    const embeddings = (
      await query('SELECT model, vector_dims(embedding) AS dims FROM chunk_embeddings')
    ).rows;
    expect(embeddings).toHaveLength(chunks.length);
    expect(embeddings.every((e) => e.model === 'fake-embed' && e.dims === 768)).toBe(true);

    // the section path is part of the text that was embedded
    expect(
      embedder.seen.some((text) => text.startsWith('Section: Leave Policy > Annual Leave\n\n')),
    ).toBe(true);

    const audit = await query("SELECT outcome FROM audit_logs WHERE action = 'document.created'");
    expect(audit.rows).toEqual([{ outcome: 'success' }]);
  });

  it('defaults the title to the document title and restricts access to the owner team', async () => {
    const result = await create(hrAdmin);
    expect(result.document.title).toBe('Employee Handbook');

    const teams = await query('SELECT team_id FROM document_teams WHERE document_id = $1', [
      result.document.id,
    ]);
    expect(teams.rows).toEqual([{ team_id: fx.teams.hr.id }]);
  });

  it('shares a restricted document with named teams; company documents need no team rows', async () => {
    const shared = await create(hrAdmin, { sharedWith: ['finance', 'hr'] });
    const teams = await query(
      `SELECT t.slug FROM document_teams dt JOIN teams t ON t.id = dt.team_id WHERE dt.document_id = $1 ORDER BY t.slug`,
      [shared.document.id],
    );
    expect(teams.rows.map((r) => r.slug)).toEqual(['finance', 'hr']);

    const company = await create(hrAdmin, {
      visibility: 'company',
      slug: 'open-handbook',
      file: markdown('Open', 'Public text for everyone.'),
    });
    const none = await query('SELECT 1 FROM document_teams WHERE document_id = $1', [
      company.document.id,
    ]);
    expect(none.rowCount).toBe(0);
  });

  it('rejects an unknown team in sharedWith without storing anything', async () => {
    await expect(create(hrAdmin, { sharedWith: ['nope'] })).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(await count('documents')).toBe(0);
  });

  it('namespaces slugs by team so teams cannot collide or probe each other', async () => {
    const hr = await create(hrAdmin, { slug: 'budget' });
    const finance = await create(financeAdmin, {
      slug: 'budget',
      file: markdown('Budget', 'Different text.'),
    });
    expect(hr.document.slug).toBe('hr-budget');
    expect(finance.document.slug).toBe('finance-budget');
  });

  it('reports a slug conflict inside the same team', async () => {
    await create(hrAdmin, { slug: 'policy' });
    await expect(
      create(hrAdmin, { slug: 'policy', file: markdown('Other', 'Other text.') }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'SLUG_TAKEN',
    });
  });
});

describe('duplicate detection', () => {
  it('rejects the same file twice with 409 and stores it once', async () => {
    const first = await create(hrAdmin);
    await expect(create(hrAdmin, { slug: 'another-slug' })).rejects.toMatchObject({
      statusCode: 409,
      code: 'DUPLICATE_DOCUMENT',
      details: { documentId: first.document.id, versionNumber: 1 },
    });
    expect(await count('documents')).toBe(1);
    expect(await count('document_versions')).toBe(1);
  });

  it('detects duplicates by content, not by file name', async () => {
    await create(hrAdmin, { name: 'one.md' });
    await expect(
      create(hrAdmin, { name: 'totally-different-name.md', slug: 'x' }),
    ).rejects.toMatchObject({
      code: 'DUPLICATE_DOCUMENT',
    });
  });

  it("does not reveal another team's restricted document through a duplicate error", async () => {
    await create(hrAdmin); // restricted to HR

    // Finance uploads identical bytes: HR's document is invisible to Finance, so this is fine.
    const result = await create(financeAdmin);
    expect(result.document.slug).toBe('finance-employee-handbook');
    expect(await count('documents')).toBe(2);
  });

  it('does detect a duplicate of a company-wide document of another team', async () => {
    const open = await create(hrAdmin, { visibility: 'company' });
    await expect(create(financeAdmin)).rejects.toMatchObject({
      statusCode: 409,
      details: { documentId: open.document.id },
    });
  });
});

describe('new versions (re-ingestion)', () => {
  const REVISED = markdown(
    'Employee Handbook',
    '## Leave Policy\n\n### Annual Leave\n\nFull-time employees receive 30 days of paid annual leave per year.\n\n## Remote Work\n\nRemote work is allowed 4 days per week.',
  );

  it('creates version 2, switches the document to it and keeps version 1 as history', async () => {
    const first = await create(hrAdmin);
    const second = await addVersion(hrAdmin, first.document.id, REVISED);

    expect(second.version.versionNumber).toBe(2);
    expect(second.document.id).toBe(first.document.id);
    expect(await count('documents')).toBe(1);

    const doc = (
      await query('SELECT current_version_id FROM documents WHERE id = $1', [first.document.id])
    ).rows[0]!;
    expect(doc.current_version_id).toBe(second.version.id);

    const versions = await query(
      'SELECT version_number, status, change_note FROM document_versions ORDER BY version_number',
    );
    expect(versions.rows).toEqual([
      { version_number: 1, status: 'ready', change_note: null },
      { version_number: 2, status: 'ready', change_note: 'update' },
    ]);
  });

  it('keeps old text and structure but removes old vectors, so only the current version is searchable', async () => {
    const first = await create(hrAdmin);
    const second = await addVersion(hrAdmin, first.document.id, REVISED);

    const text = await query(
      'SELECT version_id, count(*)::int AS n FROM document_chunks GROUP BY version_id',
    );
    expect(text.rows).toHaveLength(2); // history keeps the text of both versions

    const vectors = await query(
      'SELECT c.version_id, count(*)::int AS n FROM chunk_embeddings e JOIN document_chunks c ON c.id = e.chunk_id GROUP BY c.version_id',
    );
    expect(vectors.rows).toEqual([{ version_id: second.version.id, n: second.stats.chunks }]);

    const old = await query(
      `SELECT count(*)::int AS n FROM document_chunks WHERE version_id = $1 AND content LIKE '%25 days%'`,
      [first.version.id],
    );
    expect(old.rows[0]?.n).toBe(1); // v1 text is still readable as history
  });

  it('rejects an unchanged file for the same document, even after other versions exist', async () => {
    const first = await create(hrAdmin);
    await addVersion(hrAdmin, first.document.id, REVISED);

    await expect(addVersion(hrAdmin, first.document.id, HANDBOOK)).rejects.toMatchObject({
      statusCode: 409,
      code: 'DUPLICATE_DOCUMENT',
      details: { versionNumber: 1 },
    });
    expect(await count('document_versions')).toBe(2);
  });

  it('assigns unique, sequential version numbers to concurrent uploads', async () => {
    const first = await create(hrAdmin);
    const variants = [2, 3, 4].map((n) =>
      markdown('Employee Handbook', `## Leave\n\nVersion ${n} has ${n * 10} days.`),
    );

    await Promise.all(variants.map((file) => addVersion(hrAdmin, first.document.id, file)));

    const numbers = (
      await query('SELECT version_number FROM document_versions ORDER BY version_number')
    ).rows.map((r) => r.version_number);
    expect(numbers).toEqual([1, 2, 3, 4]);

    // Exactly one version's vectors remain, and it is the current one.
    const current = (await query('SELECT current_version_id FROM documents')).rows[0]!
      .current_version_id;
    const vectorVersions = await query(
      'SELECT DISTINCT c.version_id FROM chunk_embeddings e JOIN document_chunks c ON c.id = e.chunk_id',
    );
    expect(vectorVersions.rows).toEqual([{ version_id: current }]);
  });

  it('only lets admins of the owner team add versions; others get 404 and an audit entry', async () => {
    const first = await create(hrAdmin);

    for (const outsider of [financeAdmin, engineeringAdmin]) {
      await expect(addVersion(outsider, first.document.id, REVISED)).rejects.toMatchObject({
        statusCode: 404,
      });
    }
    expect(await count('document_versions')).toBe(1);

    const denied = await query(
      "SELECT outcome, team_id FROM audit_logs WHERE action = 'document.manage_denied'",
    );
    expect(denied.rowCount).toBe(2);

    // A document that does not exist looks identical, but is not a "denied" event.
    await query('TRUNCATE audit_logs');
    await expect(
      addVersion(financeAdmin, '00000000-0000-4000-8000-000000000000', REVISED),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect((await query('SELECT 1 FROM audit_logs')).rowCount).toBe(0);
  });
});

describe('failures leave no partial data', () => {
  it('returns 503, stores nothing and audits the failure when embedding is unavailable', async () => {
    await expect(
      create(hrAdmin, {}, createFailingEmbedder() as ReturnType<typeof createFakeEmbedder>),
    ).rejects.toMatchObject({
      statusCode: 503,
    });

    for (const table of [
      'documents',
      'document_versions',
      'document_sections',
      'document_chunks',
      'chunk_embeddings',
    ]) {
      expect(await count(table), table).toBe(0);
    }
    const audit = await query(
      "SELECT outcome FROM audit_logs WHERE action = 'document.ingest_failed'",
    );
    expect(audit.rows).toEqual([{ outcome: 'failure' }]);
  });

  it('keeps serving the previous version when a new version fails', async () => {
    const first = await create(hrAdmin);

    await expect(
      addVersion(
        hrAdmin,
        first.document.id,
        markdown('Handbook', 'New text.'),
        createFailingEmbedder() as ReturnType<typeof createFakeEmbedder>,
      ),
    ).rejects.toMatchObject({ statusCode: 503 });

    const doc = (await query('SELECT current_version_id, status FROM documents')).rows[0]!;
    expect(doc).toMatchObject({ current_version_id: first.version.id, status: 'ready' });
    expect(await count('document_versions')).toBe(1);
    expect(await count('chunk_embeddings')).toBe(first.stats.chunks);
  });

  it('rejects unparseable and empty files before touching the database', async () => {
    await expect(
      create(hrAdmin, { file: Buffer.from('   \n  '), name: 'blank.txt' }),
    ).rejects.toMatchObject({
      statusCode: 422,
    });
    await expect(
      create(hrAdmin, { file: Buffer.from('hello'), name: 'fake.pdf' }),
    ).rejects.toMatchObject({
      statusCode: 415,
    });
    expect(await count('documents')).toBe(0);
  });

  it('rolls back everything if storing fails half way (atomic write)', async () => {
    // A vector with the wrong size makes the embeddings INSERT fail after sections and chunks.
    const badEmbedder = {
      model: 'bad',
      embedDocuments: (texts: string[]) =>
        Promise.resolve(texts.map(() => fakeVector('x').slice(0, 10))),
    };
    await expect(
      create(hrAdmin, {}, badEmbedder as unknown as ReturnType<typeof createFakeEmbedder>),
    ).rejects.toThrow();

    for (const table of [
      'documents',
      'document_versions',
      'document_sections',
      'document_chunks',
      'chunk_embeddings',
    ]) {
      expect(await count(table), table).toBe(0);
    }
  });
});

describe('updating and deleting', () => {
  it('updates metadata and access without re-embedding', async () => {
    const embedder = createFakeEmbedder();
    const created = await create(hrAdmin, {}, embedder);
    const seenBefore = embedder.seen.length;

    const updated = await updateDocument(
      hrAdmin,
      created.document.id,
      { title: 'People Handbook', category: 'policy', sharedWith: ['engineering'] },
      auditFor(hrAdmin),
    );

    expect(updated).toMatchObject({ title: 'People Handbook', category: 'policy' });
    expect([...updated.accessTeams].sort()).toEqual(['engineering', 'hr']); // owner always kept
    expect(embedder.seen.length).toBe(seenBefore);
    expect(await count('chunk_embeddings')).toBe(created.stats.chunks);

    const audit = await query("SELECT metadata FROM audit_logs WHERE action = 'document.updated'");
    expect(audit.rows[0]?.metadata).toEqual({ changed: ['title', 'category', 'sharedWith'] });
  });

  it('switches visibility: company drops the access list, restricted again starts with the owner only', async () => {
    const created = await create(hrAdmin, { sharedWith: ['finance'] });

    const open = await updateDocument(
      hrAdmin,
      created.document.id,
      { visibility: 'company' },
      auditFor(hrAdmin),
    );
    expect(open.visibility).toBe('company');
    expect(open.accessTeams).toEqual([]);

    const closed = await updateDocument(
      hrAdmin,
      created.document.id,
      { visibility: 'restricted' },
      auditFor(hrAdmin),
    );
    expect(closed.accessTeams).toEqual(['hr']);

    // Re-sending the same visibility must not wipe an existing share list.
    await updateDocument(
      hrAdmin,
      created.document.id,
      { sharedWith: ['finance'] },
      auditFor(hrAdmin),
    );
    const again = await updateDocument(
      hrAdmin,
      created.document.id,
      { visibility: 'restricted' },
      auditFor(hrAdmin),
    );
    expect([...again.accessTeams].sort()).toEqual(['finance', 'hr']);
  });

  it('blocks admins of other teams from updating or deleting (404 + audit)', async () => {
    const created = await create(hrAdmin);

    await expect(
      updateDocument(
        financeAdmin,
        created.document.id,
        { title: 'Hacked' },
        auditFor(financeAdmin),
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      deleteDocument(financeAdmin, created.document.id, auditFor(financeAdmin)),
    ).rejects.toMatchObject({
      statusCode: 404,
    });

    expect((await query('SELECT title FROM documents')).rows[0]?.title).toBe('Employee Handbook');
    const denied = await query(
      "SELECT metadata FROM audit_logs WHERE action = 'document.manage_denied' ORDER BY id",
    );
    expect(denied.rows.map((r) => (r.metadata as { attempted: string }).attempted)).toEqual([
      'update',
      'delete',
    ]);
  });

  it('deletes a document with all versions, sections, chunks and embeddings, and audits it', async () => {
    const created = await create(hrAdmin, { sharedWith: ['finance'] });
    await addVersion(hrAdmin, created.document.id, markdown('Handbook', 'Second version text.'));

    await deleteDocument(hrAdmin, created.document.id, auditFor(hrAdmin));

    for (const table of [
      'documents',
      'document_versions',
      'document_sections',
      'document_chunks',
      'chunk_embeddings',
      'document_teams',
    ]) {
      expect(await count(table), table).toBe(0);
    }
    const audit = await query(
      "SELECT outcome, metadata FROM audit_logs WHERE action = 'document.deleted'",
    );
    expect(audit.rows).toEqual([
      {
        outcome: 'success',
        metadata: { slug: 'hr-employee-handbook', title: 'Employee Handbook', versionsDeleted: 2 },
      },
    ]);
  });
});

describe('vector search over ingested content', () => {
  it('finds the most relevant chunk by cosine distance', async () => {
    await create(hrAdmin, { slug: 'handbook' });
    await create(financeAdmin, {
      slug: 'expenses',
      file: markdown(
        'Expense Policy',
        '## Meals\n\nThe meal allowance while travelling is 60 dollars per day.\n\n## Flights\n\nBook economy class flights.',
      ),
    });

    const queryVector = `[${fakeVector('How many sick days do employees receive per year').join(',')}]`;
    const { rows } = await query<{ section_path: string; title: string }>(
      `SELECT s.section_path, d.title
         FROM chunk_embeddings e
         JOIN document_chunks c ON c.id = e.chunk_id
         JOIN document_sections s ON s.id = c.section_id
         JOIN documents d ON d.id = c.document_id
        ORDER BY e.embedding <=> $1::vector
        LIMIT 1`,
      [queryVector],
    );
    expect(rows[0]).toEqual({
      section_path: 'Leave Policy > Sick Leave',
      title: 'Employee Handbook',
    });
  });
});
