import { randomUUID } from 'node:crypto';
import { UnprocessableEntityError } from '../../shared/errors/AppError.js';
import type { ParsedDocument } from './parsers/types.js';

export const CHUNK_MAX_CHARS = 1200;
export const CHUNK_OVERLAP_CHARS = 200;
export const MAX_CHUNKS_PER_DOCUMENT = 2000;
/** Name of the implicit section that holds text appearing before the first heading. */
export const PREAMBLE_HEADING = 'Overview';

export interface SectionDraft {
  id: string;
  parentId: string | null;
  ordinal: number;
  level: number;
  heading: string;
  /** Ancestors joined with " > ", e.g. "Travel Policy > Flights". Used in citations. */
  sectionPath: string;
  pageStart: number | null;
  pageEnd: number | null;
}

export interface ChunkDraft {
  sectionId: string;
  ordinal: number;
  content: string;
  /** Approximation (characters / 4); only used for budgeting. */
  tokenCount: number;
  pageStart: number | null;
}

export interface SplitResult {
  sections: SectionDraft[];
  chunks: ChunkDraft[];
}

interface SplitOptions {
  maxChars?: number;
  overlapChars?: number;
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

/** Breaks a long paragraph into pieces of at most `max` characters at sentence/word edges. */
function splitLongText(text: string, max: number): string[] {
  if (text.length <= max) return [text];

  const pieces: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = Math.max(
      window.lastIndexOf('. '),
      window.lastIndexOf('? '),
      window.lastIndexOf('! '),
      window.lastIndexOf('\n'),
    );
    if (cut < max * 0.5) cut = window.lastIndexOf(' ');
    if (cut < max * 0.3) cut = max - 1; // no good boundary: hard cut
    pieces.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) pieces.push(rest);
  return pieces.filter(Boolean);
}

/** Last `overlap` characters of a chunk, starting at a word boundary. */
function overlapTail(text: string, overlap: number): string {
  if (overlap <= 0 || text.length <= overlap) return '';
  const tail = text.slice(-overlap);
  const firstSpace = tail.indexOf(' ');
  return firstSpace === -1 ? '' : tail.slice(firstSpace + 1).trim();
}

interface Piece {
  text: string;
  page: number | null;
}

/**
 * Packs paragraphs into chunks of at most `maxChars` characters. Consecutive chunks of the
 * same section share a short overlap so a sentence cut at a boundary stays retrievable.
 */
function packSection(pieces: Piece[], maxChars: number, overlapChars: number) {
  const chunks: { content: string; page: number | null }[] = [];
  let current = '';
  let currentPage: number | null = null;

  const commit = () => {
    const content = current.trim();
    if (content) chunks.push({ content, page: currentPage });
  };

  // Oversized paragraphs are cut a little shorter so each piece still has room for the overlap.
  const pieceLimit = Math.max(maxChars - overlapChars - 2, Math.floor(maxChars / 2));

  for (const piece of pieces) {
    const parts =
      piece.text.length <= maxChars ? [piece.text] : splitLongText(piece.text, pieceLimit);
    for (const part of parts) {
      if (current === '') {
        current = part;
        currentPage = piece.page;
      } else if (current.length + 2 + part.length <= maxChars) {
        current += `\n\n${part}`;
      } else {
        commit();
        const tail = overlapTail(current, overlapChars);
        // The overlap counts toward the maximum: drop it if it would not fit.
        current = tail && tail.length + 2 + part.length <= maxChars ? `${tail}\n\n${part}` : part;
        currentPage = piece.page;
      }
    }
  }
  commit();
  return chunks;
}

/**
 * Splits a parsed document into a section tree (by headings) and retrieval chunks.
 *
 * - A section's path is its ancestors' headings joined by " > ".
 * - Text before the first heading goes into an "Overview" section.
 * - Chunks never cross a section boundary, so every chunk has exactly one citable section.
 * - Headings with no body text still become sections (they are part of the structure).
 */
export function splitDocument(parsed: ParsedDocument, options: SplitOptions = {}): SplitResult {
  const maxChars = options.maxChars ?? CHUNK_MAX_CHARS;
  const overlapChars = Math.min(
    options.overlapChars ?? CHUNK_OVERLAP_CHARS,
    Math.floor(maxChars / 2),
  );

  const sections: SectionDraft[] = [];
  const bodies = new Map<string, Piece[]>();
  const stack: SectionDraft[] = [];

  // A lone leading level-1 heading is the document title. The document name is cited
  // separately, so the title is not repeated at the start of every section path.
  const topLevelCount = parsed.elements.filter((e) => e.kind === 'heading' && e.level === 1).length;
  const first = parsed.elements[0];
  const hasTitleHeading =
    topLevelCount === 1 &&
    first?.kind === 'heading' &&
    first.level === 1 &&
    parsed.elements.length > 1;
  let titleSectionId: string | null = null;

  const open = (level: number, heading: string, page: number | null): SectionDraft => {
    while (stack.length > 0 && (stack.at(-1)?.level ?? 0) >= level) stack.pop();
    const parent = stack.at(-1) ?? null;
    const pathPrefix = parent && parent.id !== titleSectionId ? `${parent.sectionPath} > ` : '';
    const section: SectionDraft = {
      id: randomUUID(),
      parentId: parent?.id ?? null,
      ordinal: sections.length,
      level,
      heading,
      sectionPath: `${pathPrefix}${heading}`,
      pageStart: page,
      pageEnd: page,
    };
    sections.push(section);
    bodies.set(section.id, []);
    stack.push(section);
    if (hasTitleHeading && sections.length === 1) titleSectionId = section.id;
    return section;
  };

  let current: SectionDraft | null = null;
  for (const element of parsed.elements) {
    if (element.kind === 'heading') {
      current = open(element.level, element.text, element.page);
    } else {
      current ??= open(1, PREAMBLE_HEADING, element.page);
      bodies.get(current.id)?.push({ text: element.text, page: element.page });
      if (element.page !== null) {
        current.pageStart ??= element.page;
        current.pageEnd = Math.max(current.pageEnd ?? element.page, element.page);
      }
    }
  }

  const chunks: ChunkDraft[] = [];
  for (const section of sections) {
    for (const { content, page } of packSection(
      bodies.get(section.id) ?? [],
      maxChars,
      overlapChars,
    )) {
      chunks.push({
        sectionId: section.id,
        ordinal: chunks.length,
        content,
        tokenCount: estimateTokens(content),
        pageStart: page ?? section.pageStart,
      });
    }
  }

  if (chunks.length === 0) {
    throw new UnprocessableEntityError(
      'The document has headings but no body text',
      'NO_EXTRACTABLE_TEXT',
    );
  }
  if (chunks.length > MAX_CHUNKS_PER_DOCUMENT) {
    throw new UnprocessableEntityError(
      `The document is too large to index (more than ${MAX_CHUNKS_PER_DOCUMENT} chunks)`,
      'DOCUMENT_TOO_LONG',
    );
  }
  return { sections, chunks };
}
