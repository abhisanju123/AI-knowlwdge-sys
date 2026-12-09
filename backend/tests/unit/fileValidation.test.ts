import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  sanitizeFilename,
  validateUploadedFile,
} from '../../src/modules/ingestion/fileValidation.js';
import { readZipEntries } from '../../src/modules/ingestion/zipInspector.js';
import { buildDocx, buildFakeZip, buildPdf } from '../helpers/documentFiles.js';

const OPTIONS = { maxBytes: 1024 * 1024 };
const upload = (buffer: Buffer, originalName: string) => ({ buffer, originalName });

function expectRejected(fn: () => unknown, statusCode: number, code?: string) {
  try {
    fn();
  } catch (err) {
    expect(err).toMatchObject({ statusCode, ...(code ? { code } : {}) });
    return;
  }
  throw new Error('expected the file to be rejected');
}

describe('validateUploadedFile', () => {
  it('accepts Markdown and plain text and returns the decoded text and SHA-256', () => {
    const buffer = Buffer.from('# Title\n\nHello world', 'utf8');

    const md = validateUploadedFile(upload(buffer, 'guide.md'), OPTIONS);
    expect(md).toMatchObject({
      format: 'md',
      mimeType: 'text/markdown',
      text: '# Title\n\nHello world',
    });
    expect(md.sha256).toBe(createHash('sha256').update(buffer).digest('hex'));

    expect(validateUploadedFile(upload(buffer, 'guide.markdown'), OPTIONS).format).toBe('md');
    expect(validateUploadedFile(upload(buffer, 'NOTES.TXT'), OPTIONS).format).toBe('txt');
  });

  it('accepts a real PDF and a real DOCX', async () => {
    const pdf = await buildPdf([[{ text: 'Hello' }]]);
    expect(validateUploadedFile(upload(pdf, 'a.pdf'), OPTIONS).format).toBe('pdf');

    const docx = await buildDocx([{ kind: 'p', text: 'Hello' }]);
    expect(validateUploadedFile(upload(docx, 'a.docx'), OPTIONS).format).toBe('docx');
  });

  it('produces the same hash for identical bytes and a different one when a byte changes', () => {
    const a = validateUploadedFile(upload(Buffer.from('same'), 'a.txt'), OPTIONS);
    const b = validateUploadedFile(upload(Buffer.from('same'), 'renamed.txt'), OPTIONS);
    const c = validateUploadedFile(upload(Buffer.from('sane'), 'a.txt'), OPTIONS);
    expect(a.sha256).toBe(b.sha256);
    expect(a.sha256).not.toBe(c.sha256);
  });

  it('rejects empty files (422) and oversized files (413)', () => {
    expectRejected(
      () => validateUploadedFile(upload(Buffer.alloc(0), 'a.txt'), OPTIONS),
      422,
      'EMPTY_FILE',
    );
    expectRejected(
      () => validateUploadedFile(upload(Buffer.alloc(11, 'a'), 'a.txt'), { maxBytes: 10 }),
      413,
      'PAYLOAD_TOO_LARGE',
    );
  });

  it.each(['malware.exe', 'old.doc', 'sheet.xlsx', 'image.png', 'noextension', 'script.js'])(
    'rejects the unsupported file type %s (415)',
    (name) => {
      expectRejected(() => validateUploadedFile(upload(Buffer.from('x'), name), OPTIONS), 415);
    },
  );

  it('does not trust the extension: wrong content is rejected', async () => {
    // Text claiming to be a PDF / DOCX
    expectRejected(
      () => validateUploadedFile(upload(Buffer.from('just text'), 'a.pdf'), OPTIONS),
      415,
    );
    expectRejected(
      () => validateUploadedFile(upload(Buffer.from('just text'), 'a.docx'), OPTIONS),
      415,
    );

    // A PDF or ZIP renamed to .txt / .md
    const pdf = await buildPdf([[{ text: 'Hello' }]]);
    expectRejected(() => validateUploadedFile(upload(pdf, 'a.txt'), OPTIONS), 415);
    const docx = await buildDocx([{ kind: 'p', text: 'Hello' }]);
    expectRejected(() => validateUploadedFile(upload(docx, 'a.md'), OPTIONS), 415);

    // A PDF renamed to .docx
    expectRejected(() => validateUploadedFile(upload(pdf, 'a.docx'), OPTIONS), 415);
  });

  it('rejects binary and non-UTF-8 text files', () => {
    expectRejected(
      () => validateUploadedFile(upload(Buffer.from([0x68, 0x00, 0x69]), 'a.txt'), OPTIONS),
      415,
    );
    expectRejected(
      () => validateUploadedFile(upload(Buffer.from([0xff, 0xfe, 0xfd]), 'a.txt'), OPTIONS),
      415,
    );
  });

  it('rejects ZIP archives that are not Word documents, and decompression bombs', () => {
    const notWord = buildFakeZip([{ name: 'readme.txt' }]);
    expectRejected(() => validateUploadedFile(upload(notWord, 'a.docx'), OPTIONS), 415);

    const bomb = buildFakeZip([
      { name: '[Content_Types].xml' },
      { name: 'word/document.xml', uncompressedSize: 600 * 1024 * 1024 },
    ]);
    expectRejected(
      () => validateUploadedFile(upload(bomb, 'a.docx'), OPTIONS),
      422,
      'INVALID_DOCUMENT',
    );

    const unsafe = buildFakeZip([
      { name: '[Content_Types].xml' },
      { name: 'word/document.xml' },
      { name: '../../evil.txt' },
    ]);
    expectRejected(
      () => validateUploadedFile(upload(unsafe, 'a.docx'), OPTIONS),
      422,
      'INVALID_DOCUMENT',
    );
  });
});

describe('sanitizeFilename', () => {
  it('removes directories, control characters and traversal sequences', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('C:\\Users\\bob\\report.pdf')).toBe('report.pdf');
    expect(sanitizeFilename('bad\u0000name\n.txt')).toBe('badname.txt');
    expect(sanitizeFilename('a..b.txt')).toBe('a.b.txt');
    expect(sanitizeFilename('')).toBe('document');
    expect(sanitizeFilename('x'.repeat(500) + '.txt')).toHaveLength(200);
  });
});

describe('readZipEntries', () => {
  it('lists the entries of a real DOCX', async () => {
    const docx = await buildDocx([{ kind: 'p', text: 'Hello' }]);
    const names = readZipEntries(docx).map((entry) => entry.name);
    expect(names).toContain('word/document.xml');
    expect(names).toContain('[Content_Types].xml');
  });

  it('rejects data that is not a ZIP, truncated archives and Zip64', () => {
    expect(() => readZipEntries(Buffer.from('not a zip at all, but long enough!!'))).toThrow();
    expect(() => readZipEntries(Buffer.from('tiny'))).toThrow();

    const zip = buildFakeZip([{ name: 'word/document.xml' }]);
    expect(() => readZipEntries(zip.subarray(0, zip.length - 30))).toThrow();

    const zip64 = Buffer.from(zip);
    zip64.writeUInt16LE(0xffff, zip64.length - 22 + 10); // entry count = Zip64 marker
    expect(() => readZipEntries(zip64)).toThrow(/Zip64/);
  });
});
