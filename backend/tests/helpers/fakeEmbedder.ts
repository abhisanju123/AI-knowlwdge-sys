import { createHash } from 'node:crypto';
import {
  EMBEDDING_DIMENSIONS,
  EmbeddingError,
  type Embedder,
} from '../../src/ai/embeddings/embedder.js';

/**
 * Deterministic "bag of words" embedding: every word increments a hashed dimension and the
 * vector is normalised. Texts that share words get a high cosine similarity, which is enough
 * to prove that vector search over ingested chunks behaves sensibly - with no model needed.
 */
export function fakeVector(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    const digest = createHash('sha256').update(word).digest();
    const index = digest.readUInt32BE(0) % EMBEDDING_DIMENSIONS;
    vector[index] = (vector[index] ?? 0) + 1;
  }
  const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vector.map((v) => v / norm);
}

export interface FakeEmbedder extends Embedder {
  /** Every text passed to embedDocuments, in order. */
  readonly seen: string[];
  /** Every question passed to embedQuery, in order. */
  readonly queries: string[];
}

export function createFakeEmbedder(model = 'fake-embed'): FakeEmbedder {
  const seen: string[] = [];
  const queries: string[] = [];
  return {
    model,
    seen,
    queries,
    embedDocuments(texts) {
      seen.push(...texts);
      return Promise.resolve(texts.map(fakeVector));
    },
    embedQuery(text) {
      queries.push(text);
      return Promise.resolve(fakeVector(text));
    },
  };
}

/** An embedder that always fails, to test failure handling. */
export function createFailingEmbedder(): FakeEmbedder {
  const fail = () => Promise.reject(new EmbeddingError('simulated embedding outage'));
  return { model: 'failing', seen: [], queries: [], embedDocuments: fail, embedQuery: fail };
}
