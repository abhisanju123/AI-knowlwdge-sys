# NexaKnowledge AI

A team-scoped knowledge assistant. Employees sign in with an API key, ask questions about company documents, and get an answer that names the document and section it came from, or exactly "I don't know". HR, Finance and Engineering documents stay inside their teams. Company-wide documents are readable by every signed-in team.

The repository is an npm workspace named `secure-knowledge-assistant`: `backend/` (Express, TypeScript, LangGraph.js) and `frontend/` (React, Vite, Tailwind, shadcn/ui).

## Architecture

The browser and MCP clients never choose a team. The API key is resolved to a principal on the server, and every document read goes through one knowledge service whose SQL only returns rows that team may see.

```mermaid
flowchart TD
  browser["React app"] -->|"Bearer API key"| api["Express API"]
  mcp["MCP client"] -->|"stdio or POST /api/v1/mcp"| api
  api --> auth["API key becomes a principal"]
  auth --> knowledge["Knowledge service"]
  knowledge --> agent["LangGraph agent"]
  agent --> retrieval["Hybrid retrieval"]
  agent --> chat["Ollama llama3.2"]
  retrieval --> embed["Ollama nomic-embed-text"]
  retrieval --> db[("PostgreSQL and pgvector")]
  knowledge --> audit["Audit log"]
  audit --> db
```

