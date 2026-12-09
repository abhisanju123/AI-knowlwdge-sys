import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Router, type Request, type Response } from 'express';
import { auditContext } from '../audit/audit.service.js';
import { requirePrincipal } from '../auth/principal.js';
import { createMcpServer } from './mcp.server.js';

export const mcpRouter = Router();

/**
 * MCP over Streamable HTTP, stateless: every request gets its own server and transport, which
 * are closed when the response ends. There is no session to hijack or to outlive a revoked key.
 *
 * The router is mounted after `authenticate`, so `req.principal` was built from the API key on
 * this very request. That principal is the only identity the tools ever see.
 */
async function handleMcpRequest(req: Request, res: Response): Promise<void> {
  const principal = requirePrincipal(req);
  const audit = auditContext(req);

  const server = createMcpServer(() => Promise.resolve({ principal, audit }));
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}

function methodNotAllowed(_req: Request, res: Response): void {
  res.setHeader('Allow', 'POST');
  res.status(405).json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'Method not allowed. Send MCP messages with POST.' },
    id: null,
  });
}

// POST /api/v1/mcp -> one MCP JSON-RPC message (initialize, tools/list, tools/call, ...)
mcpRouter.post('/', handleMcpRequest);
// No server-initiated streams and no sessions: GET (SSE) and DELETE (end session) are refused.
mcpRouter.all('/', methodNotAllowed);
