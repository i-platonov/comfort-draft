import type { TFunction } from 'i18next';
import type { ConstructionSettings, Floor, Opening, RoomDefinition, Skylight, VentDeflector, VentZone, Wall, Zone } from '../types';
import { detectRooms, resolveRoom } from '../geometry/rooms';
import { floorFootprint, type FloorContext, type FloorNeighbour } from '../geometry/floorStack';
import { calculateHeatLoss, type HeatLossResult } from '../geometry/heatLoss';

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
    const { id, level, name, heated } = candidate as Partial<Floor>;
    if (typeof id !== 'string' || seenIds.has(id) || typeof level !== 'number' || !Number.isInteger(level) || seenLevels.has(level)) continue;
    seenIds.add(id);
    seenLevels.add(level);
    floors.push({
      id,
      level,
      ...(typeof name === 'string' && name.trim() ? { name } : {}),
      ...(typeof heated === 'boolean' ? { heated } : {}),
    });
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

/** Whether a floor is heated: as set, else every floor from the ground up and no basement. */
export function isFloorHeated(floor: Floor): boolean {
  return floor.heated ?? floor.level >= 0;
}

/** What one floor holds that its heat loss depends on. */
export interface FloorDrawing {
  floor: Floor;
  walls: Wall[];
  openings: Opening[];
  skylights: Skylight[];
  deflectors: VentDeflector[];
  zones: Zone[];
  ventZones: VentZone[];
  roomDefinitions: RoomDefinition[];
}

interface FloorSource {
  floors: Floor[];
  activeFloorId: string;
  otherFloorData: Record<string, FloorData>;
  walls: Wall[];
  openings: Opening[];
  skylights: Skylight[];
  deflectors: VentDeflector[];
  zones: Zone[];
  ventZones: VentZone[];
  roomDefinitions: RoomDefinition[];
}

const list = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

/**
 * Every floor's drawing, bottom to top: the floor being worked on from the store, the others
 * as saved — which holds all the heat loss reads of them (walls, openings, zone outlines and
 * temperatures, valve airflows).
 */
export function floorDrawings(state: FloorSource): FloorDrawing[] {
  return state.floors.map((floor) => {
    if (floor.id === state.activeFloorId) {
      const { walls, openings, skylights, deflectors, zones, ventZones, roomDefinitions } = state;
      return { floor, walls, openings, skylights, deflectors, zones, ventZones, roomDefinitions };
    }
    const data = state.otherFloorData[floor.id];
    return {
      floor,
      walls: list<Wall>(data?.walls),
      openings: list<Opening>(data?.openings),
      skylights: list<Skylight>(data?.skylights),
      deflectors: list<VentDeflector>(data?.deflectors),
      zones: list<Zone>(data?.zones),
      ventZones: list<VentZone>(data?.ventZones),
      roomDefinitions: list<RoomDefinition>(data?.roomDefinitions),
    };
  });
}

/** A floor as its neighbours see it: heated or not, its outline and its rooms' temperatures. Null for a floor with no walls. */
function asNeighbour(drawing: FloorDrawing, indoorC: number): FloorNeighbour | null {
  if (drawing.walls.length === 0) return null;
  const rooms = detectRooms(drawing.walls).map((room) => ({
    polygon: room.polygon,
    temperatureC: resolveRoom(room, drawing.roomDefinitions, drawing.zones, drawing.ventZones, indoorC).temperatureC,
  }));
  return { heated: isFloorHeated(drawing.floor), footprint: floorFootprint(drawing.walls), rooms };
}

/**
 * Where a floor stands in the building: the floor under it (none, on the lowest), the floor
 * over it (none, under the roof) and whether it is below ground. A floor with nothing drawn on
 * it yet counts as not there.
 */
export function floorContextFor(drawings: readonly FloorDrawing[], floorId: string, indoorC: number): FloorContext {
  const index = drawings.findIndex((drawing) => drawing.floor.id === floorId);
  const floor = drawings[index]?.floor;
  if (!floor) return { below: null, above: null, belowGround: false, heated: true };
  const nearest = (step: -1 | 1) => {
    for (let i = index + step; i >= 0 && i < drawings.length; i += step) {
      if (drawings[i].walls.length > 0) return asNeighbour(drawings[i], indoorC);
    }
    return null;
  };
  return { below: nearest(-1), above: nearest(1), belowGround: floor.level < 0, heated: isFloorHeated(floor) };
}

/** Each floor's heat loss, bottom to top, and the building's: the sum over its floors. */
export function buildingHeatLoss(
  state: FloorSource,
  construction: ConstructionSettings,
  indoorC: number,
  outdoorC: number,
): { floors: Array<{ floor: Floor; result: HeatLossResult }>; totalW: number; floorAreaM2: number } {
  const drawings = floorDrawings(state);
  const floors = drawings
    .filter((drawing) => drawing.walls.length > 0)
    .map((drawing) => ({
      floor: drawing.floor,
      result: calculateHeatLoss({
        walls: drawing.walls,
        openings: drawing.openings,
        skylights: drawing.skylights,
        deflectors: drawing.deflectors,
        construction,
        indoorC,
        outdoorC,
        floorContext: floorContextFor(drawings, drawing.floor.id, indoorC),
      }),
    }));
  return {
    floors,
    totalW: floors.reduce((sum, entry) => sum + entry.result.totalW, 0),
    floorAreaM2: floors.filter((entry) => !entry.result.unheated).reduce((sum, entry) => sum + entry.result.floorAreaM2, 0),
  };
}

function polygonAreaM2(points: ReadonlyArray<{ x: number; y: number }>): number {
  let sum = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    sum += p.x * q.y - q.x * p.y;
  });
  return Math.abs(sum) / 2 / 1e6;
}

/** Σ area × weight of the heating zones on the other heated floors, m²: their share of the house heat-loss figure. */
export function otherFloorsZoneWeightM2(state: Pick<FloorSource, 'floors' | 'activeFloorId' | 'otherFloorData'>): number {
  let sum = 0;
  for (const floor of state.floors) {
    if (floor.id === state.activeFloorId || !isFloorHeated(floor)) continue;
    for (const zone of list<Partial<Zone>>(state.otherFloorData[floor.id]?.zones)) {
      if (zone.mergedIntoZoneId || !Array.isArray(zone.polygon?.points)) continue;
      sum += polygonAreaM2(zone.polygon.points) * Math.max(0, typeof zone.heatLossWeight === 'number' ? zone.heatLossWeight : 1);
    }
  }
  return sum;
}
