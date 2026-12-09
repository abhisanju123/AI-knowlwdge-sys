/**
 * Reciprocal Rank Fusion: combines several ranked lists into one score per item without
 * needing the lists' own scores to be comparable (cosine similarity and ts_rank are not).
 * An item's score is the sum of 1 / (k + position) over the lists that contain it, so items
 * ranked high by BOTH retrievers beat items ranked high by only one.
 */
export function reciprocalRankFusion(rankings: string[][], k: number): Map<string, number> {
  const scores = new Map<string, number>();
  for (const ranking of rankings) {
    ranking.forEach((id, index) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (k + index + 1));
    });
  }
  return scores;
}

/** The score of an item ranked first in every list: used to scale fusion scores into 0..1. */
export function maxFusionScore(listCount: number, k: number): number {
  return listCount / (k + 1);
}
