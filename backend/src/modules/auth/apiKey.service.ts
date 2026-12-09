import {
  findActiveByHash,
  insertApiKey,
  listApiKeys as listApiKeyMetadata,
  revokeApiKey as revokeApiKeyRow,
  touchLastUsed,
  type ApiKeyMetadata,
} from '../../db/repositories/apiKey.repository.js';
import { lookupTeamAndUser } from '../../db/repositories/membership.repository.js';
import { logger } from '../../shared/logger.js';
import { NotFoundError, ValidationError } from '../../shared/errors/AppError.js';
import { AuditAction, recordAudit } from '../audit/audit.service.js';
import { generateApiKey, hashApiKey } from './apiKey.crypto.js';
import type { Principal } from './auth.types.js';

/**
 * Verifies a presented key. Returns the server-side principal, or null if the key is
 * unknown, revoked, expired or belongs to a deactivated user (callers must not distinguish).
 */
export async function authenticateApiKey(rawKey: string): Promise<Principal | null> {
  const row = await findActiveByHash(hashApiKey(rawKey));
  if (!row) return null;

  // Usage tracking is best effort and must not slow down or fail the request.
  void touchLastUsed(row.apiKeyId).catch((err: unknown) => {
    logger.warn({ err, apiKeyId: row.apiKeyId }, 'Could not update API key last_used_at');
  });

  return {
    apiKeyId: row.apiKeyId,
    userId: row.userId,
    role: row.role,
    teamId: row.teamId,
    teamSlug: row.teamSlug,
  };
}

export interface IssueApiKeyInput {
  teamSlug: string;
  userEmail: string;
  name: string;
  expiresAt?: Date | null;
}

export interface IssuedApiKey {
  id: string;
  /** The raw secret. The caller must show it once and discard it; it is not recoverable. */
  key: string;
  prefix: string;
}

/**
 * Creates a key bound to one team. Used by the CLI only: no HTTP response ever contains a
 * raw key. The user must be an active member of the team.
 */
export async function issueApiKey(input: IssueApiKeyInput): Promise<IssuedApiKey> {
  const target = await lookupTeamAndUser(input.teamSlug, input.userEmail);
  if (!target) throw new ValidationError('Unknown team or user');
  if (!target.userIsActive) throw new ValidationError('User is deactivated');
  if (!target.isMember) throw new ValidationError('User is not a member of that team');

  const { key, prefix } = generateApiKey();
  const id = await insertApiKey({
    teamId: target.teamId,
    userId: target.userId,
    name: input.name,
    keyPrefix: prefix,
    keyHash: hashApiKey(key),
    expiresAt: input.expiresAt ?? null,
  });

  await recordAudit({
    action: AuditAction.ApiKeyIssued,
    outcome: 'success',
    apiKeyId: id,
    userId: target.userId,
    teamId: target.teamId,
    resourceType: 'api_key',
    resourceId: id,
    metadata: { name: input.name, keyPrefix: prefix },
  });

  return { id, key, prefix };
}

export function listApiKeys(): Promise<ApiKeyMetadata[]> {
  return listApiKeyMetadata();
}

/** Revokes a key on behalf of an authenticated admin. */
export async function revokeApiKey(actor: Principal, apiKeyId: string): Promise<void> {
  const revoked = await revokeApiKeyRow(apiKeyId);
  if (!revoked) throw new NotFoundError('API key not found');

  await recordAudit({
    action: AuditAction.ApiKeyRevoked,
    outcome: 'success',
    apiKeyId: actor.apiKeyId,
    userId: actor.userId,
    teamId: actor.teamId,
    resourceType: 'api_key',
    resourceId: revoked.id,
    metadata: { targetTeamId: revoked.teamId, targetUserId: revoked.userId },
  });
}
