import { describe, expect, it } from 'vitest';
import type { ConstructionSettings, Opening, Point, VentDeflector, Wall, Zone } from '../types';
import { DEFAULT_CONSTRUCTION } from '../state/construction';
import { calculateHeatLoss } from './heatLoss';
import { calculateRoomHeatLoss } from './roomHeatLoss';

const wall = (id: string, ax: number, ay: number, bx: number, by: number, extra: Partial<Wall> = {}): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thicknessMm: 300, ...extra });
const insulated = { insulation: { side: -1 as const, layers: [{ id: 'i', material: 'eps' as const, thicknessMm: 150 }] } };
/** An 8 × 6 m house to the wall centres, split by a 150 mm partition at x = 4000 into two rooms. */
const outside = [wall('n', 0, 0, 8000, 0, insulated), wall('e', 8000, 0, 8000, 6000, insulated), wall('s', 8000, 6000, 0, 6000, insulated), wall('w', 0, 6000, 0, 0, insulated)];
const partition = wall('p', 4000, 0, 4000, 6000, { thicknessMm: 150 });
const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const zone = (name: string, points: Point[], targetRoomTempC: number) => ({ id: name, name, polygon: { points }, targetRoomTempC }) as unknown as Zone;

const settings: ConstructionSettings = {
  ...DEFAULT_CONSTRUCTION,
  soklHeightMm: 300,
  plinthInsulation: { material: 'xps', thicknessMm: 100 },
  floorInsulation: { material: 'eps', thicknessMm: 120 },
  ceiling: { areaSqM: null, slopeDeg: 0, insulation: { material: 'glassWool', thicknessMm: 250 } },
  thermal: { ...DEFAULT_CONSTRUCTION.thermal, ventilation: 'natural' },
};
const openings: Opening[] = [
  { id: 'w1', kind: 'window', wallId: 'n', positionFraction: 0.2, widthMm: 1500, uw: 0.8 },
  { id: 'w2', kind: 'window', wallId: 'e', positionFraction: 0.5, widthMm: 1200 },
  { id: 'd1', kind: 'door', wallId: 's', positionFraction: 0.8, widthMm: 1000, uw: 1.1 },
];
const base = { walls: [...outside, partition], openings, skylights: [], deflectors: [], construction: settings, indoorC: 20, outdoorC: -12, zones: [], ventZones: [] };

