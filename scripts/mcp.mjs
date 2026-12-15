#!/usr/bin/env node
/**
 * Starts the MCP server from any working directory:
 *
 *   node /path/to/comfort-draft/scripts/mcp.mjs --project /path/to/house.json
 *
 * vite-node resolves modules from its working directory, so this runs it from the repository
 * root, and forwards stdio untouched (the protocol runs over it). A relative --project path is
 * resolved against the directory this was started from, not the repository.
 */
import { spawn } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const at = args.indexOf('--project');
if (at >= 0 && args[at + 1]) args[at + 1] = resolve(process.cwd(), args[at + 1]);
if (process.env.COMFORT_DRAFT_PROJECT) process.env.COMFORT_DRAFT_PROJECT = resolve(process.cwd(), process.env.COMFORT_DRAFT_PROJECT);

const child = spawn(process.execPath, [join(root, 'node_modules/vite-node/vite-node.mjs'), join(root, 'src/mcp/server.ts'), '--', ...args], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 0)));
