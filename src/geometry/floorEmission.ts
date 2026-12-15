import { labelCandidates } from '../export/drawing/sheets/common';
import type { RoomDefinition, VentZone, Wall, Zone } from '../types';
import { detectRooms, resolveRoom } from './rooms';
import { isPointInPolygon } from './ventZones';

/**
 * How much heat a heated floor can pass to the room above it. The water gives the floor heat in
 * proportion to how much warmer it is than the room, so along the loop it cools towards the room's
 * temperature, never below it: a loop fed at or below the room's temperature gives nothing, and
 * however fast the water runs, a floor can't give more than K·A·(supply − room).
 *
 * K is the floor's heat-transfer coefficient, W/(m²·K) of floor per K between the water and the
 * room (EN 1264's K_H). It depends mostly on the pipe spacing and what's laid over the screed; the
 * figures here are typical for tiles on about 45 mm of screed over the pipes, read off
 * manufacturers' output tables. A carpet or thick timber floor gives noticeably less.
 */
const EMISSION_BY_SPACING: ReadonlyArray<readonly [spacingMm: number, wPerM2K: number]> = [
  [50, 7.2],
  [100, 6.5],
  [150, 5.8],
  [200, 5.0],
  [250, 4.5],
  [300, 4.0],
];

/** W per (L/min · K): water at 1 kg/L, cp 4186 J/(kg·K). Matches `heat.ts`. */
const WATER_W_PER_LPM_K = 4186 / 60;

/** The floor's heat-transfer coefficient for a pipe spacing, W/(m²·K), interpolated and held at the table's ends. */
export function floorEmissionCoefficient(spacingMm: number): number {
  const table = EMISSION_BY_SPACING;
  if (!(spacingMm > table[0][0])) return table[0][1];
  for (let i = 1; i < table.length; i++) {
    const [s1, k1] = table[i];
    if (spacingMm <= s1) {
      const [s0, k0] = table[i - 1];
      return k0 + ((k1 - k0) * (spacingMm - s0)) / (s1 - s0);
    }
  }
  return table[table.length - 1][1];
}

/** What a floor can pass on to its room. */
export interface FloorEmission {
  areaM2: number;
  spacingMm: number;
  roomTempC: number;
}

/** The floor's whole heat-transfer coefficient, W/K. */
function emissionWPerK(floor: FloorEmission): number {
  return Math.max(0, floor.areaM2) * floorEmissionCoefficient(floor.spacingMm);
}

/** The most the floor can give its room at any flow, W: K·A·(supply − room). */
export function maxFloorOutputW(floor: FloorEmission, supplyTempC: number): number {
  return emissionWPerK(floor) * Math.max(0, supplyTempC - floor.roomTempC);
}

/**
 * What the floor gives its room at a flow, W: the water cools from the supply temperature towards
 * the room's along the loop, as in a heat exchanger, so Q = ṁc·(supply − room)·(1 − e^(−K·A / ṁc)).
 */
export function floorOutputAtFlowW(floor: FloorEmission, flowLpm: number, supplyTempC: number): number {
  const capacityWPerK = Math.max(0, flowLpm) * WATER_W_PER_LPM_K;
  const reach = Math.max(0, supplyTempC - floor.roomTempC);
  if (capacityWPerK <= 0 || reach <= 0) return 0;
  return capacityWPerK * reach * (1 - Math.exp(-emissionWPerK(floor) / capacityWPerK));
}

/**
 * The least flow, L/min, at which the floor gives `heatW`, or null when it can't at any flow
 * (`heatW` at or above `maxFloorOutputW`). Found by halving, as the output rises with the flow.
 */
export function flowForFloorOutputLpm(floor: FloorEmission, heatW: number, supplyTempC: number): number | null {
  if (heatW <= 0) return 0;
  if (heatW >= maxFloorOutputW(floor, supplyTempC) * 0.999) return null;
  // The water can give at most its whole drop to the room's temperature, so this flow is too little.
  let low = heatW / (Math.max(1e-9, supplyTempC - floor.roomTempC) * WATER_W_PER_LPM_K);
  let high = low * 2;
  for (let i = 0; i < 60 && floorOutputAtFlowW(floor, high, supplyTempC) < heatW; i++) high *= 2;
  for (let i = 0; i < 60; i++) {
    const middle = (low + high) / 2;
    if (floorOutputAtFlowW(floor, middle, supplyTempC) < heatW) low = middle;
    else high = middle;
  }
  return high;
}

/**
 * The temperature of the room each zone heats: the room it lies in (its own setting, else the
 * zone's), or for a zone outside every room its own target temperature.
 */
export function zoneRoomTempsC(input: {
  zones: readonly Zone[];
  walls: readonly Wall[];
  roomDefinitions?: readonly RoomDefinition[];
  ventZones?: readonly VentZone[];
  designIndoorTempC: number;
}): number[] {
  const rooms = detectRooms([...input.walls]);
  return input.zones.map((zone) => {
    const point = labelCandidates(zone.polygon)[0] ?? zone.polygon.points[0];
    const room = point ? rooms.find((candidate) => isPointInPolygon(point, { points: candidate.polygon })) : undefined;
    if (!room) return zone.targetRoomTempC;
    return resolveRoom(room, input.roomDefinitions ?? [], input.zones, input.ventZones ?? [], input.designIndoorTempC).temperatureC;
  });
}
