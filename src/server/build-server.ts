import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ServerContext } from './context';
import { connectionAccess } from './access/connection-access';
import { FULL_REACH, type ConnectionReach } from './access/reach';
import { registerTools } from './register-tools';

/** Nombre y versión que ve el cliente MCP en `initialize` (SPEC.md §7.5:
 *  `claude mcp add hebra -- hebra-mcp serve`). `reach` es lo que alcanza la conexión (D31); solo
 *  lo limita el conector remoto. */
export function buildMcpServer(
  ctx: ServerContext,
  version: string,
  reach: ConnectionReach = FULL_REACH
): McpServer {
  const access = connectionAccess(ctx, reach);
  const server = new McpServer(
    { name: 'hebra-mcp', version },
    { instructions: access.instructions }
  );
  registerTools(server, access.root, version, { access });
  return server;
}
