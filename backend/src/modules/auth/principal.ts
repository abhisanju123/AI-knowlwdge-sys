import type { Request } from 'express';
import { UnauthorizedError } from '../../shared/errors/AppError.js';
import type { Principal } from './auth.types.js';

/**
 * Returns the authenticated principal of a request. Throws 401 if the route was
 * (mistakenly) mounted without the `authenticate` middleware, so protected handlers
 * fail closed instead of running without an identity.
 */
export function requirePrincipal(req: Request): Principal {
  if (!req.principal) {
    throw new UnauthorizedError();
  }
  return req.principal;
}
