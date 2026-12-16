import { describe, expect, it, vi } from 'vitest';
import { PROJECT_STORAGE_VERSION, UFH_STORE_STORAGE_KEY } from './projectStorage';
import { prepareSharedProject, projectHasContent, sharedProjectId } from './sharedProject';
import type { SharedProjectDeps } from './sharedProject';

const ID = 'LDQrraP0AZbfs6rsRgy2fg';
const PROJECT = { zones: [], walls: [{ id: 'w1' }], schemaVersion: 8 };

function respond(status: number, body: unknown): typeof fetch {
  return vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as unknown as typeof fetch;
}

function setup(overrides: Partial<SharedProjectDeps> = {}) {
  const saved = new Map<string, string>();
  const deps: SharedProjectDeps = {
    hash: `#p=${ID}`,
    storage: { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => void saved.set(key, value) },
    fetchImpl: respond(200, PROJECT),
    apiBase: '',
    hasWork: () => false,
    confirmReplace: vi.fn(() => true),
    clearHash: vi.fn(),
    ...overrides,
  };
  return { deps, saved };
}

describe('sharedProjectId', () => {
  it('reads the id from the address\'s hash', () => {
    expect(sharedProjectId(`#p=${ID}`)).toBe(ID);
    expect(sharedProjectId(`#lang=en&p=${ID}`)).toBe(ID);
    expect(sharedProjectId(`#p=${ID}&x=1`)).toBe(ID);
  });

  it('takes nothing else for an id', () => {
    for (const hash of ['', '#', '#p=', '#p=short', `#p=${ID}x`, `#xp=${ID}`, '#p=../../etc/passwd', `#q=${ID}`]) {
      expect(sharedProjectId(hash), hash).toBeNull();
    }
  });
});

describe('projectHasContent', () => {
  it('is false for an empty project and for what is no project', () => {
    expect(projectHasContent(null)).toBe(false);
    expect(projectHasContent('x')).toBe(false);
    expect(projectHasContent({ walls: [], zones: [], background: null, otherFloorData: {} })).toBe(false);
  });

  it('is true when anything is drawn on the floor in use, on another floor, or a plan image is set', () => {
    expect(projectHasContent({ walls: [{ id: 'w' }] })).toBe(true);
    expect(projectHasContent({ furniture: [{ id: 'f' }] })).toBe(true);
    expect(projectHasContent({ walls: [], otherFloorData: { up: { walls: [{ id: 'w' }] } } })).toBe(true);
    expect(projectHasContent({ walls: [], otherFloorData: { up: { walls: [] } } })).toBe(false);
    expect(projectHasContent({ background: { src: 'data:…' } })).toBe(true);
  });
});

describe('prepareSharedProject', () => {
  it('does nothing without a link', async () => {
    const { deps, saved } = setup({ hash: '' });
    expect(await prepareSharedProject(deps)).toEqual({ kind: 'none' });
    expect(deps.fetchImpl).not.toHaveBeenCalled();
    expect(saved.size).toBe(0);
  });

  it('saves the project the way "Load project" does, and takes the link from the address', async () => {
    const { deps, saved } = setup({ apiBase: 'http://localhost:3000' });
    expect(await prepareSharedProject(deps)).toEqual({ kind: 'imported' });
    expect(deps.fetchImpl).toHaveBeenCalledWith(`http://localhost:3000/api/projects/${ID}`, expect.objectContaining({ cache: 'no-store' }));
    expect(JSON.parse(saved.get(UFH_STORE_STORAGE_KEY)!)).toEqual({ state: PROJECT, version: PROJECT_STORAGE_VERSION });
    expect(deps.clearHash).toHaveBeenCalledTimes(1);
  });

  it('does not ask when the browser holds no work', async () => {
    const { deps } = setup({ hasWork: () => false });
    await prepareSharedProject(deps);
    expect(deps.confirmReplace).not.toHaveBeenCalled();
  });

  it('asks before replacing work, and replaces it if told to', async () => {
    const { deps, saved } = setup({ hasWork: () => true, confirmReplace: vi.fn(() => true) });
    expect(await prepareSharedProject(deps)).toEqual({ kind: 'imported' });
    expect(deps.confirmReplace).toHaveBeenCalledTimes(1);
    expect(saved.has(UFH_STORE_STORAGE_KEY)).toBe(true);
  });

  it('keeps the work, and takes the link away so a reload doesn\'t ask again, if told not to', async () => {
    const { deps, saved } = setup({ hasWork: () => true, confirmReplace: vi.fn(() => false) });
    expect(await prepareSharedProject(deps)).toEqual({ kind: 'kept' });
    expect(saved.size).toBe(0);
    expect(deps.clearHash).toHaveBeenCalledTimes(1);
  });

  it('reports a project that is not there', async () => {
    const { deps, saved } = setup({ fetchImpl: respond(404, 'Not found.'), hasWork: () => true });
    expect(await prepareSharedProject(deps)).toEqual({ kind: 'failed', reason: 'notFound' });
    expect(saved.size).toBe(0);
    expect(deps.confirmReplace).not.toHaveBeenCalled();
    // The link stays, so the failure can be tried again.
    expect(deps.clearHash).not.toHaveBeenCalled();
  });

  it('reports a server that fails or can\'t be reached', async () => {
    const down = setup({ fetchImpl: respond(500, 'oops') });
    expect(await prepareSharedProject(down.deps)).toEqual({ kind: 'failed', reason: 'unavailable' });
    const gone = setup({ fetchImpl: vi.fn(async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch });
    expect(await prepareSharedProject(gone.deps)).toEqual({ kind: 'failed', reason: 'unavailable' });
  });

  it('reports an answer that is no project, and does not save it', async () => {
    for (const body of ['not json', '[]', 'null', '{"walls":[]}', '{"zones":"no"}']) {
      const { deps, saved } = setup({ fetchImpl: respond(200, body), hasWork: () => true });
      expect(await prepareSharedProject(deps), body).toEqual({ kind: 'failed', reason: 'invalid' });
      expect(saved.size).toBe(0);
    }
  });
});
