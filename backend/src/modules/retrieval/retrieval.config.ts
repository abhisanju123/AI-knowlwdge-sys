import { env } from '../../config/env.js';

export interface RerankWeights {
  /** Embedding similarity of the question and the section text. */
  semantic: number;
  /** Share of the question's content words found in the text (keyword evidence). */
  lexical: number;
  /** Share of the question's content words found in the document title and section heading. */
  heading: number;
  /** Agreement between the two retrievers (reciprocal rank fusion). */
  fusion: number;
}

export interface RetrievalConfig {
  /** A section must reach this final score (0..1) to be returned. */
  minScore: number;
  vectorCandidates: number;
  keywordCandidates: number;
  defaultLimit: number;
  maxLimit: number;
  statementTimeoutMs: number;
  weights: RerankWeights;
  /**
   * Cosine similarities at or below `cosineFloor` count as "unrelated" (semantic = 0) and at or
   * above `cosineCeil` as "a very close match" (semantic = 1). Embedding models cluster all
   * same-language text in a narrow band, so raw cosine values must be rescaled before they
   * can be combined with other signals or compared with a threshold.
   */
  cosineFloor: number;
  cosineCeil: number;
  /** Reciprocal rank fusion constant (the usual default is 60). */
  rrfK: number;
  /** Word-set similarity at or above which two sections count as duplicates. */
  nearDuplicateThreshold: number;
}

export const DEFAULT_WEIGHTS: RerankWeights = {
  semantic: 0.5,
  lexical: 0.25,
  heading: 0.15,
  fusion: 0.1,
};

export function loadRetrievalConfig(): RetrievalConfig {
  return {
    minScore: env.RETRIEVAL_MIN_SCORE,
    vectorCandidates: env.RETRIEVAL_VECTOR_CANDIDATES,
    keywordCandidates: env.RETRIEVAL_KEYWORD_CANDIDATES,
    defaultLimit: env.RETRIEVAL_DEFAULT_LIMIT,
    maxLimit: env.RETRIEVAL_MAX_LIMIT,
    statementTimeoutMs: env.RETRIEVAL_STATEMENT_TIMEOUT_MS,
    weights: DEFAULT_WEIGHTS,
    cosineFloor: 0.45,
    cosineCeil: 0.8,
    rrfK: 60,
    nearDuplicateThreshold: 0.85,
  };
}
