import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import {
  PayloadTooLargeError,
  UnprocessableEntityError,
  UnsupportedMediaTypeError,
} from '../../shared/errors/AppError.js';
import type { DocumentFormat } from './parsers/types.js';
import { InvalidZipError, readZipEntries } from './zipInspector.js';

/** Extension -> format. Anything else (including legacy .doc) is rejected. */
const EXTENSION_FORMATS: Record<string, DocumentFormat> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.txt': 'txt',
  '.md': 'md',
  '.markdown': 'md',
};

export const FORMAT_MIME_TYPES: Record<DocumentFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
};

export const ALLOWED_EXTENSIONS = Object.keys(EXTENSION_FORMATS);

const MAX_FILENAME_LENGTH = 200;
const PDF_HEADER_WINDOW = 1024;
const ZIP_LOCAL_HEADER = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const MAX_DOCX_ENTRIES = 2000;
const MAX_DOCX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;

export interface UploadedFile {
  buffer: Buffer;
  originalName: string;
}

export interface ValidatedFile {
  format: DocumentFormat;
  buffer: Buffer;
  /** Decoded text for txt/md files. */
  text?: string;
  sha256: string;
  sizeBytes: number;
  /** Safe display name (no directories or control characters). */
  filename: string;
  /** Canonical MIME type for the detected format (the client's claim is never trusted). */
  mimeType: string;
}

export interface FileValidationOptions {
  maxBytes: number;
}

/** Strips directories, control characters and path tricks from a client-supplied name. */
export function sanitizeFilename(name: string): string {
  const base = basename(name.replace(/\\/g, '/'))
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\.{2,}/g, '.')
    .trim();
  return base.slice(-MAX_FILENAME_LENGTH) || 'document';
}

function extensionOf(filename: string): string {
  const index = filename.lastIndexOf('.');
  return index === -1 ? '' : filename.slice(index).toLowerCase();
}

function startsWithZipHeader(buffer: Buffer): boolean {
  return buffer.subarray(0, 4).equals(ZIP_LOCAL_HEADER);
}

function hasPdfHeader(buffer: Buffer): boolean {
  return buffer.subarray(0, PDF_HEADER_WINDOW).includes('%PDF-');
}

function validateDocx(buffer: Buffer): void {
  if (!startsWithZipHeader(buffer)) {
    throw new UnsupportedMediaTypeError('The file is not a valid DOCX document');
  }
  try {
    const entries = readZipEntries(buffer);
    if (entries.length > MAX_DOCX_ENTRIES) {
      throw new UnprocessableEntityError(
        'The DOCX archive contains too many files',
        'INVALID_DOCUMENT',
      );
    }
    const total = entries.reduce((sum, entry) => sum + entry.uncompressedSize, 0);
    if (total > MAX_DOCX_UNCOMPRESSED_BYTES) {
      throw new UnprocessableEntityError(
        'The DOCX expands to an unreasonable size',
        'INVALID_DOCUMENT',
      );
    }
    const names = new Set(entries.map((entry) => entry.name));
    if (!names.has('word/document.xml') || !names.has('[Content_Types].xml')) {
      throw new UnsupportedMediaTypeError('The file is not a valid DOCX document');
    }
    if (entries.some((entry) => entry.name.includes('..') || entry.name.startsWith('/'))) {
      throw new UnprocessableEntityError(
        'The DOCX archive contains unsafe paths',
        'INVALID_DOCUMENT',
      );
    }
  } catch (err) {
    if (err instanceof InvalidZipError) {
      throw new UnsupportedMediaTypeError('The file is not a valid DOCX document');
    }
    throw err;
  }
}

function decodeText(buffer: Buffer): string {
  if (buffer.includes(0)) {
    throw new UnsupportedMediaTypeError('The file is binary, not a text file');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new UnsupportedMediaTypeError('Text files must be UTF-8 encoded');
  }
}

/**
 * Validates an uploaded file on the server: size, extension allowlist and content signature.
 * The declared MIME type and the extension alone are never trusted.
 */
export function validateUploadedFile(
  file: UploadedFile,
  options: FileValidationOptions,
): ValidatedFile {
  const filename = sanitizeFilename(file.originalName);
  const { buffer } = file;

  if (buffer.length === 0) {
    throw new UnprocessableEntityError('The uploaded file is empty', 'EMPTY_FILE');
  }
  if (buffer.length > options.maxBytes) {
    throw new PayloadTooLargeError(
      `File exceeds the maximum size of ${Math.floor(options.maxBytes / 1024 / 1024)} MB`,
    );
  }

  const format = EXTENSION_FORMATS[extensionOf(filename)];
  if (!format) {
    throw new UnsupportedMediaTypeError(
      `Unsupported file type. Allowed: ${ALLOWED_EXTENSIONS.join(', ')}`,
    );
  }

  let text: string | undefined;
  switch (format) {
    case 'pdf':
      if (!hasPdfHeader(buffer)) throw new UnsupportedMediaTypeError('The file is not a valid PDF');
      break;
    case 'docx':
      validateDocx(buffer);
      break;
    case 'txt':
    case 'md':
      // A binary file renamed to .txt must not slip through.
      if (buffer.subarray(0, 5).toString('latin1') === '%PDF-' || startsWithZipHeader(buffer)) {
        throw new UnsupportedMediaTypeError('File content does not match its extension');
      }
      text = decodeText(buffer);
      break;
  }

  return {
    format,
    buffer,
    ...(text === undefined ? {} : { text }),
    sha256: createHash('sha256').update(buffer).digest('hex'),
    sizeBytes: buffer.length,
    filename,
    mimeType: FORMAT_MIME_TYPES[format],
  };
}
