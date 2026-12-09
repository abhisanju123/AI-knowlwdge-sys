import { cleanInlineMarkup } from './headings.js';
import { MAX_HEADING_LEVEL, type ParsedDocument, type ParsedElement } from './types.js';

const ATX_HEADING = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const SETEXT_UNDERLINE = /^ {0,3}(=+|-+)[ \t]*$/;
const FENCE = /^ {0,3}(```|~~~)/;
const FRONT_MATTER_LIMIT_LINES = 60;

/** Reads a leading "---" YAML-style block of simple `key: value` lines. */
function extractFrontMatter(lines: string[]): {
  body: string[];
  data: Record<string, string>;
} {
  if (lines[0]?.trim() !== '---') return { body: lines, data: {} };

  const end = lines.slice(1, FRONT_MATTER_LIMIT_LINES).findIndex((line) => line.trim() === '---');
  if (end === -1) return { body: lines, data: {} };

  const data: Record<string, string> = {};
  for (const line of lines.slice(1, end + 1)) {
    const match = /^([A-Za-z_][\w -]*):\s*(.*)$/.exec(line);
    if (match?.[1]) {
      data[match[1].trim().toLowerCase().replace(/[ -]/g, '_')] = (match[2] ?? '')
        .trim()
        .replace(/^["']|["']$/g, '');
    }
  }
  return { body: lines.slice(end + 2), data };
}

/** Markdown -> headings (ATX `#` and setext underlines) and paragraphs. */
export function parseMarkdown(source: string): ParsedDocument {
  const lines = source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const { body, data } = extractFrontMatter(lines);

  const elements: ParsedElement[] = [];
  let buffer: string[] = [];
  let inFence = false;

  const flush = () => {
    const text = buffer.join('\n').trim();
    if (text) elements.push({ kind: 'paragraph', text, page: null });
    buffer = [];
  };

  for (const line of body) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      buffer.push(line);
      continue;
    }
    if (inFence) {
      buffer.push(line);
      continue;
    }

    const atx = ATX_HEADING.exec(line);
    if (atx?.[1] && atx[2]) {
      flush();
      const text = cleanInlineMarkup(atx[2]);
      if (text) {
        elements.push({
          kind: 'heading',
          level: Math.min(atx[1].length, MAX_HEADING_LEVEL),
          text,
          page: null,
        });
      }
      continue;
    }

    const underline = SETEXT_UNDERLINE.exec(line);
    if (underline?.[1] && buffer.length === 1) {
      // "Title\n=====" (level 1) or "Title\n-----" (level 2)
      const text = cleanInlineMarkup(buffer[0] ?? '');
      buffer = [];
      if (text) {
        elements.push({
          kind: 'heading',
          level: underline[1].startsWith('=') ? 1 : 2,
          text,
          page: null,
        });
      }
      continue;
    }
    if (underline?.[1] && buffer.length === 0) {
      continue; // horizontal rule
    }

    if (line.trim() === '') {
      flush();
    } else {
      buffer.push(line);
    }
  }
  flush();

  const title = data.title;
  const effectiveDate = data.effective_date ?? data.effective;
  return {
    format: 'md',
    elements,
    pageCount: null,
    embeddedMetadata: {
      ...(title ? { title } : {}),
      ...(effectiveDate ? { effectiveDate } : {}),
    },
  };
}
