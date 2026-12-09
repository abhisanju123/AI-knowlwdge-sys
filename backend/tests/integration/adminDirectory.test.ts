import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { getPool } from '../../src/db/pool.js';
import {
  auditLogListResponseSchema,
  teamListResponseSchema,
  userListResponseSchema,
} from '../../src/modules/admin/adminDirectory.schema.js';
import {
  addToTeam,
  createAdminKey,
  createFixtures,
  resetDatabase,
  type Fixtures,
} from './fixtures.js';

const app = createApp();
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });
const get = (path: string, key?: string) => {
  const call = request(app).get(`/api/v1${path}`);
  return key ? call.set(bearer(key)) : call;
};
const patch = (path: string, key: string, body: unknown) =>
  request(app)
    .patch(`/api/v1${path}`)
    .set(bearer(key))
    .send(body as object);

let fx: Fixtures;
let financeAdminKey: string;

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
  financeAdminKey = (await createAdminKey('finance', 'finance.admin@test.example')).key;
});

describe('admin directory: access control', () => {
  const routes = [
    ['get', '/admin/teams'],
    ['get', '/admin/users'],
    ['get', '/admin/audit-logs'],
    ['patch', `/admin/users/${randomUUID()}`],
  ] as const;

  it('rejects a missing key (401) and a member (403) on every route', async () => {
    for (const [method, path] of routes) {
      const anonymous = await request(app)[method](`/api/v1${path}`).send({ isActive: false });
      expect(anonymous.status, `${method} ${path}`).toBe(401);

      const member = await request(app)
        [method](`/api/v1${path}`)
        .set(bearer(fx.keys.hr))
        .send({ isActive: false });
      expect(member.status, `${method} ${path}`).toBe(403);
    }
  });
});

describe('GET /admin/teams', () => {
  it('lists every team, marks the callers own and shows document counts only for it', async () => {
    const res = await get('/admin/teams', fx.keys.hrAdmin);

    expect(res.status).toBe(200);
    const { teams } = teamListResponseSchema.parse(res.body);
    expect(teams.map((team) => team.slug).sort()).toEqual(['engineering', 'finance', 'hr']);
    expect(teams[0]).toMatchObject({ slug: 'hr', isYourTeam: true, memberCount: 2 });
    expect(teams[0]?.ownedDocumentCount).toEqual(expect.any(Number));
    for (const other of teams.filter((team) => !team.isYourTeam)) {
      expect(other.ownedDocumentCount).toBeNull();
    }
  });
});

describe('GET /admin/users', () => {
  it('lists only the members of the callers own team', async () => {
    const hr = userListResponseSchema.parse((await get('/admin/users', fx.keys.hrAdmin)).body);
    const finance = userListResponseSchema.parse((await get('/admin/users', financeAdminKey)).body);

    expect(hr.users.map((user) => user.email)).toEqual([
      'hr.admin@test.example',
      'hr.user@test.example',
    ]);
    expect(finance.users.map((user) => user.email)).toEqual([
      'finance.admin@test.example',
      'finance.user@test.example',
    ]);
  });

  it('returns key metadata only: no key, no hash, only the callers team', async () => {
    const res = await get('/admin/users', fx.keys.hrAdmin);

    const keys = res.body.users.flatMap((user: { apiKeys: object[] }) => user.apiKeys);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(Object.keys(key).sort()).toEqual(
        ['createdAt', 'expiresAt', 'id', 'keyPrefix', 'lastUsedAt', 'name', 'revokedAt'].sort(),
      );
    }
    const text = JSON.stringify(res.body);
    for (const secret of Object.values(fx.keys)) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/key_hash|keyHash/);
  });
});

