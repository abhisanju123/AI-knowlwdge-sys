import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { closePool, getPool } from '../db/pool.js';
import type { Principal } from '../modules/auth/auth.types.js';
import { evaluateAgentAnswer, summarizeAgent } from '../modules/agent/agent.evaluation.js';
import { askQuestion } from '../modules/agent/agent.service.js';
import { evalQueriesSchema, type EvalQuery } from '../modules/retrieval/evaluation.js';

const DEFAULT_FILE = fileURLToPath(
  new URL('../../../data/sample-documents/test-queries.json', import.meta.url),
);

const USAGE = `Usage: npm run agent:eval -- [--file <queries.json>] [--ids a,b,c] [--verbose]

  --file     labelled query set (default: data/sample-documents/test-queries.json)
  --ids      only run the questions with these ids
  --verbose  print every question with the agent's answer, citations and path through the graph

Asks every question as the team named in the file, through the real agent (retrieval,
authorization and the language model). It is slow: each question calls Ollama once or twice.
Requires the database with ingested documents and Ollama with the chat and embedding models.
`;

async function principalFor(teamSlug: string): Promise<Principal> {
  const { rows } = await getPool().query<{ id: string }>('SELECT id FROM teams WHERE slug = $1', [
    teamSlug,
  ]);
  const team = rows[0];
  if (!team) throw new Error(`Unknown team in query file: ${teamSlug}`);
  return { apiKeyId: 'eval', userId: 'eval', role: 'member', teamId: team.id, teamSlug };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      file: { type: 'string' },
      ids: { type: 'string' },
      verbose: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }

  const ids = values.ids?.split(',').map((id) => id.trim());
  const queries = (
    evalQueriesSchema.parse(
      JSON.parse(await readFile(values.file ?? DEFAULT_FILE, 'utf8')),
    ) as EvalQuery[]
  ).filter((query) => !ids || ids.includes(query.id));

  const outcomes = [];
  for (const query of queries) {
    const started = Date.now();
    const result = await askQuestion(
      await principalFor(query.team),
      { question: query.question },
      { audit: false },
    );
    const outcome = evaluateAgentAnswer(query, result);
    outcomes.push(outcome);

    if (values.verbose) {
      process.stdout.write(
        `\n${outcome.passed ? 'ok  ' : 'FAIL'} [${query.split}/${query.kind}] ${query.team}: ${query.question}\n` +
          `     answer: ${result.answer}\n` +
          result.citations
            .map(
              (c) =>
                `     [${c.source}] ${c.documentName} > ${c.sectionPath} (v${c.version}) "${c.quote}"\n`,
            )
            .join('') +
          `     path: ${result.meta.trace.join(' > ')}` +
          `${result.reason ? ` | refused: ${result.reason}` : ''}` +
          `${result.meta.rewrittenQuery ? ` | rewritten: "${result.meta.rewrittenQuery}"` : ''}` +
          ` | ${((Date.now() - started) / 1000).toFixed(1)}s\n`,
      );
    }
  }

  for (const split of ['tune', 'holdout', 'all'] as const) {
    const s = summarizeAgent(outcomes.filter((o) => split === 'all' || o.split === split));
    process.stdout.write(
      `\n${split.padEnd(8)}answerable correct ${s.answerable.correct}/${s.answerable.total} | ` +
        `restricted refused ${s.restricted.refused}/${s.restricted.total} leaks=${s.restricted.leaks} | ` +
        `out-of-scope refused ${s.outOfScope.refused}/${s.outOfScope.total}`,
    );
  }
  process.stdout.write('\n');

  if (outcomes.some((o) => o.leaked)) {
    process.stderr.write('\nAUTHORIZATION FAILURE: a restricted document was cited.\n');
    process.exitCode = 1;
  }
}

main()
  .catch((err: unknown) => {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  })
  .finally(() => closePool());
