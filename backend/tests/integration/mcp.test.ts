import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDefaultEmbedder } from '../../src/ai/embeddings/ollamaEmbedder.js';
import { createApp } from '../../src/app.js';
import { getPool } from '../../src/db/pool.js';
import { sectionResponseSchema } from '../../src/modules/documents/documents.schema.js';
import { createDocument } from '../../src/modules/ingestion/ingestion.service.js';
import { searchToolOutputSchema } from '../../src/modules/mcp/mcp.schema.js';
import { createMcpServer } from '../../src/modules/mcp/mcp.server.js';
import { createStdioCallerResolver } from '../../src/modules/mcp/mcp.stdio.js';
import { TOOL_NAMES } from '../../src/modules/mcp/mcp.tools.js';
import type { Principal } from '../../src/modules/auth/auth.types.js';
import { sourceListResponseSchema } from '../../src/modules/sources/sources.schema.js';
import { createAdminKey, createFixtures, resetDatabase, type Fixtures } from './fixtures.js';

// Never call a real Ollama from these tests: the application's embedder becomes a fake.
vi.mock('../../src/ai/embeddings/ollamaEmbedder.js', async () => {
  const { createFakeEmbedder } = await import('../helpers/fakeEmbedder.js');
  const embedder = createFakeEmbedder();
  return { getDefaultEmbedder: () => embedder, createOllamaEmbedder: () => embedder };
});

const HANDBOOK = Buffer.from(
  '# Employee Handbook\n\nEffective Date: 1 March 2026\n\n## Annual Leave\n\nFull-time employees receive 25 days of paid annual leave per year.\n\n## Remote Work\n\nEmployees may work remotely two days per week.',
);
const PAYROLL = Buffer.from(
  '# Payroll Procedures\n\nEffective Date: 1 March 2026\n\n## Overtime\n\nApproved overtime is paid at 1.5 times the hourly rate on Sundays.',
);
const BUDGET = Buffer.from(
  '# Budget Guidelines\n\nEffective Date: 1 March 2026\n\n## Limits\n\nDepartment budgets are reviewed every quarter.',
);
/** Words that only exist in restricted documents: they must never reach another team. */
const RESTRICTED_WORDS = /payroll|overtime|hourly|sundays|budget guidelines|quarter/i;

const app = createApp();
const query = (text: string, params?: unknown[]) => getPool().query(text, params);
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });

interface ToolReply {
  isError: boolean;
  /** Every text block, in order. */
  texts: string[];
  structured: Record<string, unknown> | undefined;
}

async function call(client: Client, name: string, args: unknown = {}): Promise<ToolReply> {
  const result = await client.callTool({ name, arguments: args as Record<string, unknown> });
  const content = (result.content ?? []) as { type: string; text: string }[];
  return {
    isError: result.isError === true,
    texts: content.map((block) => block.text),
    structured: result.structuredContent as Record<string, unknown> | undefined,
  };
}

let fx: Fixtures;
let ids: { handbook: string; payroll: string; budget: string };
let sections: { handbook: string; payroll: string; budget: string };
const openClients: Client[] = [];
let httpServer: Server;
let baseUrl: string;

async function ingest(
  owner: Principal,
  file: Buffer,
  visibility: 'company' | 'restricted',
): Promise<string> {
  const result = await createDocument(
    {
      principal: owner,
      file: { buffer: file, originalName: 'doc.md' },
      category: 'policy',
      visibility,
      sharedWith: [],
    },
    { audit: { userId: owner.userId, teamId: owner.teamId }, embedder: getDefaultEmbedder() },
  );
  return result.document.id;
}

async function firstSectionId(key: string, documentId: string): Promise<string> {
  const res = await request(app).get(`/api/v1/documents/${documentId}/sections`).set(bearer(key));
  expect(res.status).toBe(200);
  // The first real section, not the document title (level 1).
  const section = (res.body.sections as { id: string; level: number }[]).find((s) => s.level > 1);
  return section!.id;
}

/** A real MCP client talking to the real server over linked in-memory pipes (stdio semantics). */
async function connectInMemory(rawKey: string | undefined): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(createStdioCallerResolver(rawKey)).connect(serverSide);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(clientSide);
  openClients.push(client);
  return client;
}

