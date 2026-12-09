import type { Request, Response } from 'express';
import { getValidated } from '../../http/middleware/validate.js';
import { buildPagination } from '../../shared/pagination.js';
import { auditContext } from '../audit/audit.service.js';
import { requirePrincipal } from '../auth/principal.js';
import { getKnowledgeSection } from '../knowledge/knowledge.service.js';
import type {
  documentIdParamsSchema,
  listDocumentsQuerySchema,
  sectionParamsSchema,
} from './documents.schema.js';
import { getDocument, getDocumentSections, listDocuments } from './documents.service.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = getValidated<{ query: typeof listDocumentsQuerySchema }>(res);
  const page = await listDocuments(requirePrincipal(req), query);
  res.json({ documents: page.items, pagination: buildPagination(query, page.total) });
}

export async function getById(req: Request, res: Response): Promise<void> {
  const { params } = getValidated<{ params: typeof documentIdParamsSchema }>(res);
  const document = await getDocument(requirePrincipal(req), params.id, auditContext(req));
  res.json({ document });
}

export async function getSections(req: Request, res: Response): Promise<void> {
  const { params } = getValidated<{ params: typeof documentIdParamsSchema }>(res);
  const sections = await getDocumentSections(requirePrincipal(req), params.id, auditContext(req));
  res.json({ sections });
}

export async function getSection(req: Request, res: Response): Promise<void> {
  const { params } = getValidated<{ params: typeof sectionParamsSchema }>(res);
  const section = await getKnowledgeSection(
    requirePrincipal(req),
    { documentId: params.id, sectionId: params.sectionId },
    auditContext(req),
  );
  res.json({ section });
}
