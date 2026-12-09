import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

/**
 * Starts the REAL MCP server process the way a desktop client such as Claude Desktop does: a
 * child process that gets an environment (with the API key) and talks over stdin/stdout.
 */

export const BACKEND_DIR = resolve(import.meta.dirname, '../..');
export const SERVER_ARGS = ['--import', 'tsx', 'src/cli/mcpStdio.ts'];
export const STARTUP_TIMEOUT_MS = 60_000;

/** The environment a client configures: everything the server needs, plus the key (or none). */
export function serverEnv(
  key: string | undefined,
  extra: Record<string, string> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined) env[name] = value;
  }
  delete env.MCP_API_KEY;
  if (key !== undefined) env.MCP_API_KEY = key;
  return { ...env, ...extra };
}

/** Connects a real MCP client to a freshly started server process. */
export async function connectStdio(key: string | undefined): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: SERVER_ARGS,
    cwd: BACKEND_DIR,
    env: serverEnv(key),
    stderr: 'pipe',
  });
  const client = new Client({ name: 'stdio-test-client', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

export interface RawRun {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Starts the server, optionally sends one line to it, and waits for it to exit. */
export function runRaw(env: Record<string, string>, firstMessage?: string): Promise<RawRun> {
  return new Promise((resolveRun, reject) => {
    const child = spawn(process.execPath, SERVER_ARGS, { cwd: BACKEND_DIR, env });
    let stdout = '';
    let stderr = '';
    let sent = false;
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`server did not finish in time\nstderr: ${stderr}`));
    }, STARTUP_TIMEOUT_MS);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
      // After the first reply, disconnect the way a client does: close stdin.
      if (firstMessage && !sent && stdout.includes('\n')) {
        sent = true;
        child.stdin.end();
      }
    });
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolveRun({ code, stdout, stderr });
    });

    if (firstMessage) child.stdin.write(`${firstMessage}\n`);
    else child.stdin.end();
  });
}
