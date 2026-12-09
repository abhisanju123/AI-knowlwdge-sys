import { getPool } from '../../src/db/pool.js';
import { issueApiKey } from '../../src/modules/auth/apiKey.service.js';

export type TeamName = 'hr' | 'finance' | 'engineering';

export interface Fixtures {
  teams: Record<TeamName, { id: string; slug: TeamName }>;
  users: {
    hrUser: { id: string; email: string };
    financeUser: { id: string; email: string };
    engineeringUser: { id: string; email: string };
    hrAdmin: { id: string; email: string };
  };
  /** Raw API keys (exist only in memory for the duration of a test). */
  keys: {
    hr: string;
    finance: string;
    engineering: string;
    hrAdmin: string;
  };
  documents: {
    handbook: string; // company-wide
    payroll: string; // restricted: hr
    budget: string; // restricted: finance
    runbook: string; // restricted: engineering
    compensation: string; // restricted: hr + finance
    orphan: string; // restricted: no team at all
  };
}

/** Empties every application table. Refuses to run unless connected to a *_test database. */
export async function resetDatabase(): Promise<void> {
  const pool = getPool();
  const { rows } = await pool.query<{ name: string }>('SELECT current_database() AS name');
  if (!rows[0]?.name.endsWith('_test')) {
    throw new Error(`Refusing to truncate database "${rows[0]?.name}": not a test database`);
  }
  await pool.query(`
    TRUNCATE audit_logs, chunk_embeddings, document_chunks, document_sections,
             document_teams, documents, document_versions, api_keys, user_teams, users, teams
    RESTART IDENTITY CASCADE
  `);
}

export async function createTeam(slug: string): Promise<string> {
  const { rows } = await getPool().query<{ id: string }>(
    'INSERT INTO teams (slug, name) VALUES ($1, $2) RETURNING id',
    [slug, slug.toUpperCase()],
  );
  return rows[0]!.id;
}

export async function createUser(
  email: string,
  options: { role?: 'admin' | 'member'; active?: boolean } = {},
): Promise<string> {
  const { rows } = await getPool().query<{ id: string }>(
    'INSERT INTO users (email, display_name, role, is_active) VALUES ($1, $2, $3, $4) RETURNING id',
    [email, email.split('@')[0], options.role ?? 'member', options.active ?? true],
  );
  return rows[0]!.id;
}

export async function addToTeam(userId: string, teamId: string): Promise<void> {
  await getPool().query('INSERT INTO user_teams (user_id, team_id) VALUES ($1, $2)', [
    userId,
    teamId,
  ]);
}

