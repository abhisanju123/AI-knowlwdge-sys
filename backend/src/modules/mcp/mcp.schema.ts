import { z } from 'zod';
import { MAX_PAGE_SIZE } from '../../shared/pagination.js';
import { documentCategorySchema } from '../admin/adminDocuments.schema.js';
import { searchBodySchema, searchResponseSchema } from '../retrieval/retrieval.schema.js';

/**
 * Tool inputs. Three rules apply to every one of them:
 *  - They are `.strict()`: an unknown argument (such as `teamId`) is rejected, never ignored.
 *  - None of them has a team, user or role field. Who is calling comes only from the
 *    authenticated connection, so a client has nothing to put there.
 *  - They are JSON-native (no string-to-number coercion), so the schema a client sees is exact.
 */

/** `search_knowledge`: the same fields, limits and validation as `POST /api/v1/search`. */
export const searchKnowledgeInputSchema = searchBodySchema;

/** What `search_knowledge` returns: the REST search response without the echoed question. */
export const searchToolOutputSchema = searchResponseSchema.omit({ query: true });

export const getDocumentSectionInputSchema = z
  .object({
    documentId: z.uuid().describe('The `documentId` of a search result or source.'),
    sectionId: z.uuid().describe('The `sectionId` of a search result.'),
  })
  .strict();

export const listSourcesInputSchema = z
  .object({
    page: z.number().int().min(1).max(1_000_000).optional().describe('Page number, from 1.'),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_PAGE_SIZE)
      .optional()
      .describe(`Sources per page (1-${MAX_PAGE_SIZE}).`),
    category: documentCategorySchema.optional().describe('Only sources of this category.'),
  })
  .strict();
