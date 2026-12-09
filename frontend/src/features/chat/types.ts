/** One citation of an answer: names the document and the section the answer comes from. */
export interface Citation {
  /** The marker used in the answer text, e.g. 1 for "[1]". */
  source: number;
  documentId: string;
  documentSlug: string;
  documentName: string;
  sectionId: string | null;
  sectionTitle: string;
  sectionPath: string;
  version: number;
  effectiveDate: string | null;
  pageStart: number | null;
  pageEnd: number | null;
  /** A word-for-word excerpt of the section that supports the answer. */
  quote: string;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  /** Assistant messages only: false for "I don't know". */
  answered: boolean | null;
  citations: Citation[];
  /** The answer is hidden because the team can no longer read one of its sources. */
  withheld: boolean;
  createdAt: string;
}

export interface ConversationDetail {
  conversation: Conversation;
  messages: ChatMessage[];
}

export interface SendMessageResult {
  conversation: Conversation;
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
}