export async function createDocument(input: {
  slug: string;
  title: string;
  visibility: 'company' | 'restricted';
  teamIds?: string[];
}): Promise<string> {
  const pool = getPool();
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO documents (slug, title, category, visibility, status)
     VALUES ($1, $2, 'policy', $3, 'ready') RETURNING id`,
    [input.slug, input.title, input.visibility],
  );
  const id = rows[0]!.id;
  for (const teamId of input.teamIds ?? []) {
    await pool.query('INSERT INTO document_teams (document_id, team_id) VALUES ($1, $2)', [
      id,
      teamId,
    ]);
  }
  return id;
}

/** Creates a document with one version, one section, one chunk and its embedding. */
export async function createDocumentWithContent(slug: string): Promise<{
  documentId: string;
  versionId: string;
  sectionId: string;
  chunkId: string;
}> {
  const pool = getPool();
  const documentId = await createDocument({ slug, title: slug, visibility: 'company' });

  const version = await pool.query<{ id: string }>(
    `INSERT INTO document_versions (document_id, version_number, source_filename, content_hash)
     VALUES ($1, 1, 'file.pdf', $2) RETURNING id`,
    [documentId, 'a'.repeat(64)],
  );
  const versionId = version.rows[0]!.id;

  const section = await pool.query<{ id: string }>(
    `INSERT INTO document_sections (version_id, ordinal, heading, section_path)
     VALUES ($1, 1, 'Introduction', 'Introduction') RETURNING id`,
    [versionId],
  );
  const sectionId = section.rows[0]!.id;

  const chunk = await pool.query<{ id: string }>(
    `INSERT INTO document_chunks (document_id, version_id, section_id, ordinal, content)
     VALUES ($1, $2, $3, 1, 'Expense claims must be filed within 30 days.') RETURNING id`,
    [documentId, versionId, sectionId],
  );
  const chunkId = chunk.rows[0]!.id;

  await pool.query(
    `INSERT INTO chunk_embeddings (chunk_id, model, embedding) VALUES ($1, 'test-model', $2)`,
    [chunkId, vectorLiteral(768, 0.5)],
  );

  return { documentId, versionId, sectionId, chunkId };
}

/** Builds a pgvector literal such as "[0.5,0.5,...]". */
export function vectorLiteral(dimensions: number, value: number): string {
  return `[${Array.from({ length: dimensions }, () => value).join(',')}]`;
}

/** Standard scenario used by the authentication and authorization tests. */
export async function createFixtures(): Promise<Fixtures> {
  const teams = {
    hr: { id: await createTeam('hr'), slug: 'hr' as const },
    finance: { id: await createTeam('finance'), slug: 'finance' as const },
    engineering: { id: await createTeam('engineering'), slug: 'engineering' as const },
  };

  const users = {
    hrUser: { id: await createUser('hr.user@test.example'), email: 'hr.user@test.example' },
    financeUser: {
      id: await createUser('finance.user@test.example'),
      email: 'finance.user@test.example',
    },
    engineeringUser: {
      id: await createUser('eng.user@test.example'),
      email: 'eng.user@test.example',
    },
    hrAdmin: {
      id: await createUser('hr.admin@test.example', { role: 'admin' }),
      email: 'hr.admin@test.example',
    },
  };

  await addToTeam(users.hrUser.id, teams.hr.id);
  await addToTeam(users.financeUser.id, teams.finance.id);
  await addToTeam(users.engineeringUser.id, teams.engineering.id);
  await addToTeam(users.hrAdmin.id, teams.hr.id);

  const issue = async (teamSlug: TeamName, email: string): Promise<string> =>
    (await issueApiKey({ teamSlug, userEmail: email, name: 'test-key' })).key;

  const keys = {
    hr: await issue('hr', users.hrUser.email),
    finance: await issue('finance', users.financeUser.email),
    engineering: await issue('engineering', users.engineeringUser.email),
    hrAdmin: await issue('hr', users.hrAdmin.email),
  };

  const documents = {
    handbook: await createDocument({
      slug: 'employee-handbook',
      title: 'Employee Handbook',
      visibility: 'company',
    }),
    payroll: await createDocument({
      slug: 'payroll-procedures',
      title: 'Payroll Procedures',
      visibility: 'restricted',
      teamIds: [teams.hr.id],
    }),
    budget: await createDocument({
      slug: 'budget-guidelines',
      title: 'Budget Guidelines',
      visibility: 'restricted',
      teamIds: [teams.finance.id],
    }),
    runbook: await createDocument({
      slug: 'incident-runbook',
      title: 'Incident Runbook',
      visibility: 'restricted',
      teamIds: [teams.engineering.id],
    }),
    compensation: await createDocument({
      slug: 'compensation-policy',
      title: 'Compensation Policy',
      visibility: 'restricted',
      teamIds: [teams.hr.id, teams.finance.id],
    }),
    orphan: await createDocument({
      slug: 'orphan-restricted',
      title: 'Restricted With No Team',
      visibility: 'restricted',
    }),
  };

  // Setting up fixtures issues keys (which is audited). Start each test with an empty trail
  // so assertions only see events caused by the test itself.
  await getPool().query('TRUNCATE audit_logs RESTART IDENTITY');

  return { teams, users, keys, documents };
}

/** Creates an admin user in an existing team and returns a raw API key for them. */
export async function createAdminKey(
  teamSlug: TeamName,
  email: string,
): Promise<{ userId: string; key: string }> {
  const userId = await createUser(email, { role: 'admin' });
  const { rows } = await getPool().query<{ id: string }>('SELECT id FROM teams WHERE slug = $1', [
    teamSlug,
  ]);
  await addToTeam(userId, rows[0]!.id);
  const issued = await issueApiKey({ teamSlug, userEmail: email, name: 'test-admin-key' });
  await getPool().query('TRUNCATE audit_logs RESTART IDENTITY'); // key issuance is audited
  return { userId, key: issued.key };
}
