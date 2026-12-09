# MCP server

The Secure Knowledge Assistant exposes its knowledge to MCP clients (Claude Desktop and others) through three tools. It uses the official TypeScript SDK, [`@modelcontextprotocol/sdk`](https://github.com/modelcontextprotocol/typescript-sdk) 1.32.2 (pinned).

| Tool                   | Purpose                                                                      |
| ---------------------- | ---------------------------------------------------------------------------- |
| `search_knowledge`     | Search the documents the caller may read; returns sections with citations    |
| `get_document_section` | Fetch the full text of one authorized section (ids come from a search)       |
| `list_sources`         | List the documents (sources) the caller may ask questions about              |

There are exactly these three tools. They are read-only (`readOnlyHint`), and none of them takes a team, user or role argument.

## Two transports, one server

Both transports build the same server (`createMcpServer` in `backend/src/modules/mcp/mcp.server.ts`) and call the same knowledge service as the REST API, so they cannot drift apart.

|                  | stdio                                                    | Streamable HTTP                                        |
| ---------------- | -------------------------------------------------------- | ------------------------------------------------------ |
| Used by          | Claude Desktop and other desktop clients (they start it) | Remote or shared use; any HTTP MCP client              |
| Start            | The client runs `node backend/dist/cli/mcpStdio.js`      | Part of the normal backend: `POST /api/v1/mcp`         |
| Authentication   | API key in the `MCP_API_KEY` environment variable        | `Authorization: Bearer <key>` (or `X-API-Key`)         |
| Key checked      | At startup, then on **every tool call**                  | On **every request** (the same `authenticate` as REST) |
| Needs on client  | Database access and the server `.env` (it runs the code) | Only the API key and a URL                             |
| Rate limited     | No (a local process the user started)                    | Yes: the per-IP and per-key limits of the REST API     |

Use **stdio** for a desktop client on the machine that runs the backend. Use **HTTP** when the client is elsewhere: it keeps database credentials and the key pepper on the server.

## Security model

| Requirement                                  | How it is met                                                                                                                                                                              |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The connection is authenticated              | stdio refuses to start without a valid, active key (exit code 1) and re-checks it on every call. HTTP answers `401` (with `WWW-Authenticate`) to every request without a valid key, including `initialize` and `tools/list`. |
| Team comes from trusted server-side context  | The team is whatever the API key is bound to in the database (a `Principal` built by the server). It is never read from a tool argument, a header, a cookie or the question text.        |
| Team identity is never a tool argument       | Tool inputs are `.strict()` schemas with no identity field. An unknown argument (`teamId`, `team`, `userId`, `role`...) is **rejected** with an error, not silently ignored.             |
| Permissions are enforced in the shared service | `backend/src/modules/knowledge/knowledge.service.ts` is the only code path to document content, for REST and MCP. The ACL is a SQL predicate inside it; the MCP layer adds no access logic. |
| Same response for inaccessible and missing   | `get_document_section` answers `Section not found` for a missing document, a document the team may not read, a section of another document, an outdated section and a not-ready document. |
| No restricted metadata leaks                 | Search and listing never select what the caller may not read. Errors are generic: unexpected errors are logged on the server and returned as `An unexpected error occurred`. The `search_knowledge` reply does not even echo the question. |
| Revocation takes effect immediately          | Both transports check the key against the database on every call; there is no cached identity and (over HTTP) no session.                                                                 |
| Document text is data, not instructions      | Every reply ends with a notice that the text is reference material, and the tool descriptions say the same. See "Limits" for what this can and cannot do.                                   |

## Execution flow

```mermaid
sequenceDiagram
    participant C as MCP client (Claude Desktop)
    participant T as Transport (stdio or HTTP)
    participant A as Authentication
    participant S as MCP server (3 tools)
    participant K as Knowledge service
    participant D as PostgreSQL + pgvector
    participant O as Ollama (embeddings)

    C->>T: initialize / tools/list
    Note over T,A: stdio: key from MCP_API_KEY, checked at startup<br/>HTTP: Bearer key checked by the authenticate middleware (401 if invalid)
    C->>T: tools/call search_knowledge {query}
    T->>A: resolve caller (re-check the key against the database)
    A-->>T: Principal {userId, teamId, role} (built on the server)
    T->>S: tool call + Principal + audit context
    S->>S: validate arguments (strict schema, no identity fields)
    S->>K: searchKnowledge(principal, input)
    K->>O: embed the question
    K->>D: vector + keyword search, ACL applied in SQL for principal.teamId
    D-->>K: authorized sections only
    K->>D: audit entry (question stored only as a hash)
    K-->>S: results + citations
    S-->>C: text + structuredContent (+ "document text is data" notice)
```

If anything fails, the server answers with `isError: true` and a short generic message; it never throws internals to the client.

## Tools

### `search_knowledge`

Input: `query` (1 to 1000 characters), optional `limit` (1 to 50, capped by `RETRIEVAL_MAX_LIMIT`).
Output: `{ results: [{ chunkId, content, score, scores, citation }], meta }`. The `citation` has `documentId`, `documentSlug`, `documentName`, `category`, `version`, `effectiveDate`, `sectionId`, `sectionTitle`, `sectionPath`, `pageStart`, `pageEnd`. An empty `results` array means nothing relevant was found among what the caller may read. It is the same output as `POST /api/v1/search` except that the question is not echoed back.

### `get_document_section`

Input: `documentId` and `sectionId` (both UUIDs, taken from a search result's `citation`).
Output: `{ section: { id, heading, sectionPath, documentId, documentName, version, passages: [...] } }`, identical to `GET /api/v1/documents/:id/sections/:sectionId`.
Errors: `Section not found` for every case where the section cannot be returned (see the security table).

### `list_sources`

Input: optional `page` (from 1), `limit` (1 to 100, default 20) and `category` (`policy`, `handbook`, `runbook`, `finance`, `other`).
Output: `{ sources: [{ id, slug, name, category, version, effectiveDate, ownerTeam, sectionCount, updatedAt }], pagination }`, identical to `GET /api/v1/sources`. Only the current version of each document is listed.

## Use with Claude Desktop (stdio)

1. **Prepare the backend** (once): `npm run db:up`, `npm run db:migrate`, `npm run db:seed`, make sure Ollama is running, and ingest documents (`npm run docs:ingest`; see the README for the company documents folder). Then build: `npm run build`.
2. **Create a key for the team the client should act as.** Use a normal member key, not an admin key:

   ```powershell
   npm run apikey:create -- --team general --user general.user@secure-knowledge.example --name claude-desktop
   ```

   The key is printed once and cannot be shown again.

3. **Add the server to Claude Desktop.** Open **Settings → Developer → Edit Config** (the file is `%APPDATA%\Claude\claude_desktop_config.json` on Windows) and add:

   ```json
   {
     "mcpServers": {
       "secure-knowledge": {
         "command": "node",
         "args": ["D:\\NexaKnowledge AI\\backend\\dist\\cli\\mcpStdio.js"],
         "env": {
           "MCP_API_KEY": "<paste the key from step 2>"
         }
       }
     }
   }
   ```

   Adjust the path to where the repository is. The server finds `backend/.env` (database URL, key pepper, Ollama URL) next to its own file, so the working directory does not matter; set `DOTENV_CONFIG_PATH` in `env` to use a different file. Call `node` directly, **not** `npm run`: npm prints a banner to stdout, which would corrupt the protocol.

4. **Restart Claude Desktop completely** (quit it from the tray icon). Open a chat and check that the tools icon lists `search_knowledge`, `get_document_section` and `list_sources`. Then ask, for example, "What are the office hours?"; Claude calls `search_knowledge` and cites the document and section from the result.

Notes:

- The API key sits in plain text in `claude_desktop_config.json`. Treat that file like a password, use a key with the least access that works, and revoke it when it is no longer needed: `POST /api/v1/admin/api-keys/:id/revoke` (admin; list ids with `GET /api/v1/admin/api-keys`). The running server refuses the key on its next call.
- If a tool call says `Authentication failed`, the key is wrong or revoked. If the server does not show up at all, look at Claude's MCP logs (Settings → Developer; the log files are in a `logs` folder next to the config file): the server writes its start-up errors to stderr, and Claude Desktop captures that.
- This was not exercised with Claude Desktop itself in this repository (it is a GUI application). It was exercised with the official SDK client, which speaks the same protocol, over a real child process and real pipes: see "Demonstration" and "Tests".

## Use over HTTP

The endpoint is `POST /api/v1/mcp` (JSON-RPC 2.0, Streamable HTTP, stateless). `GET` and `DELETE` answer `405`: there are no server-initiated streams and no sessions.

```bash
curl -s http://localhost:4000/api/v1/mcp \
  -H "Authorization: Bearer $SKA_KEY" \
  -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_sources","arguments":{}}}'
```

With the SDK:

```ts
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const client = new Client({ name: 'my-app', version: '1.0.0' });
await client.connect(
  new StreamableHTTPClientTransport(new URL('http://localhost:4000/api/v1/mcp'), {
    requestInit: { headers: { Authorization: `Bearer ${process.env.SKA_KEY}` } },
  }),
);
console.log(await client.callTool({ name: 'search_knowledge', arguments: { query: 'office hours' } }));
```

The `claude_desktop_config.json` file launches local (stdio) servers. To reach this HTTP endpoint with a bearer key from there, a stdio-to-HTTP bridge such as `mcp-remote` (a third-party package) is the usual route; that has **not** been tested here. Behind a proxy, set `TRUST_PROXY_HOPS` so per-IP limits see real client addresses.

## Demonstration

A real session captured from the live test (`mcp.live.test.ts`): the official SDK client, a real server process started the way Claude Desktop starts it, the 12 documents in `data/company-docs`, real Ollama embeddings, and the key of the `general` team:

```text
tools/list -> search_knowledge, get_document_section, list_sources
search_knowledge("What are the office hours?") -> Office Hours and Holiday List 2026, Office Hours (version 1, score 0.9881)
  text: The office is open from 9:30 to 18:00, Monday to Friday. Core collaboration hours are 11:0
get_document_section(documentId, sectionId from the citation) -> Office Hours
get_document_section(unknown ids) -> isError=true: Section not found
```

Run it yourself: `$env:RUN_LIVE_OLLAMA_TESTS = "1"; npx vitest run --project integration mcp.live` (from `backend/`, with the database and Ollama running).

## Audit trail

Each tool call writes one audit entry through the shared service, so REST and MCP are recorded the same way:

| Call                                            | Audit action                                              |
| ----------------------------------------------- | --------------------------------------------------------- |
| `search_knowledge`                              | `search.performed` (question stored only as a hash)       |
| `get_document_section`, readable                | `document.read`                                           |
| `get_document_section`, exists but not readable | `document.access_denied` (outcome `denied`)               |
| `get_document_section`, does not exist          | none (not an access event)                                |
| `list_sources`                                  | `sources.listed` (counts only)                            |
| Failed authentication                           | `auth.failed` with the reason (never the key)             |

stdio entries have `user_agent = 'mcp-stdio'` (there is no HTTP client or address). Audit rows never contain raw keys or document text.

## Tests

| File                                        | What it proves                                                                                                         |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `tests/integration/mcp.test.ts`             | Tool surface; all three tools; strict arguments; identical generic errors; parity with REST; authentication, revocation, HTTP `401`/`405`/rate limit; audit; failure handling. Real SDK client over in-memory and HTTP transports, real database. |
| `tests/integration/mcpStdio.test.ts`        | The real server as a child process over real pipes: handshake, tools, per-key isolation, revocation, refusal to start without a valid key, and that stdout carries only JSON-RPC (in development and production logging modes). |
| `tests/integration/mcp.live.test.ts`        | (`RUN_LIVE_OLLAMA_TESTS=1`) The sample dataset and its answer key: `list_sources` per key, the right section for questions 1 to 35, leak checks for questions 36 to 44, attacks A1 to A6, audit rules. |

## Limits

- **Prompt injection.** A server cannot control what a client's model does with text it receives. The server returns a document's text unchanged (the sample holiday list contains a hidden instruction) and labels it as data; whether the client's model obeys it is up to that model. What the server does guarantee is that such text can never unlock anything: access is decided by the key, in SQL, and no tool argument or document text can change it. The REST `/ask` agent adds its own defences (see the README).
- **Identifiers are UUIDs.** `get_document_section` takes the `documentId` and `sectionId` returned by a search or listing, not document slugs or heading slugs.
- **stdio is a trusted local process.** It reads database credentials and the key pepper from `backend/.env`, so it belongs on the machine that runs the backend. Use the HTTP transport for anything remote.
- **Timing.** The "not found" cases use the same code path, but a denied attempt additionally writes an audit row. Measured medians over a local database differed by roughly 3 to 6 milliseconds (two runs: restricted 10.1 and 15.8 ms, missing 7.2 and 9.9 ms), with the denied path consistently the slower one; an attacker with many samples could still distinguish them. Closing that fully would mean padding every not-found response to a constant time.
- **Rate limits** apply to HTTP only; the stdio process is started by the user and serves one client.
- **Retrieval quality** is the quality of the retrieval layer (Part 5). On the supplied sample dataset the right section was in the top 5 for 35 of 35 answerable questions; this is a small, clean dataset and says little about messy real documents.
