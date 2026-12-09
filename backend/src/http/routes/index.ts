import { Router } from 'express';
import { adminRouter } from '../../modules/admin/admin.routes.js';
import { agentRouter } from '../../modules/agent/agent.routes.js';
import { authRouter } from '../../modules/auth/auth.routes.js';
import { conversationsRouter } from '../../modules/conversations/conversations.routes.js';
import { createDocsRouter } from '../../modules/docs/docs.routes.js';
import { documentsRouter } from '../../modules/documents/documents.routes.js';
import { healthRouter } from '../../modules/health/health.routes.js';
import { mcpRouter } from '../../modules/mcp/mcp.routes.js';
import { retrievalRouter } from '../../modules/retrieval/retrieval.routes.js';
import { sourcesRouter } from '../../modules/sources/sources.routes.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import type { RateLimiters } from '../middleware/rateLimit.js';

export interface ApiRouterOptions {
  limiters: RateLimiters;
  /** Serve /openapi.json and /docs (Swagger UI). */
  docsEnabled: boolean;
}

/** Versioned API router. New feature modules register their routers here. */
export function createApiRouter({ limiters, docsEnabled }: ApiRouterOptions): Router {
  const apiRouter = Router();

  // Public: infrastructure probes and the API documentation only.
  apiRouter.use('/health', healthRouter);
  if (docsEnabled) apiRouter.use(createDocsRouter());

  // Everything below requires a valid API key. Routes registered after this line are
  // protected by default, so a forgotten per-route check cannot expose an endpoint.
  apiRouter.use(authenticate);
  apiRouter.use(limiters.perKey);

  // Stricter limits for the expensive operations. They are middleware-only routes: when the
  // request is allowed they call next() and the router mounted below handles it.
  apiRouter.post('/ask', limiters.ask);
  apiRouter.post('/conversations/:id/messages', limiters.ask); // asks the same agent
  apiRouter.post('/documents', limiters.upload);
  apiRouter.post('/admin/documents', limiters.upload);
  apiRouter.post('/admin/documents/:id/versions', limiters.upload);

  apiRouter.use('/auth', authRouter);
  apiRouter.use('/documents', documentsRouter);
  apiRouter.use('/sources', sourcesRouter);
  apiRouter.use('/search', retrievalRouter);
  apiRouter.use('/ask', agentRouter);
  apiRouter.use('/conversations', conversationsRouter);
  apiRouter.use('/mcp', mcpRouter);
  apiRouter.use('/admin', requireRole('admin'), adminRouter);

  return apiRouter;
}
