import type { Pagination } from '@/features/documents/types';
import type { UserRole } from '@/features/auth/types';

export interface Team {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  memberCount: number;
  isYourTeam: boolean;
  /** Only known for your own team. */
  ownedDocumentCount: number | null;
}

/** Metadata of an API key. The key itself is never sent to the browser. */
export interface TeamApiKey {
  id: string;
  name: string;
  keyPrefix: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface TeamUser {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  apiKeys: TeamApiKey[];
}

export type AuditOutcome = 'success' | 'denied' | 'failure';

export interface AuditLogEntry {
  id: string;
  occurredAt: string;
  /** The API or tool that was called, e.g. "agent.question" or "search.performed". */
  action: string;
  outcome: AuditOutcome;
  teamSlug: string | null;
  userEmail: string | null;
  resourceType: string | null;
  resourceId: string | null;
  ipAddress: string | null;
  requestId: string | null;
  metadata: Record<string, unknown>;
}

export interface AuditLogPage {
  auditLogs: AuditLogEntry[];
  pagination: Pagination;
}

/** Actions the backend records (used for the audit log filter). */
export const AUDIT_ACTIONS = [
  'agent.question',
  'search.performed',
  'sources.listed',
  'document.read',
  'document.access_denied',
  'document.created',
  'document.version_added',
  'document.updated',
  'document.deleted',
  'document.manage_denied',
  'document.ingest_failed',
  'api_key.issued',
  'api_key.revoked',
  'user.updated',
  'authz.role_denied',
  'auth.failed',
] as const;
