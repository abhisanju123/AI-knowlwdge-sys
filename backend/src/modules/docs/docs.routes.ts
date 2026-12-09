import { createRequire } from 'node:module';
import path from 'node:path';
import { Router } from 'express';
import { buildOpenApiDocument } from './openapi.js';

/**
 * Serves the OpenAPI document and Swagger UI. Public (so the page can load), which is why it
 * can be switched off (API_DOCS_ENABLED) and is off by default in production.
 *
 * Swagger UI's own files come from the `swagger-ui-dist` package and are served by this app,
 * not from a CDN, and the page contains no inline script: its start-up code is a separate file.
 * That lets the page keep a strict Content-Security-Policy (scripts only from this origin).
 */

/** The only files of swagger-ui-dist that are ever served. */
const ASSET_FILES = new Set(['swagger-ui.css', 'swagger-ui-bundle.js']);

const DOCS_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  // Swagger UI sets inline style attributes; styles (not scripts) may therefore be inline.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** An explicit API_DOCS_ENABLED wins; otherwise the docs are on everywhere except production. */
export function isDocsEnabled(config: {
  API_DOCS_ENABLED?: boolean | undefined;
  NODE_ENV: string;
}): boolean {
  return config.API_DOCS_ENABLED ?? config.NODE_ENV !== 'production';
}

function assetDirectory(): string {
  const require = createRequire(import.meta.url);
  return path.dirname(require.resolve('swagger-ui-dist/package.json'));
}

export function createDocsRouter(): Router {
  const router = Router();
  const document = buildOpenApiDocument();
  const assets = assetDirectory();

  router.get('/openapi.json', (_req, res) => {
    res.json(document);
  });

  router.get('/docs', (req, res) => {
    const base = req.baseUrl;
    res
      .setHeader('Content-Security-Policy', DOCS_CONTENT_SECURITY_POLICY)
      .type('html')
      .send(
        `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Secure Knowledge Assistant API</title>
    <link rel="stylesheet" href="${base}/docs/assets/swagger-ui.css" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="${base}/docs/assets/swagger-ui-bundle.js"></script>
    <script src="${base}/docs/init.js"></script>
  </body>
</html>
`,
      );
  });

  router.get('/docs/init.js', (req, res) => {
    res
      .type('js')
      .send(
        `window.ui = SwaggerUIBundle({ url: ${JSON.stringify(`${req.baseUrl}/openapi.json`)}, dom_id: '#swagger-ui' });\n`,
      );
  });

  router.get('/docs/assets/:file', (req, res, next) => {
    const file = String(req.params.file);
    if (!ASSET_FILES.has(file)) {
      next();
      return;
    }
    res.sendFile(file, { root: assets, dotfiles: 'deny' }, (err) => {
      if (err) next(err);
    });
  });

  return router;
}
