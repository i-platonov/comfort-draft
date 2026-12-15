import { ROOM_KINDS } from '../types';
import type { Point, RoomDefinition, RoomKind, VentDeflector, VentDuctType, VentZone, Wall, Zone } from '../types';
import { definitionFor, detectRooms, resolveRoom, type DetectedRoom } from './rooms';
import { isPointInPolygon } from './ventZones';

/**
 * The air each room needs against the air its valves give. A room's type says whether fresh air
 * is supplied to it (living rooms, bedrooms, studies), stale air is extracted from it (kitchen,
 * bathroom, WC, utility room), both (an open-plan living room with a kitchen) or neither (hall,
 * storage: air only passes through). Supply needs `SUPPLY_M3H_PER_M2` per square metre of floor;
 * extract a fixed airflow by type. A figure set for the room in the Ventilation workspace takes
 * precedence. The type is the room's own if set, else guessed from its name.
 */

export { ROOM_KINDS };
export type { RoomKind };

export function isRoomKind(value: unknown): value is RoomKind {
  return typeof value === 'string' && (ROOM_KINDS as readonly string[]).includes(value);
}

/** Fresh air for a supply room, m³/h per m² of floor. */
export const SUPPLY_M3H_PER_M2 = 1.5;

/** Stale air taken from an extract room, m³/h. */
export const EXTRACT_M3H: Partial<Record<RoomKind, number>> = {
  livingKitchen: 45,
  kitchen: 45,
  bathroom: 45,
  wc: 25,
  utility: 25,
};

const SUPPLY_KINDS: readonly RoomKind[] = ['living', 'livingKitchen', 'bedroom', 'study'];

/** Whether fresh air is supplied to a room of this type. */
export function kindNeedsSupply(kind: RoomKind | null): boolean {
  return kind !== null && SUPPLY_KINDS.includes(kind);
}

/** Whether stale air is extracted from a room of this type. */
export function kindNeedsExtract(kind: RoomKind | null): boolean {
  return kind !== null && EXTRACT_M3H[kind] !== undefined;
}

/** Highest airflow a room's own figure may be set to, m³/h. */
export const MAX_ROOM_AIRFLOW_M3H = 2000;

/** A room airflow that can be stored: 0 to `MAX_ROOM_AIRFLOW_M3H` m³/h. */
export function isValidRoomAirflow(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_ROOM_AIRFLOW_M3H;
}

/**
 * Word stems that give a room's type away, in English, German and Czech, without accents, each
 * matched at the start of a word. Checked in this order, so a "bathroom with WC" is a bathroom.
 * A name with both a kitchen and a living-room word is an open-plan living room with a kitchen.
 */
const KIND_WORDS: Array<[RoomKind, string[]]> = [
  ['bathroom', ['bath', 'shower', 'ensuite', 'bad', 'dusche', 'koupel', 'sprch']],
  ['wc', ['wc', 'toilet', 'lavatory', 'restroom', 'toilette', 'zachod']],
  ['kitchen', ['kitchen', 'kitchenette', 'kuche', 'kochnische', 'kuchyn', 'kuchyne', 'kuchynsk', 'kuchynk']],
  ['utility', ['utility', 'laundry', 'boiler', 'technical', 'plant', 'hauswirtschaft', 'waschkuche', 'technik', 'heizraum', 'technick', 'pradeln', 'kotel']],
  ['bedroom', ['bedroom', 'nursery', 'guest', 'kid', 'child', 'schlaf', 'kinder', 'gast', 'loznic', 'detsk']],
  ['study', ['study', 'office', 'library', 'arbeitszimmer', 'buro', 'pracovn', 'kancelar']],
  ['living', ['living', 'lounge', 'sitting', 'dining', 'family', 'wohn', 'esszimmer', 'obyvac', 'obyvak', 'jidel', 'pokoj']],
  ['hall', ['hall', 'hallway', 'corridor', 'entry', 'entrance', 'lobby', 'landing', 'stair', 'flur', 'diele', 'eingang', 'treppe', 'chodb', 'predsin', 'zadver', 'schodist']],
  ['storage', ['storage', 'store', 'pantry', 'closet', 'wardrobe', 'cloak', 'abstell', 'speis', 'vorrat', 'ankleide', 'spiz', 'komor', 'satn', 'sklad']],
];

