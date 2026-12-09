import { env } from '../../config/env.js';
import { logger } from '../../shared/logger.js';
import type { OllamaCheck } from '../../modules/health/health.types.js';
import { isModelInstalled, listInstalledModels } from './ollamaClient.js';

/** Verifies Ollama is reachable and that the configured chat/embedding models are pulled. */
export async function checkOllama(): Promise<OllamaCheck> {
  const startedAt = performance.now();
  try {
    const installed = await listInstalledModels(env.OLLAMA_HEALTH_TIMEOUT_MS);
    return {
      status: 'up',
      latencyMs: Math.round(performance.now() - startedAt),
      chatModel: {
        name: env.OLLAMA_CHAT_MODEL,
        installed: isModelInstalled(env.OLLAMA_CHAT_MODEL, installed),
      },
      embeddingModel: {
        name: env.OLLAMA_EMBEDDING_MODEL,
        installed: isModelInstalled(env.OLLAMA_EMBEDDING_MODEL, installed),
      },
    };
  } catch (err) {
    logger.warn({ err }, 'Ollama health check failed');
    return { status: 'down', latencyMs: null, chatModel: null, embeddingModel: null };
  }
}
