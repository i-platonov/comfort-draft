import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { z } from 'zod';
import { instructions } from './instructions';
import type { ProjectSession } from './session';
import type { HostedContext, ToolDef } from './tools/framework';
import { invoke } from './tools/framework';
import { ALL_TOOLS } from './tools/index';

export interface ServerOptions {
  /** The tools to offer; the whole set unless given. */
  tools?: readonly ToolDef[];
  /** Present on a hosted server: the project lives on the server and has a link. */
  hosted?: HostedContext;
}

/** An MCP server over `session`. Importing this changes nothing about the process; the stdio entry does that itself. */
export function createServer(session: ProjectSession, options: ServerOptions = {}): McpServer {
  const server = new McpServer({ name: 'comfort-draft', version: '0.1.0' }, { instructions: instructions(options.hosted ? 'hosted' : 'local') });
  for (const tool of options.tools ?? ALL_TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: { readOnlyHint: !tool.mutates, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      (args: z.infer<z.ZodObject<typeof tool.input>>) => invoke(tool, args, { session, hosted: options.hosted }),
    );
  }
  return server;
}
