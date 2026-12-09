import { beforeEach, describe, expect, it } from 'vitest';
import type { Embedder } from '../../src/ai/embeddings/embedder.js';
import { getPool } from '../../src/db/pool.js';
import {
  applyRetrievalSessionSettings,
  extractQueryTerms,
  loadAuthorizedCandidates,
  searchByKeyword,
  searchByVector,
} from '../../src/db/repositories/retrieval.repository.js';
import type { Principal } from '../../src/modules/auth/auth.types.js';
import {
  addDocumentVersion,
  createDocument,
  type CreateDocumentInput,
} from '../../src/modules/ingestion/ingestion.service.js';
import { deleteDocument } from '../../src/modules/admin/adminDocuments.service.js';
import {
  loadRetrievalConfig,
  type RetrievalConfig,
} from '../../src/modules/retrieval/retrieval.config.js';
import { retrieveSections } from '../../src/modules/retrieval/retrieval.service.js';
import { createFailingEmbedder, createFakeEmbedder, fakeVector } from '../helpers/fakeEmbedder.js';
import { createFixtures, resetDatabase, type Fixtures } from './fixtures.js';

const query = <R extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  params?: unknown[],
) => getPool().query<R>(text, params);

// The fake embedder produces much lower cosine values than a real model, so the rescaling
// band is widened to the full range and the threshold set for it.
const config: RetrievalConfig = {
  ...loadRetrievalConfig(),
  cosineFloor: 0,
  cosineCeil: 1,
  minScore: 0.3,
};

const md = (title: string, body: string[]) =>
  Buffer.from(`# ${title}\n\nEffective Date: 1 March 2026\n\n${body.join('\n\n')}`, 'utf8');

const HANDBOOK = md('Employee Handbook', [
  '## Leave Policy',
  '### Annual Leave',
  'Full-time employees receive 25 days of paid annual leave per year.',
  '### Sick Leave',
  'Employees receive up to 10 paid sick days per year.',
  '## Remote Work',
  'Employees may work remotely up to 3 days per week with manager approval.',
]);
const PAYROLL = md('Payroll Procedures', [
  '## Overtime',
  'Approved overtime is paid at 1.5 times the hourly rate on weekdays and 2 times on Sundays.',
  '## Payroll Calendar',
  'Salaries are paid on the last working day of each month.',
]);
const COMPENSATION = md('Compensation Policy', [
  '## Annual Bonus',
  'The target annual bonus is 30 percent of base salary for executives and 50 percent for the CEO.',
]);
const BUDGET = md('Budget Guidelines', [
  '## Spending Controls',
  'Departments may not exceed their approved budget by more than 5 percent.',
]);
const RUNBOOK = md('Incident Runbook', [
  '## Severity Levels',
  'Sev1 is a full outage; the first response is due within 15 minutes.',
]);

let fx: Fixtures;
let hr: Principal;
let finance: Principal;
let engineering: Principal;
let documentIds: Record<string, string>;

const principal = (
  userId: string,
  teamId: string,
  teamSlug: string,
  role: 'admin' | 'member' = 'member',
): Principal => ({ apiKeyId: 'test', userId, role, teamId, teamSlug });

async function ingest(
  owner: Principal,
  file: Buffer,
  overrides: Partial<Omit<CreateDocumentInput, 'file'>> = {},
): Promise<string> {
  const admin = { ...owner, role: 'admin' as const };
  const result = await createDocument(
    {
      principal: admin,
      file: { buffer: file, originalName: 'doc.md' },
      category: 'policy',
      visibility: 'restricted',
      sharedWith: [],
      ...overrides,
    },
    { audit: { userId: owner.userId, teamId: owner.teamId }, embedder: createFakeEmbedder() },
  );
  return result.document.id;
}

const search = (who: Principal, question: string, limit?: number, embedder?: Embedder) =>
  retrieveSections(
    who,
    { query: question, limit },
    { config, embedder: embedder ?? createFakeEmbedder(), audit: { teamId: who.teamId } },
  );

const slugs = (response: { results: { citation: { documentSlug: string } }[] }) =>
  response.results.map((r) => r.citation.documentSlug);

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  await query('DELETE FROM documents'); // fixtures create empty documents; start from none
  hr = principal(fx.users.hrUser.id, fx.teams.hr.id, 'hr');
  finance = principal(fx.users.financeUser.id, fx.teams.finance.id, 'finance');
  engineering = principal(fx.users.engineeringUser.id, fx.teams.engineering.id, 'engineering');

  documentIds = {
    handbook: await ingest(hr, HANDBOOK, { visibility: 'company', category: 'handbook' }),
    payroll: await ingest(hr, PAYROLL),
    compensation: await ingest(hr, COMPENSATION, { sharedWith: ['finance'] }),
    budget: await ingest(finance, BUDGET),
    runbook: await ingest(engineering, RUNBOOK),
  };
  await query('TRUNCATE audit_logs RESTART IDENTITY');
});

