import type { AuditLogEntry } from './types';

/**
 * How a question is shown in the audit log. The server never stores the text of a question, only
 * a hash and the length, so this is all there is to show: enough to tell two entries apart or to
 * match one against a known question, without exposing what was asked.
 */
export function safeQuery(metadata: AuditLogEntry['metadata']): string | null {
  const hash = metadata.queryHash;
  if (typeof hash !== 'string' || hash.length === 0) return null;
  const length = metadata.queryLength;
  return typeof length === 'number' ? `#${hash.slice(0, 8)} \u00b7 ${length} chars` : `#${hash.slice(0, 8)}`;
}

const QUERY_KEYS = new Set(['queryHash', 'queryLength']);

/** The remaining details of an entry as a short "key: value" line. */
export function summarizeDetails(metadata: AuditLogEntry['metadata'], max = 120): string {
  const text = Object.entries(metadata)
    .filter(([key]) => !QUERY_KEYS.has(key))
    .map(([key, value]) => `${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(', ');
  return text.length > max ? `${text.slice(0, max - 1)}\u2026` : text;
}
