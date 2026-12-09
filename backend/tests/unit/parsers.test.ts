import { describe, expect, it } from 'vitest';
import { validateUploadedFile } from '../../src/modules/ingestion/fileValidation.js';
import { htmlToElements } from '../../src/modules/ingestion/parsers/docx.js';
import {
  matchAllCapsHeading,
  matchNumberedHeading,
} from '../../src/modules/ingestion/parsers/headings.js';
import { parseDocument } from '../../src/modules/ingestion/parsers/index.js';
import { parseMarkdown } from '../../src/modules/ingestion/parsers/markdown.js';
import { parsePlainText } from '../../src/modules/ingestion/parsers/plainText.js';
import { buildDocx, buildPdf } from '../helpers/documentFiles.js';

const OPTIONS = { maxBytes: 5 * 1024 * 1024 };
const parseFile = (buffer: Buffer, originalName: string) =>
  parseDocument(validateUploadedFile({ buffer, originalName }, OPTIONS));

const headings = (parsed: { elements: { kind: string; level?: number; text: string }[] }) =>
  parsed.elements.filter((e) => e.kind === 'heading').map((e) => `${e.level}:${e.text}`);

describe('heading heuristics', () => {
  it('recognises numbered headings and their depth', () => {
    expect(matchNumberedHeading('1. Purpose')).toEqual({ level: 1, text: '1. Purpose' });
    expect(matchNumberedHeading('4.2 Travel expenses')).toEqual({
      level: 2,
      text: '4.2 Travel expenses',
    });
    expect(matchNumberedHeading('Section 3: Leave')).toMatchObject({ level: 1 });
    expect(matchNumberedHeading('2.1.3 Deep section')?.level).toBe(3);
  });

  it('does not mistake sentences, list items or numbers for headings', () => {
    expect(matchNumberedHeading('1. Submit the form within 30 days.')).toBeNull();
    expect(
      matchNumberedHeading('2024 was a good year for revenue growth in general terms ok'),
    ).toBeNull();
    expect(matchNumberedHeading('3. lower case start')).toBeNull();
    expect(matchNumberedHeading('Just a normal sentence')).toBeNull();
  });

  it('recognises ALL-CAPS headings but not shouted sentences or single letters', () => {
    expect(matchAllCapsHeading('PURPOSE AND SCOPE')).toEqual({
      level: 1,
      text: 'PURPOSE AND SCOPE',
    });
    expect(matchAllCapsHeading('STOP.')).toBeNull();
    expect(matchAllCapsHeading('A')).toBeNull();
    expect(matchAllCapsHeading('Not Caps')).toBeNull();
  });
});

describe('parseMarkdown', () => {
  it('extracts ATX and setext headings with levels, ignoring # inside code fences', () => {
    const parsed = parseMarkdown(
      [
        '# Handbook',
        '',
        'Intro paragraph',
        'continues here.',
        '',
        '## Leave',
        '',
        '```',
        '# not a heading',
        '```',
        '',
        'Setext Title',
        '============',
        '',
        'Setext Sub',
        '----------',
        '',
        '### Closing ###',
      ].join('\n'),
    );

    expect(headings(parsed)).toEqual([
      '1:Handbook',
      '2:Leave',
      '1:Setext Title',
      '2:Setext Sub',
      '3:Closing',
    ]);
    const intro = parsed.elements.find((e) => e.kind === 'paragraph');
    expect(intro?.text).toBe('Intro paragraph\ncontinues here.');
    expect(
      parsed.elements.some((e) => e.kind === 'paragraph' && e.text.includes('# not a heading')),
    ).toBe(true);
  });

  it('reads title and effective date from front matter and strips it from the body', () => {
    const parsed = parseMarkdown(
      '---\ntitle: "Travel Policy"\neffective_date: 2026-01-01\n---\n\n# Body\n\ntext',
    );
    expect(parsed.embeddedMetadata).toEqual({
      title: 'Travel Policy',
      effectiveDate: '2026-01-01',
    });
    expect(parsed.elements.some((e) => e.text.includes('---'))).toBe(false);
  });

  it('handles CRLF line endings and a BOM, and strips inline markup from headings', () => {
    const parsed = parseMarkdown(
      '\uFEFF# **Bold** [link](http://x.example) `code`\r\n\r\nBody\r\n',
    );
    expect(headings(parsed)).toEqual(['1:Bold link code']);
  });

  it('treats a horizontal rule as nothing, not as a heading', () => {
    const parsed = parseMarkdown('Para\n\n---\n\nMore');
    expect(headings(parsed)).toEqual([]);
    expect(parsed.elements).toHaveLength(2);
  });
});

