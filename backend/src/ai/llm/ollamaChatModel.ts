import { env } from '../../config/env.js';
import { baseUrl } from '../ollama/ollamaClient.js';
import { ChatError, type ChatModel } from './chatModel.js';

interface OllamaChatResponse {
  message?: { content?: unknown };
}

export interface OllamaChatModelOptions {
  model?: string;
  timeoutMs?: number;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
}

/** A thin client for Ollama's POST /api/chat (no streaming, deterministic sampling). */
export function createOllamaChatModel(options: OllamaChatModelOptions = {}): ChatModel {
  const model = options.model ?? env.OLLAMA_CHAT_MODEL;
  const timeoutMs = options.timeoutMs ?? env.OLLAMA_CHAT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    model,
    async complete(messages, completeOptions = {}) {
      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages,
            stream: false,
            ...(completeOptions.jsonSchema ? { format: completeOptions.jsonSchema } : {}),
            // Temperature 0 and a fixed seed: the same question and context give the same answer.
            options: { temperature: 0, seed: 7 },
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw new ChatError('Could not reach the Ollama chat service', { cause: err });
      }

      if (!response.ok) {
        const detail = (await response.text().catch(() => '')).slice(0, 200);
        throw new ChatError(`Ollama chat request failed (HTTP ${response.status}): ${detail}`);
      }

      let body: OllamaChatResponse;
      try {
        body = (await response.json()) as OllamaChatResponse;
      } catch (err) {
        throw new ChatError('Ollama returned an unreadable chat response', { cause: err });
      }
      const content = body.message?.content;
      if (typeof content !== 'string') {
        throw new ChatError('Ollama returned a chat response without a message');
      }
      return content;
    },
  };
}

let defaultChatModel: ChatModel | undefined;

/** The chat model used by the application (created lazily from environment settings). */
export function getDefaultChatModel(): ChatModel {
  defaultChatModel ??= createOllamaChatModel();
  return defaultChatModel;
}
