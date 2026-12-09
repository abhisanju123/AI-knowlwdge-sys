import { Router } from 'express';
import { uploadSingleDocument } from '../../http/middleware/upload.js';
import { validate } from '../../http/middleware/validate.js';
import {
  addVersion,
  create,
  getById,
  listVersions,
  remove,
  update,
} from './adminDocuments.controller.js';
import {
  addVersionBodySchema,
  createDocumentBodySchema,
  documentIdParamsSchema,
  updateDocumentBodySchema,
} from './adminDocuments.schema.js';

/**
 * Mounted at /api/v1/admin/documents, i.e. AFTER authenticate and requireRole('admin'),
 * so unauthenticated or non-admin callers are rejected before any upload is parsed.
 * Within that, only admins of the document's OWNER team may change it.
 */
export const adminDocumentsRouter = Router();

// POST   /                  multipart upload of a new document        -> 201
// GET    /:id               document incl. which teams it is shared with
// PATCH  /:id               change title/category/visibility/sharing (no re-embedding)
// DELETE /:id               permanent delete                           -> 204
// POST   /:id/versions      multipart upload of a new version          -> 201
// GET    /:id/versions      version history
adminDocumentsRouter.post(
  '/',
  uploadSingleDocument,
  validate({ body: createDocumentBodySchema }),
  create,
);
adminDocumentsRouter.get('/:id', validate({ params: documentIdParamsSchema }), getById);
adminDocumentsRouter.patch(
  '/:id',
  validate({ params: documentIdParamsSchema, body: updateDocumentBodySchema }),
  update,
);
adminDocumentsRouter.delete('/:id', validate({ params: documentIdParamsSchema }), remove);
adminDocumentsRouter.post(
  '/:id/versions',
  uploadSingleDocument,
  validate({ params: documentIdParamsSchema, body: addVersionBodySchema }),
  addVersion,
);
adminDocumentsRouter.get(
  '/:id/versions',
  validate({ params: documentIdParamsSchema }),
  listVersions,
);
