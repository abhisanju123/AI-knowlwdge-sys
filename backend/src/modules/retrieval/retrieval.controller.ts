import type { Request, Response } from 'express';
import { getValidated } from '../../http/middleware/validate.js';
import { auditContext } from '../audit/audit.service.js';
import { requirePrincipal } from '../auth/principal.js';
import { searchKnowledge } from '../knowledge/knowledge.service.js';
import type { searchBodySchema } from './retrieval.schema.js';

export async function search(req: Request, res: Response): Promise<void> {
  const { body } = getValidated<{ body: typeof searchBodySchema }>(res);
  const response = await searchKnowledge(requirePrincipal(req), body, auditContext(req));
  res.json(response);
}
