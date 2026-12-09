import {
  definePDFJSModule,
  extractTextItems,
  getDocumentProxy,
  getMeta,
  type StructuredTextItem,
} from 'unpdf';
import { UnprocessableEntityError } from '../../../shared/errors/AppError.js';
import { logger } from '../../../shared/logger.js';
import { collapseWhitespace, matchHeuristicHeading, matchNumberedHeading } from './headings.js';
import { MAX_HEADING_LEVEL, type ParsedDocument, type ParsedElement } from './types.js';

export const MAX_PDF_PAGES = 400;

// unpdf's bundled PDF.js needs the `Iterator` global (Node 22+). We support Node 20, so use
// the "legacy" build of pdfjs-dist, which also runs there. Must be called before first use.
definePDFJSModule(() => import('pdfjs-dist/legacy/build/pdf.mjs'));

/** Items closer than this fraction of the font size vertically are on the same line. */
const SAME_LINE_TOLERANCE = 0.5;
/** A line is a heading candidate when its font is this much larger than body text. */
const HEADING_SIZE_RATIO = 1.12;
/** A vertical gap larger than this many font heights starts a new paragraph. */
const PARAGRAPH_GAP_RATIO = 1.7;
const MAX_HEADING_WORDS = 14;
const MAX_HEADING_CHARS = 140;

interface Line {
  text: string;
  y: number;
  fontSize: number;
  page: number;
}

const PAGE_NUMBER_LINE = /^(?:page\s+)?\d{1,4}(?:\s*(?:of|\/)\s*\d{1,4})?$/i;

function isBold(fontFamily: string): boolean {
  return /bold|black|heavy/i.test(fontFamily);
}

/** Groups positioned text fragments into visual lines, top to bottom. */
function buildLines(items: StructuredTextItem[], page: number): Line[] {
  const visible = items.filter((item) => item.str.trim() !== '');
  visible.sort((a, b) => b.y - a.y || a.x - b.x);

  const rows: StructuredTextItem[][] = [];
  for (const item of visible) {
    const row = rows.at(-1);
    const reference = row?.[0];
    if (
      row &&
      reference &&
      Math.abs(reference.y - item.y) <= SAME_LINE_TOLERANCE * Math.max(item.fontSize, 1)
    ) {
      row.push(item);
    } else {
      rows.push([item]);
    }
  }

  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let text = '';
    let previous: StructuredTextItem | undefined;
    for (const item of row) {
      if (previous) {
        const gap = item.x - (previous.x + previous.width);
        const needsSpace =
          gap > item.fontSize * 0.15 && !text.endsWith(' ') && !item.str.startsWith(' ');
        if (needsSpace) text += ' ';
      }
      text += item.str;
      previous = item;
    }
    const fontSize = Math.max(...row.map((item) => item.fontSize));
    return { text: collapseWhitespace(text), y: row[0]?.y ?? 0, fontSize, page };
  });
}

/** Most common font size, weighted by amount of text: that is the body text size. */
function bodyFontSize(lines: Line[]): number {
  const weights = new Map<number, number>();
  for (const line of lines) {
    const size = Math.round(line.fontSize * 2) / 2;
    weights.set(size, (weights.get(size) ?? 0) + line.text.length);
  }
  let best = 12;
  let bestWeight = -1;
  for (const [size, weight] of weights) {
    if (weight > bestWeight) {
      best = size;
      bestWeight = weight;
    }
  }
  return best;
}

/** Drops page numbers and running headers/footers that repeat on most pages. */
function removeBoilerplate(lines: Line[], pageCount: number): Line[] {
  const normalise = (text: string) => text.toLowerCase().replace(/\d+/g, '#');
  const pagesByText = new Map<string, Set<number>>();
  for (const line of lines) {
    const key = normalise(line.text);
    const pages = pagesByText.get(key) ?? new Set<number>();
    pages.add(line.page);
    pagesByText.set(key, pages);
  }
  const repeatThreshold = Math.max(3, Math.ceil(pageCount * 0.6));

  return lines.filter((line) => {
    if (PAGE_NUMBER_LINE.test(line.text)) return false;
    return pageCount < 3 || (pagesByText.get(normalise(line.text))?.size ?? 0) < repeatThreshold;
  });
}

interface Classified {
  line: Line;
  headingLevel: number | null;
  /** Rank of the heading font (0 = largest), used when the heading has no numbering. */
  sizeRank: number | null;
}

