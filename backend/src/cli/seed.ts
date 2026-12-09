import { env } from '../config/env.js';
import { closePool } from '../db/pool.js';
import { TEAMS, USERS, seedDevKeys, seedStructure } from '../db/seed.js';
import { logger } from '../shared/logger.js';

/** `npm run db:seed` - loads the development teams, users and keys (documents: `npm run docs:ingest`). */
async function main(): Promise<void> {
  if (env.NODE_ENV === 'production') {
    throw new Error('Refusing to run development seed data in production');
  }

  await seedStructure();
  logger.info({ teams: TEAMS.length, users: USERS.length }, 'Seed structure ready');

  const created = await seedDevKeys(({ teamSlug, userEmail, key }) => {
    // Printed once to the terminal (deliberately not through the logger). Only a hash is stored.
    process.stdout.write(`SEED_API_KEY team=${teamSlug} user=${userEmail} key=${key}\n`);
  });
  logger.info(
    { created },
    created > 0
      ? 'Development API keys created. They were printed once above and cannot be shown again.'
      : 'Development API keys already exist (only hashes are stored). Use `npm run apikey:create` for a new key.',
  );
}

main()
  .catch((err: unknown) => {
    logger.error({ err }, 'Seed failed');
    process.exitCode = 1;
  })
  .finally(() => closePool());
