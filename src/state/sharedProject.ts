import { FLOOR_DATA_KEYS } from './floors';
import { PROJECT_STORAGE_VERSION, UFH_STORE_STORAGE_KEY } from './projectStorage';

/**
 * Opening a project from a link: `https://co-draft.eu/app/#p=<id>`, which the hosted MCP server
 * hands out. The project is fetched from the server and put where the app keeps its project, the
 * way "Load project" does; the app then starts on it.
 */

const ID_IN_HASH = /^#(?:.*&)?p=([A-Za-z0-9_-]{22})(?:&.*)?$/;

/** The project id a page address's `#…` names, or null. */
export function sharedProjectId(hash: string): string | null {
  const match = ID_IN_HASH.exec(hash);
  return match ? match[1] : null;
}

const isFilled = (value: unknown): boolean => (Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined);

/** Whether a saved project holds anything: something drawn on any floor, or a floor plan image. */
export function projectHasContent(state: unknown): boolean {
  if (!state || typeof state !== 'object') return false;
  const project = state as Record<string, unknown>;
  const drawn = (floor: Record<string, unknown>) => FLOOR_DATA_KEYS.some((key) => isFilled(floor[key]));
  if (drawn(project)) return true;
  const others = project.otherFloorData;
  if (!others || typeof others !== 'object') return false;
  return Object.values(others as Record<string, unknown>).some((floor) => !!floor && typeof floor === 'object' && drawn(floor as Record<string, unknown>));
}

export type SharedProjectFailure =
  /** There is no project by that id: deleted, or the link is cut short. */
  | 'notFound'
  /** The server sent something that isn't a project. */
  | 'invalid'
  /** The server could not be reached, or failed. */
  | 'unavailable';

export type SharedProjectOutcome =
  /** The address has no project link. */
  | { kind: 'none' }
  /** The project is saved in the browser; the app has to start again to take it. */
  | { kind: 'imported' }
  /** The user chose to keep the project already in the browser. */
  | { kind: 'kept' }
  | { kind: 'failed'; reason: SharedProjectFailure };

export interface SharedProjectDeps {
  /** The page address's `#…`. */
  hash: string;
  storage: Pick<Storage, 'getItem' | 'setItem'>;
  fetchImpl: typeof fetch;
  /** Where the project server is: empty for the page's own origin. */
  apiBase: string;
  /** Whether the project in the browser holds work worth asking about. */
  hasWork: () => boolean;
  /** Asks whether the link's project may replace the work in the browser. */
  confirmReplace: () => boolean;
  /** Takes the project link out of the page address, so reloading doesn't fetch it again over later edits. */
  clearHash: () => void;
}

/**
 * Fetches the project the page's link names and saves it as the browser's project, after asking
 * if that replaces work. The address's link goes once it has been dealt with — opened or declined —
 * and stays after a failure, so the user can try again.
 */
export async function prepareSharedProject(deps: SharedProjectDeps): Promise<SharedProjectOutcome> {
  const id = sharedProjectId(deps.hash);
  if (!id) return { kind: 'none' };

  let response: Response;
  try {
    response = await deps.fetchImpl(`${deps.apiBase}/api/projects/${id}`, { headers: { Accept: 'application/json' }, cache: 'no-store' });
  } catch {
    return { kind: 'failed', reason: 'unavailable' };
  }
  if (response.status === 404) return { kind: 'failed', reason: 'notFound' };
  if (!response.ok) return { kind: 'failed', reason: 'unavailable' };

  let project: unknown;
  try {
    project = await response.json();
  } catch {
    return { kind: 'failed', reason: 'invalid' };
  }
  // The same test "Load project" applies to a file.
  if (!project || typeof project !== 'object' || !Array.isArray((project as { zones?: unknown }).zones)) return { kind: 'failed', reason: 'invalid' };

  if (deps.hasWork() && !deps.confirmReplace()) {
    deps.clearHash();
    return { kind: 'kept' };
  }
  deps.storage.setItem(UFH_STORE_STORAGE_KEY, JSON.stringify({ state: project, version: PROJECT_STORAGE_VERSION }));
  deps.clearHash();
  return { kind: 'imported' };
}
