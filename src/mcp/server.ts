/**
 * Comfort Draft MCP server (stdio). Lets an agent build a building-services model — walls,
 * heating, ventilation, plumbing, electrical, tiles, ceilings, furniture — by calling tools, and
 * saves it as a project file the web app opens.
 *
 *   npm run mcp -- --project /path/to/house.json
 *
 * stdout carries the protocol, so anything else must go to stderr.
 */
import './nodeEnv';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { SERVER_INSTRUCTIONS } from './instructions';
import { ProjectSession } from './session';
import { invoke } from './tools/framework';
import { ALL_TOOLS } from './tools/index';

console.log = (...args: unknown[]) => console.error(...args);
console.info = console.log;
console.warn = (...args: unknown[]) => console.error(...args);

export function createServer(session: ProjectSession): McpServer {
  const server = new McpServer({ name: 'comfort-draft', version: '0.1.0' }, { instructions: SERVER_INSTRUCTIONS });
  for (const tool of ALL_TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: { readOnlyHint: !tool.mutates, destructiveHint: false, idempotentHint: false, openWorldHint: false },
      },
      (args: z.infer<z.ZodObject<typeof tool.input>>) => invoke(tool, args, { session }),
    );
  }
  return server;
}

function projectPathFromArgs(argv: string[]): string | undefined {
  const index = argv.indexOf('--project');
  if (index >= 0 && argv[index + 1]) return argv[index + 1];
  return process.env.COMFORT_DRAFT_PROJECT || undefined;
}

async function main() {
  const session = new ProjectSession();
  const path = projectPathFromArgs(process.argv.slice(2));
  if (path) session.attach(path);
  const server = createServer(session);
  await server.connect(new StdioServerTransport());
  console.error(`comfort-draft MCP server ready${session.path ? ` (project: ${session.path})` : ' (no project file attached)'}`);
}

// Not run when imported by the tests.
if (!process.env.VITEST) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
