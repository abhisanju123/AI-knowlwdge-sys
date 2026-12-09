import cors from 'cors';
import express from 'express';
import type { Express } from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { errorHandler } from './http/middleware/errorHandler.js';
import { notFoundHandler } from './http/middleware/notFound.js';
import {
  createRateLimiters,
  loadRateLimitConfig,
  type RateLimitConfig,
} from './http/middleware/rateLimit.js';
import { requestLogger } from './http/middleware/requestLogger.js';
import { createApiRouter } from './http/routes/index.js';
import { isDocsEnabled } from './modules/docs/docs.routes.js';

export interface AppOptions {
  /** Overrides of the configured rate limits (tests use small ones). */
  rateLimits?: Partial<RateLimitConfig>;
  /** Overrides API_DOCS_ENABLED. */
  docsEnabled?: boolean;
}

/** App factory (separate from server.ts so tests can use it without opening a port). */
export function createApp(options: AppOptions = {}): Express {
  const app = express();

  app.disable('x-powered-by');
  // Rate limiting and audit logs need the real client address. Only trust as many proxies as
  // actually sit in front of the API, otherwise clients could forge their address.
  app.set('trust proxy', env.TRUST_PROXY_HOPS);

  const limiters = createRateLimiters({ ...loadRateLimitConfig(), ...options.rateLimits });
  const docsEnabled = options.docsEnabled ?? isDocsEnabled(env);

  app.use(requestLogger);
  app.use(helmet());
  // Explicit origin allowlist; no wildcard. An empty list disables cross-origin access.
  app.use(cors({ origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : false }));
  app.use(express.json({ limit: '1mb' }));

  // Per-IP limit first, so floods and key guessing are stopped before authentication.
  app.use('/api/v1', limiters.perIp, createApiRouter({ limiters, docsEnabled }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
