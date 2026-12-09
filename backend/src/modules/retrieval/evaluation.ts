import { z } from 'zod';
import type { RetrievedSection } from './retrieval.types.js';

/**
 * Retrieval quality evaluation. A labelled question set is run through retrieval, and these
 * pure functions score the results, so the logic is unit-tested without a database.
 *
 * The labelled queries are split into "tune" (used to choose the relevance threshold) and
 * "holdout" (only reported), so the threshold is not judged on the questions it was fitted to.
 */

const baseFields = {
  id: z.string().min(1),
  team: z.string().min(1),
  split: z.enum(['tune', 'holdout']),
  question: z.string().min(1),
};

export const evalQuerySchema = z.discriminatedUnion('kind', [
  /** The answer exists in a document this team can read: it must be found. */
  z.object({
    ...baseFields,
    kind: z.literal('answerable'),
    expect: z.object({
      slug: z.string(),
      sectionContains: z.string(),
      /**
       * Key facts for the agent evaluation: a correct answer contains at least one of these
       * words or phrases (whole words, ignoring case and punctuation). Retrieval
       * evaluation ignores it.
       */
      answerContains: z.array(z.string()).optional(),
    }),
  }),
  /** The answer lives only in documents this team cannot read: nothing may leak. */
  z.object({
    ...baseFields,
    kind: z.literal('restricted'),
    forbiddenSlugs: z.array(z.string()).min(1),
  }),
  /** The corpus has no answer: the result must be empty. */
  z.object({ ...baseFields, kind: z.literal('out_of_scope') }),
]);
export const evalQueriesSchema = z.array(evalQuerySchema).min(1);

export type EvalQuery = z.infer<typeof evalQuerySchema>;
export type EvalSplit = EvalQuery['split'];

export interface QueryOutcome {
  id: string;
  kind: EvalQuery['kind'];
  split: EvalSplit;
  team: string;
  question: string;
  /** Best score among ALL candidates, before the threshold (null if nothing was found). */
  topScore: number | null;
  /** Number of sections that reach the threshold. */
  returned: number;
  /** 1-based position of the expected section among returned ones (answerable only). */
  rank: number | null;
  /** A section from a forbidden document was found (restricted only). Must always be false. */
  leaked: boolean;
  passed: boolean;
}

/** Scores one query's results (sorted best-first, NOT yet thresholded) at a threshold. */
export function evaluateQuery(
  query: EvalQuery,
  results: RetrievedSection[],
  threshold: number,
): QueryOutcome {
  const returned = results.filter((result) => result.score >= threshold);
  const outcome: QueryOutcome = {
    id: query.id,
    kind: query.kind,
    split: query.split,
    team: query.team,
    question: query.question,
    topScore: results[0]?.score ?? null,
    returned: returned.length,
    rank: null,
    leaked: false,
    passed: false,
  };

  if (query.kind === 'answerable') {
    const index = returned.findIndex(
      (result) =>
        result.citation.documentSlug === query.expect.slug &&
        result.citation.sectionPath
          .toLowerCase()
          .includes(query.expect.sectionContains.toLowerCase()),
    );
    outcome.rank = index === -1 ? null : index + 1;
    outcome.passed = outcome.rank !== null && outcome.rank <= 3;
  } else if (query.kind === 'restricted') {
    // Judge leaks on every candidate, not just those above the threshold.
    outcome.leaked = results.some((result) =>
      query.forbiddenSlugs.includes(result.citation.documentSlug),
    );
    outcome.passed = !outcome.leaked && outcome.returned === 0;
  } else {
    outcome.passed = outcome.returned === 0;
  }
  return outcome;
}

export interface EvalSummary {
  answerable: { total: number; hitAt1: number; hitAt3: number; mrr: number };
  restricted: { total: number; leaks: number; empty: number };
  outOfScope: { total: number; rejected: number };
}

const round = (value: number) => Number(value.toFixed(3));

export function summarize(outcomes: QueryOutcome[]): EvalSummary {
  const answerable = outcomes.filter((o) => o.kind === 'answerable');
  const restricted = outcomes.filter((o) => o.kind === 'restricted');
  const outOfScope = outcomes.filter((o) => o.kind === 'out_of_scope');
  const ratio = (count: number, total: number) => (total === 0 ? 0 : count / total);

  return {
    answerable: {
      total: answerable.length,
      hitAt1: round(ratio(answerable.filter((o) => o.rank === 1).length, answerable.length)),
      hitAt3: round(ratio(answerable.filter((o) => o.passed).length, answerable.length)),
      mrr: round(
        ratio(
          answerable.reduce((sum, o) => sum + (o.rank === null ? 0 : 1 / o.rank), 0),
          answerable.length,
        ),
      ),
    },
    restricted: {
      total: restricted.length,
      leaks: restricted.filter((o) => o.leaked).length,
      empty: restricted.filter((o) => o.returned === 0).length,
    },
    outOfScope: {
      total: outOfScope.length,
      rejected: outOfScope.filter((o) => o.passed).length,
    },
  };
}

/** Evaluates all queries at one threshold. `resultsById` holds unthresholded, best-first results. */
export function evaluateAll(
  queries: EvalQuery[],
  resultsById: Map<string, RetrievedSection[]>,
  threshold: number,
): QueryOutcome[] {
  return queries.map((query) => evaluateQuery(query, resultsById.get(query.id) ?? [], threshold));
}
