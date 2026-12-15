import { describe, expect, it } from 'vitest';
import type { Point, Wall, Zone } from '../types';
import { DEFAULT_CONSTRUCTION } from '../state/construction';
import { calculateRoomHeatLoss } from './roomHeatLoss';
import { zoneHeatDemand } from './zoneHeatDemand';

const wall = (id: string, ax: number, ay: number, bx: number, by: number, thicknessMm = 300): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thicknessMm });
/** Two rooms side by side: west 0–4000, east 4000–8000, 6 m deep. */
const walls = [wall('n', 0, 0, 8000, 0), wall('e', 8000, 0, 8000, 6000), wall('s', 8000, 6000, 0, 6000), wall('w', 0, 6000, 0, 0), wall('p', 4000, 0, 4000, 6000, 150)];
const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const zone = (id: string, points: Point[], weight = 1, targetRoomTempC = 20) =>
  ({ id, name: id, polygon: { points }, areaMm2: Math.abs((points[1].x - points[0].x) * (points[2].y - points[1].y)), heatLossWeight: weight, targetRoomTempC }) as unknown as Zone;
const base = {
  walls,
  openings: [],
  skylights: [],
  deflectors: [],
  ventZones: [],
  roomDefinitions: [],
  construction: { ...DEFAULT_CONSTRUCTION, thermal: { ...DEFAULT_CONSTRUCTION.thermal, ventilation: 'natural' as const } },
  designIndoorTempC: 20,
  outdoorDesignTempC: -12,
  houseHeatLossW: 5000,
  floorHeatingSharePct: 50,
};

describe('zone heat demand from the rooms', () => {
  it('gives each zone the heat loss of the room it is in', () => {
    const zones = [zone('west', rect(300, 300, 3800, 5700)), zone('east', rect(4300, 300, 7700, 5700))];
    const demand = zoneHeatDemand({ ...base, zones });
    expect(demand.mode).toBe('rooms');
    const rooms = calculateRoomHeatLoss({ ...base, indoorC: 20, outdoorC: -12, zones });
    const westRoom = rooms.find((room) => room.labelPoint.x < 4000)!;
    expect(demand.requiredW[0]).toBeCloseTo(westRoom.totalW, 6);
    if (demand.mode !== 'rooms') throw new Error('rooms mode');
    expect(demand.coveragePct).toBeCloseTo(100, 9);
    expect(demand.uncoveredRooms).toEqual([]);
  });

  it('splits a room between its zones by area, whatever their weights', () => {
    const zones = [zone('a', rect(300, 300, 3800, 2000), 1), zone('b', rect(300, 3200, 3800, 5700), 3)];
    const demand = zoneHeatDemand({ ...base, zones });
    // Areas 1700 : 2500 (× 3500); the weights play no part.
    expect(demand.requiredW[1] / demand.requiredW[0]).toBeCloseTo(2500 / 1700, 9);
    if (demand.mode !== 'rooms') throw new Error('rooms mode');
    expect(demand.requiredW[0] + demand.requiredW[1]).toBeCloseTo(demand.coveredW, 6);
  });

  it('works out the coverage from which rooms have floor heating, and names the others', () => {
    const zones = [zone('west', rect(300, 300, 3800, 5700))];
    const demand = zoneHeatDemand({ ...base, zones });
    if (demand.mode !== 'rooms') throw new Error('rooms mode');
    expect(demand.coveredW).toBeCloseTo(demand.requiredW[0], 6);
    expect(demand.coveragePct).toBeGreaterThan(40);
    expect(demand.coveragePct).toBeLessThan(60);
    expect(demand.uncoveredRooms).toHaveLength(1);
    // The typed-in percentage plays no part.
    expect(zoneHeatDemand({ ...base, zones, floorHeatingSharePct: 10 }).requiredW).toEqual(demand.requiredW);
  });

  it('gives nothing to a zone outside every room', () => {
    const zones = [zone('outside', rect(9000, 0, 11000, 2000))];
    const demand = zoneHeatDemand({ ...base, zones });
    expect(demand.requiredW).toEqual([0]);
    if (demand.mode !== 'rooms') throw new Error('rooms mode');
    expect(demand.roomOfZone).toEqual([null]);
  });

  it('falls back to the house figure and percentage without rooms', () => {
    const zones = [zone('a', rect(0, 0, 2000, 2000)), zone('b', rect(2000, 0, 4000, 2000))];
    const demand = zoneHeatDemand({ ...base, walls: [], zones });
    expect(demand.mode).toBe('house');
    // 5000 W × 50 %, split evenly.
    expect(demand.requiredW[0]).toBeCloseTo(1250, 9);
    expect(demand.requiredW[1]).toBeCloseTo(1250, 9);
  });
});
