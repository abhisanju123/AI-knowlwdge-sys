import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { getPool } from '../../src/db/pool.js';
import { hashApiKey } from '../../src/modules/auth/apiKey.crypto.js';
import { createFixtures, resetDatabase, type Fixtures } from './fixtures.js';

const app = createApp();
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });

async function titlesFor(key: string): Promise<string[]> {
  const res = await request(app).get('/api/v1/documents').set(bearer(key));
  expect(res.status).toBe(200);
  return res.body.documents.map((doc: { title: string }) => doc.title).sort();
}

describe('team-level document authorization', () => {
  let fx: Fixtures;

  beforeEach(async () => {
    await resetDatabase();
    fx = await createFixtures();
  });

  describe('listing documents', () => {
    it('shows HR the company-wide documents plus its own restricted documents', async () => {
      expect(await titlesFor(fx.keys.hr)).toEqual(
        ['Compensation Policy', 'Employee Handbook', 'Payroll Procedures'].sort(),
      );
    });

    it('shows Finance only what Finance may read', async () => {
      expect(await titlesFor(fx.keys.finance)).toEqual(
        ['Budget Guidelines', 'Compensation Policy', 'Employee Handbook'].sort(),
      );
    });

    it('shows Engineering only what Engineering may read', async () => {
      expect(await titlesFor(fx.keys.engineering)).toEqual(
        ['Employee Handbook', 'Incident Runbook'].sort(),
      );
    });

    it('never lists a restricted document that has no team (fail closed)', async () => {
      for (const key of Object.values(fx.keys)) {
        expect(await titlesFor(key)).not.toContain('Restricted With No Team');
      }
    });
  });

  describe('reading one document', () => {
    it('allows a team to read its own restricted document', async () => {
      const res = await request(app)
        .get(`/api/v1/documents/${fx.documents.budget}`)
        .set(bearer(fx.keys.finance));

      expect(res.status).toBe(200);
      expect(res.body.document).toMatchObject({
        id: fx.documents.budget,
        title: 'Budget Guidelines',
      });
    });

    it('allows every authenticated team to read a company-wide document', async () => {
      for (const key of [fx.keys.hr, fx.keys.finance, fx.keys.engineering]) {
        const res = await request(app)
          .get(`/api/v1/documents/${fx.documents.handbook}`)
          .set(bearer(key));
        expect(res.status).toBe(200);
      }
    });

    it('allows each team a document is shared with, and nobody else', async () => {
      const id = fx.documents.compensation;
      const get = (key: string) => request(app).get(`/api/v1/documents/${id}`).set(bearer(key));

      expect((await get(fx.keys.hr)).status).toBe(200);
      expect((await get(fx.keys.finance)).status).toBe(200);
      expect((await get(fx.keys.engineering)).status).toBe(404);
    });

    it("denies another team's restricted document with 404, identical to a missing one", async () => {
      const forbidden = await request(app)
        .get(`/api/v1/documents/${fx.documents.budget}`)
        .set(bearer(fx.keys.hr));
      const missing = await request(app)
        .get(`/api/v1/documents/${randomUUID()}`)
        .set(bearer(fx.keys.hr));

      expect(forbidden.status).toBe(404);
      expect(missing.status).toBe(404);
      // Same code and message: callers cannot tell "forbidden" from "does not exist".
      expect(forbidden.body.error.code).toBe(missing.body.error.code);
      expect(forbidden.body.error.message).toBe(missing.body.error.message);
      expect(JSON.stringify(forbidden.body)).not.toContain('Budget Guidelines');
    });

    it('denies a restricted document that has no team to everyone', async () => {
      for (const key of Object.values(fx.keys)) {
        const res = await request(app)
          .get(`/api/v1/documents/${fx.documents.orphan}`)
          .set(bearer(key));
        expect(res.status).toBe(404);
      }
    });

    it('returns 400 for an id that is not a UUID', async () => {
      const res = await request(app).get('/api/v1/documents/not-a-uuid').set(bearer(fx.keys.hr));

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('requires authentication', async () => {
      const res = await request(app).get(`/api/v1/documents/${fx.documents.handbook}`);

      expect(res.status).toBe(401);
    });
  });

  describe('permission changes take effect immediately', () => {
    it('grants access when the document is shared with the team', async () => {
      await getPool().query('INSERT INTO document_teams (document_id, team_id) VALUES ($1, $2)', [
        fx.documents.budget,
        fx.teams.hr.id,
      ]);

      expect(await titlesFor(fx.keys.hr)).toContain('Budget Guidelines');
    });

    it('revokes access when the grant is removed', async () => {
      await getPool().query('DELETE FROM document_teams WHERE document_id = $1 AND team_id = $2', [
        fx.documents.payroll,
        fx.teams.hr.id,
      ]);

      expect(await titlesFor(fx.keys.hr)).not.toContain('Payroll Procedures');
    });

    it('hides a document again if it is switched from company-wide to restricted', async () => {
      await getPool().query(`UPDATE documents SET visibility = 'restricted' WHERE id = $1`, [
        fx.documents.handbook,
      ]);

      expect(await titlesFor(fx.keys.engineering)).not.toContain('Employee Handbook');
    });
  });

  describe('audit trail for document access', () => {
    it('records a denied access attempt on an existing, forbidden document', async () => {
      await request(app).get(`/api/v1/documents/${fx.documents.budget}`).set(bearer(fx.keys.hr));

      const { rows } = await getPool().query(
        `SELECT action, outcome, team_id, resource_id FROM audit_logs ORDER BY id`,
      );
      expect(rows).toEqual([
        {
          action: 'document.access_denied',
          outcome: 'denied',
          team_id: fx.teams.hr.id,
          resource_id: fx.documents.budget,
        },
      ]);
    });

    it('records successful reads and does not audit lookups of non-existent ids', async () => {
      await request(app).get(`/api/v1/documents/${fx.documents.handbook}`).set(bearer(fx.keys.hr));
      await request(app).get(`/api/v1/documents/${randomUUID()}`).set(bearer(fx.keys.hr));

      const { rows } = await getPool().query('SELECT action, outcome FROM audit_logs ORDER BY id');
      expect(rows).toEqual([{ action: 'document.read', outcome: 'success' }]);
    });
  });
});

describe('role-based authorization (admin routes)', () => {
  let fx: Fixtures;

  beforeEach(async () => {
    await resetDatabase();
    fx = await createFixtures();
  });

  it('requires authentication before role checks', async () => {
    const res = await request(app).get('/api/v1/admin/api-keys');

    expect(res.status).toBe(401);
  });

  it('forbids a member from admin routes (403) and audits the attempt', async () => {
    const res = await request(app).get('/api/v1/admin/api-keys').set(bearer(fx.keys.hr));

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');

    const { rows } = await getPool().query('SELECT action, outcome, user_id FROM audit_logs');
    expect(rows).toEqual([
      { action: 'authz.role_denied', outcome: 'denied', user_id: fx.users.hrUser.id },
    ]);
  });

  it('allows an admin to list key metadata (without secrets)', async () => {
    const res = await request(app).get('/api/v1/admin/api-keys').set(bearer(fx.keys.hrAdmin));

    expect(res.status).toBe(200);
    expect(res.body.apiKeys).toHaveLength(4);
    for (const entry of res.body.apiKeys) {
      expect(Object.keys(entry).sort()).toEqual(
        [
          'createdAt',
          'expiresAt',
          'id',
          'keyPrefix',
          'lastUsedAt',
          'name',
          'revokedAt',
          'teamId',
          'teamSlug',
          'userEmail',
          'userId',
        ].sort(),
      );
    }
  });

  it('lets an admin revoke a key, after which that key stops working', async () => {
    const { rows } = await getPool().query<{ id: string }>(
      'SELECT id FROM api_keys WHERE key_hash = $1',
      [hashApiKey(fx.keys.finance)],
    );
    const financeKeyId = rows[0]!.id;

    const revoke = await request(app)
      .post(`/api/v1/admin/api-keys/${financeKeyId}/revoke`)
      .set(bearer(fx.keys.hrAdmin));
    expect(revoke.status).toBe(204);

    const after = await request(app).get('/api/v1/auth/me').set(bearer(fx.keys.finance));
    expect(after.status).toBe(401);

    const audit = await getPool().query(
      `SELECT action, resource_id FROM audit_logs WHERE action = 'api_key.revoked'`,
    );
    expect(audit.rows).toEqual([{ action: 'api_key.revoked', resource_id: financeKeyId }]);
  });

  it('does not let a member revoke keys', async () => {
    const { rows } = await getPool().query<{ id: string }>('SELECT id FROM api_keys LIMIT 1');

    const res = await request(app)
      .post(`/api/v1/admin/api-keys/${rows[0]!.id}/revoke`)
      .set(bearer(fx.keys.finance));

    expect(res.status).toBe(403);
  });

  it('returns 404 when revoking a key that does not exist and 400 for a bad id', async () => {
    const missing = await request(app)
      .post(`/api/v1/admin/api-keys/${randomUUID()}/revoke`)
      .set(bearer(fx.keys.hrAdmin));
    const invalid = await request(app)
      .post('/api/v1/admin/api-keys/nope/revoke')
      .set(bearer(fx.keys.hrAdmin));

    expect(missing.status).toBe(404);
    expect(invalid.status).toBe(400);
  });

  it('does NOT give an admin read access to other teams documents', async () => {
    // hrAdmin is an admin of the HR team; Finance-only documents stay invisible to it.
    const titles = await titlesFor(fx.keys.hrAdmin);
    expect(titles).not.toContain('Budget Guidelines');

    const res = await request(app)
      .get(`/api/v1/documents/${fx.documents.budget}`)
      .set(bearer(fx.keys.hrAdmin));
    expect(res.status).toBe(404);
  });
});
