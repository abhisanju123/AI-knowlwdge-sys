import { END, START, StateGraph } from '@langchain/langgraph';
import type { ChatModel } from '../../ai/llm/chatModel.js';
import { env } from '../../config/env.js';
import type { Principal } from '../auth/auth.types.js';
import type { RetrievalResponse } from '../retrieval/retrieval.types.js';
import {
  answerJsonSchema,
  buildAnswerMessages,
  buildRepairMessages,
  buildRewriteMessages,
  rewriteJsonSchema,
} from './agent.prompts.js';
import { decideRoute, normalizeQuestion } from './agent.routing.js';
import { AgentState, type AgentStateType, type AgentUpdate } from './agent.state.js';
import { MAX_REWRITES, NO_ANSWER } from './agent.types.js';
import {
  answerDraftSchema,
  normalizeText,
  parseModelJson,
  rewriteSchema,
  validateDraft,
} from './agent.validation.js';

/** Searches the knowledge base as the given caller. Production: the Part 5 retrieval service. */
export type SearchFn = (
  principal: Principal,
  input: { query: string; limit: number },
) => Promise<RetrievalResponse>;

export interface AgentConfig {
  /** Best score at or above which retrieved content needs no rewrite. */
  sufficientScore: number;
  /** Maximum number of sections the answer may be based on. */
  maxContextSections: number;
}

export interface AgentDeps {
  search: SearchFn;
  chat: ChatModel;
  config: AgentConfig;
}

export function loadAgentConfig(): AgentConfig {
  return {
    sufficientScore: env.AGENT_SUFFICIENT_SCORE,
    maxContextSections: env.AGENT_MAX_CONTEXT_SECTIONS,
  };
}

/** A rewrite is only used if it is a real, short, different query. */
const MAX_REWRITE_LENGTH = 300;

/** Node names, as they appear in the graph, the trace and the Mermaid diagram. */
export const NODES = {
  receive: 'receive_question',
  route: 'route_question',
  search: 'search_knowledge',
  check: 'check_content',
  rewrite: 'rewrite_query',
  searchAgain: 'search_again',
  generate: 'generate_answer',
  validate: 'validate_citations',
  refuse: 'refuse',
  final: 'final_response',
} as const;

const topScore = (state: Pick<AgentStateType, 'sections'>): number => state.sections[0]?.score ?? 0;

/**
 * Builds the question-answering graph. Nodes are plain functions of the state; every external
 * dependency (search, language model, thresholds) is injected, so tests need neither a
 * database nor Ollama.
 *
 *   receive_question -> route_question -> search_knowledge -> check_content
 *     check_content -> generate_answer            (content is good, or weak after the rewrite)
 *     check_content -> rewrite_query -> search_again -> check_content   (at most once)
 *     check_content -> refuse                     (nothing found, even after the rewrite)
 *   generate_answer -> validate_citations -> final_response | refuse
 *   refuse -> final_response
 *
 * Loops are impossible by construction: the only cycle runs through rewrite_query, which can
 * run once (`rewrites` is checked in `afterCheck`); a recursion limit backs this up.
 */
