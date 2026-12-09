import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/config/env.js';

const validSource = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
  API_KEY_PEPPER: 'a-test-pepper-that-is-at-least-32-characters-long',
};

describe('parseEnv', () => {
  it('applies defaults for optional values', () => {
    const env = parseEnv(validSource);

    expect(env.PORT).toBe(4000);
    expect(env.OLLAMA_BASE_URL).toBe('http://localhost:11434');
    expect(env.CORS_ORIGINS).toEqual([]);
  });

  it('logs to stdout by default and accepts only stdout or stderr', () => {
    expect(parseEnv(validSource).LOG_STREAM).toBe('stdout');
    expect(parseEnv({ ...validSource, LOG_STREAM: 'stderr' }).LOG_STREAM).toBe('stderr');
    expect(() => parseEnv({ ...validSource, LOG_STREAM: 'file' })).toThrowError(/LOG_STREAM/);
  });

  it('parses a comma-separated CORS origin list', () => {
    const env = parseEnv({
      ...validSource,
      CORS_ORIGINS: 'http://localhost:5173, https://app.example.com',
    });

    expect(env.CORS_ORIGINS).toEqual(['http://localhost:5173', 'https://app.example.com']);
  });

  it('fails fast with a readable message when required values are missing or invalid', () => {
    expect(() => parseEnv({ PORT: 'abc' })).toThrowError(/DATABASE_URL/);
    expect(() => parseEnv({ ...validSource, PORT: 'abc' })).toThrowError(/PORT/);
    expect(() => parseEnv({ ...validSource, DATABASE_URL: 'http://not-postgres' })).toThrowError(
      /DATABASE_URL/,
    );
  });

  it('has safe defaults for rate limiting, proxies and the API docs', () => {
    const env = parseEnv(validSource);

    expect(env).toMatchObject({
      TRUST_PROXY_HOPS: 0,
      RATE_LIMIT_WINDOW_MS: 60_000,
      RATE_LIMIT_IP_MAX: 300,
      RATE_LIMIT_KEY_MAX: 120,
      RATE_LIMIT_ASK_MAX: 10,
      RATE_LIMIT_UPLOAD_MAX: 10,
    });
    // Not set: the app decides (docs on, except in production).
    expect(env.API_DOCS_ENABLED).toBeUndefined();
  });

  it('parses and validates the new API settings', () => {
    expect(parseEnv({ ...validSource, API_DOCS_ENABLED: 'false' }).API_DOCS_ENABLED).toBe(false);
    expect(parseEnv({ ...validSource, API_DOCS_ENABLED: 'true' }).API_DOCS_ENABLED).toBe(true);
    expect(parseEnv({ ...validSource, TRUST_PROXY_HOPS: '1' }).TRUST_PROXY_HOPS).toBe(1);

    expect(() => parseEnv({ ...validSource, API_DOCS_ENABLED: 'maybe' })).toThrowError(
      /API_DOCS_ENABLED/,
    );
    expect(() => parseEnv({ ...validSource, TRUST_PROXY_HOPS: '-1' })).toThrowError(
      /TRUST_PROXY_HOPS/,
    );
    expect(() => parseEnv({ ...validSource, TRUST_PROXY_HOPS: '99' })).toThrowError(
      /TRUST_PROXY_HOPS/,
    );
    expect(() => parseEnv({ ...validSource, RATE_LIMIT_ASK_MAX: '0' })).toThrowError(
      /RATE_LIMIT_ASK_MAX/,
    );
    expect(() => parseEnv({ ...validSource, RATE_LIMIT_WINDOW_MS: '10' })).toThrowError(
      /RATE_LIMIT_WINDOW_MS/,
    );
  });

  it('requires a long API_KEY_PEPPER so API key hashes cannot be left unpeppered', () => {
    expect(() => parseEnv({ DATABASE_URL: validSource.DATABASE_URL })).toThrowError(
      /API_KEY_PEPPER/,
    );
    expect(() => parseEnv({ ...validSource, API_KEY_PEPPER: 'too-short' })).toThrowError(
      /API_KEY_PEPPER/,
    );
  });
});
