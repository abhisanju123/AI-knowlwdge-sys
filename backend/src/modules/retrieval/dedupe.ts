import type { RankedCandidate } from './retrieval.types.js';

/** Lower-cased words only: punctuation, case and spacing differences do not matter. */
function wordSet(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const word of small) if (large.has(word)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/**
 * Removes duplicate and near-duplicate sections from a best-first list, keeping the best-scored
 * one. A section is a duplicate when it has
 *   - the same chunk id (the same chunk reached twice), or
 *   - the same words as an already-kept section (identical text in several documents or
 *     versions), or
 *   - a word-set (Jaccard) similarity of at least `threshold` with an already-kept section
 *     (e.g. overlapping neighbours, lightly edited copies).
 */
export function dedupeRanked<T extends RankedCandidate>(ranked: T[], threshold: number): T[] {
  const kept: { item: T; words: Set<string> }[] = [];
  const seenIds = new Set<string>();

  for (const item of ranked) {
    if (seenIds.has(item.chunkId)) continue;
    const words = wordSet(item.content);
    if (kept.some((existing) => jaccard(existing.words, words) >= threshold)) continue;
    seenIds.add(item.chunkId);
    kept.push({ item, words });
  }
  return kept.map((entry) => entry.item);
}
