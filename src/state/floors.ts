import type { TFunction } from 'i18next';
import type { Floor } from '../types';

/**
 * A building's floors. The floor being worked on keeps its drawing in the store's usual
 * fields, so every tool works on it unchanged; the others' drawings wait, as saved, until
 * they're switched to. These are the fields that belong to a floor — everything drawn on
 * it. The rest (settings, the building's construction, the title block) is the project's.
 */
export const FLOOR_DATA_KEYS = [
  'background',
  'walls',
  'openings',
  'skylights',
  'roomDefinitions',
  'zones',
  'manifolds',
  'distributionBoxes',
  'deflectors',
  'ventZones',
  'waterSources',
  'sewerConnections',
  'fixtures',
  'electricalDevices',
  'electricalCircuits',
  'tileZones',
  'ceilingZones',
  'furniture',
] as const;

export type FloorDataKey = (typeof FLOOR_DATA_KEYS)[number];

/** A floor's drawing as saved: the persisted form of each of its fields. */
export type FloorData = Record<FloorDataKey, unknown>;

/** A floor with nothing drawn on it. */
export function emptyFloorData(): FloorData {
  const data = {} as FloorData;
  for (const key of FLOOR_DATA_KEYS) data[key] = key === 'background' ? null : [];
  return data;
}

/** Pick a floor's fields out of a (persisted) project. */
export function pickFloorData(source: Record<string, unknown>): FloorData {
  const data = {} as FloorData;
  for (const key of FLOOR_DATA_KEYS) data[key] = source[key] ?? (key === 'background' ? null : []);
  return data;
}

/** The ground floor every project starts with: one floor, no basement. */
export const GROUND_FLOOR_ID = 'floor-ground';
export const DEFAULT_FLOORS: Floor[] = [{ id: GROUND_FLOOR_ID, level: 0 }];

/** A project's floors as saved, made safe: at least one, levels unique, sorted bottom to top. */
export function hydrateFloors(raw: unknown): Floor[] {
  if (!Array.isArray(raw)) return DEFAULT_FLOORS;
  const seenIds = new Set<string>();
  const seenLevels = new Set<number>();
  const floors: Floor[] = [];
  for (const candidate of raw) {
    if (!candidate || typeof candidate !== 'object') continue;
    const { id, level, name } = candidate as Partial<Floor>;
    if (typeof id !== 'string' || seenIds.has(id) || typeof level !== 'number' || !Number.isInteger(level) || seenLevels.has(level)) continue;
    seenIds.add(id);
    seenLevels.add(level);
    floors.push({ id, level, ...(typeof name === 'string' && name.trim() ? { name } : {}) });
  }
  return floors.length > 0 ? floors.sort((a, b) => a.level - b.level) : DEFAULT_FLOORS;
}

/** The other floors' saved drawings, keeping only those of floors that exist. */
export function hydrateOtherFloorData(raw: unknown, floors: readonly Floor[], activeFloorId: string): Record<string, FloorData> {
  const result: Record<string, FloorData> = {};
  if (!raw || typeof raw !== 'object') return result;
  for (const floor of floors) {
    if (floor.id === activeFloorId) continue;
    const data = (raw as Record<string, unknown>)[floor.id];
    if (data && typeof data === 'object') result[floor.id] = pickFloorData(data as Record<string, unknown>);
  }
  return result;
}

/** 1st, 2nd, 3rd, 4th … 11th, 12th, 13th … 21st. */
function englishOrdinal(n: number): string {
  const lastTwo = n % 100;
  if (lastTwo >= 11 && lastTwo <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'}`;
}

/**
 * What a floor is called unless it's been given a name: counted the way the building's
 * floors are in each language — in English the ground floor is the 1st, the one above it
 * the 2nd, and below it the basement.
 */
export function defaultFloorName(level: number, t: TFunction): string {
  if (level === 0) return t('floors.ground');
  if (level > 0) return t('floors.upper', { n: level, m: level + 1, ordinal: englishOrdinal(level + 1) });
  if (level === -1) return t('floors.basement');
  return t('floors.lowerBasement', { k: -level });
}

export function floorName(floor: Floor, t: TFunction): string {
  return floor.name?.trim() || defaultFloorName(floor.level, t);
}
