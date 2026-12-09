import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';

/**
 * Starts the backend stack for the browser tests (backend/tests/e2e/stack.ts) and waits until it
 * is ready. The API keys it mints for the test users arrive on its stdout and are handed to the
 * tests through the environment of this run only: they are never written to disk.
 */

const READY = 'E2E_READY ';
const STARTUP_TIMEOUT_MS = process.env.E2E_MODE === 'real' ? 600_000 : 180_000;

export default async function globalSetup(): Promise<() => Promise<void>> {
  const backendDir = path.resolve(import.meta.dirname, '../../backend');
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'tests/e2e/stack.ts'], {
    cwd: backendDir,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr?.on('data', (chunk: Buffer) => process.stderr.write(chunk));

  const keys = await new Promise<Record<string, string>>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('The backend stack did not become ready in time')),
      STARTUP_TIMEOUT_MS,
    );
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`The backend stack exited before it was ready (code ${code})`));
    });
    createInterface({ input: child.stdout! }).on('line', (line) => {
      if (!line.startsWith(READY)) {
        process.stdout.write(`[stack] ${line}\n`);
        return;
      }
      clearTimeout(timer);
      resolve((JSON.parse(line.slice(READY.length)) as { keys: Record<string, string> }).keys);
    });
  });

  process.env.E2E_KEYS = JSON.stringify(keys);

  return () => {
    child.kill();
    return Promise.resolve();
  };
}
