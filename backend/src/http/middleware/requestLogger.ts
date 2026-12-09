import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';
import { logger } from '../../shared/logger.js';

const REQUEST_ID_HEADER = 'x-request-id';
// Liveness probes run every few seconds in Docker/Kubernetes; keep them out of the logs.
const QUIET_PATHS = new Set(['/api/v1/health']);

/** Assigns a request id (reusing a sane incoming one) and logs each request/response. */
export const requestLogger = pinoHttp({
  logger,
  genReqId: (req, res) => {
    const incoming = req.headers[REQUEST_ID_HEADER];
    const id =
      typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader(REQUEST_ID_HEADER, id);
    return id;
  },
  autoLogging: {
    ignore: (req) => QUIET_PATHS.has(req.url ?? ''),
  },
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
});
