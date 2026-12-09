import { Annotation } from '@langchain/langgraph';
import type { Principal } from '../auth/auth.types.js';
import type { RetrievedSection } from '../retrieval/retrieval.types.js';
import type { AgentCitation, AgentResponse, AnswerDraft, RefusalReason } from './agent.types.js';

/** Replaces the previous value (the default LangGraph behaviour made explicit, with a default). */
const value = <T>(initial: () => T) =>
  Annotation<T>({ reducer: (_previous, next) => next, default: initial });

/** How good the retrieved content is. */
export type ContentVerdict = 'sufficient' | 'weak' | 'empty';

export const AgentState = Annotation.Root({
  // --- Inputs. `principal` comes from the verified API key and is only ever passed to the
  // search function; it is never part of any prompt or any model-readable text.
  principal: Annotation<Principal>(),
  question: value(() => ''),

  // --- Working state
  route: value<'search' | 'refuse' | null>(() => null),
  /** The query currently being searched: the question, or its one rewrite. */
  activeQuery: value(() => ''),
  rewrittenQuery: value<string | null>(() => null),
  rewrites: value(() => 0),
  searches: value(() => 0),
  sections: value<RetrievedSection[]>(() => []),
  verdict: value<ContentVerdict | null>(() => null),
  draft: value<AnswerDraft | null>(() => null),

  // --- Outcome
  answer: value<string | null>(() => null),
  citations: value<AgentCitation[]>(() => []),
  refusalReason: value<RefusalReason | null>(() => null),
  response: value<AgentResponse | null>(() => null),

  /** Names of the nodes that ran, in order (appended, never replaced). */
  trace: Annotation<string[]>({
    reducer: (previous, next) => [...previous, ...next],
    default: () => [],
  }),
});

export type AgentStateType = typeof AgentState.State;
export type AgentUpdate = typeof AgentState.Update;
