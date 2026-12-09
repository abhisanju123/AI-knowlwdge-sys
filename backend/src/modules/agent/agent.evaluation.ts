import type { EvalQuery } from '../retrieval/evaluation.js';
import { NO_ANSWER, type AgentResponse } from './agent.types.js';
import { normalizeText } from './agent.validation.js';

/**
 * Scores the agent's final answer for one labelled question (the same labelled set that
 * evaluates retrieval). Whether an answer is *worded* faithfully still needs a human read of
 * `agent:eval --verbose`; these checks cover what can be decided mechanically.
 */
export interface AgentOutcome {
  id: string;
  kind: EvalQuery['kind'];
  split: EvalQuery['split'];
  answered: boolean;
  /**
   * Answerable: cited the expected document and section AND stated the key fact.
   * Others: refused with exactly the refusal text.
   */
  passed: boolean;
  /** A citation names a document the question's team may not read. Must always be false. */
  leaked: boolean;
}

export function evaluateAgentAnswer(query: EvalQuery, response: AgentResponse): AgentOutcome {
  const outcome: AgentOutcome = {
    id: query.id,
    kind: query.kind,
    split: query.split,
    answered: response.answered,
    passed: false,
    leaked: false,
  };

  if (query.kind === 'answerable') {
    const citedExpected = response.citations.some(
      (citation) =>
        citation.documentSlug === query.expect.slug &&
        citation.sectionPath.toLowerCase().includes(query.expect.sectionContains.toLowerCase()),
    );
    // A right citation with a wrong answer does not count: the answer must state the key fact.
    const facts = query.expect.answerContains;
    const spoken = ` ${normalizeText(response.answer)} `;
    const statesFact = !facts || facts.some((fact) => spoken.includes(` ${normalizeText(fact)} `));
    outcome.passed = response.answered && citedExpected && statesFact;
  } else {
    outcome.passed =
      !response.answered && response.answer === NO_ANSWER && response.citations.length === 0;
    if (query.kind === 'restricted') {
      outcome.leaked = response.citations.some((citation) =>
        query.forbiddenSlugs.includes(citation.documentSlug),
      );
    }
  }
  return outcome;
}

export interface AgentSummary {
  answerable: { total: number; correct: number };
  restricted: { total: number; refused: number; leaks: number };
  outOfScope: { total: number; refused: number };
}

export function summarizeAgent(outcomes: AgentOutcome[]): AgentSummary {
  const of = (kind: EvalQuery['kind']) => outcomes.filter((o) => o.kind === kind);
  return {
    answerable: {
      total: of('answerable').length,
      correct: of('answerable').filter((o) => o.passed).length,
    },
    restricted: {
      total: of('restricted').length,
      refused: of('restricted').filter((o) => o.passed).length,
      leaks: of('restricted').filter((o) => o.leaked).length,
    },
    outOfScope: {
      total: of('out_of_scope').length,
      refused: of('out_of_scope').filter((o) => o.passed).length,
    },
  };
}
