import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

/** 16 random bytes in base64url: 128 bits, so a link can't be guessed. */
const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

export function isProjectId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

/**
 * The id a link or a bare id names, or null: `https://co-draft.eu/app/#p=<id>`, `…?p=<id>` or
 * the id itself. Anything else (a path, a longer string) is not an id, so it can't reach the disk.
 */
export function projectIdFrom(ref: string): string | null {
  const text = ref.trim();
  if (isProjectId(text)) return text;
  const match = /[#?&]p=([A-Za-z0-9_-]{22})(?![A-Za-z0-9_-])/.exec(text);
  return match ? match[1] : null;
}

/** The server's projects: one JSON file each, named by its id, in one folder. */
export class ProjectFiles {
  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  newId(): string {
    return randomBytes(16).toString('base64url');
  }

  /** Where a project is kept. Only ever for a valid id, so no name can climb out of the folder. */
  pathOf(id: string): string {
    if (!isProjectId(id)) throw new Error('Not a project id.');
    return join(this.dir, `${id}.json`);
  }

  exists(id: string): boolean {
    return isProjectId(id) && existsSync(this.pathOf(id));
  }
}
