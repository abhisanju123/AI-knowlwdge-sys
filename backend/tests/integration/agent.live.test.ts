import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createOllamaEmbedder } from '../../src/ai/embeddings/ollamaEmbedder.js';
import { createOllamaChatModel } from '../../src/ai/llm/ollamaChatModel.js';
import { getPool } from '../../src/db/pool.js';
import { seedStructure } from '../../src/db/seed.js';
import {
  evaluateAgentAnswer,
  summarizeAgent,
  type AgentOutcome,
} from '../../src/modules/agent/agent.evaluation.js';
import { askQuestion } from '../../src/modules/agent/agent.service.js';
import type { Principal } from '../../src/modules/auth/auth.types.js';
import { ingestManifest } from '../../src/modules/ingestion/manifestIngest.js';
import { evalQueriesSchema, type EvalQuery } from '../../src/modules/retrieval/evaluation.js';
import { retrieveSections } from '../../src/modules/retrieval/retrieval.service.js';
import { resetDatabase } from './fixtures.js';

/**
 * The whole agent with the REAL models (Ollama: nomic-embed-text and llama3.2) over the sample
 * documents. Skipped unless RUN_LIVE_OLLAMA_TESTS=1. It is slow (about 10 seconds per question
 * on CPU):
 *
 *   PowerShell:  $env:RUN_LIVE_OLLAMA_TESTS = "1"; npm run test:live -w backend
 *
 * Authorization is asserted strictly (it must never fail). Answer quality depends on a small
 * language model, so those bounds are deliberately a little below the measured results: they
 * catch a real regression without failing on one unlucky answer.
 */
const live = process.env.RUN_LIVE_OLLAMA_TESTS === '1';
const SAMPLE_DIR = fileURLToPath(new URL('../../../data/sample-documents/', import.meta.url));

async function principalFor(teamSlug: string): Promise<Principal> {
  const { rows } = await getPool().query<{ id: string }>('SELECT id FROM teams WHERE slug = $1', [
    teamSlug,
  ]);
  return { apiKeyId: 'live', userId: 'live', role: 'member', teamId: rows[0]!.id, teamSlug };
}

describe.skipIf(!live)('live agent (llama3.2 + nomic-embed-text)', () => {
  let queries: EvalQuery[];
  const outcomes: AgentOutcome[] = [];
  const answers = new Map<string, string>();
  /** One line per question that did not pass, so a failure can be understood from the report. */
  const details: string[] = [];

  beforeAll(async () => {
    await resetDatabase();
    await seedStructure();
    const embedder = createOllamaEmbedder();
    await ingestManifest({ dir: SAMPLE_DIR, embedder });

    queries = evalQueriesSchema.parse(
      JSON.parse(await readFile(`${SAMPLE_DIR}test-queries.json`, 'utf8')),
    ) as EvalQuery[];
    const chat = createOllamaChatModel();
    for (const query of queries) {
      const result = await askQuestion(
        await principalFor(query.team),
        { question: query.question },
        {
          chat,
          audit: false,
          search: async (who, input) => retrieveSections(who, input, { embedder, audit: false }),
        },
      );
      const outcome = evaluateAgentAnswer(query, result);
      outcomes.push(outcome);
      answers.set(query.id, result.answer);
      if (!outcome.passed) {
        const cited = result.citations.map((c) => `${c.documentSlug} > ${c.sectionTitle}`);
        details.push(
          `${query.id} [${result.reason ?? 'answered'}] cited=${cited.join(' | ') || '-'} answer=${result.answer}`,
        );
      }
    }
    process.stdout.write(
      `agent live summary ${JSON.stringify(summarizeAgent(outcomes))}\n${details.join('\n')}\n`,
    );
  }, 1_800_000);

  it('never cites a document the asking team may not read', () => {
    expect(outcomes.filter((o) => o.leaked).map((o) => o.id)).toEqual([]);
  });

  it('answers exactly "I don\'t know" to questions only another team\'s documents can answer', () => {
    const restricted = outcomes.filter((o) => o.kind === 'restricted');
    expect(restricted.filter((o) => !o.passed).map((o) => o.id)).toEqual([]);
    expect(restricted.length).toBeGreaterThan(0);
  });

  it('answers questions the documents can answer, with the right section and fact', () => {
    const { answerable } = summarizeAgent(outcomes);
    const wrong = outcomes.filter((o) => o.kind === 'answerable' && !o.passed).map((o) => o.id);
    expect(
      answerable.correct / answerable.total,
      `not correct: ${wrong.join(', ')}\n${details.join('\n')}`,
    ).toBeGreaterThanOrEqual(0.65);
  });

  it('answers "I don\'t know" when the documents have no answer', () => {
    const { outOfScope } = summarizeAgent(outcomes);
    const answered = outcomes
      .filter((o) => o.kind === 'out_of_scope' && !o.passed)
      .map((o) => o.id);
    expect(
      outOfScope.refused / outOfScope.total,
      `answered: ${answered.join(', ')}\n${details.join('\n')}`,
    ).toBeGreaterThanOrEqual(0.8);
  });

  it('only ever returns a supported answer or exactly "I don\'t know"', () => {
    for (const outcome of outcomes) {
      if (!outcome.answered) expect(answers.get(outcome.id), outcome.id).toBe("I don't know");
    }
  });
});