/** Strip accents and case, so "Küche", "kuche" and "KÜCHE" read alike. */
function plainWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** The room type a name suggests, or null if it suggests none. */
export function guessRoomKind(name: string): RoomKind | null {
  const words = plainWords(name);
  const matches = (kind: RoomKind) => KIND_WORDS.find(([k]) => k === kind)![1].some((stem) => words.some((word) => word.startsWith(stem)));
  if (matches('kitchen') && matches('living')) return 'livingKitchen';
  return KIND_WORDS.find(([kind]) => matches(kind))?.[0] ?? null;
}

/** The fresh air a room of a type needs by default, m³/h (0 if it gets none). */
export function defaultSupplyM3h(kind: RoomKind | null, areaM2: number): number {
  return kindNeedsSupply(kind) ? Math.max(0, areaM2) * SUPPLY_M3H_PER_M2 : 0;
}

/** The stale air taken from a room of a type by default, m³/h (0 if none is). */
export function defaultExtractM3h(kind: RoomKind | null): number {
  return kind ? (EXTRACT_M3H[kind] ?? 0) : 0;
}

export interface RoomVentilation {
  room: DetectedRoom;
  /** The room's name, or its number when it has none (see `named`). */
  name: string;
  named: boolean;
  /** The room's type, or null when none is set and its name suggests none. */
  kind: RoomKind | null;
  /** Whether the type came from the name rather than being set. */
  kindGuessed: boolean;
  needsSupply: boolean;
  needsExtract: boolean;
  /** Fresh air the room needs, m³/h: its own figure if set, else its type's (0 if it gets none). */
  requiredSupplyM3h: number;
  requiredExtractM3h: number;
  /** Whether the required figures are the room's own. */
  supplySet: boolean;
  extractSet: boolean;
  /** The supply valves in the room, m³/h. */
  supplyM3h: number;
  /** The extract valves in the room, m³/h. */
  extractM3h: number;
  /** Whether a side the room needs gets less than it needs, beyond the tolerance. */
  short: boolean;
  /** The setting the type and figures are kept in, if the room has one. */
  definition?: RoomDefinition;
}

export interface RoomVentilationInput {
  walls: readonly Wall[];
  deflectors: readonly VentDeflector[];
  roomDefinitions: readonly RoomDefinition[];
  zones: readonly Zone[];
  ventZones: readonly VentZone[];
  indoorC: number;
}

/** Each room's ventilation: what it needs and what its valves give, on each side. */
export function calculateRoomVentilation(input: RoomVentilationInput): RoomVentilation[] {
  return detectRooms(input.walls).map((room) => {
    const resolved = resolveRoom(room, input.roomDefinitions, input.zones, input.ventZones, input.indoorC);
    const definition = definitionFor(room, input.roomDefinitions);
    const setKind = definition?.kind ?? null;
    const kind = setKind ?? (resolved.named ? guessRoomKind(resolved.name) : null);
    const needsSupply = kindNeedsSupply(kind);
    const needsExtract = kindNeedsExtract(kind);
    const inRoom = (point: Point) => isPointInPolygon(point, { points: room.polygon });
    const sum = (type: VentDuctType) =>
      input.deflectors
        .filter((deflector) => deflector.ductType === type && inRoom(deflector.position))
        .reduce((total, deflector) => total + Math.max(0, deflector.airflowM3h), 0);
    const supplyM3h = sum('supply');
    const extractM3h = sum('extract');
    const setSupply = definition?.requiredSupplyM3h ?? null;
    const setExtract = definition?.requiredExtractM3h ?? null;
    const requiredSupplyM3h = needsSupply ? (setSupply ?? defaultSupplyM3h(kind, room.areaM2)) : 0;
    const requiredExtractM3h = needsExtract ? (setExtract ?? defaultExtractM3h(kind)) : 0;
    return {
      room,
      name: resolved.name,
      named: resolved.named,
      kind,
      kindGuessed: setKind === null && kind !== null,
      needsSupply,
      needsExtract,
      requiredSupplyM3h,
      requiredExtractM3h,
      supplySet: needsSupply && setSupply !== null,
      extractSet: needsExtract && setExtract !== null,
      supplyM3h,
      extractM3h,
      short: (needsSupply && isShort(supplyM3h, requiredSupplyM3h)) || (needsExtract && isShort(extractM3h, requiredExtractM3h)),
      ...(definition ? { definition } : {}),
    };
  });
}

/** How far a room's air or heat may fall short of its need before it counts as short, as a share of the need. */
export const SHORTFALL_TOLERANCE = 0.05;

/** Whether what is delivered falls short of what is needed by more than the tolerance. */
export function isShort(delivered: number, required: number): boolean {
  return required > 0 && required - delivered > required * SHORTFALL_TOLERANCE;
}
