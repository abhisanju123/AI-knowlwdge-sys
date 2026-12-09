import {
  listAuditLogsForTeam,
  type AuditLogEntry,
  type AuditOutcome,
} from '../../db/repositories/audit.repository.js';
import {
  findTeamMember,
  listTeams as listTeamRows,
  listTeamUsers,
  setUserActive,
  type TeamEntry,
  type TeamUserEntry,
} from '../../db/repositories/directory.repository.js';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { offsetOf, type Page, type PaginationQuery } from '../../shared/pagination.js';
import { AuditAction, recordAudit, type AuditContext } from '../audit/audit.service.js';
import type { Principal } from '../auth/auth.types.js';

/** Every team (a directory), with the caller's own team marked. */
export function listTeams(principal: Principal): Promise<TeamEntry[]> {
  return listTeamRows(principal.teamId);
}

/** The members of the caller's own team. Other teams' members are never listed. */
export function listUsers(principal: Principal): Promise<TeamUserEntry[]> {
  return listTeamUsers(principal.teamId);
}

/**
 * Activates or deactivates a member of the caller's own team. A deactivated user's API keys stop
 * working at once. Users of other teams look like users that do not exist (404). A user who
 * also belongs to another team is not changed here, because deactivation is account-wide and
 * would cut that team's access too.
 */
export async function updateUser(
  principal: Principal,
  userId: string,
  input: { isActive: boolean },
  audit: AuditContext,
): Promise<TeamUserEntry> {
  const member = await findTeamMember(principal.teamId, userId);
  if (!member) throw new NotFoundError('User not found');
  if (member.id === principal.userId) {
    throw new ValidationError('You cannot change your own account');
  }
  if (member.otherTeamCount > 0) {
    throw new ConflictError(
      'USER_IN_OTHER_TEAMS',
      'This user also belongs to other teams, so their account cannot be changed here.',
    );
  }

  if (member.isActive !== input.isActive) {
    await setUserActive(userId, input.isActive);
    await recordAudit({
      ...audit,
      action: AuditAction.UserUpdated,
      outcome: 'success',
      resourceType: 'user',
      resourceId: userId,
      metadata: { isActive: input.isActive },
    });
  }

  const updated = (await listTeamUsers(principal.teamId)).find((user) => user.id === userId);
  if (!updated) throw new NotFoundError('User not found');
  return updated;
}

/** The audit trail of the caller's own team. */
export function listAuditLogs(
  principal: Principal,
  query: { action?: string | undefined; outcome?: AuditOutcome | undefined } & PaginationQuery,
): Promise<Page<AuditLogEntry>> {
  return listAuditLogsForTeam(principal.teamId, {
    action: query.action,
    outcome: query.outcome,
    limit: query.limit,
    offset: offsetOf(query),
  });
}
