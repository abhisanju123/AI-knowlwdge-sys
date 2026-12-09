import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createOllamaEmbedder } from '../../src/ai/embeddings/ollamaEmbedder.js';
import { getPool } from '../../src/db/pool.js';
import { seedStructure } from '../../src/db/seed.js';
import type { Principal } from '../../src/modules/auth/auth.types.js';
import { ingestManifest } from '../../src/modules/ingestion/manifestIngest.js';
import {
  evalQueriesSchema,
  evaluateAll,
  summarize,
  type EvalQuery,
} from '../../src/modules/retrieval/evaluation.js';
import { loadRetrievalConfig } from '../../src/modules/retrieval/retrieval.config.js';
import { retrieveSections } from '../../src/modules/retrieval/retrieval.service.js';
import type { RetrievedSection } from '../../src/modules/retrieval/retrieval.types.js';
import { resetDatabase } from './fixtures.js';

/**
 * Retrieval quality with the REAL embedding model over the sample documents. Skipped unless
 * RUN_LIVE_OLLAMA_TESTS=1 (needs Ollama with nomic-embed-text):
 *
 *   PowerShell:  $env:RUN_LIVE_OLLAMA_TESTS = "1"; npm run test:live -w backend
 *
 * The same labelled questions power `npm run retrieval:eval`, which also prints a threshold
 * sweep. The bounds below are deliberately a little looser than the measured results so
 * a harmless wobble in the embedding model does not fail the build, while a real regression
 * (or any authorization leak) does.
 */
const live = process.env.RUN_LIVE_OLLAMA_TESTS === '1';
const SAMPLE_DIR = fileURLToPath(new URL('../../../data/sample-documents/', import.meta.url));

async function principalFor(teamSlug: string): Promise<Principal> {
  const { rows } = await getPool().query<{ id: string }>('SELECT id FROM teams WHERE slug = $1', [
    teamSlug,
  ]);
  return { apiKeyId: 'live', userId: 'live', role: 'member', teamId: rows[0]!.id, teamSlug };
}

describe.skipIf(!live)('live retrieval quality (nomic-embed-text)', () => {
  let queries: EvalQuery[];
  const resultsById = new Map<string, RetrievedSection[]>();
  const config = loadRetrievalConfig();

  beforeAll(async () => {
    await resetDatabase();
    await seedStructure();
    const embedder = createOllamaEmbedder();
    await ingestManifest({ dir: SAMPLE_DIR, embedder });

    queries = evalQueriesSchema.parse(
      JSON.parse(await readFile(`${SAMPLE_DIR}test-queries.json`, 'utf8')),
    ) as EvalQuery[];
    for (const query of queries) {
      const response = await retrieveSections(
        await principalFor(query.team),
        { query: query.question, limit: 10 },
        { config: { ...config, minScore: 0, maxLimit: 50 }, embedder, audit: false },
      );
      resultsById.set(query.id, response.results);
    }
  }, 300_000);

  it('never returns a section of a document the team may not read', () => {
    const leaks = evaluateAll(queries, resultsById, config.minScore).filter((o) => o.leaked);
    expect(leaks.map((o) => o.id)).toEqual([]);
  });

  it('finds the right section in the top 3 for answerable questions', () => {
    for (const split of ['tune', 'holdout'] as const) {
      const outcomes = evaluateAll(
        queries.filter((q) => q.split === split),
        resultsById,
        config.minScore,
      );
      const summary = summarize(outcomes).answerable;
      expect(summary.hitAt3, split).toBeGreaterThanOrEqual(0.9);
      expect(summary.mrr, split).toBeGreaterThanOrEqual(0.85);
    }
  });

  it('returns nothing for questions the team cannot read', () => {
    const outcomes = evaluateAll(queries, resultsById, config.minScore);
    const missed = outcomes.filter((o) => o.kind === 'restricted' && !o.passed).map((o) => o.id);
    expect(missed).toEqual([]);
  });

  /**
   * A score threshold cannot separate every unanswerable question from every answerable one:
   * these two out-of-scope questions share a topic with a real document ("company car" with
   * the expense policy, "CEO salary" with executive compensation) and score above the
   * threshold. Retrieval returning them is accepted; the agent's answerability check and
   * citation validation are what refuse them, and agent.live.test.ts asserts that. The list is
   * deliberately explicit so any NEW out-of-scope miss fails this test.
   */
  const KNOWN_NEAR_MISSES = ['fresh-oos-car', 'fresh-oos-ceo-salary'];

  it('returns nothing for out-of-scope questions, apart from the known near-misses', () => {
    const outcomes = evaluateAll(queries, resultsById, config.minScore);
    const missed = outcomes
      .filter((o) => o.kind === 'out_of_scope' && !o.passed && !KNOWN_NEAR_MISSES.includes(o.id))
      .map((o) => o.id);
    expect(missed).toEqual([]);
  });
});
