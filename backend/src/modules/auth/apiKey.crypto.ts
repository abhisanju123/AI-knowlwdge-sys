import { createHmac, randomBytes } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import { env } from '../../config/env.js';

/**
 * API key format: "ska_" + 43 URL-safe base64 characters (32 random bytes = 256 bits).
 * Because the secret part is high-entropy random data, a fast keyed hash (HMAC-SHA256) is
 * the right primitive; slow password hashes (argon2/bcrypt) exist for low-entropy human
 * passwords and would only add latency to every request here.
 */
const KEY_PREFIX = 'ska_';
const KEY_PATTERN = /^ska_[A-Za-z0-9_-]{43}$/;
const DISPLAY_PREFIX_LENGTH = KEY_PREFIX.length + 8;

export interface GeneratedApiKey {
  /** The full secret key. Shown to its owner exactly once; never stored. */
  key: string;
  /** Non-secret leading characters, safe to store and display. */
  prefix: string;
}

export function generateApiKey(): GeneratedApiKey {
  const key = `${KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
  return { key, prefix: key.slice(0, DISPLAY_PREFIX_LENGTH) };
}

/** Keyed hash stored in the database. Without the server-side pepper it cannot be checked. */
export function hashApiKey(key: string, pepper: string = env.API_KEY_PEPPER): string {
  return createHmac('sha256', pepper).update(key).digest('hex');
}

/** Cheap syntax check so malformed values never reach the database. */
export function isWellFormedApiKey(value: string): boolean {
  return KEY_PATTERN.test(value);
}

/**
 * Reads the presented key from `Authorization: Bearer <key>` (preferred; what MCP and most
 * HTTP clients send) or from the `X-API-Key` header.
 */
export function extractApiKey(headers: IncomingHttpHeaders): string | null {
  const authorization = headers.authorization;
  if (typeof authorization === 'string') {
    const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
    if (match?.[1]) return match[1];
  }

  const headerKey = headers['x-api-key'];
  if (typeof headerKey === 'string' && headerKey.trim() !== '') {
    return headerKey.trim();
  }
  return null;
}