The agent graph is in [Question answering](#question-answering-ai-agent) below. [`docs/agent-graph.md`](docs/agent-graph.md) is the same graph, generated from the compiled LangGraph by `npm run agent:diagram`.

## Prerequisites

- Node.js >= 20.19 and npm >= 10
- Docker (for PostgreSQL + pgvector)
- Ollama running locally with the models listed in `backend/.env` (`ollama pull llama3.2` and `ollama pull nomic-embed-text`)

## First-time setup

```bash
npm install                                  # installs both workspaces
cp .env.example .env                         # Docker Compose variables (set a strong POSTGRES_PASSWORD)
cp backend/.env.example backend/.env         # use the same password inside DATABASE_URL
cp frontend/.env.example frontend/.env
npm run db:up                                # starts PostgreSQL + pgvector
npm run db:migrate                           # creates the database schema
npm run db:seed                              # HR/Finance/Engineering/General teams, users (members + admins), dev API keys
npm run docs:ingest                          # ingest data/sample-documents (needs Ollama + nomic-embed-text)
npm run dev                                  # backend :4000 and frontend :5173
```

`backend/.env` also needs `API_KEY_PEPPER` (a long random secret used when hashing API keys; see `backend/.env.example` for a one-line generator).

`db:seed` prints one development API key per user **once** (only hashes are stored, so they can never be shown again). Copy them from the terminal. To mint another key later:
`npm run apikey:create -- --team finance --user finance.user@secure-knowledge.example --name my-app`

## Authentication

All `/api/v1` routes except `/api/v1/health*` require an API key, sent as `Authorization: Bearer <key>` (or `X-API-Key: <key>`).
Every key is bound to one team on the server; the team can never be supplied by the client.

```bash
curl -H "Authorization: Bearer $SKA_KEY" http://localhost:4000/api/v1/auth/me
curl -H "Authorization: Bearer $SKA_KEY" http://localhost:4000/api/v1/documents
```

On Windows PowerShell use `Copy-Item` instead of `cp`.

## Documents and ingestion

Supported formats: **PDF, DOCX, TXT, Markdown** (default limit 10 MB, `INGEST_MAX_FILE_BYTES`). Scanned/image-only PDFs, password-protected PDFs and legacy `.doc` files are rejected with a clear error.

Pipeline (one request): validate (extension, magic bytes, encoding, ZIP structure) → SHA-256 → duplicate check → parse → split into sections and chunks → embed with Ollama → store atomically in PostgreSQL. Nothing is stored if any step fails.

| Endpoint (admin of the **owning team** only)            | Purpose                                                  |
| ------------------------------------------------------- | -------------------------------------------------------- |
| `POST /api/v1/admin/documents`                          | Upload a new document (multipart: `file`, `title?`, `slug?`, `category`, `visibility`, `sharedWith?`, `effectiveDate?`) |
| `POST /api/v1/admin/documents/:id/versions`             | Upload a new version (`file`, `effectiveDate?`, `changeNote?`) |
| `PATCH /api/v1/admin/documents/:id`                     | Change title, category, visibility, sharing (no re-embedding) |
| `DELETE /api/v1/admin/documents/:id`                    | Permanently delete a document and all its versions       |
| `GET /api/v1/admin/documents/:id` / `…/versions`        | Admin view (incl. who it is shared with) / version history |
| `POST /api/v1/documents`                                | Same upload as the first row, under the public path (admins only) |
| `GET /api/v1/documents`, `/:id`, `/:id/sections`, `/:id/sections/:sectionId` | Any team: documents it may read, their outline, and one section with its text |

```bash
curl -H "Authorization: Bearer $SKA_ADMIN_KEY" -F "file=@policy.pdf" -F "category=policy" \
     -F "visibility=restricted" -F "sharedWith=finance" http://localhost:4000/api/v1/admin/documents
```

Rules worth knowing:

- The owner team is the uploader's team, taken from the API key. A document is restricted by default, always includes its owner team, and `sharedWith` adds more teams.
- Document slugs are prefixed with the owner team (`hr-employee-handbook`), so teams cannot collide with or probe each other's documents.
- Re-uploading identical bytes is a `409 DUPLICATE_DOCUMENT`; changed content is a new version. Old versions stay as history (text and structure), but only the current version's embeddings are kept, so only current content is searchable.
- Other teams' admins get the same `404` as for a missing document, and the attempt is written to the audit log (`document.manage_denied`).

Sample documents (fictional) live in `data/sample-documents` and are listed in its `manifest.json`. `npm run docs:ingest` loads them (idempotent: unchanged files are skipped, changed files become a new version). `npm run docs:generate` rebuilds the files from `backend/scripts/sampleContent.ts`; only run it when you intend to change them. The development seed creates an admin per team (`hr.admin@…`, `finance.admin@…`, `general.admin@…`, `admin@…` for Engineering); use `npm run apikey:create` to mint their keys.

A second, supplied dataset lives in `data/company-docs` (12 Markdown files, listed in its `manifest.json`): HR and Finance documents are restricted to their team, the company-wide ones (Employee Handbook, Code of Conduct, IT Security Handbook, Incident Runbook, Office Hours and Holiday List) are owned by the `general` team and readable by everyone, and Leave Policy v1 and v2 are ingested as two versions of one document, so only v2 is searchable. Load it with `npm run docs:ingest -- --dir data/company-docs`. Do this on a database that does not also hold the generated sample documents: the two sets contradict each other (for example 25 versus 24 days of annual leave). Its answer key is intentionally **not** in the repository's document folders and must never be ingested.

## Retrieval (search)

`POST /api/v1/search` with `{ "query": "…", "limit": 5 }` returns the sections of documents **the caller's team may read** that are relevant to the question, each with what a citation needs (document name, section title and path, version, effective date, pages). An empty `results` array means nothing relevant was found; the answer step (a later part) must then say "I don't know".

```bash
curl -H "Authorization: Bearer $SKA_KEY" -H "Content-Type: application/json" \
     -d '{"query":"How many vacation days do I get?"}' http://localhost:4000/api/v1/search
```

How it works: the question is embedded (Ollama) → one read-only transaction runs a **vector search** (pgvector cosine) and a **keyword search** (PostgreSQL full text), both restricted in SQL to documents the team may read and to the current version → candidates are loaded (authorization checked again) → **reranked** on four 0..1 signals (embedding similarity, keyword coverage, title/heading match, rank fusion) → everything below `RETRIEVAL_MIN_SCORE` is dropped → duplicates are removed → the top `limit` are returned.

- Unauthorized content is never selected, scored or returned, and the response is the same whether a restricted document exists or not.
- If Ollama or the database fails the API answers `503`, never an empty result (an outage must not look like "no answer").
- The question text is not written to the audit log (only a short hash and its length).
- `RETRIEVAL_MIN_SCORE` (default `0.50`) trades recall for strictness. It was chosen with `npm run retrieval:eval` and is specific to `nomic-embed-text`: re-run the evaluation if you change the embedding model or the documents.

`npm run retrieval:eval [-- --verbose --threshold 0.5]` runs the labelled questions in `data/sample-documents/test-queries.json` (answerable, restricted-to-another-team, and out-of-scope; split into `tune` and `holdout`) through the real service and prints hit@1, hit@3, MRR, leaks, and a threshold sweep. It exits non-zero if anything leaks.

## Question answering (AI agent)

`POST /api/v1/ask` with `{ "question": "…" }` returns `{ answer, answered, citations, meta }`. When the documents your team may read support an answer, `answered` is `true` and every citation names the **document, section, version and effective date** plus a word-for-word quote (and the `documentId` / `sectionId` to fetch the section). Otherwise `answer` is exactly `"I don't know"` and `citations` is empty.

```bash
curl -H "Authorization: Bearer $SKA_KEY" -H "Content-Type: application/json" \
     -d '{"question":"How many vacation days do I get?"}' http://localhost:4000/api/v1/ask
```

The agent is a [LangGraph.js](https://langchain-ai.github.io/langgraphjs/) state graph. It reuses the retrieval pipeline above as its only way to reach documents. The citation repair stays inside `generate_answer`, so it does not add a node.

```mermaid
flowchart TD
  receive["receive_question"] --> route["route_question"]
  route -->|"searchable"| search["search_knowledge"]
  route -->|"not a question"| refuse["refuse"]
  search --> check["check_content"]
  check -->|"sufficient"| generate["generate_answer"]
  check -->|"weak, once"| rewrite["rewrite_query"]
  check -->|"still weak"| generate
  check -->|"nothing found"| refuse
  rewrite -->|"rewritten"| again["search_again"]
  rewrite -->|"unchanged"| check
  again --> check
  generate --> validate["validate_citations"]
  validate -->|"valid"| final["final_response"]
  validate -->|"invalid"| refuse
  refuse --> final
```

1. **receive_question** cleans the text. 2. **route_question** refuses non-questions (empty, greetings) without searching. 3. **search_knowledge** runs retrieval as the authenticated team. 4. **check_content** judges the result: sufficient (best score ≥ `AGENT_SUFFICIENT_SCORE`), weak, or empty. 5. **rewrite_query** (once, only if not sufficient) asks the model to rephrase the question. 6. **search_again** searches with the rewrite and keeps the better result. 7. **generate_answer** answers from the retrieved sections only. 8. **validate_citations** checks the answer. 9. **refuse** returns "I don't know". 10. **final_response** is the single exit.

Guarantees, and where they are enforced:

- **The model never decides access.** Permissions are applied in SQL inside retrieval, using the team from the API key. The principal is never put in a prompt, and the model only ever sees sections the team may already read.
- **No unsupported facts.** Before an answer is returned, every citation must point to a section that was actually provided, every quote must appear word-for-word in that section, every `[n]` marker must be cited, and every number in the answer must appear in a cited section. A draft that fails those checks gets one repair turn, unless the model already declined. A second failure becomes "I don't know". This cannot prove an answer is _worded_ faithfully; the quotes returned with it let a reader check.
- **No infinite loops.** At most one rewrite and two searches per question (`MAX_REWRITES = 1` is a constant, not a setting), and at most one citation repair. A recursion limit backs it up. A question costs at most three model calls: a rewrite, an answer, and one repair.
- **Ollama failures are never "I don't know".** An unreachable or failing model or embedder gives `503`.
- The refusal reason and the node trace are kept server-side (audit log `agent.question`, question stored only as a hash).

`npm run agent:eval [-- --verbose --ids a,b]` runs the labelled questions through the real agent (needs Ollama with `llama3.2`; slow). Answers on CPU can take 15 to 25 seconds.

## REST API

Interactive documentation (Swagger UI) is at `http://localhost:4000/api/v1/docs` and the OpenAPI 3.1 document at `/api/v1/openapi.json`. Use **Authorize** in Swagger UI with an API key to try the endpoints. The docs are on in development and off in production unless `API_DOCS_ENABLED=true`; they are generated from the same schemas the code uses, and tests keep the two in step.

| Endpoint                                         | Purpose                                                                |
| ------------------------------------------------ | ---------------------------------------------------------------------- |
| `POST /api/v1/ask`                               | Ask a question; returns an answer with citations, or "I don't know"    |
| `GET /api/v1/documents?page=&limit=&category=`   | One page of the documents the caller's team may read                   |
| `POST /api/v1/documents`                         | Upload a document (admins; multipart)                                  |
| `GET /api/v1/documents/:id/sections/:sectionId`  | One section of a readable document, with its text                      |
| `GET /api/v1/sources?page=&limit=&category=`     | One page of the sources (ready documents) questions can be answered from |

Also: `GET /documents/:id`, `GET /documents/:id/sections` (outline with section ids), `POST /search`, `GET /auth/me`, `/health*` and the `/admin/*` routes.

- **Same rules everywhere.** The team always comes from the API key. A document the team may not read is a `404`, identical to one that does not exist, in every endpoint (listing, reading, sections, sources, search and answers). Counts in `pagination.total` include only what the caller may read.
- **Citations lead to sections.** Every citation in an answer or search result has `documentId` and `sectionId`; `GET /documents/:documentId/sections/:sectionId` returns the cited text (as passages, which overlap slightly at their edges). Only sections of a document's current version are served.
- **Response structure.** Success is a JSON object with named keys (`document`, `documents`, `section`, `sources`, `answer`...); lists add `pagination: { page, limit, total, totalPages }` (`limit` defaults to 20, maximum 100, pages start at 1). Every error is `{ "error": { "code", "message", "details"?, "requestId" } }`, and every response has an `X-Request-Id` header that matches `requestId` and the server log. Unknown query parameters are rejected with `400`, so a typo cannot silently return an unfiltered list.
- **Who may upload.** `POST /documents` and `POST /admin/documents` are the same operation and both need the `admin` role; the role is checked before the file is read. The owner team is the uploader's team. Members get `403`.
- **Rate limiting** (`express-rate-limit`, counted in memory per process). Per client IP before authentication (`RATE_LIMIT_IP_MAX`, default 300 per minute; health probes exempt), per API key (`RATE_LIMIT_KEY_MAX`, 120), and stricter for questions (`RATE_LIMIT_ASK_MAX`, 10) and uploads (`RATE_LIMIT_UPLOAD_MAX`, 10), all per `RATE_LIMIT_WINDOW_MS` (60 s). A blocked request gets `429`, `Retry-After` and the standard error body. Behind a reverse proxy set `TRUST_PROXY_HOPS` to the number of proxies (never higher), otherwise every client shares the proxy's address. With several backend instances the counters are not shared; use a shared store then.

## MCP server

The same knowledge is available to MCP clients (Claude Desktop and others) through three tools: `search_knowledge`, `get_document_section` and `list_sources`. It uses the official [`@modelcontextprotocol/sdk`](https://github.com/modelcontextprotocol/typescript-sdk) and the same knowledge service as the REST API (`backend/src/modules/knowledge`), so permissions, the generic "not found", and auditing are identical on both channels.

- **stdio** (Claude Desktop): the client starts `node backend/dist/cli/mcpStdio.js` with the API key in `MCP_API_KEY`. The key is checked at startup and again on every call.
- **Streamable HTTP**: `POST /api/v1/mcp` with `Authorization: Bearer <key>`, behind the same authentication and rate limits as the REST API.
- The team always comes from the key. No tool accepts a team (or any identity) as an argument, and an unknown argument is rejected, not ignored.

The Claude Desktop configuration, the execution flow, the tool reference, the security model, the audit trail, a captured demonstration and the limits are in [`docs/mcp-server.md`](docs/mcp-server.md).

## Frontend

`npm run dev` serves the UI at `http://localhost:5173`. Sign in with an API key. The key is kept in `sessionStorage` for the tab. The server, not the page, decides the team and the role.

| Screen | Who | What it does |
| --- | --- | --- |
| Login | anyone | Checks the key with `GET /api/v1/auth/me` |
| Chat | any signed-in user | Asks a question, shows citations, opens the cited section, keeps conversation history |
| Documents | any signed-in user | Lists documents that team may read, with ingestion status |
| Upload | admin of the owning team | Uploads PDF, DOCX, TXT or Markdown |
| Document details | any signed-in user who may read it | Metadata, sections and versions. Update and delete follow the same permission as the API |
| Users, Teams, Audit logs | admin | Directory, team membership status, and the audit log. The log shows a hash and length of the query, not the raw question or the key |
| Settings | any signed-in user | Account, theme, and readiness of PostgreSQL and Ollama |

A conversation belongs to the user and team on the key. Opening another key's conversation URL returns the same "not found" as a missing one.

## Docker

`docker compose up -d --build` runs PostgreSQL, the API and the frontend. The API migrates on start. Ollama stays on the host unless you opt into the `ollama` profile.

```bash
cp .env.example .env
cp backend/.env.example backend/.env
# set POSTGRES_PASSWORD and API_KEY_PEPPER in both places, using the same password
docker compose up -d --build
docker compose run --rm backend node dist/cli/seed.js
```

Then open `http://localhost:8080`. The seed command prints API keys once. Ingest documents with `docker compose run --rm backend node dist/cli/ingestDocuments.js --dir /app/data/company-docs` after the models are pulled.

Pull the models on the host before the first question:

```bash
ollama pull llama3.2
ollama pull nomic-embed-text
```

To run Ollama in Compose instead: `docker compose --profile ollama up -d`, set `OLLAMA_BASE_URL=http://ollama:11434` in `.env`, and pull the same two models inside that container (`docker compose exec ollama ollama pull llama3.2`). Ports are bound to `127.0.0.1`. The backend image checks `GET /api/v1/health`.

Development without containers for the apps is `npm run db:up`, which starts only PostgreSQL.

## Evaluation

`npm run eval:rag` asks the ground-truth questions in `data/eval/ground-truth.json` through retrieval and the agent, as the team each question names. It writes nothing unless you pass `--report` and `--json`. The last full run is [`docs/evaluation-report.md`](docs/evaluation-report.md) (2026-12-08, `llama3.2`, `nomic-embed-text`, 11 documents, 47 questions):

| Check | Result of that run |
| --- | --- |
| Retrieval accuracy@5 | 100.0% |
| Retrieval accuracy@1 | 88.6% |
| Answer accuracy | 20/35 (57.1%) |
| Citation validity, among answers that cited anything | 21/21 |
| Restricted questions refused | 8/8 |
| Restricted sections, citations or facts returned | 0 |
| Direct reads of a restricted section | 0 of 5 |

That run is older than the one citation-repair turn, so answer accuracy can differ if you run it again. Authorization did not leak. Do not treat the percentages as a benchmark: one question moves a figure by about 2.9 points, and a repeat run can change individual answers.

## Scripts (run from the repository root)

| Script                              | Purpose                                            |
| ----------------------------------- | -------------------------------------------------- |
| `npm run dev`                       | Backend (tsx watch) and frontend (Vite) together   |
| `npm run build`                     | Type-check and build both apps                     |
| `npm start`                         | Run the compiled backend (`backend/dist`)          |
| `npm run lint` / `lint:fix`         | ESLint for both apps                               |
| `npm run format` / `format:check`   | Prettier                                           |
| `npm run typecheck`                 | TypeScript strict type check for both apps         |
| `npm test`                          | All backend tests (needs the database running)     |
| `npm run test:unit`                 | Fast tests, no database needed                     |
| `npm run test:integration`          | Tests against PostgreSQL + pgvector (`*_test` DB)  |
| `npm run db:up` / `db:down`         | Start / stop the PostgreSQL container              |
| `npm run db:migrate`                | Apply pending SQL migrations (`backend/migrations`) |
| `npm run db:seed`                   | Load development seed data (refuses in production) |
| `npm run apikey:create -- --team … --user … --name …` | Issue an API key (printed once)  |
| `npm run docs:ingest [-- --dir <folder>]` | Ingest the documents listed in a `manifest.json` (default: `data/sample-documents`) |
| `npm run mcp:stdio -w backend`      | Run the MCP server on stdio for a desktop client (needs `MCP_API_KEY`; clients should call `node backend/dist/cli/mcpStdio.js` directly) |
| `npm run docs:generate`             | Regenerate the sample documents (rarely needed)    |
| `npm run retrieval:eval`            | Measure retrieval quality and authorization on the labelled questions |
| `npm run agent:eval`                | Ask the labelled questions through the real agent and score the answers |
| `npm run eval:rag`                  | Score retrieval and answers against `data/eval/ground-truth.json` |
| `npm run agent:diagram`             | Regenerate `docs/agent-graph.md` from the compiled graph |
| `npm run test:frontend`             | Frontend unit tests (Vitest, jsdom) |
| `npm run test:e2e`                  | Playwright against the app and a backend on port 4311 |
| `npm run test:live -w backend`      | End-to-end ingestion, retrieval, agent and MCP server with real Ollama (set `RUN_LIVE_OLLAMA_TESTS=1` first) |

## Health endpoints

- `GET /api/v1/health` - liveness (no dependency checks)
- `GET /api/v1/health/ready` - readiness: PostgreSQL, pgvector extension, Ollama and configured models (HTTP 503 when degraded)

## Configuration

All configuration comes from environment variables, validated at startup (`backend/src/config/env.ts`).
Never commit `.env` files; only the `.env.example` templates are tracked.