export function buildAgentGraph(deps: AgentDeps) {
  // 1. Receive Question
  const receiveQuestion = (state: AgentStateType): AgentUpdate => {
    const question = normalizeQuestion(state.question);
    return {
      question,
      activeQuery: question,
      rewrittenQuery: null,
      rewrites: 0,
      searches: 0,
      trace: [NODES.receive],
    };
  };

  // 2. Route Question
  const routeQuestion = (state: AgentStateType): AgentUpdate => {
    const decision = decideRoute(state.question);
    return decision.route === 'search'
      ? { route: 'search', trace: [NODES.route] }
      : { route: 'refuse', refusalReason: decision.reason, trace: [NODES.route] };
  };

  // 3. Search Knowledge
  const searchKnowledge = async (state: AgentStateType): Promise<AgentUpdate> => {
    const response = await deps.search(state.principal, {
      query: state.activeQuery,
      limit: deps.config.maxContextSections,
    });
    return { sections: response.results, searches: state.searches + 1, trace: [NODES.search] };
  };

  // 4. Check Retrieved Content
  const checkContent = (state: AgentStateType): AgentUpdate => {
    const verdict =
      state.sections.length === 0
        ? 'empty'
        : topScore(state) >= deps.config.sufficientScore
          ? 'sufficient'
          : 'weak';
    return { verdict, trace: [NODES.check] };
  };

  // 5. Rewrite Query (the only place the language model touches the search; it sees the
  // question text and nothing else: no documents, no identity)
  const rewriteQuery = async (state: AgentStateType): Promise<AgentUpdate> => {
    const raw = await deps.chat.complete(buildRewriteMessages(state.question), {
      jsonSchema: rewriteJsonSchema,
    });
    const candidate = normalizeQuestion(parseModelJson(raw, rewriteSchema)?.query ?? '');
    const usable =
      candidate.length > 0 &&
      candidate.length <= MAX_REWRITE_LENGTH &&
      normalizeText(candidate) !== normalizeText(state.question);
    return {
      // Counted even when unusable, so a bad rewrite can never earn a second attempt.
      rewrites: state.rewrites + 1,
      ...(usable ? { activeQuery: candidate, rewrittenQuery: candidate } : {}),
      trace: [NODES.rewrite],
    };
  };

  // 6. Search Again (with the rewritten query; the better of the two result sets is kept)
  const searchAgain = async (state: AgentStateType): Promise<AgentUpdate> => {
    const response = await deps.search(state.principal, {
      query: state.activeQuery,
      limit: deps.config.maxContextSections,
    });
    const better = (response.results[0]?.score ?? 0) > topScore(state);
    return {
      sections: better ? response.results : state.sections,
      searches: state.searches + 1,
      trace: [NODES.searchAgain],
    };
  };

  // 7. Generate Answer (only from the retrieved sections). A draft that fails validation gets
  // one repair turn, because small models often state the right fact and then omit the quote.
  // A decline is not repaired: that is the model's "I don't know".
  const generateAnswer = async (state: AgentStateType): Promise<AgentUpdate> => {
    const messages = buildAnswerMessages(state.question, state.sections);
    const raw = await deps.chat.complete(messages, { jsonSchema: answerJsonSchema });
    let draft = parseModelJson(raw, answerDraftSchema);
    const first = validateDraft(draft, state.sections, state.question);
    if (!first.valid && first.reason !== 'not_answerable') {
      const repaired = await deps.chat.complete(
        buildRepairMessages(messages, raw, first.problems),
        { jsonSchema: answerJsonSchema },
      );
      draft = parseModelJson(repaired, answerDraftSchema);
    }
    return { draft, trace: [NODES.generate] };
  };

  // 8. Validate Citations
  const validateCitations = (state: AgentStateType): AgentUpdate => {
    const result = validateDraft(state.draft, state.sections, state.question);
    return result.valid
      ? {
          answer: state.draft!.answer.trim(),
          citations: result.citations,
          refusalReason: null,
          trace: [NODES.validate],
        }
      : { answer: null, citations: [], refusalReason: result.reason, trace: [NODES.validate] };
  };

  // 9. Refuse / Return "I don't know"
  const refuse = (state: AgentStateType): AgentUpdate => ({
    answer: null,
    citations: [],
    refusalReason: state.refusalReason ?? 'no_relevant_content',
    trace: [NODES.refuse],
  });

  // 10. Final Response (the single exit: an answer always carries citations, a refusal never)
  const finalResponse = (state: AgentStateType): AgentUpdate => {
    const answered = state.answer !== null && state.citations.length > 0;
    return {
      response: answered
        ? { answer: state.answer!, answered: true, citations: state.citations }
        : { answer: NO_ANSWER, answered: false, citations: [] },
      trace: [NODES.final],
    };
  };

  // --- Routing decisions (pure functions of the state)
  // The returned strings are edge labels (they appear in the Mermaid diagram); the maps passed
  // to addConditionalEdges below translate them into node names.
  const afterRoute = (state: AgentStateType) =>
    state.route === 'search' ? 'searchable' : 'not_a_question';

  const afterCheck = (state: AgentStateType) => {
    if (state.verdict === 'sufficient') return 'sufficient';
    if (state.rewrites < MAX_REWRITES) return 'insufficient_rewrite_once';
    return state.verdict === 'weak' ? 'weak_after_rewrite' : 'nothing_found';
  };

  /** A rewrite that changed nothing is not searched again; go straight to the exhausted decision. */
  const afterRewrite = (state: AgentStateType) =>
    state.rewrittenQuery === null ? 'unchanged' : 'rewritten';

  const afterValidate = (state: AgentStateType) =>
    state.refusalReason === null && state.answer !== null ? 'valid' : 'invalid';

  return new StateGraph(AgentState)
    .addNode(NODES.receive, receiveQuestion)
    .addNode(NODES.route, routeQuestion)
    .addNode(NODES.search, searchKnowledge)
    .addNode(NODES.check, checkContent)
    .addNode(NODES.rewrite, rewriteQuery)
    .addNode(NODES.searchAgain, searchAgain)
    .addNode(NODES.generate, generateAnswer)
    .addNode(NODES.validate, validateCitations)
    .addNode(NODES.refuse, refuse)
    .addNode(NODES.final, finalResponse)
    .addEdge(START, NODES.receive)
    .addEdge(NODES.receive, NODES.route)
    .addConditionalEdges(NODES.route, afterRoute, {
      searchable: NODES.search,
      not_a_question: NODES.refuse,
    })
    .addEdge(NODES.search, NODES.check)
    .addConditionalEdges(NODES.check, afterCheck, {
      sufficient: NODES.generate,
      insufficient_rewrite_once: NODES.rewrite,
      weak_after_rewrite: NODES.generate,
      nothing_found: NODES.refuse,
    })
    .addConditionalEdges(NODES.rewrite, afterRewrite, {
      rewritten: NODES.searchAgain,
      unchanged: NODES.check,
    })
    .addEdge(NODES.searchAgain, NODES.check)
    .addEdge(NODES.generate, NODES.validate)
    .addConditionalEdges(NODES.validate, afterValidate, {
      valid: NODES.final,
      invalid: NODES.refuse,
    })
    .addEdge(NODES.refuse, NODES.final)
    .addEdge(NODES.final, END)
    .compile();
}

export type AgentGraph = ReturnType<typeof buildAgentGraph>;

/** Hard stop for any run: the longest legitimate path is 11 steps. */
export const RECURSION_LIMIT = 20;
