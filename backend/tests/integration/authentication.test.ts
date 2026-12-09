import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { getPool } from '../../src/db/pool.js';
import { generateApiKey, hashApiKey } from '../../src/modules/auth/apiKey.crypto.js';
import { createFixtures, resetDatabase, type Fixtures } from './fixtures.js';

const app = createApp();

const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });

async function auditActions(): Promise<{ action: string; outcome: string; metadata: unknown }[]> {
  const { rows } = await getPool().query(
    'SELECT action, outcome, metadata FROM audit_logs ORDER BY id',
  );
  return rows;
}

describe('API key authentication', () => {
  let fx: Fixtures;

  beforeEach(async () => {
    await resetDatabase();
    fx = await createFixtures();
  });

  describe('accepting valid keys', () => {
    it('accepts a key sent as a Bearer token', async () => {
      const res = await request(app).get('/api/v1/auth/me').set(bearer(fx.keys.finance));

      expect(res.status).toBe(200);
      expect(res.body.team).toEqual({ id: fx.teams.finance.id, slug: 'finance' });
      expect(res.body.user).toEqual({ id: fx.users.financeUser.id, role: 'member' });
    });

    it('accepts a key sent in the X-API-Key header', async () => {
      const res = await request(app).get('/api/v1/auth/me').set('X-API-Key', fx.keys.hr);

      expect(res.status).toBe(200);
      expect(res.body.team.slug).toBe('hr');
    });

    it('keeps public health endpoints reachable without a key', async () => {
      const res = await request(app).get('/api/v1/health');

      expect(res.status).toBe(200);
    });
  });

  describe('rejecting invalid credentials', () => {
    it('returns 401 with a WWW-Authenticate challenge when no key is sent', async () => {
      const res = await request(app).get('/api/v1/documents');

      expect(res.status).toBe(401);
      expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
      expect(res.body.error).toMatchObject({ code: 'UNAUTHORIZED', requestId: expect.any(String) });
    });

    it('returns 401 for a malformed key (including SQL-injection-looking input)', async () => {
      const res = await request(app).get('/api/v1/documents').set(bearer("ska_' OR '1'='1"));

      expect(res.status).toBe(401);
    });

    it('returns 401 for a well-formed key that was never issued', async () => {
      const res = await request(app).get('/api/v1/documents').set(bearer(generateApiKey().key));

      expect(res.status).toBe(401);
    });

    it('rejects a revoked key', async () => {
      await getPool().query('UPDATE api_keys SET revoked_at = now() WHERE key_hash = $1', [
        hashApiKey(fx.keys.hr),
      ]);

      const res = await request(app).get('/api/v1/auth/me').set(bearer(fx.keys.hr));

      expect(res.status).toBe(401);
    });

    it('rejects an expired key', async () => {
      await getPool().query(
        `UPDATE api_keys
            SET created_at = now() - interval '2 days',
                expires_at = now() - interval '1 day'
          WHERE key_hash = $1`,
        [hashApiKey(fx.keys.hr)],
      );

      const res = await request(app).get('/api/v1/auth/me').set(bearer(fx.keys.hr));

      expect(res.status).toBe(401);
    });

    it('rejects a key whose user has been deactivated', async () => {
      await getPool().query('UPDATE users SET is_active = false WHERE id = $1', [
        fx.users.hrUser.id,
      ]);

      const res = await request(app).get('/api/v1/auth/me').set(bearer(fx.keys.hr));

      expect(res.status).toBe(401);
    });

    it('rejects a key once its owner is removed from the team', async () => {
      await getPool().query('DELETE FROM user_teams WHERE user_id = $1', [fx.users.hrUser.id]);

      const res = await request(app).get('/api/v1/auth/me').set(bearer(fx.keys.hr));

      expect(res.status).toBe(401);
    });

    it('gives the same response for every kind of failure (no key oracle)', async () => {
      await getPool().query('UPDATE api_keys SET revoked_at = now() WHERE key_hash = $1', [
        hashApiKey(fx.keys.hr),
      ]);

      const bodies = await Promise.all([
        request(app).get('/api/v1/auth/me'),
        request(app).get('/api/v1/auth/me').set(bearer('garbage')),
        request(app).get('/api/v1/auth/me').set(bearer(generateApiKey().key)),
        request(app).get('/api/v1/auth/me').set(bearer(fx.keys.hr)), // revoked
      ]);

      const messages = new Set(bodies.map((res) => res.body.error.message));
      expect(messages.size).toBe(1);
      expect(new Set(bodies.map((res) => res.status))).toEqual(new Set([401]));
    });
  });

  describe('team identity comes only from the authenticated server-side context', () => {
    it('ignores a team id supplied in query string and headers', async () => {
      const res = await request(app)
        .get(
          `/api/v1/auth/me?teamId=${fx.teams.finance.id}&team=finance&team_id=${fx.teams.finance.id}`,
        )
        .set(bearer(fx.keys.hr))
        .set('X-Team-Id', fx.teams.finance.id)
        .set('X-Team', 'finance');

      expect(res.status).toBe(200);
      expect(res.body.team.slug).toBe('hr');
    });

    it('does not let a caller read another team via spoofed team parameters', async () => {
      // A team in the query string is not a known parameter: the request is refused outright.
      const query = await request(app)
        .get(`/api/v1/documents?teamId=${fx.teams.finance.id}&team=finance`)
        .set(bearer(fx.keys.hr));
      expect(query.status).toBe(400);
      expect(query.body.error.code).toBe('VALIDATION_ERROR');
      expect(JSON.stringify(query.body)).not.toContain('Budget Guidelines');

      // A team in a header is simply ignored: the answer is still the caller's own team's.
      const header = await request(app)
        .get('/api/v1/documents')
        .set(bearer(fx.keys.hr))
        .set('X-Team-Id', fx.teams.finance.id)
        .set('X-Team', 'finance');
      expect(header.status).toBe(200);
      const titles = header.body.documents.map((doc: { title: string }) => doc.title);
      expect(titles).toContain('Payroll Procedures');
      expect(titles).not.toContain('Budget Guidelines');
    });
  });

  describe('API keys are never stored or exposed in clear text', () => {
    it('stores only a keyed hash, never the key', async () => {
      const { rows } = await getPool().query('SELECT * FROM api_keys');
      const dump = JSON.stringify(rows);

      for (const key of Object.values(fx.keys)) {
        expect(dump).not.toContain(key);
        expect(dump).toContain(hashApiKey(key));
      }
    });

    it('never returns keys, hashes or key material in API responses', async () => {
      const responses = [
        await request(app).get('/api/v1/auth/me').set(bearer(fx.keys.hrAdmin)),
        await request(app).get('/api/v1/documents').set(bearer(fx.keys.hrAdmin)),
        await request(app).get('/api/v1/admin/api-keys').set(bearer(fx.keys.hrAdmin)),
      ];

      for (const res of responses) {
        expect(res.status).toBe(200);
        const text = JSON.stringify(res.body);
        for (const key of Object.values(fx.keys)) {
          expect(text).not.toContain(key);
          expect(text).not.toContain(hashApiKey(key));
        }
        expect(text).not.toMatch(/key_?hash/i);
      }
    });

    it('does not echo the presented key in error responses', async () => {
      const wrongKey = generateApiKey().key;
      const res = await request(app).get('/api/v1/auth/me').set(bearer(wrongKey));

      expect(JSON.stringify(res.body)).not.toContain(wrongKey);
      expect(JSON.stringify(res.headers)).not.toContain(wrongKey);
    });

    it('never writes keys or hashes into the audit log', async () => {
      const wrongKey = generateApiKey().key;
      await request(app).get('/api/v1/auth/me').set(bearer(wrongKey));
      await request(app).get('/api/v1/admin/api-keys').set(bearer(fx.keys.hr)); // 403

      const { rows } = await getPool().query('SELECT * FROM audit_logs');
      const dump = JSON.stringify(rows);

      expect(rows.length).toBeGreaterThan(0);
      expect(dump).not.toContain(wrongKey);
      for (const key of Object.values(fx.keys)) {
        expect(dump).not.toContain(key);
        expect(dump).not.toContain(hashApiKey(key));
      }
    });
  });

  describe('audit trail', () => {
    it('records failed authentication with a reason but no credentials', async () => {
      await request(app).get('/api/v1/auth/me');
      await request(app).get('/api/v1/auth/me').set(bearer('garbage'));
      await request(app).get('/api/v1/auth/me').set(bearer(generateApiKey().key));

      const events = await auditActions();

      expect(events.map((e) => e.action)).toEqual(['auth.failed', 'auth.failed', 'auth.failed']);
      expect(events.every((e) => e.outcome === 'denied')).toBe(true);
      expect(events.map((e) => (e.metadata as { reason: string }).reason)).toEqual([
        'missing',
        'malformed',
        'invalid_or_inactive',
      ]);
    });

    it('does not create audit noise for successful authentication', async () => {
      await request(app).get('/api/v1/auth/me').set(bearer(fx.keys.hr));

      expect(await auditActions()).toHaveLength(0);
    });
  });

  it('records last_used_at after a successful request', async () => {
    await request(app).get('/api/v1/auth/me').set(bearer(fx.keys.hr));
    // last_used_at is updated in the background; give it a moment.
    await new Promise((resolve) => setTimeout(resolve, 200));

    const { rows } = await getPool().query(
      'SELECT last_used_at FROM api_keys WHERE key_hash = $1',
      [hashApiKey(fx.keys.hr)],
    );
    expect(rows[0].last_used_at).not.toBeNull();
  });
});