describe('retrieval: finding and citing sections', () => {
  it('returns the matching section with everything needed for a citation', async () => {
    const response = await search(hr, 'How many days of annual leave do employees get?');

    const top = response.results[0]!;
    expect(top.citation).toMatchObject({
      documentSlug: 'hr-employee-handbook',
      documentName: 'Employee Handbook',
      sectionTitle: 'Annual Leave',
      sectionPath: 'Leave Policy > Annual Leave',
      version: 1,
      effectiveDate: '2026-03-01',
      category: 'handbook',
    });
    expect(top.content).toContain('25 days of paid annual leave');
    expect(top.score).toBeGreaterThanOrEqual(config.minScore);
    expect(top.score).toBeLessThanOrEqual(1);
    expect(response.meta).toMatchObject({ mode: 'hybrid', minScore: 0.3 });
    expect(response.results.map((r) => r.score)).toEqual(
      [...response.results.map((r) => r.score)].sort((a, b) => b - a),
    );
  });

  it('returns nothing, not an error, when no section is relevant', async () => {
    const response = await search(hr, 'zebra quantum helicopter');
    expect(response.results).toEqual([]);
    expect(response.meta.returned).toBe(0);
  });

  it('applies the configurable relevance threshold', async () => {
    const question = 'How many days of annual leave do employees get?';
    const strict = await retrieveSections(
      hr,
      { query: question },
      { config: { ...config, minScore: 0.99 }, embedder: createFakeEmbedder(), audit: false },
    );
    const open = await retrieveSections(
      hr,
      { query: question },
      { config: { ...config, minScore: 0 }, embedder: createFakeEmbedder(), audit: false },
    );
    expect(strict.results).toEqual([]);
    expect(open.results.length).toBeGreaterThan(1);
  });

  it('honours the limit and caps it at the configured maximum', async () => {
    const open = { ...config, minScore: 0, maxLimit: 2 };
    const response = await retrieveSections(
      hr,
      { query: 'employees paid days', limit: 10 },
      { config: open, embedder: createFakeEmbedder(), audit: false },
    );
    expect(response.results).toHaveLength(2);
    expect(response.meta.limit).toBe(2);
  });

  it('finds a section through keywords alone when the vector is unrelated', async () => {
    const unrelated: Embedder = {
      ...createFakeEmbedder(),
      embedQuery: () => Promise.resolve(fakeVector('zzz qqq www')),
    };
    const response = await search(hr, 'overtime Sundays hourly rate', undefined, unrelated);
    expect(slugs(response)[0]).toBe('hr-payroll-procedures');
  });

  it('finds a section through the vector alone when no keyword matches', async () => {
    const wording: Embedder = {
      ...createFakeEmbedder(),
      // The embedding "understands" the question; the words themselves never occur in the text.
      embedQuery: () =>
        Promise.resolve(
          fakeVector(
            'Section: Leave Policy > Annual Leave\n\nFull-time employees receive 25 days of paid annual leave per year.',
          ),
        ),
    };
    const response = await retrieveSections(
      hr,
      { query: 'vacation entitlement' },
      { config, embedder: wording, audit: false },
    );
    expect(response.results[0]?.citation.sectionPath).toBe('Leave Policy > Annual Leave');
  });

  it('survives query text that looks like search syntax or has no content words', async () => {
    const syntax = await search(hr, "annual & | ! ( ) :* <-> leave ' \\ ; DROP TABLE documents");
    expect(slugs(syntax)).toContain('hr-employee-handbook');
    await expect(search(hr, 'what is it')).resolves.toBeDefined();
    await expect(search(hr, '  ???  ')).resolves.toBeDefined();
    expect((await query('SELECT count(*)::int AS n FROM documents')).rows[0]!.n).toBe(5);
  });
});

