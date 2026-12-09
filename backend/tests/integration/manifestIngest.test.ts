import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { getPool } from '../../src/db/pool.js';
import { seedDevKeys, seedStructure } from '../../src/db/seed.js';
import { ingestManifest } from '../../src/modules/ingestion/manifestIngest.js';
import { createFakeEmbedder } from '../helpers/fakeEmbedder.js';
import { resetDatabase } from './fixtures.js';

const SAMPLE_DIR = fileURLToPath(new URL('../../../data/sample-documents/', import.meta.url));
const app = createApp();
const query = (text: string, params?: unknown[]) => getPool().query(text, params);

const keys = new Map<string, string>(); // user e-mail prefix -> raw key

async function slugsVisibleTo(userPrefix: string): Promise<string[]> {
  const res = await request(app)
    .get('/api/v1/documents')
    .set('Authorization', `Bearer ${keys.get(userPrefix)}`);
  expect(res.status).toBe(200);
  return res.body.documents.map((d: { slug: string }) => d.slug).sort();
}

describe('sample documents (data/sample-documents)', () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedStructure();
    keys.clear();
    await seedDevKeys(({ userEmail, key }) => keys.set(userEmail.split('@')[0]!, key));
  });

  it('ingests all sample documents end to end with the owner team, access and metadata from the manifest', async () => {
    const results = await ingestManifest({ dir: SAMPLE_DIR, embedder: createFakeEmbedder() });

    expect(results.map((r) => r.outcome)).toEqual(Array(8).fill('created'));
    expect(results.every((r) => (r.chunks ?? 0) > 0)).toBe(true);

    const docs = await query(
      `SELECT d.slug, d.title, d.category, d.visibility, d.status, ot.slug AS owner,
              to_char(v.effective_date, 'YYYY-MM-DD') AS effective, v.mime_type,
              ARRAY(SELECT t.slug FROM document_teams dt JOIN teams t ON t.id = dt.team_id
                     WHERE dt.document_id = d.id ORDER BY t.slug) AS teams
         FROM documents d
         JOIN teams ot ON ot.id = d.owner_team_id
         JOIN document_versions v ON v.id = d.current_version_id
        ORDER BY d.slug`,
    );
    const bySlug = new Map(docs.rows.map((r) => [r.slug as string, r]));

    expect([...bySlug.keys()]).toEqual([
      'engineering-incident-runbook',
      'engineering-oncall-handbook',
      'engineering-secure-coding-standard',
      'finance-budget-guidelines',
      'finance-expense-policy',
      'hr-employee-handbook',
      'hr-executive-compensation-policy',
      'hr-payroll-procedures',
    ]);
    expect(docs.rows.every((r) => r.status === 'ready')).toBe(true);

    expect(bySlug.get('hr-executive-compensation-policy')).toMatchObject({
      owner: 'hr',
      visibility: 'restricted',
      teams: ['finance', 'hr'],
      effective: '2026-03-01',
      mime_type: 'application/pdf',
    });
    expect(bySlug.get('hr-employee-handbook')).toMatchObject({
      visibility: 'company',
      teams: [],
      mime_type: 'text/markdown',
    });
    expect(bySlug.get('hr-payroll-procedures')?.mime_type).toContain('wordprocessingml');
    expect(bySlug.get('finance-expense-policy')).toMatchObject({
      category: 'finance',
      effective: '2026-01-15',
    });

    // every chunk has a vector, and every vector belongs to a current-version chunk
    const orphans = await query(
      `SELECT (SELECT count(*) FROM document_chunks) AS chunks, (SELECT count(*) FROM chunk_embeddings) AS vectors`,
    );
    expect(Number(orphans.rows[0].chunks)).toBe(Number(orphans.rows[0].vectors));
  });

  it('gives every team exactly the documents it is allowed to see', async () => {
    await ingestManifest({ dir: SAMPLE_DIR, embedder: createFakeEmbedder() });

    const company = [
      'engineering-secure-coding-standard',
      'finance-expense-policy',
      'hr-employee-handbook',
    ];
    expect(await slugsVisibleTo('hr.user')).toEqual(
      [...company, 'hr-executive-compensation-policy', 'hr-payroll-procedures'].sort(),
    );
    expect(await slugsVisibleTo('finance.user')).toEqual(
      [...company, 'finance-budget-guidelines', 'hr-executive-compensation-policy'].sort(),
    );
    expect(await slugsVisibleTo('engineering.user')).toEqual(
      [...company, 'engineering-incident-runbook', 'engineering-oncall-handbook'].sort(),
    );
  });

  it('is idempotent: running again changes nothing', async () => {
    await ingestManifest({ dir: SAMPLE_DIR, embedder: createFakeEmbedder() });
    const before = await query(
      'SELECT (SELECT count(*) FROM document_versions) v, (SELECT count(*) FROM document_chunks) c',
    );

    const again = await ingestManifest({ dir: SAMPLE_DIR, embedder: createFakeEmbedder() });

    expect(again.map((r) => r.outcome)).toEqual(Array(8).fill('unchanged'));
    const after = await query(
      'SELECT (SELECT count(*) FROM document_versions) v, (SELECT count(*) FROM document_chunks) c',
    );
    expect(after.rows[0]).toEqual(before.rows[0]);
  });

  describe('when a file changes', () => {
    let dir: string;

    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'ska-samples-'));
      await cp(SAMPLE_DIR, dir, { recursive: true });
    });

    afterEach(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    it('re-ingests only the changed file as a new version', async () => {
      await ingestManifest({ dir, embedder: createFakeEmbedder() });

      const file = join(dir, 'hr/employee-handbook.md');
      const original = await readFile(file, 'utf8');
      await writeFile(
        file,
        original.replace('25 days of paid annual leave', '28 days of paid annual leave'),
      );

      const results = await ingestManifest({ dir, embedder: createFakeEmbedder() });

      expect(
        results.filter((r) => r.outcome === 'new_version').map((r) => [r.file, r.versionNumber]),
      ).toEqual([['hr/employee-handbook.md', 2]]);
      expect(results.filter((r) => r.outcome === 'unchanged')).toHaveLength(7);

      // search now sees the new text only; the old text survives as history
      const current = await query(
        `SELECT count(*)::int AS n FROM chunk_embeddings e JOIN document_chunks c ON c.id = e.chunk_id
          WHERE c.content LIKE '%28 days%' OR c.content LIKE '%25 days of paid annual%'`,
      );
      expect(current.rows[0]?.n).toBe(1);
      const history = await query(
        `SELECT count(*)::int AS n FROM document_chunks WHERE content LIKE '%25 days of paid annual%'`,
      );
      expect(history.rows[0]?.n).toBe(1);
    });

    it('reports a failure for one file without stopping the others', async () => {
      await writeFile(join(dir, 'hr/employee-handbook.md'), Buffer.from([0xff, 0xfe, 0x00, 0x00])); // not text

      const results = await ingestManifest({ dir, embedder: createFakeEmbedder() });

      expect(results.filter((r) => r.outcome === 'failed').map((r) => r.file)).toEqual([
        'hr/employee-handbook.md',
      ]);
      expect(results.filter((r) => r.outcome === 'created')).toHaveLength(7);
    });

    it('refuses manifest entries that point outside the documents folder', async () => {
      const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as {
        file: string;
      }[];
      manifest[0]!.file = '../outside.md';
      await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));

      const results = await ingestManifest({ dir, embedder: createFakeEmbedder() });

      expect(results[0]).toMatchObject({
        outcome: 'failed',
        error: expect.stringContaining('escapes'),
      });
    });
  });
});
