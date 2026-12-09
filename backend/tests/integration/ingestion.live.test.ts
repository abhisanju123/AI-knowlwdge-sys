import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createOllamaEmbedder } from '../../src/ai/embeddings/ollamaEmbedder.js';
import { baseUrl } from '../../src/ai/ollama/ollamaClient.js';
import { createApp } from '../../src/app.js';
import { getPool } from '../../src/db/pool.js';
import { seedStructure } from '../../src/db/seed.js';
import { ingestManifest } from '../../src/modules/ingestion/manifestIngest.js';
import { buildPdf } from '../helpers/documentFiles.js';
import { createAdminKey, resetDatabase } from './fixtures.js';

/**
 * End-to-end ingestion with the REAL embedding model. Skipped unless RUN_LIVE_OLLAMA_TESTS=1
 * (it needs Ollama running with nomic-embed-text, and takes a few seconds):
 *
 *   PowerShell:  $env:RUN_LIVE_OLLAMA_TESTS = "1"; npm run test:live -w backend
 */
const live = process.env.RUN_LIVE_OLLAMA_TESTS === '1';
const SAMPLE_DIR = fileURLToPath(new URL('../../../data/sample-documents/', import.meta.url));

async function embedQuery(text: string): Promise<string> {
  const response = await fetch(`${baseUrl}/api/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'nomic-embed-text', input: [`search_query: ${text}`] }),
  });
  const body = (await response.json()) as { embeddings: number[][] };
  return `[${body.embeddings[0]!.join(',')}]`;
}

async function topSections(question: string, limit = 3): Promise<string[]> {
  const { rows } = await getPool().query<{ label: string }>(
    `SELECT d.slug || ' / ' || s.section_path AS label
       FROM chunk_embeddings e
       JOIN document_chunks c ON c.id = e.chunk_id
       JOIN document_sections s ON s.id = c.section_id
       JOIN documents d ON d.id = c.document_id
      ORDER BY e.embedding <=> $1::vector
      LIMIT $2`,
    [await embedQuery(question), limit],
  );
  return rows.map((row) => row.label);
}

describe.skipIf(!live)('live ingestion with Ollama (nomic-embed-text)', () => {
  beforeAll(async () => {
    await resetDatabase();
    await seedStructure();
  });

  it('ingests every sample document with real embeddings', async () => {
    const results = await ingestManifest({ dir: SAMPLE_DIR, embedder: createOllamaEmbedder() });

    expect(results.map((r) => `${r.file}:${r.outcome}`)).toEqual(
      results.map((r) => `${r.file}:created`),
    );
    const counts = await getPool().query(
      `SELECT (SELECT count(*) FROM document_chunks)::int AS chunks,
              (SELECT count(*) FROM chunk_embeddings WHERE model = 'nomic-embed-text')::int AS vectors`,
    );
    expect(counts.rows[0]?.chunks).toBeGreaterThan(30);
    expect(counts.rows[0]?.vectors).toBe(counts.rows[0]?.chunks);
  }, 120_000);

  it('ingests a PDF uploaded through the REST API and makes it searchable', async () => {
    const { key } = await createAdminKey('hr', 'live.admin@test.example');
    const pdf = await buildPdf([
      [
        { text: 'Pet Policy', size: 20, bold: true },
        { text: 'Dogs in the Office', size: 14, bold: true },
        {
          text: 'Employees may bring well-behaved dogs to the office on Fridays after registering with facilities.',
        },
      ],
    ]);

    const res = await request(createApp())
      .post('/api/v1/admin/documents')
      .set('Authorization', `Bearer ${key}`)
      .field('category', 'policy')
      .attach('file', pdf, 'pets.pdf');

    expect(res.status).toBe(201);
    expect(res.body.stats.pages).toBe(1);
    expect((await topSections('Can I bring my dog to work?', 1))[0]).toBe(
      'hr-pet-policy / Dogs in the Office',
    );
  }, 60_000);

  it.each([
    [
      'How many days of annual leave do employees get?',
      'hr-employee-handbook / Leave Policy > Annual Leave',
    ],
    [
      'What is the meal allowance when travelling?',
      'finance-expense-policy / 3. Meals and Entertainment',
    ],
    [
      'How quickly must we respond to a Sev1 incident?',
      'engineering-incident-runbook / Severity Levels',
    ],
    [
      'How often must secrets be rotated?',
      'engineering-secure-coding-standard / Secrets Management',
    ],
  ])(
    'retrieves the right section for: %s',
    async (question, expected) => {
      const top = await topSections(question, 3);
      expect(top).toContain(expected);
    },
    30_000,
  );
});
