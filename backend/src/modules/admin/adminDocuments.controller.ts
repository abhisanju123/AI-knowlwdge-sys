import type { Request, Response } from 'express';
import { getValidated } from '../../http/middleware/validate.js';
import { UPLOAD_FIELD } from '../../http/middleware/upload.js';
import { ValidationError } from '../../shared/errors/AppError.js';
import { auditContext } from '../audit/audit.service.js';
import { requirePrincipal } from '../auth/principal.js';
import type { UploadedFile } from '../ingestion/fileValidation.js';
import { addDocumentVersion, createDocument } from '../ingestion/ingestion.service.js';
import type {
  addVersionBodySchema,
  createDocumentBodySchema,
  documentIdParamsSchema,
  updateDocumentBodySchema,
} from './adminDocuments.schema.js';
import {
  deleteDocument,
  getManagedDocumentView,
  listDocumentVersions,
  updateDocument,
} from './adminDocuments.service.js';

function requireUpload(req: Request): UploadedFile {
  if (!req.file) {
    throw new ValidationError(
      `Upload a document in the "${UPLOAD_FIELD}" field (multipart/form-data)`,
    );
  }
  return { buffer: req.file.buffer, originalName: req.file.originalname };
}

export async function create(req: Request, res: Response): Promise<void> {
  const { body } = getValidated<{ body: typeof createDocumentBodySchema }>(res);
  const result = await createDocument(
    {
      principal: requirePrincipal(req),
      file: requireUpload(req),
      title: body.title,
      slug: body.slug,
      category: body.category,
      visibility: body.visibility,
      sharedWith: body.sharedWith ?? [],
      effectiveDate: body.effectiveDate,
      changeNote: body.changeNote,
    },
    { audit: auditContext(req) },
  );
  res.status(201).json(result);
}

export async function addVersion(req: Request, res: Response): Promise<void> {
  const { params, body } = getValidated<{
    params: typeof documentIdParamsSchema;
    body: typeof addVersionBodySchema;
  }>(res);
  const result = await addDocumentVersion(
    {
      principal: requirePrincipal(req),
      documentId: params.id,
      file: requireUpload(req),
      effectiveDate: body.effectiveDate,
      changeNote: body.changeNote,
    },
    { audit: auditContext(req) },
  );
  res.status(201).json(result);
}

export async function getById(req: Request, res: Response): Promise<void> {
  const { params } = getValidated<{ params: typeof documentIdParamsSchema }>(res);
  const document = await getManagedDocumentView(
    requirePrincipal(req),
    params.id,
    auditContext(req),
  );
  res.json({ document });
}

export async function listVersions(req: Request, res: Response): Promise<void> {
  const { params } = getValidated<{ params: typeof documentIdParamsSchema }>(res);
  const versions = await listDocumentVersions(requirePrincipal(req), params.id, auditContext(req));
  res.json({ versions });
}

export async function update(req: Request, res: Response): Promise<void> {
  const { params, body } = getValidated<{
    params: typeof documentIdParamsSchema;
    body: typeof updateDocumentBodySchema;
  }>(res);
  const document = await updateDocument(requirePrincipal(req), params.id, body, auditContext(req));
  res.json({ document });
}

export async function remove(req: Request, res: Response): Promise<void> {
  const { params } = getValidated<{ params: typeof documentIdParamsSchema }>(res);
  await deleteDocument(requirePrincipal(req), params.id, auditContext(req));
  res.status(204).end();
}
