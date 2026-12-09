import { describe, expect, it } from 'vitest';
import { dedupeRanked } from '../../src/modules/retrieval/dedupe.js';
import { maxFusionScore, reciprocalRankFusion } from '../../src/modules/retrieval/fusion.js';
import { rerank, scaleCosine } from '../../src/modules/retrieval/rerank.js';
import {
  DEFAULT_WEIGHTS,
  type RetrievalConfig,
} from '../../src/modules/retrieval/retrieval.config.js';
import type {
  RankedCandidate,
  RetrievalCandidate,
} from '../../src/modules/retrieval/retrieval.types.js';

const config: RetrievalConfig = {
  minScore: 0.5,
  vectorCandidates: 30,
  keywordCandidates: 30,
  defaultLimit: 5,
  maxLimit: 20,
  statementTimeoutMs: 5000,
  weights: DEFAULT_WEIGHTS,
  cosineFloor: 0.4,
  cosineCeil: 0.8,
  rrfK: 60,
  nearDuplicateThreshold: 0.85,
};

function candidate(id: string, overrides: Partial<RetrievalCandidate> = {}): RetrievalCandidate {
  return {
    chunkId: id,
    content: `content of ${id}`,
    chunkOrdinal: 1,
    pageStart: null,
    documentId: 'doc',
    documentSlug: 'doc',
    documentTitle: 'Doc',
    category: 'policy',
    version: 1,
    effectiveDate: null,
    sectionId: null,
    sectionTitle: 'Section',
    sectionPath: 'Section',
    sectionPageEnd: null,
    cosine: 0,
    keywordScore: 0,
    termCoverage: 0,
    headingCoverage: 0,
    ...overrides,
  };
}

describe('reciprocalRankFusion', () => {
  it('rewards items that both lists rank highly', () => {
    const scores = reciprocalRankFusion(
      [
        ['a', 'b', 'c'],
        ['b', 'a', 'd'],
      ],
      60,
    );
    expect(scores.get('a')).toBeCloseTo(1 / 61 + 1 / 62);
    expect(scores.get('b')).toBeCloseTo(1 / 62 + 1 / 61);
    expect(scores.get('c')).toBeCloseTo(1 / 63);
    expect(scores.get('d')).toBeCloseTo(1 / 63);
    expect(scores.get('a')!).toBeGreaterThan(scores.get('c')!);
  });

  it('handles empty lists and exposes the best possible score', () => {
    expect(reciprocalRankFusion([[], []], 60).size).toBe(0);
    expect(maxFusionScore(2, 60)).toBeCloseTo(2 / 61);
  });
});

describe('scaleCosine', () => {
  it('maps the floor to 0, the ceiling to 1 and clamps outside', () => {
    expect(scaleCosine(0.4, 0.4, 0.8)).toBe(0);
    expect(scaleCosine(0.6, 0.4, 0.8)).toBeCloseTo(0.5);
    expect(scaleCosine(0.8, 0.4, 0.8)).toBe(1);
    expect(scaleCosine(0.1, 0.4, 0.8)).toBe(0);
    expect(scaleCosine(0.95, 0.4, 0.8)).toBe(1);
  });
});

describe('rerank', () => {
  it('puts a text found by both retrievers and matching the heading first', () => {
    const strong = candidate('strong', {
      cosine: 0.78,
      termCoverage: 0.8,
      headingCoverage: 0.5,
    });
    const weak = candidate('weak', { cosine: 0.5, termCoverage: 0.2 });
    const ranked = rerank([weak, strong], ['strong', 'weak'], ['strong'], config);

    expect(ranked.map((r) => r.chunkId)).toEqual(['strong', 'weak']);
    expect(ranked[0]!.score).toBeGreaterThan(config.minScore);
    expect(ranked[1]!.score).toBeLessThan(config.minScore);
    expect(ranked[0]).toMatchObject({ vectorPosition: 1, keywordPosition: 1 });
    expect(ranked[1]).toMatchObject({ vectorPosition: 2, keywordPosition: null });
  });

  it('keeps every score within 0..1 and scores an unrelated text at 0', () => {
    const ranked = rerank(
      [
        candidate('perfect', { cosine: 1, termCoverage: 1, headingCoverage: 1 }),
        candidate('nothing', { cosine: -0.2 }),
      ],
      ['perfect'],
      ['perfect'],
      config,
    );
    expect(ranked[0]!.score).toBeCloseTo(1);
    expect(ranked[1]!.score).toBe(0);
  });

  it('orders equal scores deterministically', () => {
    const a = candidate('a', { documentSlug: 'x', chunkOrdinal: 2 });
    const b = candidate('b', { documentSlug: 'x', chunkOrdinal: 1 });
    expect(rerank([a, b], [], [], config).map((r) => r.chunkId)).toEqual(['b', 'a']);
    expect(rerank([b, a], [], [], config).map((r) => r.chunkId)).toEqual(['b', 'a']);
  });
});

function ranked(id: string, content: string, score = 0.9): RankedCandidate {
  return {
    ...candidate(id, { content }),
    score,
    signals: { semantic: 0, lexical: 0, heading: 0, fusion: 0 },
    vectorPosition: null,
    keywordPosition: null,
  };
}

describe('dedupeRanked', () => {
  const text = 'Full-time employees receive 25 days of paid annual leave per calendar year.';

  it('removes the same chunk reached twice', () => {
    expect(dedupeRanked([ranked('a', text), ranked('a', text)], 0.85)).toHaveLength(1);
  });

  it('removes identical text regardless of case, spacing and punctuation', () => {
    const copy = '  full-time EMPLOYEES receive 25 days of paid annual leave, per calendar year!! ';
    const result = dedupeRanked([ranked('a', text, 0.9), ranked('b', copy, 0.8)], 0.85);
    expect(result.map((r) => r.chunkId)).toEqual(['a']);
  });

  it('removes near-duplicates but keeps genuinely different sections', () => {
    const nearCopy = `${text} Contact HR.`;
    const different = 'Employees receive up to 10 paid sick days per year with a certificate.';
    const result = dedupeRanked(
      [ranked('a', text), ranked('b', nearCopy), ranked('c', different)],
      0.85,
    );
    expect(result.map((r) => r.chunkId)).toEqual(['a', 'c']);
  });

  it('keeps the best-scored copy (input is best-first) and handles empty input', () => {
    expect(dedupeRanked([], 0.85)).toEqual([]);
    const result = dedupeRanked([ranked('best', text, 0.9), ranked('worse', text, 0.6)], 0.85);
    expect(result[0]!.chunkId).toBe('best');
  });
});
