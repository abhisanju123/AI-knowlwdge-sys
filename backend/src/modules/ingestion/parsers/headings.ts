import { MAX_HEADING_LEVEL, type ParsedElement } from './types.js';

export interface HeadingMatch {
  level: number;
  text: string;
}

const NUMBERED_HEADING =
  /^(?:(?:section|chapter|article|part)\s+)?(\d{1,2}(?:\.\d{1,2}){0,4})[.):]?\s+(\S.*)$/i;
const ALL_CAPS_HEADING = /^[A-Z][A-Z0-9 &/,'()-]{2,79}$/;
const LIST_ITEM = /^\s*(?:[-*\u2022]|\d+[.)])\s+\S/;

const MAX_HEADING_WORDS = 12;
const MAX_HEADING_CHARS = 120;

export function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** Sentences and list items end with punctuation; headings normally do not. */
function endsLikeSentence(text: string): boolean {
  return /[.,;!?]$/.test(text);
}

/**
 * "4.2 Travel expenses", "Section 3: Leave", "2) Scope" -> heading whose level is the depth
 * of the number (1 -> level 1, 4.2 -> level 2).
 */
export function matchNumberedHeading(line: string): HeadingMatch | null {
  const trimmed = collapseWhitespace(line);
  const match = NUMBERED_HEADING.exec(trimmed);
  if (!match) return null;

  const [, numbering, rest] = match;
  const title = (rest ?? '').trim();
  if (
    !numbering ||
    title.length < 2 ||
    title.length > MAX_HEADING_CHARS ||
    wordCount(title) > MAX_HEADING_WORDS ||
    endsLikeSentence(title) ||
    !/^[A-Z0-9]/.test(title)
  ) {
    return null;
  }

  const level = Math.min(numbering.split('.').length, MAX_HEADING_LEVEL);
  return { level, text: trimmed };
}

/** "PURPOSE AND SCOPE" style headings. */
export function matchAllCapsHeading(line: string): HeadingMatch | null {
  const trimmed = collapseWhitespace(line);
  if (!ALL_CAPS_HEADING.test(trimmed)) return null;
  if (!/[A-Z].*[A-Z]/.test(trimmed)) return null; // at least two letters
  if (wordCount(trimmed) > MAX_HEADING_WORDS || endsLikeSentence(trimmed)) return null;
  return { level: 1, text: trimmed };
}

/** Heading heuristics for formats with no structure (plain text, text extracted from PDFs). */
export function matchHeuristicHeading(line: string): HeadingMatch | null {
  return matchNumberedHeading(line) ?? matchAllCapsHeading(line);
}

export function isListItem(line: string): boolean {
  return LIST_ITEM.test(line);
}

/**
 * Re-labels single-line paragraphs that look like headings. Used for DOCX and PDF files that
 * carry no real heading structure. Never touches elements that are already headings.
 */
export function promoteHeuristicHeadings(elements: ParsedElement[]): ParsedElement[] {
  return elements.map((element) => {
    if (element.kind !== 'paragraph' || element.text.includes('\n')) return element;
    const match = matchHeuristicHeading(element.text);
    return match
      ? { kind: 'heading', level: match.level, text: match.text, page: element.page }
      : element;
  });
}

/** Removes light Markdown/inline markup from heading text. */
export function cleanInlineMarkup(text: string): string {
  return collapseWhitespace(
    text
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1') // links and images -> label
      .replace(/[*_`~]/g, ''),
  );
}