describe('parsePlainText', () => {
  it('finds numbered, ALL-CAPS and underlined headings', () => {
    const parsed = parsePlainText(
      [
        'Policy Title',
        '============',
        '',
        '1. PURPOSE',
        'This policy explains things',
        'across two lines.',
        '',
        '2. Scope',
        '',
        '2.1 Employees',
        '',
        'Applies to everyone.',
        '',
        'SUMMARY',
        '',
        'The end.',
      ].join('\n'),
    );

    expect(headings(parsed)).toEqual([
      '1:Policy Title',
      '1:1. PURPOSE',
      '1:2. Scope',
      '2:2.1 Employees',
      '1:SUMMARY',
    ]);
    const purposeBody = parsed.elements.find((e) => e.text.startsWith('This policy'));
    expect(purposeBody?.text).toBe('This policy explains things across two lines.'); // re-flowed
  });

  it('keeps numbered lists as lists instead of headings', () => {
    const parsed = parsePlainText('Steps\n=====\n\n1. Open the form\n2. Fill it in\n3. Submit it');
    expect(headings(parsed)).toEqual(['1:Steps']);
    expect(parsed.elements.at(-1)?.text).toBe('1. Open the form\n2. Fill it in\n3. Submit it');
  });

  // Found by the agent evaluation: the heading was folded into the bullet list above it, so
  // its text was cited under the wrong section.
  it('makes a numbered heading that directly follows a bullet list a heading', () => {
    const parsed = parsePlainText(
      [
        '4. Approval Limits',
        '',
        '- Up to 500 USD: your direct manager.',
        '- Above 5,000 USD: the Finance Director.',
        '5. Submitting Claims',
        '',
        'Submit expense claims within 30 days.',
      ].join('\n'),
    );

    expect(headings(parsed)).toEqual(['1:4. Approval Limits', '1:5. Submitting Claims']);
    expect(parsed.elements.map((e) => e.text)).toEqual([
      '4. Approval Limits',
      '- Up to 500 USD: your direct manager.\n- Above 5,000 USD: the Finance Director.',
      '5. Submitting Claims',
      'Submit expense claims within 30 days.',
    ]);
  });

  it('does not split the last item of a numbered list, or a numbered sentence', () => {
    const list = parsePlainText('Steps\n=====\n\n1. Open the form\n2. Fill it in\n3. Submit it');
    expect(headings(list)).toEqual(['1:Steps']);

    const sentence = parsePlainText('Notes\n=====\n\n- first point\n2. Remember to submit it.');
    expect(headings(sentence)).toEqual(['1:Notes']);
  });
});

