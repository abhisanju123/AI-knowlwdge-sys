import type { Request, Response } from 'express';
import { getValidated } from '../../http/middleware/validate.js';
import { listApiKeys, revokeApiKey } from '../auth/apiKey.service.js';
import { requirePrincipal } from '../auth/principal.js';
import type { apiKeyIdParamsSchema } from './apiKeys.schema.js';

/** Key metadata only (name, prefix, team, status). Keys and hashes are never returned. */
export async function list(_req: Request, res: Response): Promise<void> {
  res.json({ apiKeys: await listApiKeys() });
}

export async function revoke(req: Request, res: Response): Promise<void> {
  const { params } = getValidated<{ params: typeof apiKeyIdParamsSchema }>(res);
  await revokeApiKey(requirePrincipal(req), params.id);
  res.status(204).end();
}
