import { baseUrl } from '../ollama/ollamaClient.js';
import { env } from '../../config/env.js';
import { assertValidEmbedding, EmbeddingError, type Embedder } from './embedder.js';

/**
 * nomic-embed-text was trained with task prefixes: passages are embedded as
 * "search_document: ..." and queries as "search_query: ..." (the latter in the RAG part).
 */
function documentPrefixFor(model: string): string {
  return model.startsWith('nomic-embed-text') ? 'search_document: ' : '';
}

function queryPrefixFor(model: string): string {
  return model.startsWith('nomic-embed-text') ? 'search_query: ' : '';
}

interface OllamaEmbedResponse {
  embeddings?: unknown;
}

async function embedBatch(
  model: string,
  inputs: string[],
  timeoutMs: number,
  fetchImpl: typeof fetch,
): Promise<number[][]> {
  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: inputs, truncate: true }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new EmbeddingError('Could not reach the Ollama embedding service', { cause: err });
  }

  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 200);
    throw new EmbeddingError(
      `Ollama embedding request failed (HTTP ${response.status}): ${detail}`,
    );
  }

  const body = (await response.json()) as OllamaEmbedResponse;
  const embeddings = body.embeddings;
  if (!Array.isArray(embeddings) || embeddings.length !== inputs.length) {
    throw new EmbeddingError('Ollama returned an unexpected number of embeddings');
  }
  embeddings.forEach((vector, index) => assertValidEmbedding(vector, index));
  return embeddings as number[][];
}

export interface OllamaEmbedderOptions {
  model?: string;
  batchSize?: number;
  timeoutMs?: number;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
}

export function createOllamaEmbedder(options: OllamaEmbedderOptions = {}): Embedder {
  const model = options.model ?? env.OLLAMA_EMBEDDING_MODEL;
  const batchSize = options.batchSize ?? env.OLLAMA_EMBED_BATCH_SIZE;
  const timeoutMs = options.timeoutMs ?? env.OLLAMA_EMBED_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? fetch;
  const prefix = documentPrefixFor(model);
  const queryPrefix = queryPrefixFor(model);

  return {
    model,
    async embedQuery(text) {
      const [vector] = await embedBatch(model, [queryPrefix + text], timeoutMs, fetchImpl);
      if (!vector) throw new EmbeddingError('Ollama returned no embedding for the query');
      return vector;
    },
    async embedDocuments(texts) {
      const vectors: number[][] = [];
      for (let start = 0; start < texts.length; start += batchSize) {
        const batch = texts.slice(start, start + batchSize).map((text) => prefix + text);
        vectors.push(...(await embedBatch(model, batch, timeoutMs, fetchImpl)));
      }
      return vectors;
    },
  };
}

let defaultEmbedder: Embedder | undefined;

/** The embedder used by the application (created lazily from environment settings). */
export function getDefaultEmbedder(): Embedder {
  defaultEmbedder ??= createOllamaEmbedder();
  return defaultEmbedder;
}
