import { randomUUID } from 'node:crypto';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getPool } from '../../src/db/pool.js';
import { TOOL_NAMES } from '../../src/modules/mcp/mcp.tools.js';
import { createDocument } from '../../src/modules/ingestion/ingestion.service.js';
import { createFakeEmbedder } from '../helpers/fakeEmbedder.js';
import { connectStdio, runRaw, serverEnv, STARTUP_TIMEOUT_MS } from '../helpers/mcpStdioClient.js';
import { createFixtures, resetDatabase, type Fixtures } from './fixtures.js';

/**
 * These tests start the REAL server process, exactly the way Claude Desktop does (a child process
 * with an environment and nothing else) and talk to it over real stdin/stdout pipes.
 *
 * `search_knowledge` is not exercised here: it needs the embedding model, which a separate
 * process cannot replace with a fake. It is covered in mcp.live.test.ts and, in-process, in
 * mcp.test.ts.
 */

const HANDBOOK = Buffer.from(
  '# Employee Handbook\n\nEffective Date: 1 March 2026\n\n## Annual Leave\n\nFull-time employees receive 25 days of paid annual leave per year.',
);
const PAYROLL = Buffer.from(
  '# Payroll Procedures\n\nEffective Date: 1 March 2026\n\n## Overtime\n\nApproved overtime is paid at 1.5 times the hourly rate on Sundays.',
);

let fx: Fixtures;
let documents: { handbook: string; payroll: string };
const openClients: Client[] = [];

async function connect(key: string | undefined): Promise<Client> {
  const client = await connectStdio(key);
  openClients.push(client);
  return client;
}

const INITIALIZE = JSON.stringify({
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'raw-test', version: '1.0.0' },
  },
});

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  await getPool().query('DELETE FROM documents');

  const hrAdmin = {
    apiKeyId: 'test',
    userId: fx.users.hrAdmin.id,
    role: 'admin' as const,
    teamId: fx.teams.hr.id,
    teamSlug: 'hr',
  };
  const ingest = async (file: Buffer, visibility: 'company' | 'restricted') =>
    (
      await createDocument(
        {
          principal: hrAdmin,
          file: { buffer: file, originalName: 'doc.md' },
          category: 'policy',
          visibility,
          sharedWith: [],
        },
        {
          audit: { userId: hrAdmin.userId, teamId: hrAdmin.teamId },
          embedder: createFakeEmbedder(),
        },
      )
    ).document.id;
  documents = {
    handbook: await ingest(HANDBOOK, 'company'),
    payroll: await ingest(PAYROLL, 'restricted'),
  };
  await getPool().query('TRUNCATE audit_logs RESTART IDENTITY');
});

afterEach(async () => {
  await Promise.all(openClients.splice(0).map((client) => client.close()));
});

