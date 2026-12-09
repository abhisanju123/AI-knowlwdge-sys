import { describe, expect, it } from 'vitest';
import type { ParsedDocument, ParsedElement } from '../../src/modules/ingestion/parsers/types.js';
import {
  CHUNK_MAX_CHARS,
  MAX_CHUNKS_PER_DOCUMENT,
  PREAMBLE_HEADING,
  splitDocument,
} from '../../src/modules/ingestion/splitter.js';

const doc = (elements: ParsedElement[]): ParsedDocument => ({
  format: 'md',
  elements,
  pageCount: null,
  embeddedMetadata: {},
});
const h = (level: number, text: string, page: number | null = null): ParsedElement => ({
  kind: 'heading',
  level,
  text,
  page,
});
const p = (text: string, page: number | null = null): ParsedElement => ({
  kind: 'paragraph',
  text,
  page,
});

describe('section tree', () => {
  it('builds section paths from the heading hierarchy', () => {
    const { sections } = splitDocument(
      doc([
        h(1, 'Leave'),
        p('intro'),
        h(2, 'Annual'),
        p('25 days'),
        h(3, 'Carry over'),
        p('5 days'),
        h(2, 'Sick'),
        p('10 days'),
        h(1, 'Remote'),
        p('3 days'),
      ]),
    );

    expect(sections.map((s) => [s.ordinal, s.level, s.sectionPath])).toEqual([
      [0, 1, 'Leave'],
      [1, 2, 'Leave > Annual'],
      [2, 3, 'Leave > Annual > Carry over'],
      [3, 2, 'Leave > Sick'],
      [4, 1, 'Remote'],
    ]);
    // parent links
    const byPath = new Map(sections.map((s) => [s.sectionPath, s]));
    expect(byPath.get('Leave > Sick')?.parentId).toBe(byPath.get('Leave')?.id);
    expect(byPath.get('Remote')?.parentId).toBeNull();
  });

  it('does not repeat a lone document title in every section path', () => {
    const { sections } = splitDocument(
      doc([h(1, 'Employee Handbook'), p('Effective'), h(2, 'Leave'), p('x'), h(3, 'Sick'), p('y')]),
    );
    expect(sections.map((s) => s.sectionPath)).toEqual([
      'Employee Handbook',
      'Leave',
      'Leave > Sick',
    ]);
  });

  it('keeps several top-level headings as siblings', () => {
    const { sections } = splitDocument(
      doc([h(1, 'A'), p('a'), h(1, 'B'), p('b'), h(2, 'B1'), p('c')]),
    );
    expect(sections.map((s) => s.sectionPath)).toEqual(['A', 'B', 'B > B1']);
  });

  it('puts text before the first heading into an Overview section', () => {
    const { sections, chunks } = splitDocument(doc([p('Preamble text'), h(1, 'First'), p('body')]));
    expect(sections[0]).toMatchObject({ heading: PREAMBLE_HEADING, level: 1, ordinal: 0 });
    expect(chunks[0]?.sectionId).toBe(sections[0]?.id);
  });

  it('handles heading level jumps (h1 straight to h3)', () => {
    const { sections } = splitDocument(
      doc([h(1, 'A'), p('a'), h(3, 'Deep'), p('d'), h(2, 'Mid'), p('m'), h(1, 'Z'), p('z')]),
    );
    expect(sections.map((s) => s.sectionPath)).toEqual(['A', 'A > Deep', 'A > Mid', 'Z']);
  });

  it('records page ranges', () => {
    const { sections } = splitDocument(
      doc([h(1, 'Policy', 1), p('one', 1), p('two', 2), h(1, 'Other', 3), p('three', 3)]),
    );
    expect(sections[0]).toMatchObject({ pageStart: 1, pageEnd: 2 });
    expect(sections[1]).toMatchObject({ pageStart: 3, pageEnd: 3 });
  });

  it('keeps headings without body text as sections but creates no chunk for them', () => {
    const { sections, chunks } = splitDocument(doc([h(1, 'Parent'), h(2, 'Child'), p('body')]));
    expect(sections).toHaveLength(2);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.sectionId).toBe(sections[1]?.id);
  });
});

