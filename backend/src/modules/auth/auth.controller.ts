import type { Request, Response } from 'express';
import { requirePrincipal } from './principal.js';

/** Echoes the server-side identity. Never returns the API key, its hash or its prefix. */
export function me(req: Request, res: Response): void {
  const principal = requirePrincipal(req);
  res.json({
    user: { id: principal.userId, role: principal.role },
    team: { id: principal.teamId, slug: principal.teamSlug },
    apiKey: { id: principal.apiKeyId },
  });
}
