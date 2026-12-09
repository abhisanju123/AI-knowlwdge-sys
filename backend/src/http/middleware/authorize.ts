import type { RequestHandler } from 'express';
import { AuditAction, auditContext, recordAudit } from '../../modules/audit/audit.service.js';
import type { UserRole } from '../../modules/auth/auth.types.js';
import { requirePrincipal } from '../../modules/auth/principal.js';
import { ForbiddenError } from '../../shared/errors/AppError.js';

/**
 * Authorization by role: only principals with one of the given roles may continue.
 * Must run after `authenticate`. Team-level DOCUMENT permissions are enforced in the data
 * layer (see documentAccess.ts), not here.
 */
export function requireRole(...allowed: UserRole[]): RequestHandler {
  return async (req, _res, next) => {
    const principal = requirePrincipal(req);

    if (!allowed.includes(principal.role)) {
      await recordAudit({
        ...auditContext(req),
        action: AuditAction.RoleDenied,
        outcome: 'denied',
        metadata: { path: req.baseUrl + req.path, method: req.method, required: allowed },
      });
      throw new ForbiddenError();
    }
    next();
  };
}