describe('PATCH /admin/users/:id', () => {
  it('deactivates a member, whose key then stops working, and can reactivate them', async () => {
    const off = await patch(`/admin/users/${fx.users.hrUser.id}`, fx.keys.hrAdmin, {
      isActive: false,
    });

    expect(off.status).toBe(200);
    expect(off.body.user).toMatchObject({ id: fx.users.hrUser.id, isActive: false });
    expect((await get('/auth/me', fx.keys.hr)).status).toBe(401);

    const on = await patch(`/admin/users/${fx.users.hrUser.id}`, fx.keys.hrAdmin, {
      isActive: true,
    });
    expect(on.body.user.isActive).toBe(true);
    expect((await get('/auth/me', fx.keys.hr)).status).toBe(200);
  });

  it('audits a change once, and nothing when nothing changed', async () => {
    await getPool().query('TRUNCATE audit_logs RESTART IDENTITY');

    await patch(`/admin/users/${fx.users.hrUser.id}`, fx.keys.hrAdmin, { isActive: true }); // no-op
    await patch(`/admin/users/${fx.users.hrUser.id}`, fx.keys.hrAdmin, { isActive: false });

    const { rows } = await getPool().query(
      `SELECT action, outcome, user_id, team_id, resource_id, metadata
         FROM audit_logs WHERE action = 'user.updated'`,
    );
    expect(rows).toEqual([
      {
        action: 'user.updated',
        outcome: 'success',
        user_id: fx.users.hrAdmin.id,
        team_id: fx.teams.hr.id,
        resource_id: fx.users.hrUser.id,
        metadata: { isActive: false },
      },
    ]);
  });

  it("does not reveal or touch other teams' users (404, same as a missing user)", async () => {
    const foreign = await patch(`/admin/users/${fx.users.financeUser.id}`, fx.keys.hrAdmin, {
      isActive: false,
    });
    const missing = await patch(`/admin/users/${randomUUID()}`, fx.keys.hrAdmin, {
      isActive: false,
    });

    expect(foreign.status).toBe(404);
    expect(foreign.body.error.message).toBe(missing.body.error.message);
    expect((await get('/auth/me', fx.keys.finance)).status).toBe(200);
  });

  it('refuses to change your own account and users who belong to other teams too', async () => {
    const self = await patch(`/admin/users/${fx.users.hrAdmin.id}`, fx.keys.hrAdmin, {
      isActive: false,
    });
    expect(self.status).toBe(400);

    await addToTeam(fx.users.hrUser.id, fx.teams.finance.id);
    const shared = await patch(`/admin/users/${fx.users.hrUser.id}`, fx.keys.hrAdmin, {
      isActive: false,
    });
    expect(shared.status).toBe(409);
    expect(shared.body.error.code).toBe('USER_IN_OTHER_TEAMS');
    expect((await get('/auth/me', fx.keys.hr)).status).toBe(200);
  });

  it('validates the id and the body (only isActive; nothing else can be changed)', async () => {
    expect((await patch('/admin/users/nope', fx.keys.hrAdmin, { isActive: false })).status).toBe(
      400,
    );
    for (const body of [{}, { isActive: 'yes' }, { isActive: false, role: 'admin' }]) {
      const res = await patch(`/admin/users/${fx.users.hrUser.id}`, fx.keys.hrAdmin, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const { rows } = await getPool().query('SELECT role, is_active FROM users WHERE id = $1', [
      fx.users.hrUser.id,
    ]);
    expect(rows[0]).toEqual({ role: 'member', is_active: true });
  });
});

describe('GET /admin/audit-logs', () => {
  beforeEach(async () => {
    // Activity of two teams: HR reads the handbook; Finance is denied an HR document.
    const handbook = fx.documents.handbook;
    await get(`/documents/${handbook}`, fx.keys.hr);
    await get(`/documents/${fx.documents.payroll}`, fx.keys.finance); // denied (audited)
    await get(`/documents/${fx.documents.payroll}`, fx.keys.hr);
  });

  it('shows timestamp, team, API name, outcome and a safe query representation', async () => {
    const res = await get('/admin/audit-logs', fx.keys.hrAdmin);

    expect(res.status).toBe(200);
    const { auditLogs, pagination } = auditLogListResponseSchema.parse(res.body);
    expect(pagination.total).toBe(auditLogs.length);
    expect(auditLogs.map((entry) => entry.action)).toEqual(['document.read', 'document.read']);
    expect(auditLogs[0]).toMatchObject({
      outcome: 'success',
      teamSlug: 'hr',
      userEmail: 'hr.user@test.example',
      resourceType: 'document',
    });
    expect(Date.parse(auditLogs[0]!.occurredAt)).not.toBeNaN();
  });

  it("never includes another team's activity, and takes no team from the request", async () => {
    const own = await get('/admin/audit-logs', fx.keys.hrAdmin);
    const forged = await get('/admin/audit-logs?team=finance', fx.keys.hrAdmin);
    const financeOwn = await get('/admin/audit-logs', financeAdminKey);

    expect(JSON.stringify(own.body)).not.toMatch(/finance|access_denied/);
    expect(forged.status).toBe(400); // unknown parameter
    expect(financeOwn.body.auditLogs.map((e: { action: string }) => e.action)).toEqual([
      'document.access_denied',
    ]);
    expect(financeOwn.body.auditLogs[0].teamSlug).toBe('finance');
  });

  it('contains no API keys', async () => {
    await get('/auth/me', fx.keys.hr);
    const text = JSON.stringify((await get('/admin/audit-logs', fx.keys.hrAdmin)).body);

    for (const secret of Object.values(fx.keys)) expect(text).not.toContain(secret);
  });

  it('filters by action and outcome and paginates', async () => {
    const reads = await get('/admin/audit-logs?action=document.read&limit=1', fx.keys.hrAdmin);
    expect(reads.body.auditLogs).toHaveLength(1);
    expect(reads.body.pagination).toMatchObject({ limit: 1, total: 2, totalPages: 2 });

    const denied = await get('/admin/audit-logs?outcome=denied', financeAdminKey);
    expect(denied.body.pagination.total).toBe(1);
    const none = await get('/admin/audit-logs?outcome=denied', fx.keys.hrAdmin);
    expect(none.body.auditLogs).toEqual([]);

    expect((await get('/admin/audit-logs?outcome=bogus', fx.keys.hrAdmin)).status).toBe(400);
    expect((await get('/admin/audit-logs?action=a%27%3B--', fx.keys.hrAdmin)).status).toBe(400);
  });
});
