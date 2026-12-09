import { checkOllama } from '../../ai/ollama/healthCheck.js';
import { checkDatabase } from '../../db/healthCheck.js';
import type { LivenessResult, ReadinessResult } from './health.types.js';

const SERVICE_NAME = 'secure-knowledge-assistant-backend';
const SERVICE_VERSION = process.env.npm_package_version ?? '0.1.0';

/** Liveness: the process is up. Must not touch any dependency. */
export function getLiveness(): LivenessResult {
  return {
    status: 'ok',
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  };
}

/** Readiness: every dependency the API needs to answer questions is reachable. */
export async function getReadiness(): Promise<ReadinessResult> {
  const [database, ollama] = await Promise.all([checkDatabase(), checkOllama()]);
  const healthy = database.status === 'up' && ollama.status === 'up';

  return {
    status: healthy ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    checks: { database, ollama },
  };
}