describe('DOCX parsing', () => {
  it('maps Word headings, lists and paragraphs', async () => {
    const buffer = await buildDocx([
      { kind: 'title', text: 'Secure Coding' },
      { kind: 'p', text: 'Effective Date: 1 March 2026' },
      { kind: 'h1', text: 'Secrets' },
      { kind: 'p', text: 'Never commit & share <keys>.' },
      { kind: 'h2', text: 'Rotation' },
      { kind: 'li', text: 'Rotate every 90 days' },
    ]);

    const parsed = await parseFile(buffer, 'standard.docx');
    expect(parsed.format).toBe('docx');
    expect(headings(parsed)).toEqual(['1:Secure Coding', '1:Secrets', '2:Rotation']);
    expect(parsed.elements.map((e) => e.text)).toContain('Never commit & share <keys>.');
    expect(parsed.elements.map((e) => e.text)).toContain('- Rotate every 90 days');
  });

  it('falls back to numbered-heading heuristics when the file has no heading styles', async () => {
    const buffer = await buildDocx([
      { kind: 'p', text: '1. Purpose' },
      { kind: 'p', text: 'Why we have this policy and what it covers in practice.' },
      { kind: 'p', text: '2. Scope' },
      { kind: 'p', text: 'Who it applies to.' },
    ]);
    const parsed = await parseFile(buffer, 'plain.docx');
    expect(headings(parsed)).toEqual(['1:1. Purpose', '1:2. Scope']);
  });

  it('converts table rows to text and decodes entities in the HTML converter', () => {
    const elements = htmlToElements(
      '<h2>Fees &amp; Costs</h2><table><tr><td><p>Item</p></td><td>Price &lt; 5</td></tr></table><ul><li>One&nbsp;thing</li></ul>',
    );
    expect(elements).toEqual([
      { kind: 'heading', level: 2, text: 'Fees & Costs', page: null },
      { kind: 'paragraph', text: 'Item | Price < 5', page: null },
      { kind: 'paragraph', text: '- One thing', page: null },
    ]);
  });
});

describe('PDF parsing', () => {
  it('detects headings by font size, assigns pages and reads the PDF title', async () => {
    const buffer = await buildPdf(
      [
        [
          { text: 'Expense Policy', size: 22, bold: true },
          { text: 'Purpose', size: 16, bold: true },
          { text: 'This policy explains which expenses are reimbursed by the company.' },
          { text: 'Travel', size: 13, bold: true },
          { text: 'Book economy class for short flights.' },
        ],
        [
          { text: 'Approvals', size: 16, bold: true },
          { text: 'Managers approve claims up to 500 dollars.' },
        ],
      ],
      { title: 'Expense Policy Document' },
    );

    const parsed = await parseFile(buffer, 'policy.pdf');
    expect(parsed.pageCount).toBe(2);
    expect(parsed.embeddedMetadata.title).toBe('Expense Policy Document');
    expect(headings(parsed)).toEqual(['1:Expense Policy', '2:Purpose', '3:Travel', '2:Approvals']);

    const approvals = parsed.elements.findIndex((e) => e.text === 'Approvals');
    expect(parsed.elements[approvals]?.page).toBe(2);
    expect(parsed.elements[approvals + 1]).toMatchObject({
      kind: 'paragraph',
      text: 'Managers approve claims up to 500 dollars.',
      page: 2,
    });
  });

  it('removes page numbers and running footers repeated on every page', async () => {
    const page = (n: number) => [
      { text: 'Heading', size: 16, bold: true },
      { text: `Unique body text for page ${n} about something different ${'x'.repeat(n)}.` },
      { text: 'Nexa Confidential - Internal Use' },
      { text: `Page ${n} of 3` },
    ];
    const buffer = await buildPdf([page(1), page(2), page(3)]);

    const text = (await parseFile(buffer, 'footers.pdf')).elements.map((e) => e.text).join('\n');
    expect(text).toContain('Unique body text for page 2');
    expect(text).not.toContain('Nexa Confidential');
    expect(text).not.toMatch(/Page \d of 3/);
  });

  it('rejects corrupt PDFs and PDFs without text with a clear 422', async () => {
    const corrupt = Buffer.from('%PDF-1.7\nthis is not really a pdf');
    await expect(parseFile(corrupt, 'bad.pdf')).rejects.toMatchObject({ statusCode: 422 });

    const empty = await buildPdf([[{ text: ' ' }]]);
    await expect(parseFile(empty, 'blank.pdf')).rejects.toMatchObject({
      statusCode: 422,
      code: 'NO_EXTRACTABLE_TEXT',
    });
  });
});

describe('parseDocument', () => {
  it('rejects text documents with no extractable text', async () => {
    await expect(parseFile(Buffer.from('   \n\n  '), 'blank.txt')).rejects.toMatchObject({
      statusCode: 422,
      code: 'NO_EXTRACTABLE_TEXT',
    });
  });
});
