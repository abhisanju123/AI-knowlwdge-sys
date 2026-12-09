import { z } from 'zod';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, paginationSchema } from '../../shared/pagination.js';
import { errorResponseSchema } from '../../shared/errors/errorResponse.schema.js';
import { documentCategorySchema } from '../admin/adminDocuments.schema.js';
import {
  auditLogListResponseSchema,
  teamListResponseSchema,
  updateUserBodySchema,
  userListResponseSchema,
  userResponseSchema,
} from '../admin/adminDirectory.schema.js';
import { askBodySchema, askResponseSchema } from '../agent/agent.schema.js';
import {
  conversationDetailResponseSchema,
  conversationListResponseSchema,
  conversationResponseSchema,
  sendMessageBodySchema,
  sendMessageResponseSchema,
} from '../conversations/conversations.schema.js';
import {
  documentListResponseSchema,
  documentResponseSchema,
  sectionOutlineResponseSchema,
  sectionResponseSchema,
} from '../documents/documents.schema.js';
import { searchBodySchema, searchResponseSchema } from '../retrieval/retrieval.schema.js';
import { sourceListResponseSchema } from '../sources/sources.schema.js';

type Json = Record<string, unknown>;

/** JSON Schema (2020-12, which OpenAPI 3.1 uses) of a Zod schema, without the $schema marker. */
function schemaOf(schema: z.ZodType, io: 'input' | 'output' = 'output'): Json {
  const json = z.toJSONSchema(schema, { io, target: 'draft-2020-12' }) as Json;
  delete json.$schema;
  return json;
}

const ref = (name: string): Json => ({ $ref: `#/components/schemas/${name}` });
const responseRef = (name: string): Json => ({ $ref: `#/components/responses/${name}` });
const jsonContent = (schema: Json): Json => ({ 'application/json': { schema } });
const ok = (description: string, schema: Json): Json => ({
  description,
  content: jsonContent(schema),
});

/** A response described by a Zod schema (the same one the tests check the real body against). */
const described = (schema: z.ZodType, description: string): Json =>
  ok(description, schemaOf(schema));

const uuid: Json = { type: 'string', format: 'uuid' };
const idParam = (name: string, description: string): Json => ({
  name,
  in: 'path',
  required: true,
  description,
  schema: uuid,
});
const queryParam = (name: string, description: string, schema: Json): Json => ({
  name,
  in: 'query',
  required: false,
  description,
  schema,
});

const pageParams: Json[] = [
  queryParam('page', 'Page number, starting at 1.', { type: 'integer', minimum: 1, default: 1 }),
  queryParam('limit', 'Items per page.', {
    type: 'integer',
    minimum: 1,
    maximum: MAX_PAGE_SIZE,
    default: DEFAULT_PAGE_SIZE,
  }),
  queryParam('category', 'Only items of this category.', schemaOf(documentCategorySchema)),
];

const ALL_SECURITY: Json[] = [{ ApiKeyBearer: [] }, { ApiKeyHeader: [] }];

/** Errors every authenticated endpoint can return. */
const COMMON_ERRORS: Json = {
  '401': responseRef('Unauthorized'),
  '429': responseRef('RateLimited'),
  '500': responseRef('InternalError'),
};

interface OperationSpec {
  summary: string;
  description?: string;
  tags: string[];
  /** Public endpoints (no API key). */
  public?: boolean;
  parameters?: Json[];
  requestBody?: Json;
  responses: Json;
}

function operation(spec: OperationSpec): Json {
  return {
    summary: spec.summary,
    ...(spec.description ? { description: spec.description } : {}),
    tags: spec.tags,
    ...(spec.public ? { security: [] } : { security: ALL_SECURITY }),
    ...(spec.parameters ? { parameters: spec.parameters } : {}),
    ...(spec.requestBody ? { requestBody: spec.requestBody } : {}),
    responses: { ...spec.responses, ...(spec.public ? {} : COMMON_ERRORS) },
  };
}

