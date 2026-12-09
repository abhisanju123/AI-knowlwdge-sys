import { Router } from 'express';
import { validate } from '../../http/middleware/validate.js';
import { auditLogs, patchUser, teams, users } from './adminDirectory.controller.js';
import {
  listAuditLogsQuerySchema,
  updateUserBodySchema,
  userIdParamsSchema,
} from './adminDirectory.schema.js';
import { adminDocumentsRouter } from './adminDocuments.routes.js';
import { list, revoke } from './apiKeys.controller.js';
import { apiKeyIdParamsSchema } from './apiKeys.schema.js';

export const adminRouter = Router();

// GET  /api/v1/admin/api-keys            -> key metadata (no secrets)
// POST /api/v1/admin/api-keys/:id/revoke -> revoke a key
// Issuing keys is CLI-only (npm run apikey:create) so no HTTP response ever carries a key.
adminRouter.get('/api-keys', list);
adminRouter.post('/api-keys/:id/revoke', validate({ params: apiKeyIdParamsSchema }), revoke);

// GET   /api/v1/admin/teams        -> every team (directory); the caller's own team is marked
// GET   /api/v1/admin/users        -> members of the caller's OWN team, with their key metadata
// PATCH /api/v1/admin/users/:id    -> activate / deactivate a member of the caller's own team
// GET   /api/v1/admin/audit-logs   -> the audit trail of the caller's OWN team (paginated)
// Team scope comes from the API key: none of these accept a team in the request.
adminRouter.get('/teams', teams);
adminRouter.get('/users', users);
adminRouter.patch(
  '/users/:id',
  validate({ params: userIdParamsSchema, body: updateUserBodySchema }),
  patchUser,
);
adminRouter.get('/audit-logs', validate({ query: listAuditLogsQuerySchema }), auditLogs);

// /api/v1/admin/documents/... -> upload, update, delete and version history of documents
adminRouter.use('/documents', adminDocumentsRouter);
