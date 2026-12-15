import { describe, expect, it } from 'vitest';
import { pipeHeatByRoom, polylineLengthInPolygonMm, requiredZoneOutputsW, tubeSharesByRoom } from './leaderHeat';
import type { Point, Zone } from '../types';

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

describe('polylineLengthInPolygonMm', () => {
  const room = rect(0, 0, 1000, 1000);

  it('measures the whole of a path inside, none of one outside', () => {
    expect(polylineLengthInPolygonMm([{ x: 100, y: 500 }, { x: 900, y: 500 }], room)).toBeCloseTo(800);
    expect(polylineLengthInPolygonMm([{ x: 1100, y: 500 }, { x: 1900, y: 500 }], room)).toBe(0);
  });

  it('cuts a path where it crosses the outline', () => {
    expect(polylineLengthInPolygonMm([{ x: -500, y: 500 }, { x: 1500, y: 500 }], room)).toBeCloseTo(1000);
    expect(polylineLengthInPolygonMm([{ x: 500, y: 500 }, { x: 500, y: 1500 }, { x: 2000, y: 1500 }], room)).toBeCloseTo(500);
  });
});

describe('pipeHeatByRoom', () => {
  // Two rooms side by side; zone A sits in the left one and its leader runs 2 m through the right
  // one to an open end (no manifold), so the leader is 2 × 2 m = 4 m of tube.
  const left = rect(0, 0, 4000, 4000);
  const right = rect(4000, 0, 8000, 4000);
  const zone = {
    id: 'a',
    spiral: [{ x: 1000, y: 2000 }, { x: 1000, y: 1000 }, { x: 3000, y: 1000 }, { x: 3000, y: 2000 }],
    leaderWaypoints: [{ x: 6000, y: 2000 }],
    manifoldId: null,
    spiralLengthMm: 16000,
    leaderLengthMm: 0,
  } as unknown as Zone;

  it('gives the loop to its own room and the leader to the rooms it runs through', () => {
    // The anchor is midway between the spiral's ends, (2000, 2000): 2 m in the left room, 2 m in the right.
    const withLeader = { ...zone, leaderLengthMm: 8000 };
    const result = pipeHeatByRoom({ zones: [withLeader], manifolds: [], rooms: [{ polygon: left }, { polygon: right }], roomOfZone: [0], heatW: [2400] });
    // 24 m of tube at 100 W/m: loop 16 m + leader 4 m in the left room, leader 4 m in the right.
    expect(result.rooms[0].ownZonesW).toBeCloseTo(2000);
    expect(result.rooms[0].passingLeadersW).toBe(0);
    expect(result.rooms[1].ownZonesW).toBe(0);
    expect(result.rooms[1].passingLeadersW).toBeCloseTo(400);
    expect(result.leaderElsewhereW[0]).toBeCloseTo(400);
  });

  it('leaves the whole output to its own room when the zone has no leader', () => {
    const result = pipeHeatByRoom({ zones: [{ ...zone, leaderWaypoints: null }], manifolds: [], rooms: [{ polygon: left }, { polygon: right }], roomOfZone: [0], heatW: [1600] });
    expect(result.rooms[0].ownZonesW).toBeCloseTo(1600);
    expect(result.rooms[1].passingLeadersW).toBe(0);
  });
});

describe('requiredZoneOutputsW', () => {
  const left = rect(0, 0, 4000, 4000);
  const right = rect(4000, 0, 8000, 4000);
  const rooms = [{ polygon: left }, { polygon: right }];
  // Zone A in the left room, its leader running 2 m into the right one (as above); zone B in the right room, no leader.
  const a = {
    id: 'a',
    spiral: [{ x: 1000, y: 2000 }, { x: 1000, y: 1000 }, { x: 3000, y: 1000 }, { x: 3000, y: 2000 }],
    leaderWaypoints: [{ x: 6000, y: 2000 }],
    manifoldId: null,
    spiralLengthMm: 16000,
    leaderLengthMm: 8000,
    areaMm2: 9e6,
  } as unknown as Zone;
  const b = { id: 'b', spiral: null, leaderWaypoints: null, manifoldId: null, spiralLengthMm: 20000, leaderLengthMm: 0, areaMm2: 9e6 } as unknown as Zone;
  const zones = [a, b];
  const roomOfZone = [0, 1];
  const shares = tubeSharesByRoom({ zones, manifolds: [], rooms, roomOfZone });

  it('gives every room its need once the leaders are counted where they run', () => {
    const roomNeedW = [1500, 1000];
    const outputs = requiredZoneOutputsW({ zones, shares, roomNeedW, roomOfZone }).outputW;
    const delivered = pipeHeatByRoom({ zones, manifolds: [], rooms, roomOfZone, heatW: outputs }).rooms;
    expect(delivered[0].ownZonesW + delivered[0].passingLeadersW).toBeCloseTo(1500, 1);
    expect(delivered[1].ownZonesW + delivered[1].passingLeadersW).toBeCloseTo(1000, 1);
    // A gives 5/6 of its tube to its own room, so it has to put out more than its room needs; B less.
    expect(outputs[0]).toBeCloseTo(1800, 1);
    expect(outputs[1]).toBeCloseTo(700, 1);
  });

  it('asks nothing of a zone whose room the passing leaders already cover', () => {
    const outputs = requiredZoneOutputsW({ zones, shares, roomNeedW: [3000, 100], roomOfZone }).outputW;
    expect(outputs[1]).toBe(0);
  });

  it('holds a zone to the most it can give, and asks the rooms its leader crosses to make up the rest', () => {
    const roomNeedW = [1500, 1000];
    const { outputW, limited } = requiredZoneOutputsW({ zones, shares, roomNeedW, roomOfZone, maxOutputW: [1200, Infinity] });
    expect(outputW[0]).toBeCloseTo(1200, 1);
    expect(limited).toEqual([true, false]);
    // A now puts 1200 × 1/6 = 200 W into the right room, so B has to give 800 W.
    expect(outputW[1]).toBeCloseTo(800, 1);
  });
});