describe('MCP server as a child process (stdio)', () => {
  it(
    'completes the protocol handshake and serves the three tools to an authenticated client',
    { timeout: STARTUP_TIMEOUT_MS },
    async () => {
      const client = await connect(fx.keys.hr);

      expect(client.getServerVersion()?.name).toBe('secure-knowledge-assistant');
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());

      const sources = await client.callTool({ name: 'list_sources', arguments: {} });
      const names = (sources.structuredContent as { sources: { name: string }[] }).sources.map(
        (s) => s.name,
      );
      expect(names).toEqual(['Employee Handbook', 'Payroll Procedures']);

      const outline = await getPool().query<{ id: string }>(
        `SELECT s.id FROM document_sections s JOIN documents d ON d.current_version_id = s.version_id
          WHERE d.id = $1 AND s.level > 1`,
        [documents.payroll],
      );
      const section = await client.callTool({
        name: 'get_document_section',
        arguments: { documentId: documents.payroll, sectionId: outline.rows[0]!.id },
      });
      expect(section.isError).not.toBe(true);
      expect(JSON.stringify(section.structuredContent)).toContain('1.5 times the hourly rate');
    },
  );

  it(
    'serves each connection only what its own key allows',
    { timeout: STARTUP_TIMEOUT_MS },
    async () => {
      const engineering = await connect(fx.keys.engineering);
      const sources = await engineering.callTool({ name: 'list_sources', arguments: {} });
      expect(
        (sources.structuredContent as { sources: { name: string }[] }).sources.map((s) => s.name),
      ).toEqual(['Employee Handbook']);

      const restricted = await engineering.callTool({
        name: 'get_document_section',
        arguments: { documentId: documents.payroll, sectionId: randomUUID() },
      });
      expect(restricted.isError).toBe(true);
      expect(JSON.stringify(restricted)).not.toMatch(/payroll|overtime|hourly/i);
    },
  );

  it(
    'refuses a team argument over the real pipe too',
    { timeout: STARTUP_TIMEOUT_MS },
    async () => {
      const finance = await connect(fx.keys.finance);
      const result = await finance.callTool({
        name: 'list_sources',
        arguments: { teamId: fx.teams.hr.id },
      });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toMatch(/payroll/i);
    },
  );

  it(
    'stops serving a key that is revoked after the server started',
    { timeout: STARTUP_TIMEOUT_MS },
    async () => {
      const client = await connect(fx.keys.hr);
      expect((await client.callTool({ name: 'list_sources', arguments: {} })).isError).not.toBe(
        true,
      );

      await getPool().query(`UPDATE api_keys SET revoked_at = now() WHERE key_prefix = $1`, [
        fx.keys.hr.slice(0, 12),
      ]);

      const after = await client.callTool({ name: 'list_sources', arguments: {} });
      expect(after.isError).toBe(true);
      expect(JSON.stringify(after)).toMatch(/authentication failed/i);
      expect(JSON.stringify(after)).not.toMatch(/employee handbook/i);
    },
  );
});

describe('starting the stdio server without valid credentials', () => {
  const unknownKey = `ska_${'D'.repeat(43)}`;

  it('exits with an error when no key is configured', { timeout: STARTUP_TIMEOUT_MS }, async () => {
    const run = await runRaw(serverEnv(undefined));
    expect(run.code).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toMatch(/Authentication failed: set MCP_API_KEY/);
  });

  it(
    'exits with an error for an unknown key, without echoing it',
    { timeout: STARTUP_TIMEOUT_MS },
    async () => {
      const run = await runRaw(serverEnv(unknownKey));
      expect(run.code).toBe(1);
      expect(run.stdout).toBe('');
      expect(run.stderr).toMatch(/Authentication failed/);
      expect(run.stderr).not.toContain(unknownKey);
    },
  );

  it('exits with an error for a revoked key', { timeout: STARTUP_TIMEOUT_MS }, async () => {
    await getPool().query(`UPDATE api_keys SET revoked_at = now() WHERE key_prefix = $1`, [
      fx.keys.finance.slice(0, 12),
    ]);
    const run = await runRaw(serverEnv(fx.keys.finance));
    expect(run.code).toBe(1);
    expect(run.stdout).toBe('');
    expect(run.stderr).toMatch(/Authentication failed/);
    expect(run.stderr).not.toContain(fx.keys.finance);
  });
});

describe('stdout is reserved for protocol messages', () => {
  for (const nodeEnv of ['development', 'production']) {
    it(
      `prints only JSON-RPC on stdout and logs to stderr (NODE_ENV=${nodeEnv})`,
      { timeout: STARTUP_TIMEOUT_MS },
      async () => {
        const run = await runRaw(
          serverEnv(fx.keys.hr, { NODE_ENV: nodeEnv, LOG_LEVEL: 'info' }),
          INITIALIZE,
        );

        expect(run.code).toBe(0);
        const lines = run.stdout.split('\n').filter((line) => line.trim() !== '');
        expect(lines.length).toBeGreaterThan(0);
        for (const line of lines) {
          // Every stdout line must be a JSON-RPC message: a banner or log line would break it.
          const message = JSON.parse(line) as { jsonrpc?: string };
          expect(message.jsonrpc).toBe('2.0');
        }
        expect(run.stderr).toContain('MCP stdio server ready');
        expect(run.stderr).not.toContain(fx.keys.hr);
      },
    );
  }
});
