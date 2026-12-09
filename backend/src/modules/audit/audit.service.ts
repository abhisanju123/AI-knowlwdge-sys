import type { Request } from 'express';
import { insertAuditLog, type AuditRecord } from '../../db/repositories/audit.repository.js';
import { logger } from '../../shared/logger.js';

export const AuditAction = {
  AuthFailed: 'auth.failed',
  RoleDenied: 'authz.role_denied',
  DocumentRead: 'document.read',
  DocumentAccessDenied: 'document.access_denied',
  ApiKeyIssued: 'api_key.issued',
  ApiKeyRevoked: 'api_key.revoked',
  DocumentCreated: 'document.created',
  DocumentVersionAdded: 'document.version_added',
  DocumentUpdated: 'document.updated',
  DocumentDeleted: 'document.deleted',
  DocumentManageDenied: 'document.manage_denied',
  DocumentIngestFailed: 'document.ingest_failed',
  SearchPerformed: 'search.performed',
  SourcesListed: 'sources.listed',
  AgentQuestion: 'agent.question',
  UserUpdated: 'user.updated',
} as const;

/** Request-derived fields shared by all audit events (no credentials, ever). */
export type AuditContext = Pick<
  AuditRecord,
  'requestId' | 'ipAddress' | 'userAgent' | 'apiKeyId' | 'userId' | 'teamId'
>;

export function auditContext(req: Request): AuditContext {
  return {
    requestId: req.id === undefined ? undefined : String(req.id),
    ipAddress: req.ip,
    userAgent: req.get('user-agent'),
    apiKeyId: req.principal?.apiKeyId,
    userId: req.principal?.userId,
    teamId: req.principal?.teamId,
  };
}

/**
 * Writes an audit event. An audit failure must never break (or leak details into) the
 * request being served, so errors are logged and swallowed.
 */
export async function recordAudit(record: AuditRecord): Promise<void> {
  try {
    await insertAuditLog(record);
  } catch (err) {
    logger.error({ err, action: record.action }, 'Failed to write audit log');
  }
}
