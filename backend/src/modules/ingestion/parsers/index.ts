import { UnprocessableEntityError } from '../../../shared/errors/AppError.js';
import type { ValidatedFile } from '../fileValidation.js';
import { parseDocx } from './docx.js';
import { parseMarkdown } from './markdown.js';
import { parsePdf } from './pdf.js';
import { parsePlainText } from './plainText.js';
import type { ParsedDocument } from './types.js';

export type { ParsedDocument, ParsedElement, DocumentFormat } from './types.js';

/** Parses a validated upload into headings and paragraphs, whatever its format. */
export async function parseDocument(file: ValidatedFile): Promise<ParsedDocument> {
  let parsed: ParsedDocument;
  switch (file.format) {
    case 'md':
      parsed = parseMarkdown(file.text ?? '');
      break;
    case 'txt':
      parsed = parsePlainText(file.text ?? '');
      break;
    case 'pdf':
      parsed = await parsePdf(file.buffer);
      break;
    case 'docx':
      parsed = await parseDocx(file.buffer);
      break;
  }

  const hasText = parsed.elements.some((element) => element.text.trim() !== '');
  if (!hasText) {
    throw new UnprocessableEntityError(
      'No extractable text found in the document (scanned or image-only files are not supported)',
      'NO_EXTRACTABLE_TEXT',
    );
  }
  return parsed;
}