const documentFormProperties: Json = {
  file: {
    type: 'string',
    format: 'binary',
    description: 'PDF, DOCX, TXT or Markdown file.',
  },
  title: { type: 'string', maxLength: 200 },
  slug: { type: 'string', maxLength: 80, pattern: '^[a-z0-9]+(-[a-z0-9]+)*$' },
  category: { ...schemaOf(documentCategorySchema), default: 'other' },
  visibility: {
    type: 'string',
    enum: ['company', 'restricted'],
    default: 'restricted',
    description: 'Restricted documents are readable only by the owner team and `sharedWith`.',
  },
  sharedWith: {
    type: 'string',
    description: 'Comma-separated team slugs to share a restricted document with.',
  },
  effectiveDate: { type: 'string', format: 'date' },
  changeNote: { type: 'string', maxLength: 1000 },
};

const multipartDocument = (required: string[], fields: string[]): Json => ({
  required: true,
  content: {
    'multipart/form-data': {
      schema: {
        type: 'object',
        required,
        properties: Object.fromEntries(fields.map((name) => [name, documentFormProperties[name]])),
      },
    },
  },
});

const ingestionResultSchema = z.object({
  document: z.object({ id: z.uuid(), slug: z.string(), title: z.string() }),
  version: z.object({ id: z.uuid(), versionNumber: z.number().int() }),
  stats: z.object({
    pages: z.number().int().nullable(),
    sections: z.number().int(),
    chunks: z.number().int(),
  }),
});

const meResponseSchema = z.object({
  user: z.object({ id: z.uuid(), role: z.enum(['admin', 'member']) }),
  team: z.object({ id: z.uuid(), slug: z.string() }),
  apiKey: z.object({ id: z.uuid() }),
});

const livenessSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
  version: z.string(),
  uptimeSeconds: z.number(),
  timestamp: z.iso.datetime(),
});

const readinessSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  timestamp: z.iso.datetime(),
  checks: z.object({
    database: z.object({
      status: z.enum(['up', 'down']),
      latencyMs: z.number().nullable(),
      pgvectorInstalled: z.boolean().nullable(),
    }),
    ollama: z.object({
      status: z.enum(['up', 'down']),
      latencyMs: z.number().nullable(),
      chatModel: z.object({ name: z.string(), installed: z.boolean() }).nullable(),
      embeddingModel: z.object({ name: z.string(), installed: z.boolean() }).nullable(),
    }),
  }),
});

const errorResponse = (description: string): Json => ({
  description,
  content: jsonContent(ref('Error')),
});

const DESCRIPTION = `
REST API of the Secure Knowledge Assistant. Answers questions from company documents and cites the
document and section of every answer.

## Authentication
Send your API key as \`Authorization: Bearer <key>\` (or \`X-API-Key: <key>\`). Every key is bound
to one team on the server. **The team is never taken from the request**: sending a team id or name
in a body, query string or header has no effect. Only \`/health\`, \`/health/ready\`,
\`/openapi.json\` and \`/docs\` are public.

## Access to documents
A team can read company-wide documents and the restricted documents shared with it. A document the
team may not read behaves exactly like one that does not exist (\`404\`), in every endpoint.
Admins manage only their own team's documents; being an admin grants no read access to other teams.

## Responses
Success: a JSON object whose keys name what is returned (\`document\`, \`documents\`, \`section\`,
\`sources\`, \`answer\`...). Lists also contain \`pagination\` (\`page\`, \`limit\`, \`total\`,
\`totalPages\`). Errors: always \`{ "error": { "code", "message", "details"?, "requestId" } }\`, and
every response has an \`X-Request-Id\` header that matches \`requestId\` and the server logs.

## Rate limiting
Requests are limited per client IP (before authentication) and per API key; \`POST /ask\` and
document uploads have their own, stricter limits. A blocked request gets \`429\` with
\`Retry-After\` (seconds). \`RateLimit\` and \`RateLimit-Policy\` headers describe the allowance.
`.trim();

