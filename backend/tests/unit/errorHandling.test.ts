import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app.js';
import { errorHandler } from '../../src/http/middleware/errorHandler.js';
import { requestLogger } from '../../src/http/middleware/requestLogger.js';
import { getValidated, validate } from '../../src/http/middleware/validate.js';
import { ForbiddenError } from '../../src/shared/errors/AppError.js';

/** Small app that exercises the middleware without real feature routes. */
function createTestApp() {
  const app = express();
  app.use(requestLogger);
  app.use(express.json());

  const bodySchema = z.object({ question: z.string().min(3) });
  const querySchema = z.object({ limit: z.coerce.number().int().min(1).default(5) });

  app.post('/echo', validate({ body: bodySchema, query: querySchema }), (_req, res) => {
    const { body, query } = getValidated<{ body: typeof bodySchema; query: typeof querySchema }>(
      res,
    );
    res.json({ question: body.question, limit: query.limit });
  });
  app.get('/forbidden', () => {
    throw new ForbiddenError();
  });
  app.get('/boom', () => {
    throw new Error('database password is hunter2');
  });

  app.use(errorHandler);
  return app;
}

describe('central error handling', () => {
  it('returns a JSON 404 envelope for unknown routes', async () => {
    // Outside /api/v1 (which requires authentication before any route is matched).
    const res = await request(createApp()).get('/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body.error).toMatchObject({ code: 'NOT_FOUND', requestId: expect.any(String) });
  });

  it('returns 400 for malformed JSON bodies', async () => {
    const res = await request(createApp())
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{ not json');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('maps AppError subclasses to their status code', async () => {
    const res = await request(createTestApp()).get('/forbidden');

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('hides internal details of unexpected errors', async () => {
    const res = await request(createTestApp()).get('/boom');

    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });

  it('echoes the incoming request id and sets it on the response', async () => {
    const res = await request(createApp()).get('/nope').set('x-request-id', 'test-request-1234');

    expect(res.headers['x-request-id']).toBe('test-request-1234');
    expect(res.body.error.requestId).toBe('test-request-1234');
  });
});

describe('request validation middleware', () => {
  it('passes parsed and coerced values to the handler', async () => {
    const res = await request(createTestApp())
      .post('/echo?limit=7')
      .send({ question: 'What is the travel policy?' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ question: 'What is the travel policy?', limit: 7 });
  });

  it('applies schema defaults', async () => {
    const res = await request(createTestApp()).post('/echo').send({ question: 'abc' });

    expect(res.body.limit).toBe(5);
  });

  it('rejects invalid input with 400 and field-level details', async () => {
    const res = await request(createTestApp()).post('/echo?limit=0').send({ question: 'a' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ location: 'body', path: 'question' }),
        expect.objectContaining({ location: 'query', path: 'limit' }),
      ]),
    );
  });
});
