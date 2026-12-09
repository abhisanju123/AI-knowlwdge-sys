import { randomUUID } from 'node:crypto';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { closePool } from '../../db/pool.js';
import { UnauthorizedError } from '../../shared/errors/AppError.js';
import { logger } from '../../shared/logger.js';
import { AuditAction, recordAudit } from '../audit/audit.service.js';
import { isWellFormedApiKey } from '../auth/apiKey.crypto.js';
import { authenticateApiKey } from '../auth/apiKey.service.js';
import { createMcpServer } from './mcp.server.js';
import type { McpCaller } from './mcp.tools.js';

/** Environment variable that carries the API key of the connection. */
export const MCP_API_KEY_ENV = 'MCP_API_KEY';

/** Marks audit rows written by this channel (there is no HTTP user agent or client address). */
export const STDIO_USER_AGENT = 'mcp-stdio';

type FailureReason = 'missing' | 'malformed' | 'invalid_or_inactive';

/**
 * Builds the caller resolver of the stdio channel. The API key comes from the environment of the
 * process that the MCP client (for example Claude Desktop) started, and is checked against the
 * database on EVERY call. The team is whatever the key is bound to; nothing a client sends can
 * change it, and a key that is revoked mid-session is refused on the next call.
 */
export function createStdioCallerResolver(rawKey: string | undefined): () => Promise<McpCaller> {
  return async () => {
    const requestId = randomUUID();

    let reason: FailureReason | null = null;
    if (!rawKey) reason = 'missing';
    else if (!isWellFormedApiKey(rawKey)) reason = 'malformed';

    const principal = rawKey && !reason ? await authenticateApiKey(rawKey) : null;
    if (!principal) {
      // The reason is for the audit trail only; the client always gets the same message.
      await recordAudit({
        requestId,
        userAgent: STDIO_USER_AGENT,
        action: AuditAction.AuthFailed,
        outcome: 'denied',
        metadata: { reason: reason ?? 'invalid_or_inactive', channel: STDIO_USER_AGENT },
      });
      throw new UnauthorizedError('Invalid or missing API key');
    }

    return {
      principal,
      audit: {
        requestId,
        ipAddress: undefined,
        userAgent: STDIO_USER_AGENT,
        apiKeyId: principal.apiKeyId,
        userId: principal.userId,
        teamId: principal.teamId,
      },
    };
  };
}

/**
 * Runs the MCP server on stdin/stdout until the client disconnects. stdout carries only MCP
 * messages, so everything else (logs, errors) goes to stderr. Refuses to start without a valid
 * key, so a misconfigured client fails visibly instead of connecting to a server that rejects
 * every call.
 */
export async function runStdioServer(): Promise<void> {
  const rawKey = process.env[MCP_API_KEY_ENV];
  // Keep the secret out of the environment of anything this process might spawn.
  delete process.env[MCP_API_KEY_ENV];

  const resolveCaller = createStdioCallerResolver(rawKey);
  try {
    await resolveCaller();
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      process.stderr.write(
        `Authentication failed: set ${MCP_API_KEY_ENV} to a valid, active API key.\n`,
      );
      await closePool();
      process.exitCode = 1;
      return;
    }
    throw err;
  }

  const server = createMcpServer(resolveCaller);
  let closing = false;
  const shutdown = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    try {
      await server.close();
      await closePool();
    } catch (err) {
      logger.error({ err }, 'Error while shutting down the MCP server');
    }
    process.exit(0);
  };

  // The client closes stdin to disconnect.
  process.stdin.on('end', () => void shutdown());
  process.stdin.on('close', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  await server.connect(new StdioServerTransport());
  logger.info('MCP stdio server ready');
}