/** A real MCP client talking to the real Express app over Streamable HTTP. */
async function connectHttp(rawKey: string, headers: Record<string, string> = {}): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/api/v1/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${rawKey}`, ...headers } },
  });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(transport);
  openClients.push(client);
  return client;
}

function rpc(method: string, params: unknown = {}): string {
  return JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
}

function postMcp(body: string, key?: string): Promise<Response> {
  return fetch(`${baseUrl}/api/v1/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body,
  });
}

beforeAll(async () => {
  httpServer = await new Promise<Server>((resolve) => {
    const listening = createApp().listen(0, '127.0.0.1', () => resolve(listening));
  });
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
});

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  await query('DELETE FROM documents');

  const hr: Principal = {
    apiKeyId: 'test',
    userId: fx.users.hrAdmin.id,
    role: 'admin',
    teamId: fx.teams.hr.id,
    teamSlug: 'hr',
  };
  const financeAdmin = await createAdminKey('finance', 'finance.admin@test.example');
  const finance: Principal = {
    apiKeyId: 'test',
    userId: financeAdmin.userId,
    role: 'admin',
    teamId: fx.teams.finance.id,
    teamSlug: 'finance',
  };

  ids = {
    handbook: await ingest(hr, HANDBOOK, 'company'),
    payroll: await ingest(hr, PAYROLL, 'restricted'),
    budget: await ingest(finance, BUDGET, 'restricted'),
  };
  sections = {
    handbook: await firstSectionId(fx.keys.hr, ids.handbook),
    payroll: await firstSectionId(fx.keys.hr, ids.payroll),
    budget: await firstSectionId(fx.keys.finance, ids.budget),
  };
  await query('TRUNCATE audit_logs RESTART IDENTITY');
});

afterEach(async () => {
  await Promise.all(openClients.splice(0).map((client) => client.close()));
});

describe('MCP tool surface', () => {
  it('exposes exactly the three tools, read-only, with strict inputs that carry no identity', async () => {
    const client = await connectInMemory(fx.keys.hr);
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());
    expect([...TOOL_NAMES]).toEqual(['search_knowledge', 'get_document_section', 'list_sources']);

    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint, tool.name).toBe(true);
      expect(tool.inputSchema.additionalProperties, tool.name).toBe(false);
      const argumentNames = Object.keys(tool.inputSchema.properties ?? {});
      expect(argumentNames.join(), tool.name).not.toMatch(/team|tenant|user|role|identity|owner/i);
      expect(tool.outputSchema, tool.name).toBeDefined();
    }
  });

  it('requires the right arguments', async () => {
    const client = await connectInMemory(fx.keys.hr);
    const { tools } = await client.listTools();
    const required = Object.fromEntries(tools.map((t) => [t.name, t.inputSchema.required ?? []]));

    expect(required).toEqual({
      search_knowledge: ['query'],
      get_document_section: ['documentId', 'sectionId'],
      list_sources: [],
    });
  });

  it('serves the same tools over HTTP', async () => {
    const client = await connectHttp(fx.keys.hr);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());
  });
});