describe('retrieval: team authorization', () => {
  it('never returns restricted content to a team without access, and reveals nothing', async () => {
    const asked = 'Overtime is paid at 1.5 times the hourly rate on Sundays';
    const denied = await search(engineering, asked);
    const missing = await search(engineering, 'zebra quantum helicopter');

    expect(denied.results).toEqual([]);
    // (the response echoes the caller's own question, so check everything except that)
    expect(JSON.stringify({ ...denied, query: '' })).not.toMatch(/payroll|overtime|hourly/i);
    // "restricted" and "does not exist" look the same apart from the echoed question.
    expect({ ...denied, query: '' }).toEqual({ ...missing, query: '' });
  });

  it('returns each team only the documents it may read', async () => {
    const everything = 'employees annual leave overtime bonus budget outage severity';
    expect(new Set(slugs(await search(hr, everything))).has('finance-budget-guidelines')).toBe(
      false,
    );
    const financeSlugs = new Set(slugs(await search(finance, everything)));
    expect(financeSlugs.has('hr-payroll-procedures')).toBe(false);
    expect(financeSlugs.has('engineering-incident-runbook')).toBe(false);
    const engineeringSlugs = new Set(slugs(await search(engineering, everything)));
    for (const forbidden of [
      'hr-payroll-procedures',
      'hr-compensation-policy',
      'finance-budget-guidelines',
    ]) {
      expect(engineeringSlugs.has(forbidden)).toBe(false);
    }
  });

  it('honours sharing: a document shared with finance is found by finance only', async () => {
    const asked = 'target annual bonus for the CEO';
    expect(slugs(await search(finance, asked))).toContain('hr-compensation-policy');
    expect(slugs(await search(hr, asked))).toContain('hr-compensation-policy');
    expect(slugs(await search(engineering, asked))).not.toContain('hr-compensation-policy');
  });

  it('shows company-wide documents to every team', async () => {
    for (const team of [hr, finance, engineering]) {
      expect(slugs(await search(team, 'annual leave days'))).toContain('hr-employee-handbook');
    }
  });

  it('does not let an admin role bypass document access', async () => {
    const engineeringAdmin = { ...engineering, role: 'admin' as const };
    expect(await search(engineeringAdmin, 'overtime paid Sundays')).toMatchObject({ results: [] });
  });

  it('treats a restricted document with no team as unreadable by everyone', async () => {
    await query(`DELETE FROM document_teams WHERE document_id = $1`, [documentIds.budget]);
    expect(await search(finance, 'spending controls budget percent')).toMatchObject({
      results: [],
    });
  });

  it('keeps every authorization check inside SQL: forbidden ids load nothing', async () => {
    const forbidden = (
      await query<{ id: string }>('SELECT id FROM document_chunks WHERE document_id = $1', [
        documentIds.payroll,
      ])
    ).rows.map((r) => r.id);
    expect(forbidden.length).toBeGreaterThan(0);

    const loaded = await loadAuthorizedCandidates(getPool(), {
      teamId: engineering.teamId,
      model: 'fake-embed',
      vector: fakeVector('overtime'),
      terms: ['overtim'],
      chunkIds: forbidden,
    });
    expect(loaded).toEqual([]);

    const allowed = await loadAuthorizedCandidates(getPool(), {
      teamId: hr.teamId,
      model: 'fake-embed',
      vector: fakeVector('overtime'),
      terms: ['overtim'],
      chunkIds: forbidden,
    });
    expect(allowed.length).toBe(forbidden.length);
  });

  it('applies the limit after authorization, so hidden documents cannot crowd out results', async () => {
    // 40 engineering-only chunks sit closer to the question than anything HR may read.
    const target = fakeVector('overtime Sundays hourly');
    const pool = getPool();
    const version = (
      await query<{ id: string }>('SELECT current_version_id AS id FROM documents WHERE id = $1', [
        documentIds.runbook,
      ])
    ).rows[0]!.id;
    for (let i = 0; i < 40; i += 1) {
      const chunk = await pool.query<{ id: string }>(
        `INSERT INTO document_chunks (document_id, version_id, ordinal, content)
         VALUES ($1, $2, $3, 'secret runbook text') RETURNING id`,
        [documentIds.runbook, version, 1000 + i],
      );
      await pool.query(
        `INSERT INTO chunk_embeddings (chunk_id, model, embedding) VALUES ($1, 'fake-embed', $2)`,
        [chunk.rows[0]!.id, `[${target.join(',')}]`],
      );
    }

    const ids = await searchByVector(pool, {
      teamId: hr.teamId,
      model: 'fake-embed',
      vector: target,
      limit: 5,
    });
    expect(ids).toHaveLength(5);
    const owners = (
      await query<{ slug: string }>(
        `SELECT DISTINCT d.slug FROM document_chunks c JOIN documents d ON d.id = c.document_id
          WHERE c.id = ANY($1::uuid[])`,
        [ids],
      )
    ).rows.map((r) => r.slug);
    expect(owners).not.toContain('engineering-incident-runbook');
  });
});