/** Builds the OpenAPI 3.1 document of the API. Pure: the same input always gives the same output. */
export function buildOpenApiDocument(): Json {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Secure Knowledge Assistant API',
      version: '1.0.0',
      description: DESCRIPTION,
    },
    servers: [{ url: '/api/v1', description: 'This server' }],
    tags: [
      { name: 'Questions', description: 'Ask the AI agent and search the knowledge base.' },
      { name: 'Documents', description: 'Documents and sections the caller may read.' },
      { name: 'Sources', description: 'The documents questions are answered from.' },
      { name: 'Conversations', description: 'Chat history of the authenticated user.' },
      { name: 'Admin', description: 'Administration. Requires the admin role.' },
      { name: 'Auth', description: 'Who am I.' },
      { name: 'Health', description: 'Probes (public).' },
    ],
    paths: {
      '/health': {
        get: operation({
          summary: 'Liveness probe',
          tags: ['Health'],
          public: true,
          responses: { '200': described(livenessSchema, 'The process is running.') },
        }),
      },
      '/health/ready': {
        get: operation({
          summary: 'Readiness probe (PostgreSQL, pgvector, Ollama)',
          tags: ['Health'],
          public: true,
          responses: {
            '200': described(readinessSchema, 'All dependencies are available.'),
            '503': described(readinessSchema, 'At least one dependency is not available.'),
          },
        }),
      },
      '/auth/me': {
        get: operation({
          summary: 'The authenticated identity',
          description: 'Never returns the API key, its hash or its prefix.',
          tags: ['Auth'],
          responses: { '200': described(meResponseSchema, 'Identity resolved from the API key.') },
        }),
      },
      '/ask': {
        post: operation({
          summary: 'Ask a question',
          description:
            "Runs the AI agent over the documents the caller's team may read. When they support an " +
            'answer, `answered` is true and every citation names the document and section. ' +
            'Otherwise `answer` is exactly "I don\'t know" and `citations` is empty. Each citation ' +
            'carries `documentId` and `sectionId` for `GET /documents/{id}/sections/{sectionId}`. ' +
            'A failure of the language model or the embedder is a `503`, never "I don\'t know".',
          tags: ['Questions'],
          requestBody: {
            required: true,
            content: jsonContent(schemaOf(askBodySchema, 'input')),
          },
          responses: {
            '200': described(askResponseSchema, 'An answer with citations, or "I don\'t know".'),
            '400': responseRef('ValidationError'),
            '503': responseRef('ServiceUnavailable'),
          },
        }),
      },
      '/search': {
        post: operation({
          summary: 'Search sections',
          description:
            "Returns the relevant sections of documents the caller's team may read, each with " +
            'its citation. An empty `results` list means nothing relevant was found.',
          tags: ['Questions'],
          requestBody: {
            required: true,
            content: jsonContent(schemaOf(searchBodySchema, 'input')),
          },
          responses: {
            '200': described(searchResponseSchema, 'Relevant sections, best first.'),
            '400': responseRef('ValidationError'),
            '503': responseRef('ServiceUnavailable'),
          },
        }),
      },
      '/documents': {
        get: operation({
          summary: 'List documents',
          description: "One page of the documents the caller's team may read.",
          tags: ['Documents'],
          parameters: pageParams,
          responses: {
            '200': described(documentListResponseSchema, 'A page of documents.'),
            '400': responseRef('ValidationError'),
          },
        }),
        post: operation({
          summary: 'Upload a document',
          description:
            'Admins only. The file is validated, parsed, split into sections and embedded; nothing ' +
            "is stored if any step fails. The owner team is the caller's team. Identical content " +
            'is `409 DUPLICATE_DOCUMENT`.',
          tags: ['Documents'],
          requestBody: multipartDocument(
            ['file'],
            ['file', 'title', 'slug', 'category', 'visibility', 'sharedWith', 'effectiveDate'],
          ),
          responses: {
            '201': described(ingestionResultSchema, 'The document was ingested.'),
            '400': responseRef('ValidationError'),
            '403': responseRef('Forbidden'),
            '409': errorResponse('The same file was already uploaded.'),
            '413': errorResponse('The file is too large.'),
            '415': errorResponse('Unsupported file type or content.'),
            '422': errorResponse('The file has no extractable text.'),
            '503': responseRef('ServiceUnavailable'),
          },
        }),
      },
      '/documents/{id}': {
        get: operation({
          summary: 'Get a document',
          tags: ['Documents'],
          parameters: [idParam('id', 'Document id.')],
          responses: {
            '200': described(documentResponseSchema, 'The document.'),
            '400': responseRef('ValidationError'),
            '404': responseRef('NotFound'),
          },
        }),
      },
      '/documents/{id}/sections': {
        get: operation({
          summary: 'Outline of a document',
          description: 'Headings of the current version, each with the `id` to fetch it.',
          tags: ['Documents'],
          parameters: [idParam('id', 'Document id.')],
          responses: {
            '200': described(sectionOutlineResponseSchema, 'The section outline.'),
            '400': responseRef('ValidationError'),
            '404': responseRef('NotFound'),
          },
        }),
      },
      '/documents/{id}/sections/{sectionId}': {
        get: operation({
          summary: 'Get one section',
          description:
            'The text of one section of the CURRENT version, as consecutive passages. Neighbouring ' +
            'passages share a short overlap. `404` when the document is missing or not permitted, ' +
            'or the section does not belong to it or to its current version.',
          tags: ['Documents'],
          parameters: [idParam('id', 'Document id.'), idParam('sectionId', 'Section id.')],
          responses: {
            '200': described(sectionResponseSchema, 'The section.'),
            '400': responseRef('ValidationError'),
            '404': responseRef('NotFound'),
          },
        }),
      },
      '/sources': {
        get: operation({
          summary: 'List sources',
          description:
            "One page of the sources the caller's team can ask questions about: documents it may " +
            'read that are fully ingested.',
          tags: ['Sources'],
          parameters: pageParams,
          responses: {
            '200': described(sourceListResponseSchema, 'A page of sources.'),
            '400': responseRef('ValidationError'),
          },
        }),
      },
      '/conversations': {
        get: operation({
          summary: 'List my conversations',
          description:
            "The caller's own conversations (as the team of the API key), newest first, at most 100.",
          tags: ['Conversations'],
          responses: { '200': described(conversationListResponseSchema, 'The conversations.') },
        }),
        post: operation({
          summary: 'Start a conversation',
          tags: ['Conversations'],
          responses: { '201': described(conversationResponseSchema, 'An empty conversation.') },
        }),
      },
      '/conversations/{id}': {
        get: operation({
          summary: 'Get a conversation with its messages',
          description:
            'Answers are checked again when read: if the team can no longer read a document an ' +
            'answer cites, the answer is replaced by a notice and `withheld` is true. Someone ' +
            "else's conversation is a 404, exactly like one that does not exist.",
          tags: ['Conversations'],
          parameters: [idParam('id', 'Conversation id.')],
          responses: {
            '200': described(conversationDetailResponseSchema, 'The conversation and messages.'),
            '400': responseRef('ValidationError'),
            '404': responseRef('NotFound'),
          },
        }),
        delete: operation({
          summary: 'Delete a conversation',
          tags: ['Conversations'],
          parameters: [idParam('id', 'Conversation id.')],
          responses: {
            '204': { description: 'The conversation and its messages were deleted.' },
            '400': responseRef('ValidationError'),
            '404': responseRef('NotFound'),
          },
        }),
      },
      '/conversations/{id}/messages': {
        post: operation({
          summary: 'Ask a question in a conversation',
          description:
            'Runs the same agent as `POST /ask` and stores the question and the answer. Each ' +
            'question is answered on its own (earlier messages are not given to the model). ' +
            'Nothing is stored if the agent fails (`503`). Shares the `POST /ask` rate limit.',
          tags: ['Conversations'],
          parameters: [idParam('id', 'Conversation id.')],
          requestBody: {
            required: true,
            content: jsonContent(schemaOf(sendMessageBodySchema, 'input')),
          },
          responses: {
            '201': described(sendMessageResponseSchema, 'The stored question and answer.'),
            '400': responseRef('ValidationError'),
            '404': responseRef('NotFound'),
            '409': errorResponse('The conversation has reached its message limit.'),
            '503': responseRef('ServiceUnavailable'),
          },
        }),
      },
      '/admin/teams': {
        get: operation({
          summary: 'List teams',
          description:
            "Every team (a directory). Only the caller's own team includes its document count.",
          tags: ['Admin'],
          responses: {
            '200': described(teamListResponseSchema, 'The teams.'),
            '403': responseRef('Forbidden'),
          },
        }),
      },
      '/admin/users': {
        get: operation({
          summary: "List the members of the caller's team",
          description:
            "Members of the caller's own team with that team's API key metadata. Keys and hashes " +
            'are never returned.',
          tags: ['Admin'],
          responses: {
            '200': described(userListResponseSchema, 'The members.'),
            '403': responseRef('Forbidden'),
          },
        }),
      },
      '/admin/users/{id}': {
        patch: operation({
          summary: 'Activate or deactivate a member',
          description:
            "Only members of the caller's own team (others are `404`). A deactivated user's keys " +
            'stop working at once. Not allowed on yourself (`400`) or on a user who also belongs ' +
            'to another team (`409 USER_IN_OTHER_TEAMS`).',
          tags: ['Admin'],
          parameters: [idParam('id', 'User id.')],
          requestBody: {
            required: true,
            content: jsonContent(schemaOf(updateUserBodySchema, 'input')),
          },
          responses: {
            '200': described(userResponseSchema, 'The updated member.'),
            '400': responseRef('ValidationError'),
            '403': responseRef('Forbidden'),
            '404': responseRef('NotFound'),
            '409': errorResponse('The user also belongs to other teams.'),
          },
        }),
      },
      '/admin/audit-logs': {
        get: operation({
          summary: "Audit trail of the caller's team",
          description:
            'Newest first. Each entry has the time, team, API or tool name (`action`), outcome and ' +
            'a safe representation of the query (hash and length, never the text). The team is ' +
            "taken from the API key: one team's admins never see another team's entries.",
          tags: ['Admin'],
          parameters: [
            ...pageParams.slice(0, 2),
            queryParam('action', 'Only this action, e.g. `agent.question`.', { type: 'string' }),
            queryParam('outcome', 'Only this outcome.', {
              type: 'string',
              enum: ['success', 'denied', 'failure'],
            }),
          ],
          responses: {
            '200': described(auditLogListResponseSchema, 'A page of audit entries.'),
            '400': responseRef('ValidationError'),
            '403': responseRef('Forbidden'),
          },
        }),
      },
      '/admin/api-keys': {
        get: operation({
          summary: 'List API keys',
          description: 'Key metadata only; secrets and hashes are never returned.',
          tags: ['Admin'],
          responses: {
            '200': ok('Key metadata.', {
              type: 'object',
              properties: { apiKeys: { type: 'array', items: { type: 'object' } } },
            }),
            '403': responseRef('Forbidden'),
          },
        }),
      },
      '/admin/api-keys/{id}/revoke': {
        post: operation({
          summary: 'Revoke an API key',
          tags: ['Admin'],
          parameters: [idParam('id', 'API key id.')],
          responses: {
            '204': { description: 'The key was revoked.' },
            '400': responseRef('ValidationError'),
            '403': responseRef('Forbidden'),
            '404': responseRef('NotFound'),
          },
        }),
      },
      '/admin/documents': {
        post: operation({
          summary: 'Upload a document (admin path)',
          description: 'Same as `POST /documents`.',
          tags: ['Admin'],
          requestBody: multipartDocument(
            ['file'],
            ['file', 'title', 'slug', 'category', 'visibility', 'sharedWith', 'effectiveDate'],
          ),
          responses: {
            '201': described(ingestionResultSchema, 'The document was ingested.'),
            '400': responseRef('ValidationError'),
            '403': responseRef('Forbidden'),
            '409': errorResponse('The same file was already uploaded.'),
          },
        }),
      },
      '/admin/documents/{id}': {
        get: operation({
          summary: 'Document as its owner team sees it (includes who it is shared with)',
          tags: ['Admin'],
          parameters: [idParam('id', 'Document id.')],
          responses: {
            '200': ok('The document.', { type: 'object' }),
            '403': responseRef('Forbidden'),
            '404': responseRef('NotFound'),
          },
        }),
        patch: operation({
          summary: 'Change title, category, visibility or sharing',
          tags: ['Admin'],
          parameters: [idParam('id', 'Document id.')],
          requestBody: {
            required: true,
            content: jsonContent({
              type: 'object',
              minProperties: 1,
              properties: {
                title: { type: 'string', maxLength: 200 },
                category: schemaOf(documentCategorySchema),
                visibility: { type: 'string', enum: ['company', 'restricted'] },
                sharedWith: { type: 'array', items: { type: 'string' }, maxItems: 20 },
              },
            }),
          },
          responses: {
            '200': ok('The updated document.', { type: 'object' }),
            '400': responseRef('ValidationError'),
            '403': responseRef('Forbidden'),
            '404': responseRef('NotFound'),
          },
        }),
        delete: operation({
          summary: 'Permanently delete a document',
          tags: ['Admin'],
          parameters: [idParam('id', 'Document id.')],
          responses: {
            '204': { description: 'The document and all its versions were deleted.' },
            '403': responseRef('Forbidden'),
            '404': responseRef('NotFound'),
          },
        }),
      },
      '/admin/documents/{id}/versions': {
        get: operation({
          summary: 'Version history',
          tags: ['Admin'],
          parameters: [idParam('id', 'Document id.')],
          responses: {
            '200': ok('The versions, newest first.', { type: 'object' }),
            '403': responseRef('Forbidden'),
            '404': responseRef('NotFound'),
          },
        }),
        post: operation({
          summary: 'Upload a new version',
          tags: ['Admin'],
          parameters: [idParam('id', 'Document id.')],
          requestBody: multipartDocument(['file'], ['file', 'effectiveDate', 'changeNote']),
          responses: {
            '201': described(ingestionResultSchema, 'The version was ingested.'),
            '400': responseRef('ValidationError'),
            '403': responseRef('Forbidden'),
            '404': responseRef('NotFound'),
            '409': errorResponse('The same file was already uploaded.'),
          },
        }),
      },
    },
    components: {
      securitySchemes: {
        ApiKeyBearer: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'API key (ska_...)',
          description: 'Send `Authorization: Bearer <key>`.',
        },
        ApiKeyHeader: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'Alternative to the bearer header.',
        },
      },
      schemas: {
        Error: schemaOf(errorResponseSchema),
        Pagination: schemaOf(paginationSchema),
      },
      responses: {
        ValidationError: errorResponse('The request is invalid. `details` lists every problem.'),
        Unauthorized: errorResponse('Missing, malformed, revoked or expired API key.'),
        Forbidden: errorResponse("The caller's role may not do this."),
        NotFound: errorResponse('Not found, or not permitted (indistinguishable by design).'),
        RateLimited: {
          description: 'Too many requests. See `Retry-After`.',
          headers: {
            'Retry-After': {
              description: 'Seconds until the next request is accepted.',
              schema: { type: 'integer' },
            },
          },
          content: jsonContent(ref('Error')),
        },
        ServiceUnavailable: errorResponse(
          'The language model, the embedder or the database is unavailable.',
        ),
        InternalError: errorResponse('Unexpected error. Quote `requestId` when reporting it.'),
      },
    },
  };
}
