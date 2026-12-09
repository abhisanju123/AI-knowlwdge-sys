import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { closePool, getPool } from '../db/pool.js';
import type { Principal } from '../modules/auth/auth.types.js';
import {
  evalQueriesSchema,
  evaluateAll,
  summarize,
  type EvalQuery,
  type EvalSplit,
} from '../modules/retrieval/evaluation.js';
import { loadRetrievalConfig } from '../modules/retrieval/retrieval.config.js';
import { retrieveSections } from '../modules/retrieval/retrieval.service.js';
import type { RetrievedSection } from '../modules/retrieval/retrieval.types.js';

const DEFAULT_FILE = fileURLToPath(
  new URL('../../../data/sample-documents/test-queries.json', import.meta.url),
);
const SWEEP = [0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6];

const USAGE = `Usage: npm run retrieval:eval -- [--file <queries.json>] [--threshold <0..1>] [--verbose]

  --file       labelled query set (default: data/sample-documents/test-queries.json)
  --threshold  relevance threshold to report on (default: RETRIEVAL_MIN_SCORE)
  --verbose    print every query with its best score

Runs every question as the team named in the file, through the real retrieval service
(authorization included), then reports quality per split ("tune" / "holdout") and a
threshold sweep. Requires the database with ingested documents and Ollama.
`;

async function principalFor(teamSlug: string): Promise<Principal> {
  const { rows } = await getPool().query<{ id: string }>('SELECT id FROM teams WHERE slug = $1', [
    teamSlug,
  ]);
  const team = rows[0];
  if (!team) throw new Error(`Unknown team in query file: ${teamSlug}`);
  // An evaluation principal, built server-side from the team row. It carries no API key.
  return { apiKeyId: 'eval', userId: 'eval', role: 'member', teamId: team.id, teamSlug };
}

const pad = (value: string | number, width: number) => String(value).padEnd(width);

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      file: { type: 'string' },
      threshold: { type: 'string' },
      verbose: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }

  const queries = evalQueriesSchema.parse(
    JSON.parse(await readFile(values.file ?? DEFAULT_FILE, 'utf8')),
  ) as EvalQuery[];
  const config = loadRetrievalConfig();
  const threshold = values.threshold === undefined ? config.minScore : Number(values.threshold);

  // Retrieve with the threshold disabled so the sweep can be computed from one run.
  const openConfig = { ...config, minScore: 0, maxLimit: 50 };
  const resultsById = new Map<string, RetrievedSection[]>();
  for (const query of queries) {
    const response = await retrieveSections(
      await principalFor(query.team),
      { query: query.question, limit: 10 },
      { config: openConfig, audit: false },
    );
    resultsById.set(query.id, response.results);
  }

  const splits: (EvalSplit | 'all')[] = ['tune', 'holdout', 'all'];
  const report = (splitName: EvalSplit | 'all', at: number) => {
    const subset = queries.filter((q) => splitName === 'all' || q.split === splitName);
    return summarize(evaluateAll(subset, resultsById, at));
  };

  if (values.verbose) {
    process.stdout.write('\nPer query (threshold applied):\n');
    for (const outcome of evaluateAll(queries, resultsById, threshold)) {
      process.stdout.write(
        `${outcome.passed ? 'ok  ' : 'FAIL'} ${pad(outcome.split, 8)}${pad(outcome.kind, 13)}` +
          `${pad(outcome.team, 12)}top=${pad(outcome.topScore?.toFixed(3) ?? '-', 7)}` +
          `rank=${pad(outcome.rank ?? '-', 3)}${outcome.question}\n`,
      );
    }
  }

  process.stdout.write(`\nQuality at threshold ${threshold}:\n`);
  for (const name of splits) {
    const s = report(name, threshold);
    process.stdout.write(
      `  ${pad(name, 8)}answerable n=${s.answerable.total} hit@1=${s.answerable.hitAt1} ` +
        `hit@3=${s.answerable.hitAt3} MRR=${s.answerable.mrr} | ` +
        `restricted n=${s.restricted.total} leaks=${s.restricted.leaks} empty=${s.restricted.empty} | ` +
        `out-of-scope n=${s.outOfScope.total} rejected=${s.outOfScope.rejected}\n`,
    );
  }

  process.stdout.write('\nThreshold sweep (tune split | holdout split):\n');
  process.stdout.write(
    '  thr    hit@3(t/h)   out-of-scope rejected(t/h)   restricted empty(t/h)\n',
  );
  for (const at of SWEEP) {
    const t = report('tune', at);
    const h = report('holdout', at);
    process.stdout.write(
      `  ${pad(at.toFixed(2), 7)}${pad(`${t.answerable.hitAt3}/${h.answerable.hitAt3}`, 13)}` +
        `${pad(`${t.outOfScope.rejected}/${t.outOfScope.total} | ${h.outOfScope.rejected}/${h.outOfScope.total}`, 29)}` +
        `${t.restricted.empty}/${t.restricted.total} | ${h.restricted.empty}/${h.restricted.total}\n`,
    );
  }

  const leaks = report('all', threshold).restricted.leaks;
  if (leaks > 0) {
    process.stderr.write(`\nAUTHORIZATION FAILURE: ${leaks} restricted question(s) leaked.\n`);
    process.exitCode = 1;
  }
}

main()
  .catch((err: unknown) => {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  })
  .finally(() => closePool());