describe('retrieval: versions and duplicates', () => {
  it('searches only the current version and cites its version number', async () => {
    const admin = { ...hr, role: 'admin' as const };
    await addDocumentVersion(
      {
        principal: admin,
        documentId: documentIds.payroll!,
        file: {
          buffer: md('Payroll Procedures', [
            '## Overtime',
            'Approved overtime is paid at 1.75 times the hourly rate. Quokka allowance applies.',
          ]),
          originalName: 'doc.md',
        },
      },
      { audit: { userId: hr.userId, teamId: hr.teamId }, embedder: createFakeEmbedder() },
    );

    const current = await search(hr, 'overtime paid hourly rate quokka allowance');
    const top = current.results.find((r) => r.citation.documentSlug === 'hr-payroll-procedures')!;
    expect(top.citation.version).toBe(2);
    expect(top.content).toContain('1.75');

    // Text that exists only in the superseded version can no longer be found.
    // (threshold 0: even a weak match to the old text must not appear at all)
    const old = await retrieveSections(
      hr,
      { query: 'salaries paid last working day of each month calendar' },
      { config: { ...config, minScore: 0 }, embedder: createFakeEmbedder(), audit: false },
    );
    expect(old.results.map((r) => r.content).join(' ')).not.toContain('last working day');
  });

  it('does not return text of a deleted document', async () => {
    await deleteDocument({ ...hr, role: 'admin' }, documentIds.payroll!, {
      userId: hr.userId,
      teamId: hr.teamId,
    });
    expect(await search(hr, 'overtime paid Sundays hourly')).toMatchObject({ results: [] });
  });

  it('returns identical text from two documents only once', async () => {
    await ingest(
      hr,
      md('Employee Handbook Copy', [
        '## Remote Work',
        'Employees may work remotely up to 3 days per week with manager approval.',
      ]),
      {
        visibility: 'company',
      },
    );
    const response = await search(hr, 'remote work days per week manager approval');
    const remote = response.results.filter((r) => r.content.includes('work remotely'));
    expect(remote).toHaveLength(1);
  });

  it('never returns the same chunk twice', async () => {
    const response = await retrieveSections(
      hr,
      { query: 'employees paid days per year' },
      { config: { ...config, minScore: 0 }, embedder: createFakeEmbedder(), audit: false },
    );
    const ids = response.results.map((r) => r.chunkId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('retrieval: failures', () => {
  it('reports an embedding outage as 503 instead of an empty result', async () => {
    await expect(
      search(hr, 'annual leave', undefined, createFailingEmbedder()),
    ).rejects.toMatchObject({ statusCode: 503, code: 'SERVICE_UNAVAILABLE' });
  });

  it('reports a database failure as 503 without leaking details', async () => {
    const wrongSize: Embedder = {
      ...createFakeEmbedder(),
      embedQuery: () => Promise.resolve([0.1, 0.2, 0.3]), // pgvector rejects the wrong dimension
    };
    const failure = await search(hr, 'annual leave', undefined, wrongSize).catch((e: unknown) => e);
    expect(failure).toMatchObject({ statusCode: 503, code: 'SERVICE_UNAVAILABLE' });
    expect((failure as Error).message).not.toMatch(/vector|dimension|sql/i);
  });

  it('runs read-only with a timeout and iterative index scanning', async () => {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN');
      await applyRetrievalSessionSettings(client, 1234);
      const settings = await client.query<{ timeout: string; scan: string; ro: string }>(
        `SELECT current_setting('statement_timeout') AS timeout,
                current_setting('hnsw.iterative_scan') AS scan,
                current_setting('transaction_read_only') AS ro`,
      );
      expect(settings.rows[0]).toEqual({ timeout: '1234ms', scan: 'strict_order', ro: 'on' });
      await expect(client.query('DELETE FROM documents')).rejects.toThrow(/read-only/);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    expect((await query('SELECT count(*)::int AS n FROM documents')).rows[0]!.n).toBe(5);
  });
});

describe('retrieval: audit trail', () => {
  it('records the search without storing the question text', async () => {
    await search(hr, 'What is the CEO bonus password hunter2?');
    const rows = (await query('SELECT * FROM audit_logs')).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'search.performed',
      outcome: 'success',
      team_id: hr.teamId,
    });
    expect(JSON.stringify(rows[0])).not.toMatch(/hunter2|password/i);
    expect(rows[0]!.metadata).toMatchObject({ queryLength: expect.any(Number) });
  });

  it('records failures', async () => {
    await search(hr, 'annual leave', undefined, createFailingEmbedder()).catch(() => undefined);
    expect((await query('SELECT outcome FROM audit_logs')).rows).toEqual([{ outcome: 'failure' }]);
  });
});

describe('query term extraction and keyword search', () => {
  it('stems and drops stop words, and only passes safe terms on', async () => {
    const terms = await extractQueryTerms(
      getPool(),
      'How many days of annual leave do employees get?',
    );
    expect(terms).toEqual(expect.arrayContaining(['annual', 'day', 'leav', 'employe']));
    expect(terms).not.toContain('of');
    for (const term of await extractQueryTerms(getPool(), "a & b | !c (d) :* ' <-> \\")) {
      expect(term).toMatch(/^[\p{L}\p{N}][\p{L}\p{N}._@-]*$/u);
    }
  });

  it('keyword search returns nothing for no terms', async () => {
    expect(await searchByKeyword(getPool(), { teamId: hr.teamId, terms: [], limit: 5 })).toEqual(
      [],
    );
  });
});
