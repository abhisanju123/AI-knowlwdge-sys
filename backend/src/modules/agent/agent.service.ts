import { createHash } from 'node:crypto';
import type { Embedder } from '../../ai/embeddings/embedder.js';
import { ChatError, type ChatModel } from '../../ai/llm/chatModel.js';
import { getDefaultChatModel } from '../../ai/llm/ollamaChatModel.js';
import type { AuditRecord } from '../../db/repositories/audit.repository.js';
import { AppError, ServiceUnavailableError } from '../../shared/errors/AppError.js';
import { logger } from '../../shared/logger.js';
import { AuditAction, recordAudit, type AuditContext } from '../audit/audit.service.js';
import type { Principal } from '../auth/auth.types.js';
import { retrieveSections } from '../retrieval/retrieval.service.js';
import {
  buildAgentGraph,
  loadAgentConfig,
  RECURSION_LIMIT,
  type AgentConfig,
  type SearchFn,
} from './agent.graph.js';
import type { AgentResult } from './agent.types.js';

export interface AskInput {
  question: string;
}

export interface AskDeps {
  chat?: ChatModel;
  embedder?: Embedder;
  config?: AgentConfig;
  /** Replaces the retrieval call (tests). Production uses the Part 5 retrieval service. */
  search?: SearchFn;
  /** Request details for the audit log (omit for non-HTTP callers). */
  audit?: AuditContext | false;
}

const fingerprint = (text: string): string =>
  createHash('sha256').update(text).digest('hex').slice(0, 16);

/**
 * Answers a question from the documents the caller's team may read.
 *
 * Authorization is not the agent's business: the only way the graph reaches documents is the
 * retrieval service, which applies the team filter inside SQL using `principal`. The principal
 * is never given to the language model, so no prompt, question or model output can widen
 * what is searched.
 *
 * Failures: an embedding/database failure (from retrieval) or a language model failure is
 * answered with 503. It is never turned into "I don't know", so an outage cannot be mistaken
 * for a missing answer.
 */
export async function askQuestion(
  principal: Principal,
  input: AskInput,
  deps: AskDeps = {},
): Promise<AgentResult> {
  const audit = async (record: Omit<AuditRecord, 'action' | 'resourceType'>): Promise<void> => {
    if (deps.audit === false) return;
    await recordAudit({
      ...deps.audit,
      ...record,
      action: AuditAction.AgentQuestion,
      resourceType: 'agent',
    });
  };

  const search: SearchFn =
    deps.search ??
    ((who, request) =>
      retrieveSections(who, request, {
        ...(deps.embedder ? { embedder: deps.embedder } : {}),
        ...(deps.audit === undefined ? {} : { audit: deps.audit }),
      }));

  const graph = buildAgentGraph({
    search,
    chat: deps.chat ?? getDefaultChatModel(),
    config: deps.config ?? loadAgentConfig(),
  });

  let state;
  try {
    state = await graph.invoke(
      { principal, question: input.question },
      { recursionLimit: RECURSION_LIMIT },
    );
  } catch (err) {
    if (err instanceof AppError) {
      await audit({ outcome: 'failure', metadata: { queryHash: fingerprint(input.question) } });
      throw err;
    }
    if (err instanceof ChatError) {
      logger.error({ err }, 'Language model unavailable');
      await audit({
        outcome: 'failure',
        metadata: { queryHash: fingerprint(input.question), cause: 'chat_unavailable' },
      });
      throw new ServiceUnavailableError(
        'The assistant is temporarily unavailable. Please try again.',
      );
    }
    throw err;
  }

  const response = state.response;
  if (!response) throw new Error('The agent finished without a response');

  const result: AgentResult = {
    ...response,
    reason: response.answered ? null : (state.refusalReason ?? 'no_relevant_content'),
    meta: {
      searches: state.searches,
      rewrites: state.rewrites,
      rewrittenQuery: state.rewrittenQuery,
      trace: state.trace,
    },
  };

  await audit({
    outcome: 'success',
    metadata: {
      queryHash: fingerprint(state.question),
      queryLength: state.question.length,
      answered: result.answered,
      reason: result.reason,
      searches: result.meta.searches,
      rewrites: result.meta.rewrites,
      cited: [...new Set(result.citations.map((citation) => citation.documentName))],
    },
  });
  return result;
}
