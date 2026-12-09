import type { Request, RequestHandler, Response } from 'express';
import { extractApiKey, isWellFormedApiKey } from '../../modules/auth/apiKey.crypto.js';
import { authenticateApiKey } from '../../modules/auth/apiKey.service.js';
import { AuditAction, auditContext, recordAudit } from '../../modules/audit/audit.service.js';
import { UnauthorizedError } from '../../shared/errors/AppError.js';

type FailureReason = 'missing' | 'malformed' | 'invalid_or_inactive';

async function reject(req: Request, res: Response, reason: FailureReason): Promise<never> {
  // The reason goes to the audit trail only. The client always gets the same 401 so it
  // cannot learn whether a key exists, was revoked, or has expired. The presented key is
  // deliberately never logged or stored.
  await recordAudit({
    ...auditContext(req),
    action: AuditAction.AuthFailed,
    outcome: 'denied',
    metadata: { reason },
  });
  res.setHeader('WWW-Authenticate', 'Bearer realm="secure-knowledge-assistant"');
  throw new UnauthorizedError('Invalid or missing API key');
}

/**
 * Authentication: proves who is calling. On success attaches `req.principal` (user, role,
 * and the TEAM the key is bound to) built from the database, not from the request.
 */
export const authenticate: RequestHandler = async (req, res, next) => {
  const rawKey = extractApiKey(req.headers);
  if (!rawKey) return reject(req, res, 'missing');
  if (!isWellFormedApiKey(rawKey)) return reject(req, res, 'malformed');

  const principal = await authenticateApiKey(rawKey);
  if (!principal) return reject(req, res, 'invalid_or_inactive');

  req.principal = principal;
  // Every later log line for this request carries who made it (ids only, no secrets).
  req.log = req.log.child({
    apiKeyId: principal.apiKeyId,
    userId: principal.userId,
    teamId: principal.teamId,
  });
  next();
};
