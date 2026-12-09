import { z } from 'zod';
import { paginationSchema } from '../../shared/pagination.js';
import { listDocumentsQuerySchema } from '../documents/documents.schema.js';

/** `GET /sources?page=&limit=&category=`: same parameters as the document list. */
export const listSourcesQuerySchema = listDocumentsQuerySchema;

export const sourceSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  category: z.string(),
  version: z.number().int(),
  effectiveDate: z.string().nullable(),
  ownerTeam: z.string().nullable(),
  sectionCount: z.number().int(),
  updatedAt: z.iso.datetime(),
});

export const sourceListResponseSchema = z.object({
  sources: z.array(sourceSchema),
  pagination: paginationSchema,
});