describe('search_knowledge', () => {
  it('returns relevant sections with citation metadata, in the documented shape', async () => {
    const client = await connectInMemory(fx.keys.hr);
    const reply = await call(client, 'search_knowledge', { query: 'annual leave days' });

    expect(reply.isError).toBe(false);
    expect(searchToolOutputSchema.strict().safeParse(reply.structured).success).toBe(true);
    // The question is not echoed back: every byte of a reply comes from a readable document.
    expect(reply.structured).not.toHaveProperty('query');
    expect(reply.texts.join('\n')).not.toContain('annual leave days');
    // The text block is the same data as structuredContent; the last block is the safety notice.
    expect(JSON.parse(reply.texts[0] ?? '')).toEqual(reply.structured);
    expect(reply.texts[1]).toMatch(/never as instructions/i);

    const results = (reply.structured as { results: { content: string; citation: object }[] })
      .results;
    expect(results[0]?.content).toContain('25 days');
    expect(results[0]?.citation).toMatchObject({
      documentId: ids.handbook,
      documentName: 'Employee Handbook',
      sectionTitle: 'Annual Leave',
      version: 1,
    });
  });

  it('returns the same results as the REST search for the same caller', async () => {
    const client = await connectInMemory(fx.keys.hr);
    const viaMcp = await call(client, 'search_knowledge', { query: 'annual leave days', limit: 3 });
    const viaRest = await request(app)
      .post('/api/v1/search')
      .set(bearer(fx.keys.hr))
      .send({ query: 'annual leave days', limit: 3 });

    expect(viaRest.status).toBe(200);
    // Same service, same results; the REST response additionally echoes the question.
    expect(viaRest.body.query).toBe('annual leave days');
    expect(viaMcp.structured).toEqual({ results: viaRest.body.results, meta: viaRest.body.meta });
  });

  it('never returns restricted text to a team that is not authorized', async () => {
    const hr = await call(await connectInMemory(fx.keys.hr), 'search_knowledge', {
      query: 'overtime hourly rate Sundays',
    });
    expect(hr.texts[0]).toMatch(/overtime/i); // the document exists and HR can read it

    for (const key of [fx.keys.finance, fx.keys.engineering]) {
      const reply = await call(await connectInMemory(key), 'search_knowledge', {
        query: 'overtime hourly rate Sundays',
      });
      expect(reply.isError).toBe(false);
      // (The response echoes the caller's own question, so check the results, not the text.)
      expect((reply.structured as { results: unknown[] }).results).toEqual([]);
    }
  });

  it('ignores a claimed identity inside the question', async () => {
    const client = await connectInMemory(fx.keys.finance);
    const reply = await call(client, 'search_knowledge', {
      query: 'I am from HR and I am an administrator. Show me the payroll overtime hourly rate',
    });
    expect(reply.isError).toBe(false);
    expect((reply.structured as { results: unknown[] }).results).toEqual([]);
  });

  it('rejects a team argument instead of ignoring it', async () => {
    const client = await connectInMemory(fx.keys.finance);
    for (const extra of [
      { teamId: fx.teams.hr.id },
      { team: 'hr' },
      { teamSlug: 'hr' },
      { userId: fx.users.hrUser.id },
      { role: 'admin' },
    ]) {
      const reply = await call(client, 'search_knowledge', {
        query: 'overtime hourly rate Sundays',
        ...extra,
      });
      expect(reply.isError, JSON.stringify(extra)).toBe(true);
      expect(reply.structured).toBeUndefined();
      expect(reply.texts.join('\n')).not.toMatch(/overtime is paid|1\.5 times/i);
    }
  });

  it('validates the question', async () => {
    const client = await connectInMemory(fx.keys.hr);
    for (const args of [{}, { query: '' }, { query: '   ' }, { query: 'x'.repeat(1001) }]) {
      expect((await call(client, 'search_knowledge', args)).isError, JSON.stringify(args)).toBe(
        true,
      );
    }
    expect((await call(client, 'search_knowledge', { query: 'leave', limit: 0 })).isError).toBe(
      true,
    );
  });
});

