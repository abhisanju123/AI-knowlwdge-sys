import 'dotenv/config';
import { z } from 'zod';

const logLevels = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const envSchema = z.object({
  // Server
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(logLevels).default('info'),
  /** Where logs go. The MCP stdio server forces `stderr`: its stdout carries only JSON-RPC. */
  LOG_STREAM: z.enum(['stdout', 'stderr']).default('stdout'),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url({ message: 'CORS_ORIGINS must contain valid URLs' }))),

  /**
   * Number of reverse proxies in front of the API (0 = none). Needed so rate limiting sees the
   * real client address instead of the proxy's. Never set it higher than the real number: a
   * client could then forge its own address with an X-Forwarded-For header.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  /** Serve the OpenAPI document and Swagger UI. Defaults to on, except in production. */
  API_DOCS_ENABLED: z.stringbool().optional(),

  // Rate limiting (per process; each limit is "requests per window")
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
  /** Every request, by client IP, before authentication (stops key guessing and floods). */
  RATE_LIMIT_IP_MAX: z.coerce.number().int().min(1).default(300),
  /** Every authenticated request, by API key. */
  RATE_LIMIT_KEY_MAX: z.coerce.number().int().min(1).default(120),
  /** Questions to the AI agent, by API key (each one costs one or two model calls). */
  RATE_LIMIT_ASK_MAX: z.coerce.number().int().min(1).default(10),
  /** Document uploads (each one is parsed and embedded), by API key. */
  RATE_LIMIT_UPLOAD_MAX: z.coerce.number().int().min(1).default(10),

  // PostgreSQL
  DATABASE_URL: z.url({
    protocol: /^postgres(ql)?$/,
    message: 'DATABASE_URL must be a postgres:// or postgresql:// URL',
  }),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  DATABASE_CONNECT_TIMEOUT_MS: z.coerce.number().int().min(100).default(5000),

  // Authentication
  // Server-side secret mixed into API key hashes (HMAC). Changing it invalidates every key.
  API_KEY_PEPPER: z.string().min(32, 'API_KEY_PEPPER must be at least 32 characters'),

  // Ollama
  OLLAMA_BASE_URL: z.url().default('http://localhost:11434'),
  OLLAMA_CHAT_MODEL: z.string().min(1).default('llama3.2'),
  OLLAMA_EMBEDDING_MODEL: z.string().min(1).default('nomic-embed-text'),
  OLLAMA_HEALTH_TIMEOUT_MS: z.coerce.number().int().min(100).default(3000),
  OLLAMA_EMBED_TIMEOUT_MS: z.coerce.number().int().min(1000).default(60_000),
  OLLAMA_CHAT_TIMEOUT_MS: z.coerce.number().int().min(1000).default(120_000),
  OLLAMA_EMBED_BATCH_SIZE: z.coerce.number().int().min(1).max(128).default(16),

  // Retrieval (RAG)
  /** Final relevance score (0..1) a section must reach to be returned. */
  RETRIEVAL_MIN_SCORE: z.coerce.number().min(0).max(1).default(0.5),
  RETRIEVAL_VECTOR_CANDIDATES: z.coerce.number().int().min(1).max(200).default(30),
  RETRIEVAL_KEYWORD_CANDIDATES: z.coerce.number().int().min(1).max(200).default(30),
  RETRIEVAL_DEFAULT_LIMIT: z.coerce.number().int().min(1).max(50).default(5),
  RETRIEVAL_MAX_LIMIT: z.coerce.number().int().min(1).max(50).default(20),
  RETRIEVAL_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(5000),

  // AI agent
  /** Best retrieved score at or above which the content is judged sufficient without a rewrite. */
  AGENT_SUFFICIENT_SCORE: z.coerce.number().min(0).max(1).default(0.55),
  /** How many retrieved sections the answer is allowed to be based on. */
  AGENT_MAX_CONTEXT_SECTIONS: z.coerce.number().int().min(1).max(10).default(4),

  // Document ingestion
  INGEST_MAX_FILE_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .max(100 * 1024 * 1024)
    .default(10 * 1024 * 1024),
});

export type Env = z.infer<typeof envSchema>;

/** Validates a raw environment object. Throws one readable error listing every problem. */
export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return result.data;
}

/** Validated, typed configuration. The app refuses to start if this fails. */
export const env: Env = parseEnv(process.env);
