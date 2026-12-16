import '../nodeEnv';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { createServer } from '../createServer';
import { ProjectSession } from '../session';
import { createHostedContext } from './context';
import { isProjectId, ProjectFiles } from './files';
import { hostedTools } from './tools';

export interface HostedOptions {
  /** Where the projects are kept, one JSON file each. */
  dataDir: string;
  /** Where the web app is, for the links handed out: `https://co-draft.eu`. */
  publicUrl: string;
  /** Allow the web app, served from another origin, to read projects (development). Same-origin needs none. */
  corsOrigin?: string;
  /** Most sessions open at once; past it, new ones are refused. */
  maxSessions?: number;
  /** A session nobody has used for this long, ms, is closed. Its project stays. */
  idleMs?: number;
  /** Largest request body accepted, bytes. */
  maxBodyBytes?: number;
}

export interface HostedServer {
  server: Server;
  /** How many MCP sessions are open. */
  sessionCount(): number;
  close(): Promise<void>;
}

interface Live {
  transport: StreamableHTTPServerTransport;
  mcp: McpServer;
  lastUsed: number;
}

class BodyTooLarge extends Error {}

function readBody(req: IncomingMessage, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        // Stop collecting; the caller answers 413 and closes the connection, which ends the upload.
        chunks.length = 0;
        req.pause();
        reject(new BodyTooLarge());
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res: ServerResponse, status: number, body: string, type = 'text/plain; charset=utf-8'): void {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(body);
}

/** A JSON-RPC error, which is what an MCP client expects back from /mcp. */
function rpcError(res: ServerResponse, status: number, message: string): void {
  send(res, status, JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }), 'application/json');
}

/**
 * The hosted Comfort Draft server: MCP over HTTP at /mcp, where each session works on its own
 * project kept on the server, and GET /api/projects/<id> for the web app to fetch a project by
 * the id in its link. Knowing the id is the only access check.
 */
export function createHostedServer(options: HostedOptions): HostedServer {
  const files = new ProjectFiles(options.dataDir);
  const maxSessions = options.maxSessions ?? 200;
  const idleMs = options.idleMs ?? 60 * 60 * 1000;
  const maxBody = options.maxBodyBytes ?? 4 * 1024 * 1024;
  const tools = hostedTools();
  const sessions = new Map<string, Live>();

  function forget(id: string): void {
    sessions.delete(id);
  }

  async function open(): Promise<Live> {
    const session = new ProjectSession();
    const hosted = createHostedContext(session, files, options.publicUrl);
    const mcp = createServer(session, { tools, hosted });
    const live: Live = { transport: undefined as never, mcp, lastUsed: Date.now() };
    live.transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => {
        sessions.set(id, live);
      },
    });
    live.transport.onclose = () => {
      if (live.transport.sessionId) forget(live.transport.sessionId);
    };
    await mcp.connect(live.transport);
    return live;
  }

  async function handleMcp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? '';
    if (method !== 'POST' && method !== 'GET' && method !== 'DELETE') {
      res.setHeader('Allow', 'POST, GET, DELETE');
      return rpcError(res, 405, 'Method not allowed.');
    }
    const header = req.headers['mcp-session-id'];
    const sessionId = Array.isArray(header) ? header[0] : header;

    let body: unknown;
    if (method === 'POST') {
      let raw: string;
      try {
        raw = await readBody(req, maxBody);
      } catch (error) {
        if (error instanceof BodyTooLarge) {
          res.setHeader('Connection', 'close');
          res.once('finish', () => req.destroy());
          return rpcError(res, 413, 'The request is too large.');
        }
        throw error;
      }
      try {
        body = JSON.parse(raw);
      } catch {
        return rpcError(res, 400, 'The body is not JSON.');
      }
    }

    if (sessionId) {
      const live = sessions.get(sessionId);
      if (!live) return rpcError(res, 404, 'Unknown or expired session: start a new one.');
      live.lastUsed = Date.now();
      return live.transport.handleRequest(req, res, body);
    }
    if (method === 'POST' && isInitializeRequest(body)) {
      if (sessions.size >= maxSessions) return rpcError(res, 503, 'Too many sessions open. Try again later.');
      const live = await open();
      return live.transport.handleRequest(req, res, body);
    }
    return rpcError(res, 400, 'No session: send an initialize request first.');
  }

  function handleProject(req: IncomingMessage, res: ServerResponse, id: string): void {
    if (options.corsOrigin) res.setHeader('Access-Control-Allow-Origin', options.corsOrigin);
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET');
      res.writeHead(204).end();
      return;
    }
    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET, OPTIONS');
      return send(res, 405, 'Method not allowed.');
    }
    // An id that isn't one never reaches the disk; a missing project looks the same as an invalid id.
    if (!isProjectId(id) || !files.exists(id)) return send(res, 404, 'Not found.');
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    createReadStream(files.pathOf(id)).on('error', () => res.destroy()).pipe(res);
  }

  const server = createHttpServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    const project = /^\/api\/projects\/([^/]+)$/.exec(path);
    const handled = project
      ? Promise.resolve(handleProject(req, res, decodeURIComponent(project[1])))
      : path === '/mcp'
        ? handleMcp(req, res)
        : path === '/healthz'
          ? Promise.resolve(send(res, 200, 'ok'))
          : Promise.resolve(send(res, 404, 'Not found.'));
    handled.catch((error: unknown) => {
      console.error(error);
      if (!res.headersSent) send(res, 500, 'Server error.');
      else res.destroy();
    });
  });

  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [id, live] of sessions) {
      if (now - live.lastUsed > idleMs) {
        forget(id);
        void live.transport.close();
      }
    }
  }, Math.min(60_000, Math.max(10, idleMs / 2)));
  sweep.unref();

  return {
    server,
    sessionCount: () => sessions.size,
    async close() {
      clearInterval(sweep);
      await Promise.all([...sessions.values()].map((live) => live.transport.close()));
      sessions.clear();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
  };
}
