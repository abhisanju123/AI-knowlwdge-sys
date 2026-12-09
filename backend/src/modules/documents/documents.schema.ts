import { z } from 'zod';
import { paginationQuerySchema, paginationSchema } from '../../shared/pagination.js';
import { documentCategorySchema } from '../admin/adminDocuments.schema.js';

export const documentIdParamsSchema = z.object({ id: z.uuid() });

export const sectionParamsSchema = z.object({ id: z.uuid(), sectionId: z.uuid() });

/** `GET /documents?page=&limit=&category=`. Unknown parameters are rejected, not ignored. */
export const listDocumentsQuerySchema = paginationQuerySchema
  .extend({ category: documentCategorySchema.optional() })
  .strict();

// Response shapes. They are the single source for the OpenAPI document and for the tests that
// check real responses against it, so the documentation cannot drift from the behaviour.

const isoDateTime = z.iso.datetime();

export const documentSummarySchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  title: z.string(),
  category: z.string(),
  visibility: z.enum(['company', 'restricted']),
  status: z.string(),
  currentVersion: z.number().int().nullable(),
  effectiveDate: z.string().nullable(),
  uploadedAt: isoDateTime.nullable(),
  ownerTeam: z.string().nullable(),
  updatedAt: isoDateTime,
});

export const documentListResponseSchema = z.object({
  documents: z.array(documentSummarySchema),
  pagination: paginationSchema,
});

export const documentResponseSchema = z.object({ document: documentSummarySchema });

export const sectionOutlineSchema = z.object({
  id: z.uuid(),
  ordinal: z.number().int(),
  level: z.number().int(),
  heading: z.string(),
  sectionPath: z.string(),
  pageStart: z.number().int().nullable(),
  pageEnd: z.number().int().nullable(),
});

export const sectionOutlineResponseSchema = z.object({ sections: z.array(sectionOutlineSchema) });

export const sectionDetailSchema = sectionOutlineSchema.extend({
  documentId: z.uuid(),
  documentName: z.string(),
  version: z.number().int(),
  passages: z.array(
    z.object({
      ordinal: z.number().int(),
      content: z.string(),
      pageStart: z.number().int().nullable(),
    }),
  ),
});

export const sectionResponseSchema = z.object({ section: sectionDetailSchema });
