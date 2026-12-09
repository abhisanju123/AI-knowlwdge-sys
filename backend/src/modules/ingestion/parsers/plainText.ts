import {
  cleanInlineMarkup,
  isListItem,
  matchHeuristicHeading,
  matchNumberedHeading,
} from './headings.js';
import type { ParsedDocument, ParsedElement } from './types.js';

const UNDERLINE = /^\s*([=\-~])\1{2,}\s*$/;

function paragraphText(lines: string[]): string {
  // Hard-wrapped prose becomes flowing text; lists keep their line breaks.
  const separator = lines.some(isListItem) ? '\n' : ' ';
  return lines
    .map((line) => line.trim())
    .join(separator)
    .trim();
}

const NUMBERED_LIST_ITEM = /^\s*\d+[.)]\s+\S/;

/**
 * A numbered heading that ends a block ("- last bullet" / "5. Submitting Claims" / blank line /
 * its text) belongs to the text that follows it, not to the list above. It is split off so it
 * becomes a heading. It is left alone when the line above is also numbered, because then it
 * is just the last item of a numbered list.
 */
function splitTrailingHeading(lines: string[]): string[][] {
  const last = lines.at(-1);
  const previous = lines.at(-2);
  if (
    last !== undefined &&
    previous !== undefined &&
    !NUMBERED_LIST_ITEM.test(previous) &&
    matchNumberedHeading(last)
  ) {
    return [lines.slice(0, -1), [last]];
  }
  return [lines];
}

/**
 * Plain text -> headings and paragraphs.
 * Recognised headings: underlined titles ("Title" over "=====" or "-----"), numbered
 * headings ("4.2 Travel") and ALL-CAPS lines, when they start a block.
 */
export function parsePlainText(source: string): ParsedDocument {
  const blocks = source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .map((block) => block.split('\n').filter((line) => line.trim() !== ''))
    .filter((lines) => lines.length > 0)
    .flatMap(splitTrailingHeading);

  const elements: ParsedElement[] = [];

  for (const lines of blocks) {
    const first = lines[0] ?? '';
    const second = lines[1];

    if (second !== undefined && UNDERLINE.test(second)) {
      elements.push({
        kind: 'heading',
        level: second.trim().startsWith('=') ? 1 : 2,
        text: cleanInlineMarkup(first),
        page: null,
      });
      const rest = lines.slice(2);
      if (rest.length > 0)
        elements.push({ kind: 'paragraph', text: paragraphText(rest), page: null });
      continue;
    }

    // "1. do this" / "2. do that" is a list, not a heading followed by text.
    const looksLikeList = isListItem(first) && second !== undefined && isListItem(second);
    const heading = looksLikeList ? null : matchHeuristicHeading(first);

    if (heading) {
      elements.push({ kind: 'heading', level: heading.level, text: heading.text, page: null });
      const rest = lines.slice(1);
      if (rest.length > 0)
        elements.push({ kind: 'paragraph', text: paragraphText(rest), page: null });
    } else {
      elements.push({ kind: 'paragraph', text: paragraphText(lines), page: null });
    }
  }

  return { format: 'txt', elements, pageCount: null, embeddedMetadata: {} };
}
