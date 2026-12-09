import { describe, expect, it } from 'vitest';
import {
  buildDocumentSlug,
  deriveTitle,
  extractEffectiveDate,
  parseLooseDate,
  slugify,
} from '../../src/modules/ingestion/metadata.js';
import type { ParsedDocument, ParsedElement } from '../../src/modules/ingestion/parsers/types.js';

const doc = (
  elements: ParsedElement[],
  embeddedMetadata: ParsedDocument['embeddedMetadata'] = {},
): ParsedDocument => ({ format: 'md', elements, pageCount: null, embeddedMetadata });
const p = (text: string): ParsedElement => ({ kind: 'paragraph', text, page: null });
const h = (level: number, text: string): ParsedElement => ({
  kind: 'heading',
  level,
  text,
  page: null,
});

describe('slugify and buildDocumentSlug', () => {
  it('creates URL-safe slugs', () => {
    expect(slugify('Travel & Expense Policy (2026)')).toBe('travel-expense-policy-2026');
    expect(slugify('  Ünïcode — Café  ')).toBe('unicode-cafe');
    expect(slugify('***')).toBe('document');
    expect(slugify('a'.repeat(200))).toHaveLength(80);
  });

  it('namespaces slugs with the owner team exactly once', () => {
    expect(buildDocumentSlug('hr', 'Employee Handbook')).toBe('hr-employee-handbook');
    expect(buildDocumentSlug('hr', 'hr-employee-handbook')).toBe('hr-employee-handbook');
    expect(buildDocumentSlug('finance', 'hr-employee-handbook')).toBe(
      'finance-hr-employee-handbook',
    );
  });
});

describe('parseLooseDate', () => {
  it.each([
    ['2026-03-01', '2026-03-01'],
    ['1 March 2026', '2026-03-01'],
    ['1st Mar 2026', '2026-03-01'],
    ['March 1, 2026', '2026-03-01'],
    ['Sept 15 2026.', '2026-09-15'],
    ['29 February 2028', '2028-02-29'],
  ])('parses %s', (input, expected) => {
    expect(parseLooseDate(input)).toBe(expected);
  });

  it.each([
    '29 February 2027',
    '2026-13-01',
    '31 April 2026',
    '03/04/2026',
    'tomorrow',
    '',
    '1 Foo 2026',
  ])('rejects %s', (input) => {
    expect(parseLooseDate(input)).toBeNull();
  });
});

describe('extractEffectiveDate', () => {
  it('finds common "Effective Date" formats near the top', () => {
    for (const line of [
      'Effective Date: 1 March 2026',
      'Effective: March 1, 2026',
      '**Effective date:** 2026-03-01',
      'Effective from - 1st March 2026',
    ]) {
      expect(extractEffectiveDate(doc([h(1, 'Policy'), p(line)]))).toBe('2026-03-01');
    }
  });

  it('prefers a date from the file metadata and ignores dates deep in the document', () => {
    expect(
      extractEffectiveDate(
        doc([p('Effective Date: 1 March 2026')], { effectiveDate: '2025-01-02' }),
      ),
    ).toBe('2025-01-02');

    const late = [
      ...Array.from({ length: 20 }, (_, i) => p(`filler ${i}`)),
      p('Effective Date: 1 March 2026'),
    ];
    expect(extractEffectiveDate(doc(late))).toBeNull();
  });

  it('returns null when absent or unparseable', () => {
    expect(extractEffectiveDate(doc([p('No date here')]))).toBeNull();
    expect(extractEffectiveDate(doc([p('Effective Date: soon')]))).toBeNull();
  });
});

describe('deriveTitle', () => {
  it('uses front matter, then the first H1, then any heading, then the file name', () => {
    expect(deriveTitle(doc([h(1, 'H1')], { title: 'Front' }), 'x.md')).toBe('Front');
    expect(deriveTitle(doc([h(2, 'Sub'), h(1, 'Main')]), 'x.md')).toBe('Main');
    expect(deriveTitle(doc([h(2, 'Only Sub')]), 'x.md')).toBe('Only Sub');
    expect(deriveTitle(doc([p('text')]), 'travel_policy-2026.txt')).toBe('travel policy 2026');
  });
});
