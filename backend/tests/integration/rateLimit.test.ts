import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp, type AppOptions } from '../../src/app.js';
import { errorResponseSchema } from '../../src/shared/errors/errorResponse.schema.js';
import { createFixtures, resetDatabase, type Fixtures } from './fixtures.js';

const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });
const appWith = (rateLimits: NonNullable<AppOptions['rateLimits']>) => createApp({ rateLimits });

let fx: Fixtures;

beforeEach(async () => {
  await resetDatabase();
  fx = await createFixtures();
});

describe('rate limiting', () => {
  it('answers 429 in the standard error shape, with Retry-After, once an API key is over its limit', async () => {
    const app = appWith({ keyMax: 3 });
    const get = () => request(app).get('/api/v1/auth/me').set(bearer(fx.keys.hr));

    for (let i = 0; i < 3; i++) expect((await get()).status).toBe(200);
    const blocked = await get();

    expect(blocked.status).toBe(429);
    expect(errorResponseSchema.strict().safeParse(blocked.body).success).toBe(true);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect(blocked.body.error.requestId).toBe(blocked.headers['x-request-id']);
    const retryAfter = Number(blocked.headers['retry-after']);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(blocked.body.error.details).toEqual({ retryAfterSeconds: retryAfter });
  });

  it('describes the allowance in RateLimit headers on allowed requests', async () => {
    const app = appWith({ keyMax: 5 });

    const res = await request(app).get('/api/v1/auth/me').set(bearer(fx.keys.hr));

    expect(res.status).toBe(200);
    expect(res.headers['ratelimit']).toMatch(/limit=5/);
    expect(res.headers['ratelimit']).toMatch(/remaining=4/);
    expect(res.headers['ratelimit-policy']).toMatch(/^5;w=60/);
  });

  it('counts each API key separately: one noisy client does not block the others', async () => {
    const app = appWith({ keyMax: 2 });
    const get = (key: string) => request(app).get('/api/v1/auth/me').set(bearer(key));

    await get(fx.keys.hr);
    await get(fx.keys.hr);
    expect((await get(fx.keys.hr)).status).toBe(429);

    expect((await get(fx.keys.finance)).status).toBe(200);
    expect((await get(fx.keys.engineering)).status).toBe(200);
  });

  it('limits questions to the AI agent more strictly than other requests', async () => {
    const app = appWith({ askMax: 2 });
    const ask = () =>
      request(app).post('/api/v1/ask').set(bearer(fx.keys.hr)).send({ question: '' });

    // Invalid questions never reach a model, but they are counted: probing is limited too.
    expect((await ask()).status).toBe(400);
    expect((await ask()).status).toBe(400);
    const blocked = await ask();

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    // Other endpoints of the same key still work.
    const other = await request(app).get('/api/v1/documents').set(bearer(fx.keys.hr));
    expect(other.status).toBe(200);
  });

  it('limits uploads, counting the admin path and the documents path together, before checking the role', async () => {
    const app = appWith({ uploadMax: 2 });
    const file = Buffer.from('# Doc\n\n## A\n\ntext');

    const first = await request(app)
      .post('/api/v1/documents')
      .set(bearer(fx.keys.hr))
      .attach('file', file, 'a.md');
    const second = await request(app)
      .post('/api/v1/admin/documents')
      .set(bearer(fx.keys.hr))
      .attach('file', file, 'a.md');
    const third = await request(app)
      .post('/api/v1/documents')
      .set(bearer(fx.keys.hr))
      .attach('file', file, 'a.md');

    // A member is refused (403) by the role check, but the attempt still counts.
    expect([first.status, second.status, third.status]).toEqual([403, 403, 429]);
    // Reading is not affected by the upload limit.
    expect((await request(app).get('/api/v1/documents').set(bearer(fx.keys.hr))).status).toBe(200);
  });

  it('limits unauthenticated requests by client address, before authentication', async () => {
    const app = appWith({ ipMax: 3 });

    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await request(app).get('/api/v1/documents')).status);
    }

    expect(statuses).toEqual([401, 401, 401, 429, 429]);
  });

  it('cannot be bypassed by sending a forged X-Forwarded-For header', async () => {
    const app = appWith({ ipMax: 2 });

    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      statuses.push(
        (await request(app).get('/api/v1/documents').set('X-Forwarded-For', `203.0.113.${i}`))
          .status,
      );
    }

    expect(statuses).toEqual([401, 401, 429, 429]);
  });

  it('never rate limits the health probes', async () => {
    const app = appWith({ ipMax: 1 });

    for (let i = 0; i < 5; i++) {
      expect((await request(app).get('/api/v1/health')).status).toBe(200);
    }
  });

  it('lets requests through again when the window has passed', async () => {
    const app = appWith({ keyMax: 1, windowMs: 300 });
    const get = () => request(app).get('/api/v1/auth/me').set(bearer(fx.keys.hr));

    expect((await get()).status).toBe(200);
    expect((await get()).status).toBe(429);
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect((await get()).status).toBe(200);
  });

  it('keeps separate counters per app instance', async () => {
    const one = appWith({ keyMax: 1 });
    const two = appWith({ keyMax: 1 });

    await request(one).get('/api/v1/auth/me').set(bearer(fx.keys.hr));
    expect((await request(one).get('/api/v1/auth/me').set(bearer(fx.keys.hr))).status).toBe(429);
    expect((await request(two).get('/api/v1/auth/me').set(bearer(fx.keys.hr))).status).toBe(200);
  });
});
