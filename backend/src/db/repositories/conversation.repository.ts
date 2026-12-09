import { getPool } from '../pool.js';
import { accessibleDocumentPredicate } from './documentAccess.js';

/** The title every conversation starts with (also the column default in migration 0008). */
export const DEFAULT_CONVERSATION_TITLE = 'New conversation';
export const MAX_TITLE_LENGTH = 80;
export const MAX_CONVERSATIONS_LISTED = 100;
export const MAX_MESSAGES_PER_CONVERSATION = 200;

export type ConversationRow = {
  id: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
};

export type MessageRow = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  answered: boolean | null;
  /** Stored as JSON; validated when it is read (see conversations.service). */
  citations: unknown;
  createdAt: Date;
};

export interface NewMessage {
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  answered?: boolean;
  citations?: unknown[];
}

const CONVERSATION_COLUMNS = `c.id, c.title, c.created_at AS "createdAt", c.updated_at AS "updatedAt"`;

/** Every query below filters on BOTH the user and the team of the calling key. */
export async function insertConversation(userId: string, teamId: string): Promise<ConversationRow> {
  const { rows } = await getPool().query<ConversationRow>(
    `INSERT INTO conversations (user_id, team_id) VALUES ($1, $2)
     RETURNING id, title, created_at AS "createdAt", updated_at AS "updatedAt"`,
    [userId, teamId],
  );
  const row = rows[0];
  if (!row) throw new Error('Conversation insert returned no row');
  return row;
}

export async function listConversations(
  userId: string,
  teamId: string,
): Promise<ConversationRow[]> {
  const { rows } = await getPool().query<ConversationRow>(
    `SELECT ${CONVERSATION_COLUMNS}
       FROM conversations c
      WHERE c.user_id = $1 AND c.team_id = $2
      ORDER BY c.updated_at DESC, c.id
      LIMIT $3`,
    [userId, teamId, MAX_CONVERSATIONS_LISTED],
  );
  return rows;
}

/** Null when the conversation does not exist OR belongs to someone else (indistinguishable). */
export async function findConversation(
  userId: string,
  teamId: string,
  conversationId: string,
): Promise<ConversationRow | null> {
  const { rows } = await getPool().query<ConversationRow>(
    `SELECT ${CONVERSATION_COLUMNS}
       FROM conversations c
      WHERE c.id = $3 AND c.user_id = $1 AND c.team_id = $2`,
    [userId, teamId, conversationId],
  );
  return rows[0] ?? null;
}

export async function deleteConversation(
  userId: string,
  teamId: string,
  conversationId: string,
): Promise<boolean> {
  const { rowCount } = await getPool().query(
    'DELETE FROM conversations WHERE id = $3 AND user_id = $1 AND team_id = $2',
    [userId, teamId, conversationId],
  );
  return (rowCount ?? 0) > 0;
}

export async function listMessages(conversationId: string): Promise<MessageRow[]> {
  const { rows } = await getPool().query<MessageRow>(
    `SELECT id, role, content, answered, citations, created_at AS "createdAt"
       FROM conversation_messages
      WHERE conversation_id = $1
      ORDER BY seq`,
    [conversationId],
  );
  return rows;
}

export async function countMessages(conversationId: string): Promise<number> {
  const { rows } = await getPool().query<{ total: string }>(
    'SELECT count(*) AS "total" FROM conversation_messages WHERE conversation_id = $1',
    [conversationId],
  );
  return Number(rows[0]?.total ?? 0);
}

export async function insertMessage(message: NewMessage): Promise<MessageRow> {
  const { rows } = await getPool().query<MessageRow>(
    `INSERT INTO conversation_messages (conversation_id, role, content, answered, citations)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, role, content, answered, citations, created_at AS "createdAt"`,
    [
      message.conversationId,
      message.role,
      message.content,
      message.answered ?? null,
      JSON.stringify(message.citations ?? []),
    ],
  );
  const row = rows[0];
  if (!row) throw new Error('Message insert returned no row');
  return row;
}

/** Names a conversation after its first question and moves it to the top of the list. */
export async function touchConversation(
  conversationId: string,
  titleIfUnnamed: string,
): Promise<ConversationRow> {
  const { rows } = await getPool().query<ConversationRow>(
    `UPDATE conversations
        SET title = CASE WHEN title = $2 THEN $3 ELSE title END,
            updated_at = now()
      WHERE id = $1
      RETURNING id, title, created_at AS "createdAt", updated_at AS "updatedAt"`,
    [conversationId, DEFAULT_CONVERSATION_TITLE, titleIfUnnamed],
  );
  const row = rows[0];
  if (!row) throw new Error('Conversation disappeared while saving a message');
  return row;
}

/**
 * Which of the given documents the team may read today (company-wide or shared with it).
 * Used to withhold stored answers whose sources the team has since lost access to.
 */
export async function findAccessibleDocumentIds(
  teamId: string,
  documentIds: string[],
): Promise<Set<string>> {
  if (documentIds.length === 0) return new Set();
  const { rows } = await getPool().query<{ id: string }>(
    `SELECT d.id FROM documents d
      WHERE d.id = ANY($2::uuid[]) AND ${accessibleDocumentPredicate('$1')}`,
    [teamId, documentIds],
  );
  return new Set(rows.map((row) => row.id));
}