describe('heat loss per room', () => {
  it('finds the rooms the walls enclose, with their clear areas', () => {
    const rooms = calculateRoomHeatLoss(base);
    expect(rooms).toHaveLength(2);
    const areas = rooms.map((room) => room.areaM2).sort((a, b) => a - b);
    // 4000 − 150 − 75 = 3775 wide, 6000 − 300 = 5700 deep, each.
    expect(areas[0]).toBeCloseTo(3.775 * 5.7, 6);
    expect(areas[1]).toBeCloseTo(3.775 * 5.7, 6);
  });

  it('adds up to the building total when every room is at the design temperature', () => {
    const rooms = calculateRoomHeatLoss(base);
    const building = calculateHeatLoss(base);
    const sum = rooms.reduce((total, room) => total + room.totalW, 0);
    expect(sum).toBeCloseTo(building.totalW, 3);
    expect(rooms.reduce((total, room) => total + room.ventilationW, 0)).toBeCloseTo(building.ventilation.heatW, 3);
    expect(rooms.every((room) => room.internalW === 0)).toBe(true);
  });

  it('adds up to the building total with a ring beam too', () => {
    const withBeam = { ...base, construction: { ...base.construction, ringBeam: { heightMm: 250, insulation: { material: 'eps' as const, thicknessMm: 100 } } } };
    const sum = calculateRoomHeatLoss(withBeam).reduce((total, room) => total + room.totalW, 0);
    expect(sum).toBeCloseTo(calculateHeatLoss(withBeam).totalW, 3);
    expect(sum).not.toBeCloseTo(calculateRoomHeatLoss(base).reduce((total, room) => total + room.totalW, 0), 0);
  });

  it('adds up to the building total with roof windows, placed and not', () => {
    const skylights = [
      { id: 's1', name: 'A', widthMm: 780, heightMm: 1180, uw: 1.1, position: { x: 2000, y: 3000 } },
      { id: 's2', name: 'B', widthMm: 1140, heightMm: 1180 },
    ];
    const rooms = calculateRoomHeatLoss({ ...base, skylights });
    expect(rooms.reduce((total, room) => total + room.totalW, 0)).toBeCloseTo(calculateHeatLoss({ ...base, skylights }).totalW, 3);
  });

  it('charges each window to the room behind it', () => {
    const withoutWindow = calculateRoomHeatLoss({ ...base, openings: openings.filter((o) => o.id !== 'w2') });
    const withWindow = calculateRoomHeatLoss(base);
    const east = (rooms: typeof withWindow) => rooms.find((room) => room.labelPoint.x > 4000)!;
    const west = (rooms: typeof withWindow) => rooms.find((room) => room.labelPoint.x < 4000)!;
    // The east wall's window adds to the east room's loss only.
    expect(east(withWindow).totalW).toBeGreaterThan(east(withoutWindow).totalW);
    expect(west(withWindow).totalW).toBeCloseTo(west(withoutWindow).totalW, 6);
  });

  it('takes a room\'s name and temperature from the heating zone in it, and passes heat to a cooler neighbour', () => {
    const zones = [zone('Bathroom', rect(4100, 200, 7800, 5800), 24), zone('Bedroom', rect(200, 200, 3900, 5800), 20)];
    const rooms = calculateRoomHeatLoss({ ...base, zones });
    const bathroom = rooms.find((room) => room.name === 'Bathroom')!;
    const bedroom = rooms.find((room) => room.name === 'Bedroom')!;
    expect(bathroom.temperatureC).toBe(24);
    expect(bathroom.named).toBe(true);
    // 6 m of partition, 5.7 m of it faced by both rooms, 2.6 m high, at the partition's U and a 4 K difference.
    expect(bathroom.internalW).toBeGreaterThan(0);
    expect(bathroom.internalW).toBeCloseTo(-bedroom.internalW, 9);
    const partitionU = 1 / (0.13 + 0.15 / 0.2 + 0.13);
    expect(bathroom.internalW).toBeCloseTo(5.7 * 2.6 * partitionU * 4, 6);
    // Warmer, so it loses more to outside as well.
    const plain = calculateRoomHeatLoss(base).find((room) => room.labelPoint.x > 4000)!;
    expect(bathroom.transmissionW).toBeGreaterThan(plain.transmissionW);
  });

  it('uses a room\'s own name and temperature before the heating zone\'s', () => {
    const zones = [zone('Bathroom', rect(4100, 200, 7800, 5800), 24)];
    const roomDefinitions = [{ id: 'r', name: 'Spa', temperatureC: 26, anchor: { x: 6000, y: 3000 } }];
    const rooms = calculateRoomHeatLoss({ ...base, zones, roomDefinitions });
    const spa = rooms.find((room) => room.name === 'Spa')!;
    expect(spa.temperatureC).toBe(26);
    expect(spa.named).toBe(true);
    expect(rooms.find((room) => room.name === 'Bathroom')).toBeUndefined();
  });

  it('numbers a room with no zone, at the indoor design temperature', () => {
    const [room] = calculateRoomHeatLoss({ ...base, walls: outside });
    expect(room.named).toBe(false);
    expect(room.name).toBe('1');
    expect(room.temperatureC).toBe(20);
  });

  it('with mechanical ventilation gives each room the supply valves in it', () => {
    const mechanical = { ...settings, thermal: { ...settings.thermal, ventilation: 'mechanical' as const, heatRecoveryPct: 80, supplyAirflowM3h: null } };
    const deflectors = [{ ductType: 'supply', airflowM3h: 100, position: { x: 2000, y: 3000 } }] as unknown as VentDeflector[];
    const rooms = calculateRoomHeatLoss({ ...base, construction: mechanical, deflectors });
    const west = rooms.find((room) => room.labelPoint.x < 4000)!;
    const east = rooms.find((room) => room.labelPoint.x > 4000)!;
    expect(west.ventilationW - east.ventilationW).toBeCloseTo(0.34 * 100 * 0.2 * 32, 6);
    expect(rooms.reduce((total, room) => total + room.totalW, 0)).toBeCloseTo(calculateHeatLoss({ ...base, construction: mechanical, deflectors }).totalW, 3);
  });

  it('is nothing without enclosed rooms', () => {
    expect(calculateRoomHeatLoss({ ...base, walls: outside.slice(0, 3) })).toEqual([]);
  });
});
