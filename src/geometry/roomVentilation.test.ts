import { describe, expect, it } from 'vitest';
import type { Point, RoomDefinition, VentDeflector, Wall } from '../types';
import { calculateRoomVentilation, guessRoomKind, isShort, SUPPLY_M3H_PER_M2 } from './roomVentilation';
import { isPointInPolygon } from './ventZones';

const wall = (id: string, ax: number, ay: number, bx: number, by: number, thicknessMm = 200): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thicknessMm });
// Two rooms side by side: west 0–4000, east 4000–8000.
const house = [wall('n', 0, 0, 8000, 0), wall('e', 8000, 0, 8000, 6000), wall('s', 8000, 6000, 0, 6000), wall('w', 0, 6000, 0, 0), wall('p', 4000, 0, 4000, 6000, 100)];
const WEST: Point = { x: 1000, y: 1000 };
const EAST: Point = { x: 7000, y: 1000 };
const named = (anchor: Point, name: string, extra: Partial<RoomDefinition> = {}): RoomDefinition => ({ id: name, name, temperatureC: null, anchor, ...extra });
const valve = (position: Point, ductType: 'supply' | 'extract', airflowM3h: number): VentDeflector => ({
  id: `${ductType}-${position.x}-${airflowM3h}`,
  name: '',
  position,
  ductType,
  airflowM3h,
  airflowLabelPosition: 'top',
  distributionBoxId: null,
  ductWaypoints: null,
  ductLengthMm: 0,
});
const run = (roomDefinitions: RoomDefinition[], deflectors: VentDeflector[] = []) => {
  const rows = calculateRoomVentilation({ walls: house, deflectors, roomDefinitions, zones: [], ventZones: [], indoorC: 20 });
  const at = (point: Point) => rows.find((row) => isPointInPolygon(point, { points: row.room.polygon }))!;
  return { rows, west: at(WEST), east: at(EAST) };
};

describe('guessRoomKind', () => {
  it('reads the type from English, German and Czech names, ignoring case and accents', () => {
    expect(guessRoomKind('Master bedroom')).toBe('bedroom');
    expect(guessRoomKind('Schlafzimmer')).toBe('bedroom');
    expect(guessRoomKind('Ložnice')).toBe('bedroom');
    expect(guessRoomKind('KÜCHE')).toBe('kitchen');
    expect(guessRoomKind('Kuchyně')).toBe('kitchen');
    expect(guessRoomKind('Koupelna')).toBe('bathroom');
    expect(guessRoomKind('Gäste-WC')).toBe('wc');
    expect(guessRoomKind('Technical room')).toBe('utility');
    expect(guessRoomKind('Entry')).toBe('hall');
    expect(guessRoomKind('Předsíň')).toBe('hall');
    expect(guessRoomKind("Children's room")).toBe('bedroom');
    expect(guessRoomKind('Room 3')).toBeNull();
  });

  it('takes a name with a kitchen and a living room for an open-plan living room with a kitchen', () => {
    expect(guessRoomKind('Living room + kitchen')).toBe('livingKitchen');
    expect(guessRoomKind('Wohnzimmer mit Küche')).toBe('livingKitchen');
  });

  it('takes a bathroom with a WC for a bathroom', () => {
    expect(guessRoomKind('Bathroom + WC')).toBe('bathroom');
  });
});

describe('calculateRoomVentilation', () => {
  it('gives a supply room fresh air by its floor area, and counts only the supply valves in it', () => {
    const { west } = run([named(WEST, 'Bedroom')], [valve({ x: 1500, y: 1500 }, 'supply', 20), valve(EAST, 'supply', 99)]);
    expect(west.kind).toBe('bedroom');
    expect(west.kindGuessed).toBe(true);
    expect(west.needsSupply).toBe(true);
    expect(west.needsExtract).toBe(false);
    expect(west.requiredSupplyM3h).toBeCloseTo(west.room.areaM2 * SUPPLY_M3H_PER_M2, 6);
    expect(west.supplyM3h).toBe(20);
    expect(west.short).toBe(true);
  });

  it('takes a fixed airflow from an extract room, and is not short when the valves give it', () => {
    const { east } = run([named(EAST, 'Bathroom')], [valve({ x: 6000, y: 2000 }, 'extract', 45)]);
    expect(east.needsExtract).toBe(true);
    expect(east.requiredExtractM3h).toBe(45);
    expect(east.extractM3h).toBe(45);
    expect(east.short).toBe(false);
  });

  it('needs both sides in an open-plan living room with a kitchen', () => {
    const { west } = run([named(WEST, 'Living room + kitchen')]);
    expect(west.needsSupply && west.needsExtract).toBe(true);
    expect(west.requiredExtractM3h).toBe(45);
  });

  it('prefers the type and figures set for the room over the guess and the defaults', () => {
    const { west } = run([named(WEST, 'Bedroom', { kind: 'kitchen', requiredExtractM3h: 80 })]);
    expect(west.kind).toBe('kitchen');
    expect(west.kindGuessed).toBe(false);
    expect(west.requiredExtractM3h).toBe(80);
    expect(west.extractSet).toBe(true);
    expect(west.requiredSupplyM3h).toBe(0);
  });

  it('needs nothing in a room with no type, or one air only passes through', () => {
    const { west, east } = run([named(EAST, 'Hall')], [valve({ x: 1500, y: 1500 }, 'supply', 30)]);
    expect(west.kind).toBeNull();
    expect(west.requiredSupplyM3h + west.requiredExtractM3h).toBe(0);
    expect(west.supplyM3h).toBe(30);
    expect(west.short).toBe(false);
    expect(east.kind).toBe('hall');
    expect(east.needsSupply || east.needsExtract).toBe(false);
  });
});

describe('isShort', () => {
  it('allows a 5 % shortfall', () => {
    expect(isShort(96, 100)).toBe(false);
    expect(isShort(94, 100)).toBe(true);
    expect(isShort(0, 0)).toBe(false);
  });
});
