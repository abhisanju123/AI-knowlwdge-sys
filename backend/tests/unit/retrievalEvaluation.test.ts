import { describe, expect, it } from 'vitest';
import {
  evalQueriesSchema,
  evaluateQuery,
  summarize,
  type EvalQuery,
} from '../../src/modules/retrieval/evaluation.js';
import type { RetrievedSection } from '../../src/modules/retrieval/retrieval.types.js';

function section(slug: string, sectionPath: string, score: number): RetrievedSection {
  return {
    chunkId: `${slug}-${sectionPath}`,
    content: 'text',
    score,
    scores: { vector: 0, keyword: 0, heading: 0 },
    citation: {
      documentId: slug,
      documentSlug: slug,
      documentName: slug,
      category: 'policy',
      version: 1,
      effectiveDate: null,
      sectionId: null,
      sectionTitle: sectionPath,
      sectionPath,
      pageStart: null,
      pageEnd: null,
    },
  };
}

const answerable: EvalQuery = {
  id: 'q1',
  team: 'hr',
  split: 'tune',
  kind: 'answerable',
  question: 'How many vacation days?',
  expect: { slug: 'handbook', sectionContains: 'annual leave' },
};

describe('evaluateQuery', () => {
  it('finds the expected section by slug and section path, case-insensitively', () => {
    const results = [
      section('handbook', 'Remote Work', 0.9),
      section('handbook', 'Leave Policy > Annual Leave', 0.7),
    ];
    expect(evaluateQuery(answerable, results, 0.5)).toMatchObject({ rank: 2, passed: true });
  });

  it('applies the threshold: a hit below it does not count', () => {
    const results = [section('handbook', 'Leave Policy > Annual Leave', 0.4)];
    expect(evaluateQuery(answerable, results, 0.5)).toMatchObject({
      rank: null,
      passed: false,
      returned: 0,
      topScore: 0.4,
    });
  });

  it('fails an answerable query whose hit is ranked below 3', () => {
    const results = [
      section('a', 'x', 0.9),
      section('b', 'y', 0.8),
      section('c', 'z', 0.7),
      section('handbook', 'Annual Leave', 0.6),
    ];
    expect(evaluateQuery(answerable, results, 0.5)).toMatchObject({ rank: 4, passed: false });
  });

  it('flags a leak from a forbidden document even below the threshold', () => {
    const restricted: EvalQuery = {
      id: 'r1',
      team: 'engineering',
      split: 'tune',
      kind: 'restricted',
      question: 'CEO bonus?',
      forbiddenSlugs: ['executive-compensation'],
    };
    const leaky = [section('executive-compensation', 'Annual Bonus', 0.1)];
    expect(evaluateQuery(restricted, leaky, 0.5)).toMatchObject({ leaked: true, passed: false });
    expect(evaluateQuery(restricted, [], 0.5)).toMatchObject({ leaked: false, passed: true });
    // Not forbidden, but something was returned: no leak, yet not the expected empty result.
    expect(evaluateQuery(restricted, [section('other', 'x', 0.9)], 0.5)).toMatchObject({
      leaked: false,
      passed: false,
    });
  });

  it('expects an empty result for out-of-scope questions', () => {
    const outOfScope: EvalQuery = {
      id: 'o1',
      team: 'hr',
      split: 'holdout',
      kind: 'out_of_scope',
      question: 'Capital of France?',
    };
    expect(evaluateQuery(outOfScope, [section('a', 'b', 0.3)], 0.5).passed).toBe(true);
    expect(evaluateQuery(outOfScope, [section('a', 'b', 0.8)], 0.5).passed).toBe(false);
  });
});

describe('summarize', () => {
  it('computes hit@1, hit@3, MRR, leaks and rejections', () => {
    const second = { ...answerable, id: 'q2' };
    const outcomes = [
      evaluateQuery(answerable, [section('handbook', 'Annual Leave', 0.9)], 0.5),
      evaluateQuery(
        second,
        [section('x', 'y', 0.9), section('handbook', 'Annual Leave', 0.8)],
        0.5,
      ),
    ];
    expect(summarize(outcomes).answerable).toEqual({ total: 2, hitAt1: 0.5, hitAt3: 1, mrr: 0.75 });
    expect(summarize([]).answerable).toEqual({ total: 0, hitAt1: 0, hitAt3: 0, mrr: 0 });
  });
});

describe('evalQueriesSchema', () => {
  it('accepts the three query kinds and rejects incomplete entries', () => {
    expect(evalQueriesSchema.safeParse([answerable]).success).toBe(true);
    expect(evalQueriesSchema.safeParse([{ ...answerable, expect: undefined }]).success).toBe(false);
    expect(evalQueriesSchema.safeParse([]).success).toBe(false);
  });
});