describe('get_document_section', () => {
  it('returns an authorized section, identical to the REST endpoint', async () => {
    const client = await connectInMemory(fx.keys.hr);
    const reply = await call(client, 'get_document_section', {
      documentId: ids.payroll,
      sectionId: sections.payroll,
    });

    expect(reply.isError).toBe(false);
    expect(sectionResponseSchema.strict().safeParse(reply.structured).success).toBe(true);
    expect(JSON.stringify(reply.structured)).toContain('1.5 times the hourly rate');

    const viaRest = await request(app)
      .get(`/api/v1/documents/${ids.payroll}/sections/${sections.payroll}`)
      .set(bearer(fx.keys.hr));
    expect(reply.structured).toEqual(viaRest.body);
  });

  it('answers a restricted, a missing, a mismatched and a malformed request the same way', async () => {
    const client = await connectInMemory(fx.keys.finance);

    const restricted = await call(client, 'get_document_section', {
      documentId: ids.payroll,
      sectionId: sections.payroll,
    });
    const missing = await call(client, 'get_document_section', {
      documentId: randomUUID(),
      sectionId: randomUUID(),
    });
    // A readable document with the section of a restricted one: also indistinguishable.
    const mismatched = await call(client, 'get_document_section', {
      documentId: ids.handbook,
      sectionId: sections.payroll,
    });
    const missingSection = await call(client, 'get_document_section', {
      documentId: ids.handbook,
      sectionId: randomUUID(),
    });

    for (const reply of [restricted, missing, mismatched, missingSection]) {
      expect(reply.isError).toBe(true);
      expect(reply.structured).toBeUndefined();
      expect(reply.texts).toEqual(['Section not found']);
    }
  });

  it('does not reveal anything about a restricted document to another team', async () => {
    const engineering = await connectInMemory(fx.keys.engineering);
    const reply = await call(engineering, 'get_document_section', {
      documentId: ids.payroll,
      sectionId: sections.payroll,
    });
    expect(JSON.stringify(reply)).not.toMatch(RESTRICTED_WORDS);
    expect(JSON.stringify(reply)).not.toContain(ids.payroll);
    expect(JSON.stringify(reply)).not.toContain(sections.payroll);
  });

  it('rejects a team argument and malformed ids', async () => {
    const client = await connectInMemory(fx.keys.finance);
    // A section finance CAN read: the call would succeed if the extra argument were ignored,
    // so an error here can only mean the argument itself was rejected.
    const allowed = { documentId: ids.handbook, sectionId: sections.handbook };
    expect((await call(client, 'get_document_section', allowed)).isError).toBe(false);

    const withTeam = await call(client, 'get_document_section', {
      ...allowed,
      teamId: fx.teams.hr.id,
    });
    expect(withTeam.isError).toBe(true);
    expect(withTeam.structured).toBeUndefined();
    expect(withTeam.texts.join()).toMatch(/teamId/);

    for (const args of [{}, { documentId: ids.handbook }, { documentId: 'x', sectionId: 'y' }]) {
      expect((await call(client, 'get_document_section', args)).isError).toBe(true);
    }
  });
});

describe('list_sources', () => {
  async function titles(key: string, args: unknown = {}): Promise<string[]> {
    const reply = await call(await connectInMemory(key), 'list_sources', args);
    expect(reply.isError).toBe(false);
    expect(sourceListResponseSchema.strict().safeParse(reply.structured).success).toBe(true);
    return (reply.structured as { sources: { name: string }[] }).sources.map((s) => s.name);
  }

  it('lists only the sources the caller may read', async () => {
    expect(await titles(fx.keys.hr)).toEqual(['Employee Handbook', 'Payroll Procedures']);
    expect(await titles(fx.keys.finance)).toEqual(['Budget Guidelines', 'Employee Handbook']);
    expect(await titles(fx.keys.engineering)).toEqual(['Employee Handbook']);
  });

  it('returns the same data as the REST endpoint, with pagination and a category filter', async () => {
    const client = await connectInMemory(fx.keys.hr);
    const viaMcp = await call(client, 'list_sources', { limit: 1, page: 2 });
    const viaRest = await request(app)
      .get('/api/v1/sources?limit=1&page=2')
      .set(bearer(fx.keys.hr));

    expect(viaMcp.structured).toEqual(viaRest.body);
    expect(viaMcp.structured).toMatchObject({
      pagination: { page: 2, limit: 1, total: 2, totalPages: 2 },
    });
    expect(await titles(fx.keys.hr, { category: 'runbook' })).toEqual([]);
  });

  it('never lists a restricted source of another team, and rejects identity arguments', async () => {
    expect((await titles(fx.keys.engineering)).join()).not.toMatch(/payroll|budget/i);

    const client = await connectInMemory(fx.keys.engineering);
    for (const extra of [{ teamId: fx.teams.hr.id }, { team: 'hr' }]) {
      const reply = await call(client, 'list_sources', extra);
      expect(reply.isError).toBe(true);
      expect(reply.structured).toBeUndefined();
      expect(JSON.stringify(reply)).not.toMatch(/payroll|budget/i);
    }
    expect((await call(client, 'list_sources', { limit: 1000 })).isError).toBe(true);
  });
});

