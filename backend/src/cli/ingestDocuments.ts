import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { closePool } from '../db/pool.js';
import { ingestManifest } from '../modules/ingestion/manifestIngest.js';

const DEFAULT_DIR = fileURLToPath(new URL('../../../data/sample-documents/', import.meta.url));

const USAGE = `Usage: npm run docs:ingest -- [--dir <folder>]

  --dir   folder containing manifest.json and the documents (default: data/sample-documents)

Idempotent: unchanged files are skipped, changed files become a new version.
Requires the database (db:migrate, db:seed) and Ollama with the embedding model installed.
`;

/** `npm run docs:ingest` - loads the documents listed in a manifest through the real pipeline. */
async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { dir: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    process.stdout.write(USAGE);
    return;
  }

  const results = await ingestManifest({ dir: values.dir ?? DEFAULT_DIR });

  for (const result of results) {
    const detail =
      result.outcome === 'failed'
        ? result.error
        : [
            result.slug,
            result.versionNumber && `v${result.versionNumber}`,
            result.chunks && `${result.chunks} chunks`,
          ]
            .filter(Boolean)
            .join(' ');
    process.stdout.write(
      `${result.outcome.toUpperCase().padEnd(12)} ${result.file}  ${detail ?? ''}\n`,
    );
  }

  const failed = results.filter((result) => result.outcome === 'failed').length;
  process.stdout.write(`\n${results.length - failed}/${results.length} documents processed.\n`);
  if (failed > 0) process.exitCode = 1;
}

main()
  .catch((err: unknown) => {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  })
  .finally(() => closePool());
