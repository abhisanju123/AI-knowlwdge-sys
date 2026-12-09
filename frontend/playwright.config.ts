import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests against the real stack: the real backend and database (started by
 * e2e/globalSetup.ts through backend/tests/e2e/stack.ts), the real frontend (Vite, below).
 * Only the language model behind Ollama is replaced by a deterministic stand-in, unless
 * E2E_MODE=real is set (README screenshots).
 *
 * Uses the Microsoft Edge or Google Chrome that is installed on the machine, so no browser
 * download is needed. Set E2E_BROWSER=chrome to use Chrome.
 *
 *   npm run test:e2e            (from the repository root or from frontend/)
 */
const FRONTEND_PORT = 5174;
const BACKEND_PORT = 4311;
const real = process.env.E2E_MODE === 'real';
const channel = process.env.E2E_BROWSER === 'chrome' ? 'chrome' : 'msedge';

export default defineConfig({
  testDir: './e2e',
  // One database, one set of keys: tests run in order, in one worker.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: real ? 240_000 : 60_000,
  expect: { timeout: real ? 120_000 : 10_000 },
  reporter: [['list']],
  globalSetup: './e2e/globalSetup.ts',
  outputDir: './test-results',
  use: {
    baseURL: `http://localhost:${FRONTEND_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: channel, use: { ...devices['Desktop Edge'], channel } }],
  webServer: {
    command: `npx vite --port ${FRONTEND_PORT} --strictPort`,
    url: `http://localhost:${FRONTEND_PORT}`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: { VITE_DEV_PROXY_TARGET: `http://127.0.0.1:${BACKEND_PORT}` },
  },
});
