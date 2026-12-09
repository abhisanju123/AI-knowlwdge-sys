import { pino, type LoggerOptions } from 'pino';
import { env } from '../config/env.js';

/** Log fields that may carry credentials. They are always replaced before being written. */
export const REDACTED_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  '*.apiKey',
  '*.api_key',
  '*.keyHash',
  '*.key_hash',
  'apiKey',
  'keyHash',
];

const STDOUT_FD = 1;
const STDERR_FD = 2;
const destination = env.LOG_STREAM === 'stderr' ? STDERR_FD : STDOUT_FD;
const prettyLogs = env.NODE_ENV === 'development';

const options: LoggerOptions = {
  level: env.LOG_LEVEL,
  // Never write credentials to logs.
  redact: { paths: REDACTED_PATHS, censor: '[REDACTED]' },
  // Human-readable logs in development, structured JSON everywhere else.
  ...(prettyLogs
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'SYS:HH:MM:ss',
            ignore: 'pid,hostname',
            destination,
          },
        },
      }
    : {}),
};

export const logger =
  !prettyLogs && destination === STDERR_FD
    ? pino(options, pino.destination({ dest: STDERR_FD, sync: true }))
    : pino(options);
