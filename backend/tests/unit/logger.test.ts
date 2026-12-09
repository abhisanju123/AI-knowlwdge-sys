import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { REDACTED_PATHS } from '../../src/shared/logger.js';

function captureLogs(write: (line: string) => void) {
  return pino({ redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' } }, { write });
}

describe('logger redaction', () => {
  it('never writes API keys, key hashes or cookies', () => {
    const lines: string[] = [];
    const log = captureLogs((line) => lines.push(line));

    log.info(
      {
        req: {
          headers: {
            authorization: 'Bearer ska_SECRET_IN_AUTH_HEADER',
            'x-api-key': 'ska_SECRET_IN_X_API_KEY',
            cookie: 'session=SECRET_COOKIE',
          },
        },
        res: { headers: { 'set-cookie': 'session=SECRET_SET_COOKIE' } },
        apiKey: 'ska_SECRET_TOP_LEVEL',
        keyHash: 'SECRET_HASH_TOP_LEVEL',
        row: { api_key: 'ska_SECRET_NESTED', key_hash: 'SECRET_HASH_NESTED' },
      },
      'request completed',
    );

    const output = lines.join('');
    expect(output).not.toMatch(/SECRET/);
    expect(output).toContain('[REDACTED]');
  });
});
