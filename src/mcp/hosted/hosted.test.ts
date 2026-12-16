// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHostedServer } from './app';
import type { HostedServer } from './app';
import { isProjectId, projectIdFrom } from './files';

let dir: string;
let hosted: HostedServer;
let base: string;
const clients: Client[] = [];

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cd-hosted-'));
  hosted = createHostedServer({ dataDir: join(dir, 'projects'), publicUrl: 'https://co-draft.test/', maxBodyBytes: 200_000 });
  await new Promise<void>((done) => hosted.server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(hosted.server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close().catch(() => undefined)));
  await hosted.close();
  rmSync(dir, { recursive: true, force: true });
});

async function connect(): Promise<Client> {
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
  clients.push(client);
  return client;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call<T = any>(client: Client, name: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
  const text = result.content[0].text;
  if (result.isError) throw new Error(text);
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
}

const SHELL = {
  corners: [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }],
  thicknessMm: 300,
  material: 'porotherm30',
};

const wallCount = async (client: Client) => {
  const overview = await call(client, 'project_overview');
  return overview.floors.find((floor: { active: boolean }) => floor.active).contents.walls as number;
};
const idOf = (link: string) => projectIdFrom(link)!;
const getProject = (id: string) => fetch(`${base}/api/projects/${id}`);

describe('hosted Comfort Draft server', () => {
  it('offers the design tools but none that name a file on the server', async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(['walls_add_outline', 'heating_zones_add', 'design_check', 'project_link', 'project_resume', 'project_new']));
    for (const left of ['project_open', 'project_save', 'drawing_render']) expect(names).not.toContain(left);
    const csv = tools.find((tool) => tool.name === 'electrical_circuits_csv')!;
    expect(Object.keys(csv.inputSchema.properties ?? {})).not.toContain('path');
    for (const tool of tools) expect(JSON.stringify(tool.inputSchema)).not.toMatch(/"path"/);
  });

  it('tells the agent about the link, not about files', async () => {
    const client = await connect();
    const text = client.getInstructions() ?? '';
    expect(text).toContain('project_link');
    expect(text).not.toContain('project_save');
    expect(text).not.toContain('project_open');
  });

  it('keeps each session\'s project to itself', async () => {
    const a = await connect();
    const b = await connect();
    await call(a, 'walls_add_outline', SHELL);
    expect(await wallCount(a)).toBe(4);
    expect(await wallCount(b)).toBe(0);
    expect(hosted.sessionCount()).toBe(2);
  });

  it('saves every change under the project\'s id and serves it to the app', async () => {
    const client = await connect();
    expect(readdirSync(join(dir, 'projects'))).toEqual([]);
    await call(client, 'walls_add_outline', SHELL);
    const { link } = await call(client, 'project_link');
    expect(link).toMatch(/^https:\/\/co-draft\.test\/app\/#p=[A-Za-z0-9_-]{22}$/);
    const id = idOf(link);
    expect(isProjectId(id)).toBe(true);
    expect(existsSync(join(dir, 'projects', `${id}.json`))).toBe(true);

    const response = await getProject(id);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const project = (await response.json()) as { walls: unknown[]; zones: unknown[] };
    expect(project.walls).toHaveLength(4);
    expect(Array.isArray(project.zones)).toBe(true);

    // A later change is saved too.
    await call(client, 'walls_add', { walls: [{ from: { x: 5000, y: 0 }, to: { x: 5000, y: 6000 }, thicknessMm: 150 }] });
    expect(((await (await getProject(id)).json()) as { walls: unknown[] }).walls).toHaveLength(5);
  });

  it('writes nothing for a session that only looks, and does not tell where it keeps files', async () => {
    const client = await connect();
    const overview = await call(client, 'project_overview');
    expect(readdirSync(join(dir, 'projects'))).toEqual([]);
    expect(overview.file).toBeNull();
    expect(JSON.stringify(overview)).not.toContain(dir);
  });

  it('carries on a project from its link, in another session', async () => {
    const a = await connect();
    await call(a, 'walls_add_outline', SHELL);
    const { link } = await call(a, 'project_link');

    const b = await connect();
    expect(await wallCount(b)).toBe(0);
    await call(b, 'project_resume', { project: link });
    expect(await wallCount(b)).toBe(4);
    // The bare id works too, and changes go back to the same project.
    await call(b, 'walls_add', { walls: [{ from: { x: 5000, y: 0 }, to: { x: 5000, y: 6000 }, thicknessMm: 150 }] });
    expect(((await (await getProject(idOf(link))).json()) as { walls: unknown[] }).walls).toHaveLength(5);
    const c = await connect();
    await call(c, 'project_resume', { project: idOf(link) });
    expect(await wallCount(c)).toBe(5);
  });

  it('refuses to resume anything that is not a project of this server', async () => {
    const client = await connect();
    const unknown = 'A'.repeat(22);
    await expect(call(client, 'project_resume', { project: unknown })).rejects.toThrow(/No project with that link/);
    for (const bad of ['../../etc/passwd', '/etc/passwd', 'https://example.com/', '']) {
      await expect(call(client, 'project_resume', { project: bad })).rejects.toThrow(/Not a Comfort Draft project link/);
    }
  });

  it('starts a new project under a new link and leaves the old one as it was', async () => {
    const client = await connect();
    await call(client, 'walls_add_outline', SHELL);
    const first = idOf((await call(client, 'project_link')).link);
    await call(client, 'project_new');
    expect(await wallCount(client)).toBe(0);
    const second = idOf((await call(client, 'project_link')).link);
    expect(second).not.toBe(first);
    expect(((await (await getProject(first)).json()) as { walls: unknown[] }).walls).toHaveLength(4);
    // Work after project_new goes to the new project only.
    await call(client, 'walls_add_outline', { ...SHELL, corners: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }] });
    expect(((await (await getProject(first)).json()) as { walls: unknown[] }).walls).toHaveLength(4);
    expect(((await (await getProject(second)).json()) as { walls: unknown[] }).walls).toHaveLength(4);
  });

  it('can start from the sample house', async () => {
    const client = await connect();
    await call(client, 'project_new', { generate_sample: true });
    const id = idOf((await call(client, 'project_link')).link);
    expect(((await (await getProject(id)).json()) as { walls: unknown[] }).walls.length).toBeGreaterThan(5);
  });

  it('answers 404 for a project that does not exist or an id that is none', async () => {
    for (const id of ['A'.repeat(22), 'short', '..%2F..%2Fetc%2Fpasswd', '%2e%2e', 'a'.repeat(23)]) {
      expect((await getProject(id)).status, id).toBe(404);
    }
    expect((await fetch(`${base}/api/projects/`)).status).toBe(404);
    expect((await fetch(`${base}/nothing`)).status).toBe(404);
  });

  it('only lets the app read projects, and only from another origin if told to', async () => {
    const client = await connect();
    await call(client, 'walls_add_outline', SHELL);
    const id = idOf((await call(client, 'project_link')).link);
    expect((await fetch(`${base}/api/projects/${id}`, { method: 'DELETE' })).status).toBe(405);
    expect((await getProject(id)).headers.get('access-control-allow-origin')).toBeNull();
  });

  it('rejects a request that is too large, an unknown session and a call with no session', async () => {
    const big = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filler: 'x'.repeat(300_000) }) });
    expect(big.status).toBe(413);
    const unknown = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'Mcp-Session-Id': 'nope' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(unknown.status).toBe(404);
    const none = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    expect(none.status).toBe(400);
    expect((await fetch(`${base}/healthz`)).status).toBe(200);
  });
});

