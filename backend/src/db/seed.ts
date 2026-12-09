import type { PoolClient } from 'pg';
import { issueApiKey } from '../modules/auth/apiKey.service.js';
import { getPool } from './pool.js';
import { withTransaction } from './transaction.js';

/**
 * Development seed data: the HR, Finance, Engineering and General teams, a member for each team
 * and an admin for each team (only an owner team's admins can manage its documents). `general`
 * is every employee's team: it owns the company-wide documents and can read nothing else. Idempotent
 * (re-running adds only what is missing and never overwrites existing rows).
 *
 * Documents are not seeded here: ingest them with `npm run docs:ingest`.
 */
export const TEAMS = [
  { slug: 'hr', name: 'HR', description: 'Human Resources' },
  { slug: 'finance', name: 'Finance', description: 'Finance and Accounting' },
  { slug: 'engineering', name: 'Engineering', description: 'Software and Infrastructure' },
  { slug: 'general', name: 'General', description: 'All employees (company-wide documents)' },
] as const;

const EMAIL_DOMAIN = 'secure-knowledge.example'; // reserved TLD: can never be a real mailbox

export const USERS = [
  { email: `admin@${EMAIL_DOMAIN}`, name: 'Platform Admin', role: 'admin', teams: ['engineering'] },
  { email: `hr.admin@${EMAIL_DOMAIN}`, name: 'HR Admin', role: 'admin', teams: ['hr'] },
  {
    email: `finance.admin@${EMAIL_DOMAIN}`,
    name: 'Finance Admin',
    role: 'admin',
    teams: ['finance'],
  },
  { email: `hr.user@${EMAIL_DOMAIN}`, name: 'HR User', role: 'member', teams: ['hr'] },
  {
    email: `finance.user@${EMAIL_DOMAIN}`,
    name: 'Finance User',
    role: 'member',
    teams: ['finance'],
  },
  {
    email: `engineering.user@${EMAIL_DOMAIN}`,
    name: 'Engineering User',
    role: 'member',
    teams: ['engineering'],
  },
  {
    email: `general.admin@${EMAIL_DOMAIN}`,
    name: 'General Admin',
    role: 'admin',
    teams: ['general'],
  },
  {
    email: `general.user@${EMAIL_DOMAIN}`,
    name: 'General User',
    role: 'member',
    teams: ['general'],
  },
] as const;

/** Slugs of the Part 3 placeholder documents (removed if they never received content). */
const LEGACY_PLACEHOLDER_SLUGS = [
  'employee-handbook',
  'hr-payroll-procedures',
  'finance-budget-guidelines',
  'production-incident-runbook',
  'executive-compensation-policy',
];

export const SEED_KEY_NAME = 'seed-dev-key';

async function idBySlug(client: PoolClient, table: 'teams' | 'documents', slug: string) {
  const { rows } = await client.query<{ id: string }>(`SELECT id FROM ${table} WHERE slug = $1`, [
    slug,
  ]);
  const row = rows[0];
  if (!row) throw new Error(`Seed row not found: ${table}/${slug}`);
  return row.id;
}

export async function seedStructure(): Promise<void> {
  await withTransaction(async (client) => {
    for (const team of TEAMS) {
      await client.query(
        `INSERT INTO teams (slug, name, description) VALUES ($1, $2, $3)
         ON CONFLICT (slug) DO NOTHING`,
        [team.slug, team.name, team.description],
      );
    }

    for (const user of USERS) {
      await client.query(
        `INSERT INTO users (email, display_name, role) VALUES ($1, $2, $3)
         ON CONFLICT (lower(email)) DO NOTHING`,
        [user.email, user.name, user.role],
      );
      const { rows } = await client.query<{ id: string }>(
        'SELECT id FROM users WHERE lower(email) = lower($1)',
        [user.email],
      );
      const userId = rows[0]?.id;
      if (!userId) throw new Error(`Seed user not found: ${user.email}`);

      for (const teamSlug of user.teams) {
        await client.query(
          `INSERT INTO user_teams (user_id, team_id) VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [userId, await idBySlug(client, 'teams', teamSlug)],
        );
      }
    }

    // Part 3 seeded metadata-only placeholder documents. Real documents are now ingested
    // from data/sample-documents (npm run docs:ingest), so remove the leftovers. Only rows
    // that never received content and have no owner are touched.
    await client.query(
      `DELETE FROM documents
        WHERE slug = ANY($1::text[])
          AND status = 'pending' AND current_version_id IS NULL AND owner_team_id IS NULL`,
      [LEGACY_PLACEHOLDER_SLUGS],
    );
  });
}

export interface SeededKey {
  teamSlug: string;
  userEmail: string;
  /** The raw secret. The caller decides how to show it (the CLI prints it once). */
  key: string;
}

/**
 * Creates one development key per user/team pair that does not have one yet and hands each
 * new key to `onKey`. Only hashes are stored, so existing keys can never be shown again.
 */
export async function seedDevKeys(onKey: (seeded: SeededKey) => void): Promise<number> {
  let created = 0;
  for (const user of USERS) {
    for (const teamSlug of user.teams) {
      const { rowCount } = await getPool().query(
        `SELECT 1
           FROM api_keys k
           JOIN users u ON u.id = k.user_id
           JOIN teams t ON t.id = k.team_id
          WHERE lower(u.email) = lower($1) AND t.slug = $2
            AND k.name = $3 AND k.revoked_at IS NULL`,
        [user.email, teamSlug, SEED_KEY_NAME],
      );
      if (rowCount && rowCount > 0) continue;

      const issued = await issueApiKey({
        teamSlug,
        userEmail: user.email,
        name: SEED_KEY_NAME,
      });
      onKey({ teamSlug, userEmail: user.email, key: issued.key });
      created += 1;
    }
  }
  return created;
}
