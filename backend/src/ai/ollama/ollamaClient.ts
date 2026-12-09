import { env } from '../../config/env.js';

interface OllamaTagsResponse {
  models?: { name: string }[];
}

export const baseUrl = env.OLLAMA_BASE_URL.replace(/\/+$/, '');

/** Lists the models installed in the local Ollama server (GET /api/tags). */
export async function listInstalledModels(timeoutMs: number): Promise<string[]> {
  const response = await fetch(`${baseUrl}/api/tags`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Ollama responded with HTTP ${response.status}`);
  }
  const body = (await response.json()) as OllamaTagsResponse;
  return (body.models ?? []).map((model) => model.name);
}

/** "llama3.2" and "llama3.2:latest" refer to the same installed model. */
export function isModelInstalled(configured: string, installed: string[]): boolean {
  const wanted = configured.includes(':') ? configured : `${configured}:latest`;
  return installed.includes(wanted);
}
