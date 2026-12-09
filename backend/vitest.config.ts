import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        // Fast tests with no external services.
        extends: true,
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/unit/**/*.test.ts'],
          setupFiles: ['tests/setup.ts'],
        },
      },
      {
        // Tests against a real PostgreSQL + pgvector database (a dedicated *_test database,
        // created and migrated automatically). Requires `npm run db:up`.
        extends: true,
        test: {
          name: 'integration',
          environment: 'node',
          include: ['tests/integration/**/*.test.ts'],
          globalSetup: ['tests/integration/globalSetup.ts'],
          setupFiles: ['tests/setup.ts', 'tests/integration/setup.ts'],
          // Files share one database, so they must not run at the same time.
          fileParallelism: false,
        },
      },
    ],
  },
});