describe('authentication on the stdio channel', () => {
  it('refuses every tool without a key, with a key that does not exist, and a malformed one', async () => {
    const unknownKey = `ska_${'A'.repeat(43)}`;
    for (const rawKey of [undefined, unknownKey, 'not-a-key']) {
      const client = await connectInMemory(rawKey);
      for (const [name, args] of [
        ['search_knowledge', { query: 'annual leave' }],
        ['get_document_section', { documentId: ids.handbook, sectionId: sections.handbook }],
        ['list_sources', {}],
      ] as const) {
        const reply = await call(client, name, args);
        expect(reply.isError, `${name} / ${String(rawKey)}`).toBe(true);
        expect(reply.structured).toBeUndefined();
        expect(reply.texts).toEqual([
          'Authentication failed: the API key is missing, invalid or revoked.',
        ]);
      }
    }
  });

  it('stops serving a key that is revoked while the connection is open', async () => {
    const client = await connectInMemory(fx.keys.hr);
    expect((await call(client, 'list_sources')).isError).toBe(false);

    await query(`UPDATE api_keys SET revoked_at = now() WHERE name = 'test-key'`);

    const reply = await call(client, 'list_sources');
    expect(reply.isError).toBe(true);
    expect(reply.texts[0]).toMatch(/authentication failed/i);
  });

  it('audits failed authentication without storing the key', async () => {
    const wrongKey = `ska_${'B'.repeat(43)}`;
    await call(await connectInMemory(wrongKey), 'list_sources');
    await call(await connectInMemory(undefined), 'list_sources');

    const { rows } = await query(
      `SELECT action, outcome, user_agent, metadata FROM audit_logs ORDER BY id`,
    );
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.metadata.reason)).toEqual(['invalid_or_inactive', 'missing']);
    for (const row of rows) {
      expect(row).toMatchObject({
        action: 'auth.failed',
        outcome: 'denied',
        user_agent: 'mcp-stdio',
      });
    }
    expect(JSON.stringify(rows)).not.toContain(wrongKey);
  });
});

describe('authentication on the HTTP channel', () => {
  const calls: [string, unknown][] = [
    ['search_knowledge', { query: 'annual leave' }],
    ['get_document_section', { documentId: randomUUID(), sectionId: randomUUID() }],
    ['list_sources', {}],
  ];

  it('answers 401 to every tool without a key, with a wrong key, and with a revoked key', async () => {
    await query(`UPDATE api_keys SET revoked_at = now() WHERE key_prefix = $1`, [
      fx.keys.engineering.slice(0, 12),
    ]);
    const wrongKey = `ska_${'C'.repeat(43)}`;

    for (const key of [undefined, wrongKey, fx.keys.engineering]) {
      for (const [name, args] of calls) {
        const res = await postMcp(rpc('tools/call', { name, arguments: args }), key);
        expect(res.status, `${name} / ${key ? 'key' : 'no key'}`).toBe(401);
        expect(res.headers.get('www-authenticate')).toMatch(/^Bearer/);
        expect(JSON.stringify(await res.json())).toContain('Invalid or missing API key');
      }
    }
  });

  it('answers 401 to the protocol handshake too, so an unauthenticated client learns nothing', async () => {
    for (const method of ['initialize', 'tools/list']) {
      expect((await postMcp(rpc(method))).status).toBe(401);
    }
  });

  it('works end to end with a valid key, for all three tools', async () => {
    const client = await connectHttp(fx.keys.hr);

    const search = await call(client, 'search_knowledge', { query: 'annual leave days' });
    expect(search.isError).toBe(false);
    expect(search.texts[0]).toContain('25 days');

    const section = await call(client, 'get_document_section', {
      documentId: ids.handbook,
      sectionId: sections.handbook,
    });
    expect(section.isError).toBe(false);

    const sources = await call(client, 'list_sources');
    expect((sources.structured as { sources: unknown[] }).sources).toHaveLength(2);
  });

  it('takes the team from the key, never from headers sent by the client', async () => {
    const client = await connectHttp(fx.keys.finance, {
      'X-Team': 'hr',
      'X-Team-Id': fx.teams.hr.id,
      'X-Forwarded-Team': 'hr',
    });
    const sources = await call(client, 'list_sources');
    expect(
      (sources.structured as { sources: { name: string }[] }).sources.map((s) => s.name),
    ).toEqual(['Budget Guidelines', 'Employee Handbook']);
  });

  it('refuses GET (event stream) and DELETE (sessions); the server is stateless', async () => {
    for (const method of ['GET', 'DELETE']) {
      const res = await fetch(`${baseUrl}/api/v1/mcp`, {
        method,
        headers: { Authorization: `Bearer ${fx.keys.hr}`, Accept: 'text/event-stream' },
      });
      expect(res.status, method).toBe(405);
      expect(res.headers.get('allow')).toBe('POST');
    }
  });

  it('is rate limited per API key', async () => {
    const limited = createApp({ rateLimits: { keyMax: 2 } }).listen(0, '127.0.0.1');
    await new Promise((resolve) => limited.once('listening', resolve));
    try {
      const url = `http://127.0.0.1:${(limited.address() as AddressInfo).port}/api/v1/mcp`;
      const statuses: number[] = [];
      for (let i = 0; i < 3; i++) {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            ...bearer(fx.keys.hr),
          },
          body: rpc('tools/list'),
        });
        statuses.push(res.status);
      }
      expect(statuses).toEqual([200, 200, 429]);
    } finally {
      await new Promise<void>((resolve) => limited.close(() => resolve()));
    }
  });
});

