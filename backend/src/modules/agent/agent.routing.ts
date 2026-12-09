import type { RefusalReason } from './agent.types.js';

/** Longest question the agent will search for. Matches the API schema. */
export const MAX_QUESTION_LENGTH = 1000;

/** Collapses whitespace and removes control characters. */
export function normalizeQuestion(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex -- stripping control characters is the point
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

const SMALL_TALK =
  /^(hi|hello|hey|hola|thanks|thank you|thx|ok|okay|yes|no|bye|goodbye|good (morning|afternoon|evening))\b[\s!.?,]*$/i;

export type RouteDecision = { route: 'search' } | { route: 'refuse'; reason: RefusalReason };

/**
 * Decides whether a question is worth searching for. This is deliberately NOT done by the
 * language model: a wrong model decision here could only ever lose answers, never make the
 * system safer, and permissions are never decided on this path at all (they are enforced in
 * the database when searching).
 */
export function decideRoute(question: string): RouteDecision {
  if (question.length === 0 || question.length > MAX_QUESTION_LENGTH) {
    return { route: 'refuse', reason: 'not_a_question' };
  }
  if (!/[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(question) || SMALL_TALK.test(question)) {
    return { route: 'refuse', reason: 'not_a_question' };
  }
  return { route: 'search' };
}
