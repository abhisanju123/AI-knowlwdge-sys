import type { Request, Response } from 'express';
import { getValidated } from '../../http/middleware/validate.js';
import { buildPagination } from '../../shared/pagination.js';
import { auditContext } from '../audit/audit.service.js';
import { requirePrincipal } from '../auth/principal.js';
import { listKnowledgeSources } from '../knowledge/knowledge.service.js';
import type { listSourcesQuerySchema } from './sources.schema.js';

export async function list(req: Request, res: Response): Promise<void> {
  const { query } = getValidated<{ query: typeof listSourcesQuerySchema }>(res);
  const page = await listKnowledgeSources(requirePrincipal(req), query, auditContext(req));
  res.json({ sources: page.items, pagination: buildPagination(query, page.total) });
}
