import type { Request, Response } from 'express';
import { getValidated } from '../../http/middleware/validate.js';
import { auditContext } from '../audit/audit.service.js';
import { requirePrincipal } from '../auth/principal.js';
import type { askBodySchema } from './agent.schema.js';
import { askQuestion } from './agent.service.js';

export async function ask(req: Request, res: Response): Promise<void> {
  const { body } = getValidated<{ body: typeof askBodySchema }>(res);
  const result = await askQuestion(requirePrincipal(req), body, { audit: auditContext(req) });
  // The refusal reason and the node trace stay server-side (audit log): callers get the
  // answer, its citations, and how much searching it took.
  res.json({
    answer: result.answer,
    answered: result.answered,
    citations: result.citations,
    meta: { searches: result.meta.searches, rewrites: result.meta.rewrites },
  });
}
