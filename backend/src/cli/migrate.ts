import { closePool, getPool } from '../db/pool.js';
import { runMigrations } from '../db/migrator.js';
import { logger } from '../shared/logger.js';

/** `npm run db:migrate` - applies every pending SQL migration. */
async function main(): Promise<void> {
  const result = await runMigrations(getPool());
  logger.info(
    { applied: result.applied, alreadyApplied: result.alreadyApplied.length },
    result.applied.length > 0 ? 'Migrations applied' : 'Database is up to date',
  );
}

main()
  .catch((err: unknown) => {
    logger.error({ err }, 'Migration failed');
    process.exitCode = 1;
  })
  .finally(() => closePool());