describe('hosted server limits', () => {
  async function start(options: { maxSessions?: number; idleMs?: number }) {
    await hosted.close();
    hosted = createHostedServer({ dataDir: join(dir, 'projects'), publicUrl: 'https://co-draft.test', ...options });
    await new Promise<void>((done) => hosted.server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(hosted.server.address() as AddressInfo).port}`;
  }

  it('refuses new sessions past the limit, and takes them again as others close', async () => {
    await start({ maxSessions: 1 });
    const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`));
    const first = new Client({ name: 'test', version: '0' });
    await first.connect(transport);
    clients.push(first);
    await expect(connect()).rejects.toThrow();
    // Ending the session (the DELETE a client sends when it is done) frees its place.
    await transport.terminateSession();
    await vi.waitFor(() => expect(hosted.sessionCount()).toBe(0));
    await connect();
    expect(hosted.sessionCount()).toBe(1);
  });

  it('closes a session nobody uses, and keeps its project', async () => {
    await start({ idleMs: 60 });
    const client = await connect();
    await call(client, 'walls_add_outline', SHELL);
    const id = idOf((await call(client, 'project_link')).link);
    await vi.waitFor(() => expect(hosted.sessionCount()).toBe(0), { timeout: 3000 });
    await expect(call(client, 'project_overview')).rejects.toThrow();
    expect(((await (await getProject(id)).json()) as { walls: unknown[] }).walls).toHaveLength(4);
  });
});

describe('project links', () => {
  it('reads the id from a link or a bare id, and from nothing else', () => {
    const id = 'abcdefghijklmnopqrstuv';
    expect(projectIdFrom(id)).toBe(id);
    expect(projectIdFrom(`https://co-draft.eu/app/#p=${id}`)).toBe(id);
    expect(projectIdFrom(`  https://co-draft.eu/app/?x=1&p=${id}  `)).toBe(id);
    expect(projectIdFrom(`https://co-draft.eu/app/#p=${id}extra`)).toBeNull();
    expect(projectIdFrom('../etc/passwd')).toBeNull();
    expect(projectIdFrom('')).toBeNull();
  });
});
