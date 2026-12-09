import { z } from 'zod';
import { MAX_QUESTION_LENGTH } from './agent.routing.js';

export const askBodySchema = z
  .object({
    question: z.string().trim().min(1, 'question must not be empty').max(MAX_QUESTION_LENGTH),
  })
  .strict();

/** One citation of an answer. See AgentCitation. */
export const citationSchema = z.object({
  source: z.number().int().min(1),
  documentId: z.uuid(),
  documentSlug: z.string(),
  documentName: z.string(),
  sectionId: z.uuid().nullable(),
  sectionTitle: z.string(),
  sectionPath: z.string(),
  version: z.number().int(),
  effectiveDate: z.string().nullable(),
  pageStart: z.number().int().nullable(),
  pageEnd: z.number().int().nullable(),
  quote: z.string(),
});

/** Response of POST /ask. Documents the real response, which the tests check against it. */
export const askResponseSchema = z.object({
  answer: z.string(),
  answered: z.boolean(),
  citations: z.array(citationSchema),
  meta: z.object({ searches: z.number().int(), rewrites: z.number().int() }),
});
