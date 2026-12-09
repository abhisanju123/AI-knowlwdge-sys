import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { env } from '../../config/env.js';
import { TooManyRequestsError } from '../../shared/errors/AppError.js';

export interface RateLimitConfig {
  windowMs: number;
  /** Requests per window per client IP, counted before authentication. */
  ipMax: number;
  /** Requests per window per API key. */
  keyMax: number;
  /** Questions per window per API key. */
  askMax: number;
  /** Uploads per window per API key. */
  uploadMax: number;
}

export function loadRateLimitConfig(): RateLimitConfig {
  return {
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    ipMax: env.RATE_LIMIT_IP_MAX,
    keyMax: env.RATE_LIMIT_KEY_MAX,
    askMax: env.RATE_LIMIT_ASK_MAX,
    uploadMax: env.RATE_LIMIT_UPLOAD_MAX,
  };
}

export interface RateLimiters {
  /** Before authentication: every request by client IP (health probes are exempt). */
  perIp: RequestHandler;
  /** After authentication: every request by API key. */
  perKey: RequestHandler;
  /** POST /ask: stricter, because every question costs model calls. */
  ask: RequestHandler;
  /** Document uploads: stricter, because every upload is parsed and embedded. */
  upload: RequestHandler;
}

/** The authenticated API key, or the client address if a route runs without authentication. */
function keyOf(req: Request): string {
  return req.principal?.apiKeyId ?? ipKeyGenerator(req.ip ?? '');
}

function limiter(
  windowMs: number,
  limit: number,
  options: { byKey: boolean; skip?: (req: Request) => boolean } = { byKey: true },
): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    // RateLimit / RateLimit-Policy headers (IETF draft). Retry-After is added when blocked.
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    ...(options.byKey ? { keyGenerator: keyOf } : {}),
    ...(options.skip ? { skip: options.skip } : {}),
    // Blocked requests go through the central error handler like every other error, so the
    // body has the standard shape and a request id.
    handler: (req, _res, next) => {
      const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit
        ?.resetTime;
      const seconds = resetTime
        ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
        : Math.ceil(windowMs / 1000);
      next(new TooManyRequestsError(seconds));
    },
  });
}

/**
 * Creates the limiters. Each call has its own counters (kept in memory, so they are per
 * process and reset on restart; behind several instances use a shared store).
 */
export function createRateLimiters(config: RateLimitConfig = loadRateLimitConfig()): RateLimiters {
  return {
    perIp: limiter(config.windowMs, config.ipMax, {
      byKey: false,
      skip: (req) => req.path.startsWith('/health'),
    }),
    perKey: limiter(config.windowMs, config.keyMax),
    ask: limiter(config.windowMs, config.askMax),
    upload: limiter(config.windowMs, config.uploadMax),
  };
}