describe('chunking', () => {
  it('packs small paragraphs of a section into one chunk', () => {
    const { chunks } = splitDocument(doc([h(1, 'A'), p('one'), p('two'), p('three')]));
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.content).toBe('one\n\ntwo\n\nthree');
  });

  it('never lets a chunk cross a section boundary', () => {
    const { chunks, sections } = splitDocument(doc([h(1, 'A'), p('alpha'), h(1, 'B'), p('beta')]));
    expect(chunks.map((c) => [c.sectionId, c.content])).toEqual([
      [sections[0]?.id, 'alpha'],
      [sections[1]?.id, 'beta'],
    ]);
  });

  it('respects the maximum size, including the overlap', () => {
    const sentence = 'The quick brown fox jumps over the lazy dog near the river bank. ';
    const paragraphs = Array.from({ length: 40 }, (_, i) =>
      p(`${sentence.repeat(3)}Paragraph ${i}.`),
    );
    const { chunks } = splitDocument(doc([h(1, 'Long'), ...paragraphs]));

    expect(chunks.length).toBeGreaterThan(5);
    for (const chunk of chunks) expect(chunk.content.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS);
    expect(chunks.map((c) => c.ordinal)).toEqual(chunks.map((_, i) => i));
  });

  it('overlaps consecutive chunks of the same section', () => {
    const words = Array.from({ length: 400 }, (_, i) => `word${i}`).join(' ');
    const { chunks } = splitDocument(doc([h(1, 'Overlap'), p(words)]), {
      maxChars: 500,
      overlapChars: 100,
    });

    expect(chunks.length).toBeGreaterThan(2);
    for (let i = 1; i < chunks.length; i++) {
      // The next chunk starts with the last ~100 characters of the previous one.
      const window = chunks[i - 1]!.content.slice(-100);
      const tail = window.slice(window.indexOf(' ') + 1);
      expect(chunks[i]!.content.startsWith(tail)).toBe(true);
      expect(chunks[i]!.content.length).toBeLessThanOrEqual(500);
    }
    // all text is still present
    const joined = chunks.map((c) => c.content).join(' ');
    for (const w of ['word0', 'word200', 'word399']) expect(joined).toContain(w);
  });

  it('splits a paragraph longer than the limit at sentence boundaries', () => {
    const long = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} is here.`).join(' ');
    const { chunks } = splitDocument(doc([h(1, 'X'), p(long)]), { maxChars: 300, overlapChars: 0 });

    expect(chunks.length).toBeGreaterThan(3);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(300);
      expect(chunk.content.endsWith('.')).toBe(true);
    }
  });

  it('hard-splits text that has no spaces at all', () => {
    const { chunks } = splitDocument(doc([h(1, 'X'), p('a'.repeat(2500))]), {
      maxChars: 1000,
      overlapChars: 0,
    });
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    expect(chunks.every((c) => c.content.length <= 1000)).toBe(true);
    expect(chunks.map((c) => c.content).join('').length).toBe(2500);
  });

  it('estimates tokens and keeps the page of the first paragraph in the chunk', () => {
    const { chunks } = splitDocument(doc([h(1, 'A', 2), p('x'.repeat(40), 2)]));
    expect(chunks[0]).toMatchObject({ tokenCount: 10, pageStart: 2 });
  });
});

describe('guards', () => {
  it('rejects documents that have headings but no body text', () => {
    expect(() => splitDocument(doc([h(1, 'Only a title')]))).toThrowError(/no body text/);
  });

  it('rejects documents that would create too many chunks', () => {
    const many = Array.from({ length: MAX_CHUNKS_PER_DOCUMENT + 5 }, (_, i) => [
      h(1, `S${i}`),
      p('text'),
    ]).flat();
    expect(() => splitDocument(doc(many))).toThrowError(/too large to index/);
  });
});
