import { describe, expect, it, vi } from 'vitest';
import { EMBEDDING_DIMENSIONS, EmbeddingError } from '../../src/ai/embeddings/embedder.js';
import { createOllamaEmbedder } from '../../src/ai/embeddings/ollamaEmbedder.js';

const vector = () => Array.from({ length: EMBEDDING_DIMENSIONS }, (_, i) => i / 1000);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** A fake Ollama /api/embed that returns one vector per input. */
function ollamaMock() {
  return vi.fn((_url: string | URL | Request, init?: RequestInit) => {
    const { input } = JSON.parse(String(init?.body)) as { input: string[] };
    return Promise.resolve(jsonResponse({ embeddings: input.map(vector) }));
  });
}

describe('createOllamaEmbedder', () => {
  it('batches requests, preserves order and prefixes passages for nomic models', async () => {
    const fetchImpl = ollamaMock();
    const embedder = createOllamaEmbedder({
      model: 'nomic-embed-text',
      batchSize: 2,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const vectors = await embedder.embedDocuments(['a', 'b', 'c', 'd', 'e']);

    expect(vectors).toHaveLength(5);
    expect(fetchImpl).toHaveBeenCalledTimes(3); // 2 + 2 + 1
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toMatch(/\/api\/embed$/);
    expect(JSON.parse(String(init?.body))).toEqual({
      model: 'nomic-embed-text',
      input: ['search_document: a', 'search_document: b'],
      truncate: true,
    });
  });

  it('embeds a question with the nomic query prefix and returns one vector', async () => {
    const fetchImpl = ollamaMock();
    const embedder = createOllamaEmbedder({
      model: 'nomic-embed-text',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const result = await embedder.embedQuery('How many leave days?');

    expect(result).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body)).input).toEqual([
      'search_query: How many leave days?',
    ]);
  });

  it('wraps embedQuery failures in EmbeddingError', async () => {
    const down = createOllamaEmbedder({
      fetchImpl: (() => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch,
    });
    await expect(down.embedQuery('anything')).rejects.toBeInstanceOf(EmbeddingError);
  });

  it('does not add the nomic prefix for other models', async () => {
    const fetchImpl = ollamaMock();
    const embedder = createOllamaEmbedder({
      model: 'other-model',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await embedder.embedDocuments(['hello']);
    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body)).input).toEqual(['hello']);
  });

  it('wraps network failures and HTTP errors in EmbeddingError', async () => {
    const down = createOllamaEmbedder({
      fetchImpl: (() => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch,
    });
    await expect(down.embedDocuments(['x'])).rejects.toBeInstanceOf(EmbeddingError);

    const broken = createOllamaEmbedder({
      fetchImpl: (() =>
        Promise.resolve(
          new Response('model not found', { status: 404 }),
        )) as unknown as typeof fetch,
    });
    await expect(broken.embedDocuments(['x'])).rejects.toThrowError(/HTTP 404/);
  });

  it('rejects wrong counts, wrong dimensions and non-finite values', async () => {
    const make = (body: unknown) =>
      createOllamaEmbedder({
        fetchImpl: (() => Promise.resolve(jsonResponse(body))) as unknown as typeof fetch,
      });

    await expect(make({ embeddings: [] }).embedDocuments(['x'])).rejects.toBeInstanceOf(
      EmbeddingError,
    );
    await expect(make({ embeddings: [[1, 2, 3]] }).embedDocuments(['x'])).rejects.toThrowError(
      /768/,
    );
    await expect(make({}).embedDocuments(['x'])).rejects.toBeInstanceOf(EmbeddingError);

    const nan = vector();
    nan[5] = Number.NaN; // JSON turns NaN into null
    await expect(make({ embeddings: [nan] }).embedDocuments(['x'])).rejects.toBeInstanceOf(
      EmbeddingError,
    );
  });

  it('returns nothing for no input without calling Ollama', async () => {
    const fetchImpl = ollamaMock();
    const embedder = createOllamaEmbedder({ fetchImpl: fetchImpl as unknown as typeof fetch });
    expect(await embedder.embedDocuments([])).toEqual([]);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
