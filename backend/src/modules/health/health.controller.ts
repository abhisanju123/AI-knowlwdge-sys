import type { Request, Response } from 'express';
import { getLiveness, getReadiness } from './health.service.js';

export function liveness(_req: Request, res: Response): void {
  res.status(200).json(getLiveness());
}

/** Express 5 forwards rejected promises from async handlers to the error handler. */
export async function readiness(_req: Request, res: Response): Promise<void> {
  const result = await getReadiness();
  res.status(result.status === 'ok' ? 200 : 503).json(result);
}
