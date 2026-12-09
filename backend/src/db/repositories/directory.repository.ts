import type { UserRole } from '../../modules/auth/auth.types.js';
import { getPool } from '../pool.js';

export type TeamEntry = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  memberCount: number;
  /** True for the caller's own team. */
  isYourTeam: boolean;
  /** Only filled in for the caller's own team: other teams' document counts are not shared. */
  ownedDocumentCount: number | null;
};

/** Every team, as a directory (needed to share a document with a team). */
export async function listTeams(callerTeamId: string): Promise<TeamEntry[]> {
  const { rows } = await getPool().query<TeamEntry>(
    `SELECT t.id,
            t.slug,
            t.name,
            t.description,
            (SELECT count(*)::int FROM user_teams ut WHERE ut.team_id = t.id) AS "memberCount",
            (t.id = $1) AS "isYourTeam",
            CASE WHEN t.id = $1
                 THEN (SELECT count(*)::int FROM documents d WHERE d.owner_team_id = t.id)
            END AS "ownedDocumentCount"
       FROM teams t
      ORDER BY (t.id = $1) DESC, t.name`,
    [callerTeamId],
  );
  return rows;
}

export type TeamKeyEntry = {
  id: string;
  name: string;
  keyPrefix: string;
  createdAt: Date;
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

export type TeamUserEntry = {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  isActive: boolean;
  createdAt: Date;
  /** Only this team's keys. Never contains a key or a hash. */
  apiKeys: TeamKeyEntry[];
};

/** The members of one team with that team's API key metadata. */
export async function listTeamUsers(teamId: string): Promise<TeamUserEntry[]> {
  const pool = getPool();
  const users = await pool.query<Omit<TeamUserEntry, 'apiKeys'>>(
    `SELECT u.id,
            u.email,
            u.display_name AS "displayName",
            u.role,
            u.is_active    AS "isActive",
            u.created_at   AS "createdAt"
       FROM users u
       JOIN user_teams ut ON ut.user_id = u.id AND ut.team_id = $1
      ORDER BY lower(u.email)`,
    [teamId],
  );
  const keys = await pool.query<TeamKeyEntry & { userId: string }>(
    `SELECT k.id,
            k.user_id      AS "userId",
            k.name,
            k.key_prefix   AS "keyPrefix",
            k.created_at   AS "createdAt",
            k.expires_at   AS "expiresAt",
            k.last_used_at AS "lastUsedAt",
            k.revoked_at   AS "revokedAt"
       FROM api_keys k
      WHERE k.team_id = $1
      ORDER BY k.created_at DESC, k.id`,
    [teamId],
  );

  return users.rows.map((user) => ({
    ...user,
    apiKeys: keys.rows
      .filter((key) => key.userId === user.id)
      .map((key) => ({
        id: key.id,
        name: key.name,
        keyPrefix: key.keyPrefix,
        createdAt: key.createdAt,
        expiresAt: key.expiresAt,
        lastUsedAt: key.lastUsedAt,
        revokedAt: key.revokedAt,
      })),
  }));
}

/** A member of the given team, or null (also when the user exists but is in other teams only). */
export async function findTeamMember(
  teamId: string,
  userId: string,
): Promise<{ id: string; isActive: boolean; otherTeamCount: number } | null> {
  const { rows } = await getPool().query<{
    id: string;
    isActive: boolean;
    otherTeamCount: number;
  }>(
    `SELECT u.id,
            u.is_active AS "isActive",
            (SELECT count(*)::int FROM user_teams o
              WHERE o.user_id = u.id AND o.team_id <> $1) AS "otherTeamCount"
       FROM users u
       JOIN user_teams ut ON ut.user_id = u.id AND ut.team_id = $1
      WHERE u.id = $2`,
    [teamId, userId],
  );
  return rows[0] ?? null;
}

export async function setUserActive(userId: string, isActive: boolean): Promise<void> {
  await getPool().query('UPDATE users SET is_active = $2 WHERE id = $1', [userId, isActive]);
}
