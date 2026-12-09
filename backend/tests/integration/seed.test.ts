import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { getPool } from '../../src/db/pool.js';
import { seedDevKeys, seedStructure, type SeededKey } from '../../src/db/seed.js';
import { resetDatabase } from './fixtures.js';

const app = createApp();
const query = (text: string, params?: unknown[]) => getPool().query(text, params);

describe('development seed data', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it('creates the HR, Finance, Engineering and General teams', async () => {
    await seedStructure();

    const { rows } = await query('SELECT slug, name FROM teams ORDER BY slug');
    expect(rows).toEqual([
      { slug: 'engineering', name: 'Engineering' },
      { slug: 'finance', name: 'Finance' },
      { slug: 'general', name: 'General' },
      { slug: 'hr', name: 'HR' },
    ]);
  });

  it('creates users in the right teams, with one admin per team', async () => {
    await seedStructure();

    const { rows } = await query(
      `SELECT u.email, u.role, t.slug AS team
         FROM users u JOIN user_teams ut ON ut.user_id = u.id JOIN teams t ON t.id = ut.team_id
        ORDER BY u.email`,
    );
    expect(rows.map((r) => `${r.email.split('@')[0]}:${r.role}:${r.team}`)).toEqual([
      'admin:admin:engineering',
      'engineering.user:member:engineering',
      'finance.admin:admin:finance',
      'finance.user:member:finance',
      'general.admin:admin:general',
      'general.user:member:general',
      'hr.admin:admin:hr',
      'hr.user:member:hr',
    ]);
  });

  it('seeds no documents (they are ingested from real files)', async () => {
    await seedStructure();
    expect((await query('SELECT 1 FROM documents')).rowCount).toBe(0);
  });

  it('removes leftover Part 3 placeholder documents but never documents that have content or an owner', async () => {
    await seedStructure(); // creates the teams
    const hrId = (await query("SELECT id FROM teams WHERE slug = 'hr'")).rows[0]?.id as string;

    await query(
      `INSERT INTO documents (slug, title, category, visibility, status)
       VALUES ('employee-handbook', 'Old placeholder', 'handbook', 'company', 'pending')`,
    );
    await query(
      `INSERT INTO documents (slug, title, category, visibility, status, owner_team_id)
       VALUES ('hr-payroll-procedures', 'Real owned document', 'policy', 'restricted', 'ready', $1)`,
      [hrId],
    );

    await seedStructure();

    const slugs = (await query('SELECT slug FROM documents')).rows.map((r) => r.slug);
    expect(slugs).toEqual(['hr-payroll-procedures']);
  });

  it('is idempotent: running twice creates no duplicates', async () => {
    await seedStructure();
    const before = await query(
      `SELECT (SELECT count(*) FROM teams)::int AS teams, (SELECT count(*) FROM users)::int AS users,
              (SELECT count(*) FROM documents)::int AS documents,
              (SELECT count(*) FROM document_teams)::int AS grants,
              (SELECT count(*) FROM user_teams)::int AS memberships`,
    );

    await seedStructure();
    const after = await query(
      `SELECT (SELECT count(*) FROM teams)::int AS teams, (SELECT count(*) FROM users)::int AS users,
              (SELECT count(*) FROM documents)::int AS documents,
              (SELECT count(*) FROM document_teams)::int AS grants,
              (SELECT count(*) FROM user_teams)::int AS memberships`,
    );

    expect(after.rows[0]).toEqual(before.rows[0]);
  });

  it('creates dev API keys once, bound to the right teams, and they work end to end', async () => {
    await seedStructure();
    const issued: SeededKey[] = [];

    expect(await seedDevKeys((k) => issued.push(k))).toBe(8);
    expect(await seedDevKeys((k) => issued.push(k))).toBe(0); // no second batch
    expect(issued).toHaveLength(8);

    const finance = issued.find((k) => k.userEmail.startsWith('finance.user'))!;
    const me = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${finance.key}`);
    expect(me.body.team.slug).toBe('finance');

    const docs = await request(app)
      .get('/api/v1/documents')
      .set('Authorization', `Bearer ${finance.key}`);
    expect(docs.status).toBe(200);
    expect(docs.body.documents).toEqual([]); // documents are ingested separately

    // Only hashes are stored.
    const stored = JSON.stringify((await query('SELECT * FROM api_keys')).rows);
    for (const { key } of issued) expect(stored).not.toContain(key);
  });
});
