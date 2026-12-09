import { maxFusionScore, reciprocalRankFusion } from './fusion.js';
import type { RetrievalConfig } from './retrieval.config.js';
import type { RankedCandidate, RetrievalCandidate } from './retrieval.types.js';

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Rescales a raw cosine similarity into 0..1 between the configured floor and ceiling. */
export function scaleCosine(cosine: number, floor: number, ceil: number): number {
  if (ceil <= floor) return clamp01(cosine);
  return clamp01((cosine - floor) / (ceil - floor));
}

/**
 * Reranks candidates found by the vector and keyword searches.
 *
 * Each candidate is scored on four signals, all 0..1:
 *   semantic - rescaled embedding similarity
 *   lexical  - how many of the question's content words appear in the text
 *   heading  - how many appear in the document title / section heading
 *   fusion   - reciprocal-rank-fusion of the two retrievers' orderings
 * and the final score is their weighted sum. Because it is on an absolute 0..1 scale (unlike
 * a rank), a single threshold can decide "relevant or not", including "nothing is relevant".
 *
 * `vectorOrder` / `keywordOrder` are the chunk ids in the order each retriever ranked them.
 * The result is sorted best-first with a deterministic tie-break.
 */
export function rerank(
  candidates: RetrievalCandidate[],
  vectorOrder: string[],
  keywordOrder: string[],
  config: RetrievalConfig,
): RankedCandidate[] {
  const fused = reciprocalRankFusion([vectorOrder, keywordOrder], config.rrfK);
  const fusionCeiling = maxFusionScore(2, config.rrfK);
  const vectorPositions = new Map(vectorOrder.map((id, index) => [id, index + 1]));
  const keywordPositions = new Map(keywordOrder.map((id, index) => [id, index + 1]));
  const { weights } = config;

  const ranked = candidates.map((candidate): RankedCandidate => {
    const signals = {
      semantic: scaleCosine(candidate.cosine, config.cosineFloor, config.cosineCeil),
      lexical: clamp01(candidate.termCoverage),
      heading: clamp01(candidate.headingCoverage),
      fusion: clamp01((fused.get(candidate.chunkId) ?? 0) / fusionCeiling),
    };
    const score =
      weights.semantic * signals.semantic +
      weights.lexical * signals.lexical +
      weights.heading * signals.heading +
      weights.fusion * signals.fusion;

    return {
      ...candidate,
      score: clamp01(score),
      signals,
      vectorPosition: vectorPositions.get(candidate.chunkId) ?? null,
      keywordPosition: keywordPositions.get(candidate.chunkId) ?? null,
    };
  });

  return ranked.sort(
    (a, b) =>
      b.score - a.score ||
      b.cosine - a.cosine ||
      a.documentSlug.localeCompare(b.documentSlug) ||
      a.chunkOrdinal - b.chunkOrdinal ||
      a.chunkId.localeCompare(b.chunkId),
  );
}
