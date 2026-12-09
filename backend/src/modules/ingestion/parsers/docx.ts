import mammoth from 'mammoth';
import { UnprocessableEntityError } from '../../../shared/errors/AppError.js';
import { collapseWhitespace, promoteHeuristicHeadings } from './headings.js';
import type { ParsedDocument, ParsedElement } from './types.js';

const BLOCK = /<(h[1-6]|p|li|tr)\b[^>]*>([\s\S]*?)<\/\1>/gi;

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[entity.toLowerCase()] ?? whole;
  });
}

function stripTags(html: string): string {
  return collapseWhitespace(
    decodeEntities(html.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, ' ')),
  );
}

/** Converts the (simple, mammoth-generated) HTML into headings and paragraphs. */
export function htmlToElements(html: string): ParsedElement[] {
  const elements: ParsedElement[] = [];

  for (const match of html.matchAll(BLOCK)) {
    const tag = (match[1] ?? '').toLowerCase();
    const inner = match[2] ?? '';

    if (tag.startsWith('h')) {
      const text = stripTags(inner);
      if (text) elements.push({ kind: 'heading', level: Number(tag.slice(1)), text, page: null });
    } else if (tag === 'li') {
      const text = stripTags(inner);
      if (text) elements.push({ kind: 'paragraph', text: `- ${text}`, page: null });
    } else if (tag === 'tr') {
      const cells = [...inner.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)]
        .map((cell) => stripTags(cell[1] ?? ''))
        .filter(Boolean);
      if (cells.length > 0)
        elements.push({ kind: 'paragraph', text: cells.join(' | '), page: null });
    } else {
      const text = stripTags(inner);
      if (text) elements.push({ kind: 'paragraph', text, page: null });
    }
  }
  return elements;
}

export async function parseDocx(buffer: Buffer): Promise<ParsedDocument> {
  let html: string;
  try {
    const result = await mammoth.convertToHtml(
      { buffer },
      {
        styleMap: ["p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h2:fresh"],
        // Images are irrelevant for text search; never decode or embed them.
        convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: '' })),
      },
    );
    html = result.value;
  } catch {
    throw new UnprocessableEntityError('The DOCX file could not be read; it may be corrupt');
  }

  let elements = htmlToElements(html);
  // Word files written without heading styles: fall back to "1. Purpose"/"PURPOSE" heuristics.
  if (!elements.some((element) => element.kind === 'heading')) {
    elements = promoteHeuristicHeadings(elements);
  }

  return { format: 'docx', elements, pageCount: null, embeddedMetadata: {} };
}
