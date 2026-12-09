import type { UserRole } from '../../modules/auth/auth.types.js';
import { getPool } from '../pool.js';

// `type` (not `interface`) so these satisfy pg's QueryResultRow constraint.
export type AuthenticatedKeyRow = {
  apiKeyId: string;
  userId: string;
  role: UserRole;
  teamId: string;
  teamSlug: string;
};

/** Key metadata for administration. Intentionally has no key or key_hash field. */
export type ApiKeyMetadata = {
  id: string;
  name: string;
  keyPrefix: string;
  teamId: string;
  teamSlug: string;
  userId: string;
  userEmail: string;
  createdAt: Date;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

export interface NewApiKey {
  teamId: string;
  userId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  expiresAt: Date | null;
}

/**
 * Finds the key matching `keyHash` only if it is usable: not revoked, not expired, and its
 * user is active. Anything else yields null, so callers cannot tell the cases apart.
 */
export async function findActiveByHash(keyHash: string): Promise<AuthenticatedKeyRow | null> {
  const { rows } = await getPool().query<AuthenticatedKeyRow>(
    `SELECT k.id      AS "apiKeyId",
            u.id      AS "userId",
            u.role    AS "role",
            t.id      AS "teamId",
            t.slug    AS "teamSlug"
       FROM api_keys k
       JOIN users u ON u.id = k.user_id
       JOIN teams t ON t.id = k.team_id
      WHERE k.key_hash = $1
        AND k.revoked_at IS NULL
        AND (k.expires_at IS NULL OR k.expires_at > now())
        AND u.is_active`,
    [keyHash],
  );
  return rows[0] ?? null;
}

/** Records usage at most once per minute to avoid a write on every request. */
export async function touchLastUsed(apiKeyId: string): Promise<void> {
  await getPool().query(
    `UPDATE api_keys
        SET last_used_at = now()
      WHERE id = $1
        AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`,
    [apiKeyId],
  );
}

export async function insertApiKey(input: NewApiKey): Promise<string> {
  const { rows } = await getPool().query<{ id: string }>(
    `INSERT INTO api_keys (team_id, user_id, name, key_prefix, key_hash, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [input.teamId, input.userId, input.name, input.keyPrefix, input.keyHash, input.expiresAt],
  );
  const row = rows[0];
  if (!row) throw new Error('API key insert returned no row');
  return row.id;
}

export async function listApiKeys(): Promise<ApiKeyMetadata[]> {
  const { rows } = await getPool().query<ApiKeyMetadata>(
    `SELECT k.id            AS "id",
            k.name          AS "name",
            k.key_prefix    AS "keyPrefix",
            k.team_id       AS "teamId",
            t.slug          AS "teamSlug",
            k.user_id       AS "userId",
            u.email         AS "userEmail",
            k.created_at    AS "createdAt",
            k.expires_at    AS "expiresAt",
            k.last_used_at  AS "lastUsedAt",
            k.revoked_at    AS "revokedAt"
       FROM api_keys k
       JOIN teams t ON t.id = k.team_id
       JOIN users u ON u.id = k.user_id
      ORDER BY k.created_at DESC, k.id`,
  );
  return rows;
}

/**
 * Revokes a key (idempotent: an already revoked key keeps its original revocation time).
 * Returns null when no such key exists.
 */
export async function revokeApiKey(
  apiKeyId: string,
): Promise<{ id: string; teamId: string; userId: string; revokedAt: Date } | null> {
  const { rows } = await getPool().query<{
    id: string;
    teamId: string;
    userId: string;
    revokedAt: Date;
  }>(
    `UPDATE api_keys
        SET revoked_at = COALESCE(revoked_at, now())
      WHERE id = $1
      RETURNING id, team_id AS "teamId", user_id AS "userId", revoked_at AS "revokedAt"`,
    [apiKeyId],
  );
  return rows[0] ?? null;
}
