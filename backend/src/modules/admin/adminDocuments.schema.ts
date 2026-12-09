import { z } from 'zod';
import { parseLooseDate } from '../ingestion/metadata.js';

export const documentIdParamsSchema = z.object({ id: z.uuid() });

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** HTML forms send "" for blank inputs; treat that as "not provided". */
const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

const optionalText = (max: number) =>
  z.preprocess(blankToUndefined, z.string().trim().max(max).optional());

const isoDate = z.preprocess(
  blankToUndefined,
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD')
    .refine((value) => parseLooseDate(value) !== null, 'Not a valid calendar date')
    .optional(),
);

export const documentCategorySchema = z.enum(['policy', 'handbook', 'runbook', 'finance', 'other']);
const category = documentCategorySchema;
const visibility = z.enum(['company', 'restricted']);
const teamSlug = z.string().trim().min(1).max(64).regex(SLUG);

/** Team list given as a comma-separated string (multipart form) or a JSON array. */
const teamList = z.preprocess((value) => {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((slug) => slug.trim())
      .filter(Boolean);
  }
  return value;
}, z.array(teamSlug).max(20).optional());

/** Fields accompanying a new document upload (the file itself is validated separately). */
export const createDocumentBodySchema = z.object({
  title: optionalText(200),
  slug: z.preprocess(blankToUndefined, z.string().trim().max(80).regex(SLUG).optional()),
  category: z.preprocess(blankToUndefined, category.default('other')),
  visibility: z.preprocess(blankToUndefined, visibility.default('restricted')),
  sharedWith: teamList,
  effectiveDate: isoDate,
  changeNote: optionalText(1000),
});

export const addVersionBodySchema = z.object({
  effectiveDate: isoDate,
  changeNote: optionalText(1000),
});

export const updateDocumentBodySchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    category: category.optional(),
    visibility: visibility.optional(),
    sharedWith: teamList,
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    message: 'Provide at least one field to change',
  });
