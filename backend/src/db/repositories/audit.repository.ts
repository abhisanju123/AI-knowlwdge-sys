import type { Page } from '../../shared/pagination.js';
import { getPool } from '../pool.js';

export type AuditOutcome = 'success' | 'denied' | 'failure';

export interface AuditRecord {
  action: string;
  outcome: AuditOutcome;
  requestId?: string | undefined;
  apiKeyId?: string | undefined;
  userId?: string | undefined;
  teamId?: string | undefined;
  resourceType?: string | undefined;
  resourceId?: string | undefined;
  ipAddress?: string | undefined;
  userAgent?: string | undefined;
  metadata?: Record<string, unknown> | undefined;
}

export type AuditLogEntry = {
  id: string;
  occurredAt: Date;
  /** Dotted name of the API or tool, e.g. 'agent.question', 'search.performed'. */
  action: string;
  outcome: AuditOutcome;
  teamSlug: string | null;
  userEmail: string | null;
  resourceType: string | null;
  resourceId: string | null;
  ipAddress: string | null;
  requestId: string | null;
  /** Safe details only: query hash and length, counts, ids. Never keys or document text. */
  metadata: Record<string, unknown>;
};

export interface AuditLogFilter {
  action?: string | undefined;
  outcome?: AuditOutcome | undefined;
  limit: number;
  offset: number;
}

/**
 * One page of the audit trail of ONE team, newest first. The team is a required argument and
 * part of the query itself: there is no way to ask for another team's entries.
 */
export async function listAuditLogsForTeam(
  teamId: string,
  filter: AuditLogFilter,
): Promise<Page<AuditLogEntry>> {
  const where = `a.team_id = $1
     AND ($2::text IS NULL OR a.action = $2)
     AND ($3::text IS NULL OR a.outcome = $3)`;
  const params = [teamId, filter.action ?? null, filter.outcome ?? null];

  const [list, count] = await Promise.all([
    getPool().query<AuditLogEntry & { id: string }>(
      `SELECT a.id::text            AS "id",
              a.occurred_at         AS "occurredAt",
              a.action              AS "action",
              a.outcome             AS "outcome",
              t.slug                AS "teamSlug",
              u.email               AS "userEmail",
              a.resource_type       AS "resourceType",
              a.resource_id         AS "resourceId",
              host(a.ip_address)    AS "ipAddress",
              a.request_id          AS "requestId",
              a.metadata            AS "metadata"
         FROM audit_logs a
         LEFT JOIN teams t ON t.id = a.team_id
         LEFT JOIN users u ON u.id = a.user_id
        WHERE ${where}
        ORDER BY a.occurred_at DESC, a.id DESC
        LIMIT $4 OFFSET $5`,
      [...params, filter.limit, filter.offset],
    ),
    getPool().query<{ total: string }>(
      `SELECT count(*) AS "total" FROM audit_logs a WHERE ${where}`,
      params,
    ),
  ]);
  return { items: list.rows, total: Number(count.rows[0]?.total ?? 0) };
}

export async function insertAuditLog(record: AuditRecord): Promise<void> {
  await getPool().query(
    `INSERT INTO audit_logs
       (request_id, action, outcome, api_key_id, user_id, team_id,
        resource_type, resource_id, ip_address, user_agent, metadata)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      record.requestId ?? null,
      record.action,
      record.outcome,
      record.apiKeyId ?? null,
      record.userId ?? null,
      record.teamId ?? null,
      record.resourceType ?? null,
      record.resourceId ?? null,
      record.ipAddress ?? null,
      record.userAgent?.slice(0, 512) ?? null,
      JSON.stringify(record.metadata ?? {}),
    ],
  );
}
