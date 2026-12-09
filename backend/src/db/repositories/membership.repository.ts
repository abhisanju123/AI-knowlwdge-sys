import { getPool } from '../pool.js';

export type TeamUserLookup = {
  teamId: string;
  userId: string;
  userIsActive: boolean;
  isMember: boolean;
};

/**
 * Resolves a team (by slug) and a user (by e-mail) and whether the user belongs to the team.
 * Used when issuing API keys. Returns null when either does not exist.
 */
export async function lookupTeamAndUser(
  teamSlug: string,
  userEmail: string,
): Promise<TeamUserLookup | null> {
  const { rows } = await getPool().query<TeamUserLookup>(
    `SELECT t.id        AS "teamId",
            u.id        AS "userId",
            u.is_active AS "userIsActive",
            EXISTS (
              SELECT 1 FROM user_teams ut WHERE ut.team_id = t.id AND ut.user_id = u.id
            )           AS "isMember"
       FROM teams t, users u
      WHERE t.slug = $1 AND lower(u.email) = lower($2)`,
    [teamSlug, userEmail],
  );
  return rows[0] ?? null;
}
