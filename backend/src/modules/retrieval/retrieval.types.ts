/**
 * A chunk loaded from the database for scoring. It is ONLY ever produced by queries that have
 * already applied the caller's team authorization, so every candidate is readable by the caller.
 */
export interface RetrievalCandidate {
  chunkId: string;
  content: string;
  chunkOrdinal: number;
  pageStart: number | null;
  documentId: string;
  documentSlug: string;
  documentTitle: string;
  category: string;
  /** Version number of the document the text belongs to (always the current version). */
  version: number;
  effectiveDate: string | null;
  /** Null for text that belongs to no section (it is then cited by the document title). */
  sectionId: string | null;
  sectionTitle: string;
  sectionPath: string;
  sectionPageEnd: number | null;
  /** Cosine similarity between the question and the chunk (0 when unknown). */
  cosine: number;
  /** Normalised PostgreSQL ts_rank_cd of the chunk text + heading (0..1). */
  keywordScore: number;
  /** Fraction (0..1) of the question's content words present in the chunk text or heading. */
  termCoverage: number;
  /** Fraction (0..1) of the question's content words present in the title or section path. */
  headingCoverage: number;
}

export interface RankedCandidate extends RetrievalCandidate {
  /** Final relevance score (0..1). */
  score: number;
  signals: { semantic: number; lexical: number; heading: number; fusion: number };
  /** 1-based position in the vector result list (null if the vector search did not return it). */
  vectorPosition: number | null;
  /** 1-based position in the keyword result list (null if the keyword search did not return it). */
  keywordPosition: number | null;
}

/** What the API returns for one retrieved section. */
export interface RetrievedSection {
  chunkId: string;
  content: string;
  score: number;
  scores: { vector: number; keyword: number; heading: number };
  /** Everything needed to cite the passage. */
  citation: {
    documentId: string;
    documentSlug: string;
    documentName: string;
    category: string;
    version: number;
    effectiveDate: string | null;
    /** With documentId, identifies the section for GET /documents/:id/sections/:sectionId. */
    sectionId: string | null;
    sectionTitle: string;
    sectionPath: string;
    pageStart: number | null;
    pageEnd: number | null;
  };
}

export interface RetrievalResponse {
  query: string;
  results: RetrievedSection[];
  meta: { mode: 'hybrid'; minScore: number; limit: number; returned: number };
}
