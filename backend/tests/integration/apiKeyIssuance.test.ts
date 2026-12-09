import { beforeEach, describe, expect, it } from 'vitest';
import { getPool } from '../../src/db/pool.js';
import { hashApiKey, isWellFormedApiKey } from '../../src/modules/auth/apiKey.crypto.js';
import { issueApiKey } from '../../src/modules/auth/apiKey.service.js';
import { ValidationError } from '../../src/shared/errors/AppError.js';
import { createFixtures, createUser, resetDatabase, type Fixtures } from './fixtures.js';

const query = (text: string, params?: unknown[]) => getPool().query(text, params);

describe('issuing API keys', () => {
  let fx: Fixtures;

  beforeEach(async () => {
    await resetDatabase();
    fx = await createFixtures();
  });

  it('binds the key to the requested team and stores only its hash and prefix', async () => {
    const issued = await issueApiKey({
      teamSlug: 'finance',
      userEmail: fx.users.financeUser.email,
      name: 'payroll-bot',
    });

    expect(isWellFormedApiKey(issued.key)).toBe(true);
    const { rows } = await query('SELECT * FROM api_keys WHERE id = $1', [issued.id]);
    expect(rows[0]).toMatchObject({
      team_id: fx.teams.finance.id,
      user_id: fx.users.financeUser.id,
      name: 'payroll-bot',
      key_prefix: issued.prefix,
      key_hash: hashApiKey(issued.key),
      revoked_at: null,
      expires_at: null,
    });
    expect(JSON.stringify(rows)).not.toContain(issued.key);
  });

  it('stores an expiry when one is given', async () => {
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const issued = await issueApiKey({
      teamSlug: 'hr',
      userEmail: fx.users.hrUser.email,
      name: 'temp',
      expiresAt,
    });

    const { rows } = await query('SELECT expires_at FROM api_keys WHERE id = $1', [issued.id]);
    expect(new Date(rows[0].expires_at).getTime()).toBe(expiresAt.getTime());
  });

  it('refuses a user who is not a member of the team', async () => {
    await expect(
      issueApiKey({ teamSlug: 'finance', userEmail: fx.users.hrUser.email, name: 'sneaky' }),
    ).rejects.toThrow(/not a member/);
  });

  it('refuses unknown teams, unknown users and deactivated users', async () => {
    await expect(
      issueApiKey({ teamSlug: 'nope', userEmail: fx.users.hrUser.email, name: 'x' }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      issueApiKey({ teamSlug: 'hr', userEmail: 'nobody@test.example', name: 'x' }),
    ).rejects.toBeInstanceOf(ValidationError);

    await query('UPDATE users SET is_active = false WHERE id = $1', [fx.users.hrUser.id]);
    await expect(
      issueApiKey({ teamSlug: 'hr', userEmail: fx.users.hrUser.email, name: 'x' }),
    ).rejects.toThrow(/deactivated/);
  });

  it('matches the user e-mail case-insensitively', async () => {
    await createUser('Mixed.Case@test.example');
    // exists but is not in any team -> a membership error proves the lookup found the user
    await expect(
      issueApiKey({ teamSlug: 'hr', userEmail: 'mixed.case@TEST.example', name: 'x' }),
    ).rejects.toThrow(/not a member/);
  });

  it('audits issuance without recording the key', async () => {
    const issued = await issueApiKey({
      teamSlug: 'hr',
      userEmail: fx.users.hrUser.email,
      name: 'audited',
    });

    const { rows } = await query(
      `SELECT action, outcome, team_id, resource_id, metadata FROM audit_logs`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      action: 'api_key.issued',
      outcome: 'success',
      team_id: fx.teams.hr.id,
      resource_id: issued.id,
    });
    expect(JSON.stringify(rows)).not.toContain(issued.key);
    expect(JSON.stringify(rows)).not.toContain(hashApiKey(issued.key));
  });

  it('produces a different key every time', async () => {
    const options = { teamSlug: 'hr', userEmail: fx.users.hrUser.email, name: 'k' };
    const keys = await Promise.all([
      issueApiKey(options),
      issueApiKey(options),
      issueApiKey(options),
    ]);

    expect(new Set(keys.map((k) => k.key)).size).toBe(3);
  });
});
