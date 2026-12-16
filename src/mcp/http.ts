/**
 * Comfort Draft MCP server over HTTP, for a connector in an AI chat app. Each session designs
 * its own project, kept on this server; the link it gives opens the project in the web app.
 *
 *   npm run mcp:http
 *
 * Settings, by environment: PORT (3000), COMFORT_DRAFT_DATA_DIR (./data/projects),
 * COMFORT_DRAFT_PUBLIC_URL (where the web app is; links point there), COMFORT_DRAFT_CORS_ORIGIN
 * (let a web app on another origin read projects; for development).
 */
import { resolve } from 'node:path';
import { createHostedServer } from './hosted/app';

async function main() {
  const port = Number(process.env.PORT ?? 3000);
  const dataDir = resolve(process.env.COMFORT_DRAFT_DATA_DIR ?? 'data/projects');
  const publicUrl = process.env.COMFORT_DRAFT_PUBLIC_URL ?? 'http://localhost:5173';
  const hosted = createHostedServer({ dataDir, publicUrl, corsOrigin: process.env.COMFORT_DRAFT_CORS_ORIGIN || undefined });
  await new Promise<void>((done) => hosted.server.listen(port, done));
  console.log(`comfort-draft MCP (HTTP) on :${port} — projects in ${dataDir}, links to ${publicUrl}`);
  const stop = () => void hosted.close().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

// Not run when imported by the tests.
if (!process.env.VITEST) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
