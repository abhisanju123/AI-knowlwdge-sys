import { z } from 'zod';

/**
 * Body of EVERY error response, produced in one place (http/middleware/errorHandler.ts):
 * `{ "error": { "code", "message", "details"?, "requestId" } }`. `code` is stable and meant for
 * programs; `message` is for people. Described here so the API documentation and the tests
 * use the same definition.
 */
export const errorResponseSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string(),
  }),
});