function classifyLines(lines: Line[], body: number): Classified[] {
  const classified: Classified[] = lines.map((line) => {
    const words = line.text.split(/\s+/).length;
    const shortEnough = words <= MAX_HEADING_WORDS && line.text.length <= MAX_HEADING_CHARS;
    const larger = line.fontSize >= body * HEADING_SIZE_RATIO;
    const numbered = shortEnough ? matchNumberedHeading(line.text) : null;
    const heuristic = shortEnough ? matchHeuristicHeading(line.text) : null;

    if (numbered) return { line, headingLevel: numbered.level, sizeRank: null };
    if (shortEnough && larger && !/[.,;]$/.test(line.text)) {
      return { line, headingLevel: 1, sizeRank: 0 };
    }
    if (heuristic) return { line, headingLevel: heuristic.level, sizeRank: null };
    return { line, headingLevel: null, sizeRank: null };
  });

  // Un-numbered headings are levelled by font size: largest font = level 1, next = level 2...
  const sizes = [
    ...new Set(
      classified
        .filter((entry) => entry.sizeRank === 0)
        .map((entry) => Math.round(entry.line.fontSize * 2) / 2),
    ),
  ].sort((a, b) => b - a);
  for (const entry of classified) {
    if (entry.sizeRank === 0) {
      const rank = sizes.indexOf(Math.round(entry.line.fontSize * 2) / 2);
      entry.headingLevel = Math.min(rank + 1, MAX_HEADING_LEVEL);
    }
  }
  return classified;
}

function toElements(classified: Classified[], body: number): ParsedElement[] {
  const elements: ParsedElement[] = [];
  let paragraph: string[] = [];
  let paragraphPage = 1;
  let previous: Line | undefined;

  const flush = () => {
    const text = collapseWhitespace(paragraph.join(' '));
    if (text) elements.push({ kind: 'paragraph', text, page: paragraphPage });
    paragraph = [];
  };

  for (const { line, headingLevel } of classified) {
    if (headingLevel !== null) {
      flush();
      elements.push({ kind: 'heading', level: headingLevel, text: line.text, page: line.page });
      previous = undefined;
      continue;
    }

    const newParagraph =
      previous === undefined ||
      previous.page !== line.page ||
      previous.y - line.y > Math.max(line.fontSize, body) * PARAGRAPH_GAP_RATIO;
    if (newParagraph) {
      flush();
      paragraphPage = line.page;
    }
    // Bulleted lines always start a new paragraph so list items stay readable.
    if (/^(?:[-*\u2022\u25CF]|\d+[.)])\s/.test(line.text) && paragraph.length > 0) {
      flush();
      paragraphPage = line.page;
    }
    paragraph.push(line.text);
    previous = line;
  }
  flush();
  return elements;
}

/** Bold-only short lines are treated as headings when the PDF uses one font size. */
function promoteBoldLines(items: StructuredTextItem[][], lines: Line[], body: number): Line[] {
  // A line is "all bold" when the bold fragments alone rebuild the complete line text.
  const boldLines = new Set<string>();
  items.forEach((pageItems, pageIndex) => {
    for (const row of buildLines(
      pageItems.filter((item) => isBold(item.fontFamily)),
      pageIndex + 1,
    )) {
      boldLines.add(`${row.page}:${Math.round(row.y)}:${row.text}`);
    }
  });
  return lines.map((line) =>
    boldLines.has(`${line.page}:${Math.round(line.y)}:${line.text}`) &&
    line.fontSize < body * HEADING_SIZE_RATIO
      ? { ...line, fontSize: body * HEADING_SIZE_RATIO }
      : line,
  );
}

export async function parsePdf(buffer: Buffer): Promise<ParsedDocument> {
  let pageCount: number;
  let items: StructuredTextItem[][];
  let title: string | undefined;

  try {
    // pdf.js takes ownership of the array, so hand it a copy.
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    pageCount = pdf.numPages;
    if (pageCount > MAX_PDF_PAGES) {
      throw new UnprocessableEntityError(
        `PDF has ${pageCount} pages; the limit is ${MAX_PDF_PAGES}`,
        'DOCUMENT_TOO_LONG',
      );
    }
    ({ items } = await extractTextItems(pdf));
    const meta = await getMeta(pdf).catch(() => null);
    const rawTitle = meta?.info?.Title;
    title = typeof rawTitle === 'string' ? collapseWhitespace(rawTitle) : undefined;
  } catch (err) {
    if (err instanceof UnprocessableEntityError) throw err;
    const name = err instanceof Error ? err.name : '';
    logger.warn({ err }, 'PDF parsing failed');
    if (name === 'PasswordException') {
      throw new UnprocessableEntityError(
        'Password-protected PDFs are not supported',
        'ENCRYPTED_DOCUMENT',
      );
    }
    throw new UnprocessableEntityError('The PDF could not be read; it may be corrupt');
  }

  let lines = items.flatMap((pageItems, index) => buildLines(pageItems, index + 1));
  lines = removeBoilerplate(lines, pageCount);
  const body = bodyFontSize(lines);
  lines = promoteBoldLines(items, lines, body);
  const elements = toElements(classifyLines(lines, body), body);

  return {
    format: 'pdf',
    elements,
    pageCount,
    embeddedMetadata: title && title.toLowerCase() !== 'untitled' ? { title } : {},
  };
}
