export type DocumentFormat = 'pdf' | 'docx' | 'txt' | 'md';

/**
 * Format-independent representation of a parsed document: an ordered list of headings and
 * paragraphs. Every parser (PDF, DOCX, TXT, Markdown) produces this, so splitting,
 * metadata extraction and storage never need to know the original format.
 */
export type ParsedElement =
  | { kind: 'heading'; level: number; text: string; page: number | null }
  | { kind: 'paragraph'; text: string; page: number | null };

export interface ParsedDocument {
  format: DocumentFormat;
  elements: ParsedElement[];
  /** Number of pages (PDF only). */
  pageCount: number | null;
  /** Values found inside the file itself (front matter, PDF info). Used as defaults. */
  embeddedMetadata: { title?: string; effectiveDate?: string };
}

export const MAX_HEADING_LEVEL = 6;
