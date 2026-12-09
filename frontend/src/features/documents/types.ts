export const DOCUMENT_CATEGORIES = ['policy', 'handbook', 'runbook', 'finance', 'other'] as const;
export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];
export type Visibility = 'company' | 'restricted';

/** File types the backend accepts (it re-checks size, extension and content). */
export const ACCEPTED_EXTENSIONS = ['.pdf', '.docx', '.txt', '.md'] as const;

export interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

/** One entry of GET /documents. */
export interface DocumentSummary {
  id: string;
  slug: string;
  title: string;
  category: string;
  visibility: Visibility;
  /** pending | ready | failed ... (only "ready" documents are searchable). */
  status: string;
  currentVersion: number | null;
  effectiveDate: string | null;
  uploadedAt: string | null;
  /** Slug of the team that manages the document. */
  ownerTeam: string | null;
  updatedAt: string;
}

export interface DocumentList {
  documents: DocumentSummary[];
  pagination: Pagination;
}

/** GET /admin/documents/:id: also says which teams may read the document. */
export interface ManagedDocument extends DocumentSummary {
  accessTeams: string[];
}

export interface SectionOutline {
  id: string;
  ordinal: number;
  level: number;
  heading: string;
  sectionPath: string;
  pageStart: number | null;
  pageEnd: number | null;
}

export interface SectionDetail extends SectionOutline {
  documentId: string;
  documentName: string;
  version: number;
  passages: { ordinal: number; content: string; pageStart: number | null }[];
}

export interface VersionHistoryEntry {
  versionNumber: number;
  isCurrent: boolean;
  status: string;
  sourceFilename: string;
  mimeType: string | null;
  fileSizeBytes: number;
  effectiveDate: string | null;
  changeNote: string | null;
  pageCount: number | null;
  sectionCount: number | null;
  chunkCount: number | null;
  uploadedAt: string;
}

/** Result of an upload (new document or new version). */
export interface IngestionResult {
  document: { id: string; slug: string; title: string };
  version: { id: string; versionNumber: number };
  stats: { pages: number | null; sections: number; chunks: number };
}

export interface UploadFields {
  file: File;
  title?: string;
  category?: DocumentCategory;
  visibility?: Visibility;
  sharedWith?: string[];
  effectiveDate?: string;
  changeNote?: string;
}

export interface DocumentChanges {
  title?: string;
  category?: DocumentCategory;
  visibility?: Visibility;
  sharedWith?: string[];
}
