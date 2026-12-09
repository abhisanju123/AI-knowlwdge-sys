import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { closePool } from '../db/pool.js';
import { groundTruthSchema } from '../modules/evaluation/ragEvaluation.js';
import { renderEvaluationReport } from '../modules/evaluation/ragReport.js';
import { runRagEvaluation } from '../modules/evaluation/ragRunner.js';

const DEFAULT_FILE = fileURLToPath(
  new URL('../../../data/eval/ground-truth.json', import.meta.url),
);

const USAGE = `Usage: npm run eval:rag -- [--file <ground-truth.json>] [--ids Q1,Q2] [--report <report.md>] [--json <results.json>]

  --file    ground truth (default: data/eval/ground-truth.json)
  --ids     only run the questions with these ids
  --report  write the Markdown report to this path (for example docs/evaluation-report.md)
  --json    write the raw per-question results to this path

Asks every question as its team through the real retrieval service and the real agent
(authorization, Ollama chat and embedding models), scores the results against the ground truth
and prints a summary. It is slow: each question calls the chat model once or twice.
Requires the database with data/company-docs ingested (npm run docs:ingest -- --dir data/company-docs).
`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      file: { type: 'string' },
      ids: { type: 'string' },
      report: { type: 'string' },
      json: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }

  const truth = groundTruthSchema.parse(
    JSON.parse(await readFile(values.file ?? DEFAULT_FILE, 'utf8')),
  );
  const ids = values.ids?.split(',').map((id) => id.trim());
  const selected = ids ? truth.entries.filter((entry) => ids.includes(entry.id)) : truth.entries;

  const run = await runRagEvaluation(
    { ...truth, entries: selected },
    {
      onProgress: (done, total, entry) =>
        process.stdout.write(`[${done}/${total}] ${entry.id} ${entry.question}\n`),
    },
  );

  const report = renderEvaluationReport(run);
  if (values.report) {
    await mkdir(dirname(values.report), { recursive: true });
    await writeFile(values.report, report, 'utf8');
    process.stdout.write(`\nReport written to ${values.report}\n`);
  }
  if (values.json) {
    await mkdir(dirname(values.json), { recursive: true });
    await writeFile(values.json, `${JSON.stringify(run, null, 2)}\n`, 'utf8');
    process.stdout.write(`Results written to ${values.json}\n`);
  }
  process.stdout.write(`\n${report}\n`);

  const leaks =
    run.retrieval.restricted.leaks +
    run.answers.restricted.leaks +
    run.answers.unknown.leaks +
    run.access.leaks;
  if (leaks > 0) {
    process.stderr.write(`\nAUTHORIZATION FAILURE: ${leaks} restricted item(s) leaked.\n`);
    process.exitCode = 1;
  }
}

main()
  .catch((err: unknown) => {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  })
  .finally(() => closePool());
