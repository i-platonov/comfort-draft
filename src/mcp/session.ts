import './nodeEnv';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { StoreApi } from 'zustand';
import { createUfhStore, mergePersistedStoreState, partializeStoreState } from '../state/store';
import type { PersistedStoreState, StoreState } from '../state/store';

/** A problem the agent can fix by calling again differently; reported as a tool error, not a crash. */
export class ToolError extends Error {}

/**
 * One design project held in memory, driven through the very store actions the UI calls, so
 * every derived number (spirals, leader and duct lengths, rooms, heat loss) is what the app
 * itself would work out. The project can be saved to, and opened from, the same JSON file the
 * app's "Save project" / "Load project" buttons use.
 */
export class ProjectSession {
  store: StoreApi<StoreState> = createUfhStore();
  /** Where the project is saved after every change, if anywhere. */
  path: string | null = null;
  /** Snapshots taken before each change, newest last, for `project_undo`. */
  private undoStack: PersistedStoreState[] = [];
  private static readonly UNDO_LIMIT = 30;

  get state(): StoreState {
    return this.store.getState();
  }

  /** The project exactly as the app saves it. */
  serialize(): PersistedStoreState {
    return partializeStoreState(this.state);
  }

  /** Replaces the project with a saved one (migrating older files the way the app does). */
  load(raw: unknown): void {
    if (!raw || typeof raw !== 'object' || !Array.isArray((raw as { zones?: unknown }).zones)) {
      throw new ToolError('Not a Comfort Draft project: expected the JSON the app saves with "Save project".');
    }
    const fresh = createUfhStore();
    const merged = mergePersistedStoreState(raw, fresh.getState());
    this.store = fresh;
    fresh.setState({ ...merged, designMode: 'construction', toolMode: 'select' });
  }

  /** Starts an empty project and lets go of the attached file, so the file is never overwritten by accident. */
  newProject(): void {
    this.store = createUfhStore();
    this.undoStack = [];
    this.path = null;
  }

  openFile(path: string): void {
    const file = resolve(path);
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      throw new ToolError(`Cannot read ${file}: ${(error as Error).message}`);
    }
    this.load(parsed);
    this.undoStack = [];
  }

  /** Writes the project to `path` (or the current path) atomically, so a half-written file is never left behind. */
  saveFile(path?: string): string {
    const file = resolve(path ?? this.path ?? '');
    if (!path && !this.path) throw new ToolError('No project file yet: give a path.');
    mkdirSync(dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify(this.serialize(), null, 2));
    renameSync(temp, file);
    this.path = file;
    return file;
  }

  /** Attaches a project file: opened if it exists, otherwise created on the first change. */
  attach(path: string): void {
    const file = resolve(path);
    if (existsSync(file)) this.openFile(file);
    this.path = file;
  }

  /** Runs `change` and keeps the result: snapshots first (for undo), saves after if a file is attached. */
  mutate<T>(change: () => T): T {
    const before = this.serialize();
    let result: T;
    try {
      result = change();
    } catch (error) {
      // A change that fails half way must not leave half a change behind.
      this.load(before);
      throw error;
    }
    this.undoStack.push(before);
    if (this.undoStack.length > ProjectSession.UNDO_LIMIT) this.undoStack.shift();
    if (this.path) this.saveFile();
    return result;
  }

  undo(): boolean {
    const previous = this.undoStack.pop();
    if (!previous) return false;
    const activeDesignMode = this.state.designMode;
    this.load(previous);
    this.store.setState({ designMode: activeDesignMode });
    if (this.path) this.saveFile();
    return true;
  }
}
