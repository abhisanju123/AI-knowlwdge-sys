import { ChatError, type ChatMessage, type ChatModel } from '../../src/ai/llm/chatModel.js';
import type { RetrievedSection } from '../../src/modules/retrieval/retrieval.types.js';
import type { RetrievalResponse } from '../../src/modules/retrieval/retrieval.types.js';

export type ChatKind = 'rewrite' | 'answer';

export interface ScriptedChat extends ChatModel {
  /** Every call, in order. */
  readonly calls: { kind: ChatKind; messages: ChatMessage[] }[];
  count(kind: ChatKind): number;
  /** All text the model was ever shown. */
  seenText(): string;
}

/** The answer prompt's user message starts with "Context:" (a repair turn keeps that message). */
export const kindOf = (messages: ChatMessage[]): ChatKind =>
  messages.some((message) => message.content.startsWith('Context:')) ? 'answer' : 'rewrite';

type Reply = string | object | ((messages: ChatMessage[]) => string | object);

/** A language model whose replies are scripted per call kind. Objects are sent as JSON. */
export function createScriptedChat(script: { rewrite?: Reply; answer?: Reply }): ScriptedChat {
  const calls: ScriptedChat['calls'] = [];
  return {
    model: 'scripted',
    calls,
    count: (kind) => calls.filter((call) => call.kind === kind).length,
    seenText: () => calls.flatMap((call) => call.messages.map((m) => m.content)).join('\n'),
    complete(messages) {
      const kind = kindOf(messages);
      calls.push({ kind, messages });
      const reply = script[kind];
      if (reply === undefined) return Promise.reject(new Error(`unexpected ${kind} call`));
      const value = typeof reply === 'function' ? reply(messages) : reply;
      return Promise.resolve(typeof value === 'string' ? value : JSON.stringify(value));
    },
  };
}

/**
 * Behaves like a careful model: answers with the first sentence of source [1] and quotes it
 * word for word. If there is no source, it says the question is not answerable.
 */
export function extractiveAnswer(messages: ChatMessage[]): object {
  const prompt = messages.at(-1)!.content;
  const first = /\[1\] Document: .*?\n([\s\S]*?)(?:\n\n\[2\]|\n\nQuestion:)/.exec(prompt)?.[1];
  const sentence = first?.split(/(?<=\.)\s/)[0]?.trim();
  if (!sentence) return { answerable: false, answer: '', citations: [] };
  return {
    answerable: true,
    answer: `${sentence} [1]`,
    citations: [{ source: 1, quote: sentence }],
  };
}

export const createExtractiveChat = (
  rewrite: Reply = (m) => ({ query: `${m.at(-1)!.content} policy` }),
) => createScriptedChat({ answer: extractiveAnswer, rewrite });

/** A model that is down. */
export function createFailingChat(): ScriptedChat {
  const calls: ScriptedChat['calls'] = [];
  return {
    model: 'failing',
    calls,
    count: (kind) => calls.filter((call) => call.kind === kind).length,
    seenText: () => '',
    complete(messages) {
      calls.push({ kind: kindOf(messages), messages });
      return Promise.reject(new ChatError('simulated chat outage'));
    },
  };
}

export function sectionFixture(overrides: {
  slug?: string;
  name?: string;
  path?: string;
  content?: string;
  score?: number;
  version?: number;
  chunkId?: string;
}): RetrievedSection {
  const path = overrides.path ?? 'Leave Policy > Annual Leave';
  return {
    chunkId: overrides.chunkId ?? `chunk-${path}`,
    content:
      overrides.content ?? 'Full-time employees receive 25 days of paid annual leave per year.',
    score: overrides.score ?? 0.8,
    scores: { vector: 0.5, keyword: 0.5, heading: 0.5 },
    citation: {
      documentId: 'doc-1',
      documentSlug: overrides.slug ?? 'hr-employee-handbook',
      documentName: overrides.name ?? 'Employee Handbook',
      category: 'handbook',
      version: overrides.version ?? 1,
      effectiveDate: '2026-01-01',
      sectionId: `section-${path}`,
      sectionTitle: path.split(' > ').at(-1)!,
      sectionPath: path,
      pageStart: null,
      pageEnd: null,
    },
  };
}

export interface FakeSearch {
  (principal: unknown, input: { query: string; limit: number }): Promise<RetrievalResponse>;
  readonly calls: { principal: unknown; query: string; limit: number }[];
}

/** Returns the scripted result lists one per call (the last list repeats). */
export function createFakeSearch(...responses: RetrievedSection[][]): FakeSearch {
  const calls: FakeSearch['calls'] = [];
  const search = ((principal, input) => {
    calls.push({ principal, ...input });
    const results = responses[Math.min(calls.length - 1, responses.length - 1)] ?? [];
    return Promise.resolve({
      query: input.query,
      results,
      meta: { mode: 'hybrid', minScore: 0.5, limit: input.limit, returned: results.length },
    } satisfies RetrievalResponse);
  }) as FakeSearch;
  Object.defineProperty(search, 'calls', { value: calls });
  return search;
}
