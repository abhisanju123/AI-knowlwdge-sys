import { describe, expect, it } from 'vitest';
import {
  extractApiKey,
  generateApiKey,
  hashApiKey,
  isWellFormedApiKey,
} from '../../src/modules/auth/apiKey.crypto.js';

const PEPPER_A = 'pepper-a-pepper-a-pepper-a-pepper-a-1234';
const PEPPER_B = 'pepper-b-pepper-b-pepper-b-pepper-b-1234';

describe('generateApiKey', () => {
  it('creates well-formed, unique, high-entropy keys', () => {
    const first = generateApiKey();
    const second = generateApiKey();

    expect(isWellFormedApiKey(first.key)).toBe(true);
    expect(first.key).not.toBe(second.key);
    expect(first.key).toHaveLength(4 + 43); // "ska_" + 32 bytes in base64url
  });

  it('exposes only a short non-secret prefix', () => {
    const { key, prefix } = generateApiKey();

    expect(prefix).toHaveLength(12);
    expect(key.startsWith(prefix)).toBe(true);
    expect(prefix.length).toBeLessThan(key.length / 2);
  });
});

describe('hashApiKey', () => {
  it('is deterministic and never contains the key', () => {
    const { key } = generateApiKey();
    const hash = hashApiKey(key, PEPPER_A);

    expect(hashApiKey(key, PEPPER_A)).toBe(hash);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain(key);
  });

  it('depends on the server-side pepper', () => {
    const { key } = generateApiKey();

    expect(hashApiKey(key, PEPPER_A)).not.toBe(hashApiKey(key, PEPPER_B));
  });

  it('gives different keys different hashes', () => {
    expect(hashApiKey(generateApiKey().key, PEPPER_A)).not.toBe(
      hashApiKey(generateApiKey().key, PEPPER_A),
    );
  });
});

describe('isWellFormedApiKey', () => {
  it.each([
    ['empty', ''],
    ['wrong prefix', `xxx_${'a'.repeat(43)}`],
    ['too short', `ska_${'a'.repeat(42)}`],
    ['too long', `ska_${'a'.repeat(44)}`],
    ['illegal characters', `ska_${'a'.repeat(42)}!`],
    ['SQL-looking input', "ska_' OR '1'='1"],
  ])('rejects %s', (_label, value) => {
    expect(isWellFormedApiKey(value)).toBe(false);
  });
});

describe('extractApiKey', () => {
  const key = generateApiKey().key;

  it('reads a Bearer token (case-insensitive scheme)', () => {
    expect(extractApiKey({ authorization: `Bearer ${key}` })).toBe(key);
    expect(extractApiKey({ authorization: `bearer ${key}` })).toBe(key);
  });

  it('reads the X-API-Key header', () => {
    expect(extractApiKey({ 'x-api-key': key })).toBe(key);
  });

  it('prefers the Authorization header when both are present', () => {
    const other = generateApiKey().key;
    expect(extractApiKey({ authorization: `Bearer ${key}`, 'x-api-key': other })).toBe(key);
  });

  it('returns null when no usable credential is present', () => {
    expect(extractApiKey({})).toBeNull();
    expect(extractApiKey({ authorization: 'Basic dXNlcjpwYXNz' })).toBeNull();
    expect(extractApiKey({ authorization: 'Bearer' })).toBeNull();
    expect(extractApiKey({ 'x-api-key': '   ' })).toBeNull();
  });
});
