import { z } from 'zod';
import { paginationQuerySchema, paginationSchema } from '../../shared/pagination.js';

export const userIdParamsSchema = z.object({ id: z.uuid() });

/** `PATCH /admin/users/:id`. Only activation can be changed here. */
export const updateUserBodySchema = z.object({ isActive: z.boolean() }).strict();

const AUDIT_ACTION = /^[a-z0-9_]+(\.[a-z0-9_]+)*$/;

/** `GET /admin/audit-logs?page=&limit=&action=&outcome=`. Unknown parameters are rejected. */
export const listAuditLogsQuerySchema = paginationQuerySchema
  .extend({
    action: z.string().max(64).regex(AUDIT_ACTION).optional(),
    outcome: z.enum(['success', 'denied', 'failure']).optional(),
  })
  .strict();

// Response shapes (single source for the OpenAPI document and the tests).

const isoDateTime = z.iso.datetime();

export const teamSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  memberCount: z.number().int(),
  isYourTeam: z.boolean(),
  ownedDocumentCount: z.number().int().nullable(),
});
export const teamListResponseSchema = z.object({ teams: z.array(teamSchema) });

export const teamKeySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  keyPrefix: z.string(),
  createdAt: isoDateTime,
  expiresAt: isoDateTime.nullable(),
  lastUsedAt: isoDateTime.nullable(),
  revokedAt: isoDateTime.nullable(),
});

export const teamUserSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  role: z.enum(['admin', 'member']),
  isActive: z.boolean(),
  createdAt: isoDateTime,
  apiKeys: z.array(teamKeySchema),
});
export const userListResponseSchema = z.object({ users: z.array(teamUserSchema) });
export const userResponseSchema = z.object({ user: teamUserSchema });

export const auditLogEntrySchema = z.object({
  id: z.string(),
  occurredAt: isoDateTime,
  action: z.string(),
  outcome: z.enum(['success', 'denied', 'failure']),
  teamSlug: z.string().nullable(),
  userEmail: z.string().nullable(),
  resourceType: z.string().nullable(),
  resourceId: z.string().nullable(),
  ipAddress: z.string().nullable(),
  requestId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
});
export const auditLogListResponseSchema = z.object({
  auditLogs: z.array(auditLogEntrySchema),
  pagination: paginationSchema,
});
