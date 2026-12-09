/** The only text returned when the documents do not contain a supported answer. */
export const NO_ANSWER = "I don't know";

/** A query is rewritten at most once per question. This is a hard limit, not a setting. */
export const MAX_REWRITES = 1;

/** Why the agent refused. Recorded in the audit log; not shown to API callers. */
export type RefusalReason =
  /** The text is not a searchable question (empty, a greeting, ...). */
  | 'not_a_question'
  /** Nothing the caller may read was relevant, even after one rewrite. */
  | 'no_relevant_content'
  /** The model said the retrieved sections do not answer the question. */
  | 'not_answerable'
  /** The model's reply could not be read as the required structure. */
  | 'invalid_model_output'
  /** The answer's citations or facts were not supported by the retrieved sections. */
  | 'invalid_citations';

/** What the model returns for an answer. Untrusted until validated. */
export interface AnswerDraft {
  answerable: boolean;
  answer: string;
  citations: { source: number; quote: string }[];
}

/** A citation the server built from a retrieved section after it passed validation. */
export interface AgentCitation {
  /** The marker used in the answer text, e.g. 1 for "[1]". */
  source: number;
  /** With sectionId, fetches the cited section: GET /documents/:documentId/sections/:sectionId. */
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

export interface AgentResponse {
  /** Either a supported answer or exactly "I don't know". */
  answer: string;
  answered: boolean;
  /** Always non-empty when `answered` is true, always empty otherwise. */
  citations: AgentCitation[];
}

export interface AgentResult extends AgentResponse {
  reason: RefusalReason | null;
  meta: {
    searches: number;
    rewrites: number;
    rewrittenQuery: string | null;
    /** Names of the graph nodes that ran, in order. */
    trace: string[];
  };
}
