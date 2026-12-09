import type { ParsedDocument } from './parsers/types.js';

const MAX_SLUG_LENGTH = 80;
const MAX_TITLE_LENGTH = 200;
/** How many leading elements are scanned for an "Effective date" line. */
const HEADER_SCAN_ELEMENTS = 15;

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

/** "Travel & Expense Policy (2025)" -> "travel-expense-policy-2025" */
export function slugify(text: string): string {
  const slug = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, '');
  return slug || 'document';
}

/**
 * Document slugs are globally unique, so they are namespaced by the owning team. That way a
 * team can never learn that another team's restricted document exists by hitting a slug
 * collision.
 */
export function buildDocumentSlug(ownerTeamSlug: string, requested: string): string {
  const base = slugify(requested);
  return base.startsWith(`${ownerTeamSlug}-`) ? base : `${ownerTeamSlug}-${base}`;
}

function isRealDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

function toIso(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 2200 || !isRealDate(year, month, day)) return null;
  return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day
    .toString()
    .padStart(2, '0')}`;
}

function monthNumber(name: string): number | null {
  const lower = name.toLowerCase();
  const index = MONTHS.findIndex(
    (month) => month === lower || month.slice(0, 3) === lower.slice(0, 3),
  );
  return index === -1 || lower.length < 3 ? null : index + 1;
}

/**
 * Accepts "2025-03-01", "1 March 2025", "1st Mar 2025" and "March 1, 2025".
 * Slash dates are rejected on purpose: 03/04/2025 is ambiguous (US vs. EU).
 */
export function parseLooseDate(value: string): string | null {
  const text = value.trim().replace(/[.,;]+$/, '');

  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) return toIso(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([A-Za-z]{3,9})\.?,?\s+(\d{4})$/.exec(
    text,
  );
  if (dayFirst) {
    const month = monthNumber(dayFirst[2] ?? '');
    return month ? toIso(Number(dayFirst[3]), month, Number(dayFirst[1])) : null;
  }

  const monthFirst = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/.exec(text);
  if (monthFirst) {
    const month = monthNumber(monthFirst[1] ?? '');
    return month ? toIso(Number(monthFirst[3]), month, Number(monthFirst[2])) : null;
  }
  return null;
}

/** Looks for "Effective Date: 1 March 2025" in the first lines of the document. */
export function extractEffectiveDate(parsed: ParsedDocument): string | null {
  const fromFile = parsed.embeddedMetadata.effectiveDate;
  if (fromFile) {
    const parsedDate = parseLooseDate(fromFile);
    if (parsedDate) return parsedDate;
  }

  const lines = parsed.elements
    .slice(0, HEADER_SCAN_ELEMENTS)
    .flatMap((element) => element.text.split('\n'));
  for (const line of lines) {
    const match =
      /^[\s*_>#-]*effective(?:\s+(?:date|from))?[\s*_]*[:\-\u2013][\s*_]*(.+?)[\s*_]*$/i.exec(line);
    if (match?.[1]) {
      const date = parseLooseDate(match[1].replace(/[*_`]/g, ''));
      if (date) return date;
    }
  }
  return null;
}

/** Front matter title, then the first top-level heading, then the PDF title, then the file name. */
export function deriveTitle(parsed: ParsedDocument, filename: string): string {
  const candidates = [
    parsed.embeddedMetadata.title,
    parsed.elements.find((element) => element.kind === 'heading' && element.level === 1)?.text,
    parsed.elements.find((element) => element.kind === 'heading')?.text,
  ];
  const found = candidates.find((candidate) => candidate && candidate.trim() !== '');
  const fallback = filename
    .replace(/\.[^.]+$/, '')
    .replace(/[-_]+/g, ' ')
    .trim();
  return (
    (found ?? fallback ?? 'Untitled document').trim().slice(0, MAX_TITLE_LENGTH) ||
    'Untitled document'
  );
}
