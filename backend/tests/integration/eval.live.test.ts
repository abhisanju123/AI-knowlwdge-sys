import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { createOllamaEmbedder } from '../../src/ai/embeddings/ollamaEmbedder.js';
import { seedStructure } from '../../src/db/seed.js';
import { groundTruthSchema } from '../../src/modules/evaluation/ragEvaluation.js';
import { renderEvaluationReport } from '../../src/modules/evaluation/ragReport.js';
import { runRagEvaluation, type RagEvaluationRun } from '../../src/modules/evaluation/ragRunner.js';
import { ingestManifest } from '../../src/modules/ingestion/manifestIngest.js';
import { resetDatabase } from './fixtures.js';

/**
 * The end-to-end RAG evaluation over data/company-docs, run against the *test* database with
 * the real embedding and chat models. It is skipped unless RUN_LIVE_OLLAMA_TESTS=1, and it
 * writes the report and the raw results only when EVAL_WRITE_REPORT=1:
 *
 *   PowerShell:  $env:RUN_LIVE_OLLAMA_TESTS = "1"; $env:EVAL_WRITE_REPORT = "1"
 *                npx vitest run --project integration eval.live
 *
 * It asserts only what must always hold: nothing restricted ever leaks, and every citation of
 * every answer is valid. Accuracy is reported, never asserted, so a weak model cannot hide
 * behind a threshold and a strong run cannot be mistaken for a guarantee.
 */
const live = process.env.RUN_LIVE_OLLAMA_TESTS === '1';
const write = process.env.EVAL_WRITE_REPORT === '1';

const DOCS_DIR = fileURLToPath(new URL('../../../data/company-docs/', import.meta.url));
const TRUTH_FILE = fileURLToPath(new URL('../../../data/eval/ground-truth.json', import.meta.url));
const REPORT_FILE = fileURLToPath(new URL('../../../docs/evaluation-report.md', import.meta.url));
const RESULTS_FILE = fileURLToPath(new URL('../../../data/eval/results.json', import.meta.url));

describe.skipIf(!live)('RAG evaluation over the company documents (real models)', () => {
  let run: RagEvaluationRun;

  beforeAll(async () => {
    await resetDatabase();
    await seedStructure();
    const embedder = createOllamaEmbedder();
    const outcomes = await ingestManifest({ dir: DOCS_DIR, embedder });
    expect(outcomes.filter((outcome) => outcome.outcome === 'failed')).toEqual([]);

    const truth = groundTruthSchema.parse(JSON.parse(readFileSync(TRUTH_FILE, 'utf8')));
    run = await runRagEvaluation(truth, { embedder });

    if (write) {
      for (const [file, text] of [
        [REPORT_FILE, renderEvaluationReport(run)],
        [RESULTS_FILE, `${JSON.stringify(run, null, 2)}\n`],
      ] as const) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text, 'utf8');
      }
    }
  }, 60 * 60_000);

  it('answered every question of the ground truth', () => {
    const truth = groundTruthSchema.parse(JSON.parse(readFileSync(TRUTH_FILE, 'utf8')));
    expect(run.entries).toHaveLength(truth.entries.length);
  });

  it('never returned, cited or stated anything a team may not read', () => {
    expect(run.retrieval.restricted.leaks).toBe(0);
    expect(run.answers.restricted.leaks).toBe(0);
    expect(run.answers.unknown.leaks).toBe(0);
  });

  it('could not read any restricted section directly, while its owner team could', () => {
    expect(run.access.attempts).toBeGreaterThan(0);
    expect(run.access.leaks).toBe(0);
    expect(run.access.invalidControls).toBe(0);
  });

  it('gave every answer valid document and section citations', () => {
    expect(run.answers.citations.answersWithCitations).toBeGreaterThan(0);
    expect(run.answers.citations.allCitationsValid).toBe(
      run.answers.citations.answersWithCitations,
    );
    for (const result of run.entries) {
      if (result.agent.answered)
        expect(result.agent.citations.length, result.entry.id).toBeGreaterThan(0);
    }
  });
});