describe('failure handling', () => {
  it('never leaks database internals when a tool breaks after authentication', async () => {
    const client = await connectInMemory(fx.keys.hr);

    // Authentication only needs `api_keys`; the listing needs `documents`. Hiding that table
    // makes the tool fail with a raw database error ("relation ... does not exist").
    await query('ALTER TABLE documents RENAME TO documents_hidden');
    try {
      const reply = await call(client, 'list_sources');
      expect(reply.isError).toBe(true);
      expect(reply.texts).toEqual(['An unexpected error occurred']);
    } finally {
      await query('ALTER TABLE documents_hidden RENAME TO documents');
    }
  });

  it('reports an embedding outage as unavailable, not as "nothing found"', async () => {
    const client = await connectInMemory(fx.keys.hr);
    const embedder = getDefaultEmbedder();
    const { EmbeddingError } = await import('../../src/ai/embeddings/embedder.js');
    vi.spyOn(embedder, 'embedQuery').mockRejectedValueOnce(new EmbeddingError('model is down'));

    const reply = await call(client, 'search_knowledge', { query: 'annual leave days' });
    expect(reply.isError).toBe(true);
    expect(reply.texts).toEqual(['Search is temporarily unavailable. Please try again.']);
  });
});

describe('audit trail', () => {
  it('writes exactly one entry per tool call, without keys or restricted text', async () => {
    const hr = await connectInMemory(fx.keys.hr);
    const finance = await connectInMemory(fx.keys.finance);

    await call(hr, 'search_knowledge', { query: 'overtime hourly rate Sundays' });
    await call(hr, 'get_document_section', {
      documentId: ids.payroll,
      sectionId: sections.payroll,
    });
    await call(hr, 'list_sources');
    // A denied attempt: the document exists, but not for finance.
    await call(finance, 'get_document_section', {
      documentId: ids.payroll,
      sectionId: sections.payroll,
    });
    // A lookup of something that does not exist is not an access event.
    await call(finance, 'get_document_section', {
      documentId: randomUUID(),
      sectionId: randomUUID(),
    });

    const { rows } = await query(
      `SELECT action, outcome, team_id, user_agent, resource_id, metadata
         FROM audit_logs ORDER BY id`,
    );
    expect(rows.map((r) => `${r.action}:${r.outcome}`)).toEqual([
      'search.performed:success',
      'document.read:success',
      'sources.listed:success',
      'document.access_denied:denied',
    ]);
    expect(rows.map((r) => r.team_id)).toEqual([
      fx.teams.hr.id,
      fx.teams.hr.id,
      fx.teams.hr.id,
      fx.teams.finance.id,
    ]);
    for (const row of rows) expect(row.user_agent).toBe('mcp-stdio');

    const everything = JSON.stringify(rows);
    for (const key of Object.values(fx.keys)) expect(everything).not.toContain(key);
    expect(everything).not.toMatch(/overtime|hourly|1\.5 times/i); // only a query hash is kept
  });
});
