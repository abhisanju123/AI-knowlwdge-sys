import { Router } from 'express';
import { requireRole } from '../../http/middleware/authorize.js';
import { uploadSingleDocument } from '../../http/middleware/upload.js';
import { validate } from '../../http/middleware/validate.js';
import { create } from '../admin/adminDocuments.controller.js';
import { createDocumentBodySchema } from '../admin/adminDocuments.schema.js';
import { getById, getSection, getSections, list } from './documents.controller.js';
import {
  documentIdParamsSchema,
  listDocumentsQuerySchema,
  sectionParamsSchema,
} from './documents.schema.js';

export const documentsRouter = Router();

// GET  /api/v1/documents                          -> one page of the documents the caller's team may read
// POST /api/v1/documents                          -> upload a new document (admins; multipart) -> 201
// GET  /api/v1/documents/:id                      -> one document, or 404 if missing OR not permitted
// GET  /api/v1/documents/:id/sections             -> heading outline of the current version (same checks)
// GET  /api/v1/documents/:id/sections/:sectionId  -> one section with its text (same checks)
documentsRouter.get('/', validate({ query: listDocumentsQuerySchema }), list);
// The role is checked BEFORE the multipart body is read, so a caller who may not upload cannot
// make the server parse a file. The owner team is the caller's own team (from the API key).
documentsRouter.post(
  '/',
  requireRole('admin'),
  uploadSingleDocument,
  validate({ body: createDocumentBodySchema }),
  create,
);
documentsRouter.get('/:id', validate({ params: documentIdParamsSchema }), getById);
documentsRouter.get('/:id/sections', validate({ params: documentIdParamsSchema }), getSections);
documentsRouter.get(
  '/:id/sections/:sectionId',
  validate({ params: sectionParamsSchema }),
  getSection,
);
