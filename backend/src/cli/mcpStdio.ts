import { fileURLToPath } from 'node:url';

/**
 * `npm run mcp:stdio` - the MCP server for desktop clients such as Claude Desktop, which start
 * it as a child process and talk to it over stdin/stdout.
 *
 * stdout is the protocol channel, so nothing else may ever be written to it. These settings
 * must be in place before any application module is loaded (the configuration and the logger
 * read them when they are first imported), which is why the server is imported dynamically.
 */
process.env.LOG_STREAM = 'stderr'; // logs -> stderr
// dotenv 17 printed a banner to stdout; 18's `dotenv/config` is quiet by default. Say so
// explicitly anyway, so a dotenv change can never corrupt the protocol channel.
process.env.DOTENV_CONFIG_QUIET = 'true';
// A desktop client starts the server from a directory the user does not control, so look for
// `backend/.env` next to this file (works from src/cli and dist/cli) unless a path is given.
process.env.DOTENV_CONFIG_PATH ??= fileURLToPath(new URL('../../.env', import.meta.url));

try {
  const { runStdioServer } = await import('../modules/mcp/mcp.stdio.js');
  await runStdioServer();
} catch (err: unknown) {
  process.stderr.write(
    `MCP server failed to start: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exitCode = 1;
}
