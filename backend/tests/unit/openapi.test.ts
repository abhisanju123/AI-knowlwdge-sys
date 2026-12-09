import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { isDocsEnabled } from '../../src/modules/docs/docs.routes.js';
import { buildOpenApiDocument } from '../../src/modules/docs/openapi.js';
import { errorResponseSchema } from '../../src/shared/errors/errorResponse.schema.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const doc = buildOpenApiDocument() as Json;
const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'];

function operations(): { method: string; path: string; op: Json }[] {
  return Object.entries(doc.paths as Json).flatMap(([path, item]) =>
    Object.entries(item as Json)
      .filter(([method]) => HTTP_METHODS.includes(method))
      .map(([method, op]) => ({ method: method.toUpperCase(), path, op: op as Json })),
  );
}

/**
 * Every route the API serves. When a route is added or removed, change this list AND
 * modules/docs/openapi.ts; this test then fails until both agree.
 */
const SERVED_ROUTES = [
  'GET /health',
  'GET /health/ready',
  'GET /auth/me',
  'POST /ask',
  'POST /search',
  'GET /documents',
  'POST /documents',
  'GET /documents/{id}',
  'GET /documents/{id}/sections',
  'GET /documents/{id}/sections/{sectionId}',
  'GET /sources',
  'GET /conversations',
  'POST /conversations',
  'GET /conversations/{id}',
  'DELETE /conversations/{id}',
  'POST /conversations/{id}/messages',
  'GET /admin/teams',
  'GET /admin/users',
  'PATCH /admin/users/{id}',
  'GET /admin/audit-logs',
  'GET /admin/api-keys',
  'POST /admin/api-keys/{id}/revoke',
  'POST /admin/documents',
  'GET /admin/documents/{id}',
  'PATCH /admin/documents/{id}',
  'DELETE /admin/documents/{id}',
  'GET /admin/documents/{id}/versions',
  'POST /admin/documents/{id}/versions',
];

describe('OpenAPI document', () => {
  it('documents exactly the routes the API serves, including the five required endpoints', () => {
    const documented = operations().map((o) => `${o.method} ${o.path}`);

    expect([...documented].sort()).toEqual([...SERVED_ROUTES].sort());
    for (const required of [
      'POST /ask',
      'GET /documents',
      'POST /documents',
      'GET /documents/{id}/sections/{sectionId}',
      'GET /sources',
    ]) {
      expect(documented).toContain(required);
    }
  });

  it('is OpenAPI 3.1 with a server, tags and the API key security schemes', () => {
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info).toMatchObject({ title: expect.any(String), version: expect.any(String) });
    expect(doc.servers).toEqual([expect.objectContaining({ url: '/api/v1' })]);
    expect(Object.keys(doc.components.securitySchemes).sort()).toEqual([
      'ApiKeyBearer',
      'ApiKeyHeader',
    ]);
    expect(doc.components.securitySchemes.ApiKeyBearer).toMatchObject({
      type: 'http',
      scheme: 'bearer',
    });
  });

  it('describes every operation: summary, a declared tag, a success response, a path parameter per placeholder', () => {
    const tags = new Set((doc.tags as { name: string }[]).map((t) => t.name));
    for (const { method, path, op } of operations()) {
      const label = `${method} ${path}`;
      expect(op.summary, label).toEqual(expect.any(String));
      expect(op.tags.length, label).toBeGreaterThan(0);
      for (const tag of op.tags)
        expect(tags.has(tag), `${label} uses undeclared tag ${tag}`).toBe(true);
      expect(
        Object.keys(op.responses).some((code) => code.startsWith('2')),
        label,
      ).toBe(true);

      const placeholders = [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
      const declared = ((op.parameters ?? []) as Json[])
        .filter((p) => p.in === 'path')
        .map((p) => p.name);
      expect(declared.sort(), label).toEqual(placeholders.sort());
    }
  });

  it('marks everything but the health probes as requiring an API key, with 401 and 429 documented', () => {
    for (const { method, path, op } of operations()) {
      const label = `${method} ${path}`;
      if (path.startsWith('/health')) {
        expect(op.security, label).toEqual([]);
      } else {
        expect(op.security, label).toEqual([{ ApiKeyBearer: [] }, { ApiKeyHeader: [] }]);
        expect(op.responses['401'], label).toBeDefined();
        expect(op.responses['429'], label).toBeDefined();
        expect(op.responses['500'], label).toBeDefined();
      }
    }
  });

  it('documents the 400, 403 and 404 cases where they can happen', () => {
    const get = (method: string, path: string) =>
      operations().find((o) => o.method === method && o.path === path)!.op;

    expect(get('GET', '/documents').responses['400']).toBeDefined(); // bad pagination
    expect(get('GET', '/sources').responses['400']).toBeDefined();
    expect(get('POST', '/ask').responses['400']).toBeDefined();
    expect(get('POST', '/ask').responses['503']).toBeDefined(); // model outage
    expect(get('POST', '/documents').responses['403']).toBeDefined(); // admins only
    expect(get('POST', '/documents').responses['409']).toBeDefined();
    expect(get('GET', '/documents/{id}/sections/{sectionId}').responses['404']).toBeDefined();
  });

  it('only uses references that exist, and every error uses the shared Error schema', () => {
    const json = JSON.stringify(doc);
    const refs = [...json.matchAll(/"\$ref":"#\/components\/(\w+)\/(\w+)"/g)];
    expect(refs.length).toBeGreaterThan(0);
    for (const match of refs) {
      expect(doc.components[match[1]!]?.[match[2]!], match[0]).toBeDefined();
    }
    for (const [name, response] of Object.entries(doc.components.responses as Json)) {
      expect(response.content['application/json'].schema, name).toEqual({
        $ref: '#/components/schemas/Error',
      });
    }
    // The Error schema is the one the error handler really produces.
    expect([...doc.components.schemas.Error.properties.error.required].sort()).toEqual([
      'code',
      'message',
      'requestId',
    ]);
    expect(
      errorResponseSchema.safeParse({ error: { code: 'X', message: 'm', requestId: 'r' } }).success,
    ).toBe(true);
  });

  it('describes the paginated lists and the citation ids', () => {
    const list = doc.paths['/documents'].get.responses['200'].content['application/json'].schema;
    expect(Object.keys(list.properties).sort()).toEqual(['documents', 'pagination']);
    expect([...list.properties.pagination.required].sort()).toEqual([
      'limit',
      'page',
      'total',
      'totalPages',
    ]);

    const params = doc.paths['/sources'].get.parameters.map((p: Json) => p.name);
    expect(params).toEqual(['page', 'limit', 'category']);

    const ask = doc.paths['/ask'].post.responses['200'].content['application/json'].schema;
    const citation = ask.properties.citations.items.properties;
    expect(citation).toHaveProperty('documentId');
    expect(citation).toHaveProperty('sectionId');
  });

  it('is plain JSON and identical every time it is built', () => {
    const json = JSON.stringify(doc);

    expect(JSON.parse(json)).toEqual(doc);
    expect(JSON.stringify(buildOpenApiDocument())).toBe(json);
    // No secrets or deployment details leak into the documentation.
    expect(json).not.toMatch(/pepper|password|postgres(ql)?:\/\/|localhost/i);
  });
});

