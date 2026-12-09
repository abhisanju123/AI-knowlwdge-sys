/**
 * Must match the vector size of chunk_embeddings.embedding (migration 0005).
 * nomic-embed-text produces 768-dimensional vectors.
 */
export const EMBEDDING_DIMENSIONS = 768;

/** Turns text into vectors. Production uses Ollama; tests inject a deterministic fake. */
export interface Embedder {
  /** Model identifier stored next to every vector (so re-embedding can be detected). */
  readonly model: string;
  /** Embeds document passages. Returns one vector per input, in the same order. */
  embedDocuments(texts: string[]): Promise<number[][]>;
  /** Embeds a user question for similarity search against document passages. */
  embedQuery(text: string): Promise<number[]>;
}

/** The embedding service failed or returned unusable data. */
export class EmbeddingError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'EmbeddingError';
  }
}

/** Throws if a vector is not exactly EMBEDDING_DIMENSIONS finite numbers. */
export function assertValidEmbedding(vector: unknown, index: number): asserts vector is number[] {
  if (
    !Array.isArray(vector) ||
    vector.length !== EMBEDDING_DIMENSIONS ||
    !vector.every((n) => typeof n === 'number' && Number.isFinite(n))
  ) {
    throw new EmbeddingError(
      `Embedding ${index} is invalid: expected ${EMBEDDING_DIMENSIONS} finite numbers`,
    );
  }
}
