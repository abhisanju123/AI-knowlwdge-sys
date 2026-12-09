import {
  countMessages,
  deleteConversation as deleteConversationRow,
  findAccessibleDocumentIds,
  findConversation,
  insertConversation,
  insertMessage,
  listConversations as listConversationRows,
  listMessages,
  MAX_MESSAGES_PER_CONVERSATION,
  MAX_TITLE_LENGTH,
  touchConversation,
  type ConversationRow,
  type MessageRow,
} from '../../db/repositories/conversation.repository.js';
import { ConflictError, NotFoundError } from '../../shared/errors/AppError.js';
import { askQuestion, type AskDeps } from '../agent/agent.service.js';
import { citationSchema } from '../agent/agent.schema.js';
import type { AgentCitation } from '../agent/agent.types.js';
import type { AuditContext } from '../audit/audit.service.js';
import type { Principal } from '../auth/auth.types.js';

/** Shown instead of a stored answer whose sources the team can no longer read. */
export const WITHHELD_ANSWER =
  'This answer is no longer available because your team can no longer access one of its sources.';

export interface ConversationView {
  id: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface MessageView {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  answered: boolean | null;
  citations: AgentCitation[];
  withheld: boolean;
  createdAt: Date;
}

const toConversationView = (row: ConversationRow): ConversationView => ({ ...row });

/** One line, trimmed, at most MAX_TITLE_LENGTH characters. */
function titleFrom(question: string): string {
  const oneLine = question.replace(/\s+/g, ' ').trim();
  return oneLine.length <= MAX_TITLE_LENGTH
    ? oneLine
    : `${oneLine.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`;
}

function citationsOf(row: MessageRow): AgentCitation[] {
  const parsed = citationSchema.array().safeParse(row.citations);
  return parsed.success ? parsed.data : [];
}

/**
 * Turns stored rows into what the caller may see now. Access is re-checked at read time: when
 * any document an answer cites is no longer readable by the team (deleted, or no longer shared),
 * the answer and its citations are withheld, so history cannot outlive a permission change.
 */
async function toMessageViews(principal: Principal, rows: MessageRow[]): Promise<MessageView[]> {
  const cited = rows.map(citationsOf);
  const documentIds = [...new Set(cited.flat().map((citation) => citation.documentId))];
  const accessible = await findAccessibleDocumentIds(principal.teamId, documentIds);

  return rows.map((row, index) => {
    const citations = cited[index] ?? [];
    const withheld =
      row.role === 'assistant' &&
      citations.some((citation) => !accessible.has(citation.documentId));
    return {
      id: row.id,
      role: row.role,
      content: withheld ? WITHHELD_ANSWER : row.content,
      answered: row.answered,
      citations: withheld ? [] : citations,
      withheld,
      createdAt: row.createdAt,
    };
  });
}

/** The caller's own conversation. Someone else's conversation looks exactly like a missing one. */
async function requireConversation(principal: Principal, id: string): Promise<ConversationRow> {
  const conversation = await findConversation(principal.userId, principal.teamId, id);
  if (!conversation) throw new NotFoundError('Conversation not found');
  return conversation;
}

export async function createConversation(principal: Principal): Promise<ConversationView> {
  return toConversationView(await insertConversation(principal.userId, principal.teamId));
}

export async function listConversations(principal: Principal): Promise<ConversationView[]> {
  const rows = await listConversationRows(principal.userId, principal.teamId);
  return rows.map(toConversationView);
}

export async function getConversation(
  principal: Principal,
  id: string,
): Promise<{ conversation: ConversationView; messages: MessageView[] }> {
  const conversation = await requireConversation(principal, id);
  const messages = await toMessageViews(principal, await listMessages(conversation.id));
  return { conversation: toConversationView(conversation), messages };
}

export async function deleteConversation(principal: Principal, id: string): Promise<void> {
  const deleted = await deleteConversationRow(principal.userId, principal.teamId, id);
  if (!deleted) throw new NotFoundError('Conversation not found');
}

/**
 * Asks the agent a question inside a conversation and stores both messages.
 *
 * The agent is the same one behind `POST /ask` (same authorization, validation and auditing).
 * Each question is answered on its own: earlier messages are not given to the model, so a
 * stored answer can never steer a later one. Nothing is stored when the agent fails (503), so
 * an outage leaves no half-finished exchange behind.
 */
export async function sendMessage(
  principal: Principal,
  id: string,
  question: string,
  audit: AuditContext,
  deps: AskDeps = {},
): Promise<{
  conversation: ConversationView;
  userMessage: MessageView;
  assistantMessage: MessageView;
}> {
  const conversation = await requireConversation(principal, id);
  if ((await countMessages(conversation.id)) >= MAX_MESSAGES_PER_CONVERSATION) {
    throw new ConflictError(
      'CONVERSATION_FULL',
      'This conversation is full. Start a new conversation to keep asking.',
    );
  }

  const result = await askQuestion(principal, { question }, { ...deps, audit });

  const userRow = await insertMessage({
    conversationId: conversation.id,
    role: 'user',
    content: question,
  });
  const assistantRow = await insertMessage({
    conversationId: conversation.id,
    role: 'assistant',
    content: result.answer,
    answered: result.answered,
    citations: result.citations,
  });
  const updated = await touchConversation(conversation.id, titleFrom(question));

  const [userMessage, assistantMessage] = await toMessageViews(principal, [userRow, assistantRow]);
  if (!userMessage || !assistantMessage) throw new Error('Message views were not produced');
  return { conversation: toConversationView(updated), userMessage, assistantMessage };
}
