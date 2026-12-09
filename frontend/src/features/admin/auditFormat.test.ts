import { describe, expect, it } from 'vitest';
import { safeQuery, summarizeDetails } from './auditFormat';

describe('safeQuery', () => {
  it('shows a short hash and the length, never text', () => {
    expect(safeQuery({ queryHash: 'abcdef0123456789', queryLength: 42 })).toBe(
      '#abcdef01 \u00b7 42 chars',
    );
  });

  it('is null when the entry has no question', () => {
    expect(safeQuery({})).toBeNull();
    expect(safeQuery({ queryHash: '' })).toBeNull();
    expect(safeQuery({ queryHash: 7 })).toBeNull();
  });

  it('copes with a missing length', () => {
    expect(safeQuery({ queryHash: 'abcdef0123' })).toBe('#abcdef01');
  });
});

describe('summarizeDetails', () => {
  it('leaves out the query fields and joins the rest', () => {
    expect(
      summarizeDetails({ queryHash: 'x', queryLength: 3, answered: true, reason: 'no match' }),
    ).toBe('answered: true, reason: no match');
  });

  it('is empty when there is nothing else', () => {
    expect(summarizeDetails({ queryHash: 'x', queryLength: 3 })).toBe('');
  });

  it('truncates long details', () => {
    const text = summarizeDetails({ note: 'a'.repeat(500) }, 40);
    expect(text).toHaveLength(40);
    expect(text.endsWith('\u2026')).toBe(true);
  });
});
