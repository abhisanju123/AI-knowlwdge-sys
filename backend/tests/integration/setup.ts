import { afterAll, inject } from 'vitest';

// Point the application at the dedicated test database BEFORE any src/ module reads the
// environment. (tests/setup.ts has already set the other fake variables.)
process.env.DATABASE_URL = inject('testDatabaseUrl');

afterAll(async () => {
  const { closePool } = await import('../../src/db/pool.js');
  await closePool();
});
