import type { Request, Response } from 'express';
import { getValidated } from '../../http/middleware/validate.js';
import { buildPagination } from '../../shared/pagination.js';
import { auditContext } from '../audit/audit.service.js';
import { requirePrincipal } from '../auth/principal.js';
import type {
  listAuditLogsQuerySchema,
  updateUserBodySchema,
  userIdParamsSchema,
} from './adminDirectory.schema.js';
import { listAuditLogs, listTeams, listUsers, updateUser } from './adminDirectory.service.js';

export async function teams(req: Request, res: Response): Promise<void> {
  res.json({ teams: await listTeams(requirePrincipal(req)) });
}

export async function users(req: Request, res: Response): Promise<void> {
  res.json({ users: await listUsers(requirePrincipal(req)) });
}

export async function patchUser(req: Request, res: Response): Promise<void> {
  const { params, body } = getValidated<{
    params: typeof userIdParamsSchema;
    body: typeof updateUserBodySchema;
  }>(res);
  res.json({ user: await updateUser(requirePrincipal(req), params.id, body, auditContext(req)) });
}

export async function auditLogs(req: Request, res: Response): Promise<void> {
  const { query } = getValidated<{ query: typeof listAuditLogsQuerySchema }>(res);
  const page = await listAuditLogs(requirePrincipal(req), query);
  res.json({ auditLogs: page.items, pagination: buildPagination(query, page.total) });
}