describe('GET /api/v1/openapi.json and /api/v1/docs', () => {
  const app = createApp({ docsEnabled: true });

  it('serves the document without an API key', async () => {
    const res = await request(app).get('/api/v1/openapi.json');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual(doc);
  });

  it('serves a Swagger UI page whose scripts all come from this server', async () => {
    const res = await request(app).get('/api/v1/docs');

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    const csp = res.headers['content-security-policy']!;
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-(inline|eval)'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('upgrade-insecure-requests');

    const scripts = [...res.text.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]!);
    expect(scripts.length).toBeGreaterThan(0);
    for (const attributes of scripts) {
      expect(attributes).toMatch(/\bsrc="\/api\/v1\/docs\//); // no inline script
    }
    expect(res.text).not.toMatch(/https?:\/\//); // nothing is loaded from another host
  });

  it('serves the Swagger UI files and the start-up script that points at the document', async () => {
    const css = await request(app).get('/api/v1/docs/assets/swagger-ui.css');
    const bundle = await request(app).get('/api/v1/docs/assets/swagger-ui-bundle.js');
    const init = await request(app).get('/api/v1/docs/init.js');

    expect(css.status).toBe(200);
    expect(css.headers['content-type']).toMatch(/text\/css/);
    expect(bundle.status).toBe(200);
    expect(bundle.headers['content-type']).toMatch(/javascript/);
    expect(init.status).toBe(200);
    expect(init.headers['content-type']).toMatch(/javascript/);
    expect(init.text).toContain('"/api/v1/openapi.json"');
  });

  it('serves nothing else from the Swagger UI package', async () => {
    for (const file of [
      'package.json',
      'index.html',
      'swagger-ui.css.map',
      '..%2Fpackage.json',
      '.npmignore',
    ]) {
      // Not on the allowlist: the request falls through to the authenticated API, which
      // refuses it, so the file's content is never sent.
      const res = await request(app).get(`/api/v1/docs/assets/${file}`);
      expect(res.status, file).toBe(401);
      expect(res.headers['content-type'], file).toMatch(/application\/json/);
    }
  });

  it('can be switched off, and then does not exist', async () => {
    const off = createApp({ docsEnabled: false });

    for (const path of ['/api/v1/openapi.json', '/api/v1/docs', '/api/v1/docs/init.js']) {
      const res = await request(off).get(path);
      // Not served: the request falls through to the authenticated API, which refuses it.
      expect(res.status, path).toBe(401);
      expect(res.body.error).toBeDefined();
    }
  });
});

describe('isDocsEnabled', () => {
  it('is on outside production and off in production unless asked for', () => {
    expect(isDocsEnabled({ NODE_ENV: 'development' })).toBe(true);
    expect(isDocsEnabled({ NODE_ENV: 'test' })).toBe(true);
    expect(isDocsEnabled({ NODE_ENV: 'production' })).toBe(false);
  });

  it('follows an explicit setting in every environment', () => {
    expect(isDocsEnabled({ NODE_ENV: 'production', API_DOCS_ENABLED: true })).toBe(true);
    expect(isDocsEnabled({ NODE_ENV: 'development', API_DOCS_ENABLED: false })).toBe(false);
  });
});
