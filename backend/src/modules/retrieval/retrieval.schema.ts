import { z } from 'zod';

export const MAX_QUERY_LENGTH = 1000;

export const searchBodySchema = z
  .object({
    query: z.string().trim().min(1, 'query must not be empty').max(MAX_QUERY_LENGTH),
    /** Maximum number of sections to return (capped by RETRIEVAL_MAX_LIMIT). */
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strict();

/** Response of POST /search. Documents the real response, which the tests check against it. */
export const searchResponseSchema = z.object({
  query: z.string(),
  results: z.array(
    z.object({
      chunkId: z.uuid(),
      content: z.string(),
      score: z.number().min(0).max(1),
      scores: z.object({ vector: z.number(), keyword: z.number(), heading: z.number() }),
      citation: z.object({
        documentId: z.uuid(),
        documentSlug: z.string(),
        documentName: z.string(),
        category: z.string(),
        version: z.number().int(),
        effectiveDate: z.string().nullable(),
        sectionId: z.uuid().nullable(),
        sectionTitle: z.string(),
        sectionPath: z.string(),
        pageStart: z.number().int().nullable(),
        pageEnd: z.number().int().nullable(),
      }),
    }),
  ),
  meta: z.object({
    mode: z.literal('hybrid'),
    minScore: z.number(),
    limit: z.number().int(),
    returned: z.number().int(),
  }),
});
