import { cutWallRegions } from '../export/drawing/walls';
import { labelCandidates } from '../export/drawing/sheets/common';
import type { Opening, Point, VentZone, Wall, Zone } from '../types';
import { buildingQuantities } from './buildingQuantities';
import { exteriorWallIds, isExteriorOpening } from './exteriorWalls';
import {
  AIR_HEAT_CAPACITY,
  ASSUMED_U,
  ROOF_SPACE_B,
  SHIELDING_E,
  ceilingU,
  floorU,
  groundFactor,
  partitionU,
  wallU,
} from './heatLoss';
import type { HeatLossInput } from './heatLoss';
import { openingExtentMm } from './openingDimensions';
import { plinthZoneAreaMm2 } from './plinthInsulation';
import { isPointInPolygon } from './ventZones';

/**
 * The design heat loss room by room. The rooms are the spaces the walls enclose. Each takes its
 * share of every outside wall it lies against (by the length of wall it faces, scaled so the
 * shares add up to the wall), the windows and doors in that stretch, its own floor, its share of
 * the ceiling, the roof windows placed over it, thermal bridges on its own envelope, its share
 * of infiltration and the supply valves in it (or the natural air change), and the heat that
 * passes through partitions to neighbouring rooms at another temperature. A room takes the name
 * and target temperature of the heating zone (or the name of the ventilation zone) it holds;
 * one with neither is held at the indoor design temperature.
 */

export interface RoomHeatLoss {
  id: string;
  /** The zone's name, or the room's number when no zone lies in it (see `named`). */
  name: string;
  named: boolean;
  /** The room's clear outline, mm. */
  polygon: Point[];
  /** A point well inside the room to label it at. */
  labelPoint: Point;
  areaM2: number;
  temperatureC: number;
  /** Through the outside walls, openings, floor, ceiling and thermal bridges, W. */
  transmissionW: number;
  ventilationW: number;
  /** To (positive) or from (negative) neighbouring rooms at another temperature, W. */
  internalW: number;
  totalW: number;
  perAreaWm2: number;
}

export interface RoomHeatLossInput extends HeatLossInput {
  zones: readonly Zone[];
  ventZones: readonly VentZone[];
}

interface FaceStretch {
  room: number;
  wallId: string;
  /** Which face of the wall: the sign of its normal. */
  side: 1 | -1;
  /** Along the wall from its `a` end, mm. */
  from: number;
  to: number;
}

/** Edges of a room's outline that lie along a face of a wall: which wall, which face, and how far along it. */
function faceStretches(room: number, ring: readonly Point[], walls: readonly Wall[]): FaceStretch[] {
  const stretches: FaceStretch[] = [];
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    const edgeLength = Math.hypot(q.x - p.x, q.y - p.y);
    if (edgeLength < 1) return;
    const e = { x: (q.x - p.x) / edgeLength, y: (q.y - p.y) / edgeLength };
    for (const wall of walls) {
      const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
      if (length === 0) continue;
      const u = { x: (wall.b.x - wall.a.x) / length, y: (wall.b.y - wall.a.y) / length };
      if (Math.abs(e.x * u.y - e.y * u.x) > 1e-3) continue;
      const n = { x: -u.y, y: u.x };
      const across = (point: Point) => (point.x - wall.a.x) * n.x + (point.y - wall.a.y) * n.y;
      const half = wall.thicknessMm / 2;
      const dp = across(p);
      const dq = across(q);
      if (Math.abs(Math.abs(dp) - half) > 2 || Math.abs(Math.abs(dq) - half) > 2 || Math.sign(dp) !== Math.sign(dq)) continue;
      const along = (point: Point) => (point.x - wall.a.x) * u.x + (point.y - wall.a.y) * u.y;
      const from = Math.max(-half, Math.min(along(p), along(q)));
      const to = Math.min(length + half, Math.max(along(p), along(q)));
      if (to - from < 1) continue;
      stretches.push({ room, wallId: wall.id, side: dp > 0 ? 1 : -1, from, to });
      break;
    }
  });
  return stretches;
}

function ringArea(ring: readonly Point[]): number {
  let sum = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    sum += p.x * q.y - q.x * p.y;
  });
  return Math.abs(sum) / 2;
}

export function calculateRoomHeatLoss(input: RoomHeatLossInput): RoomHeatLoss[] {
  const { walls, openings, skylights, deflectors, construction, indoorC, outdoorC, zones, ventZones } = input;
  const { thermal } = construction;
  const height = construction.wallHeightMm;
  const plinthBoard = construction.soklHeightMm > 0 ? construction.plinthInsulation : null;
  const rings = cutWallRegions([...walls], []).flatMap(([, ...holes]) => holes);
  if (rings.length === 0) return [];

  const exterior = exteriorWallIds(walls);
  const outsideOpenings = openings.filter((opening) => isExteriorOpening(opening, exterior));
  const areasMm2 = rings.map(ringArea);
  const totalAreaMm2 = areasMm2.reduce((sum, area) => sum + area, 0);
  const stretches = rings.flatMap((ring, room) => faceStretches(room, ring, walls));

  // Name and temperature from the heating zone (or the ventilation zone) at the room's label point.
  const rooms = rings.map((ring, index) => {
    const labelPoint = labelCandidates({ points: ring })[0] ?? ring[0];
    const zone = zones.find((candidate) => isPointInPolygon(labelPoint, candidate.polygon));
    const ventZone = ventZones.find((candidate) => isPointInPolygon(labelPoint, candidate.polygon));
    return {
      id: `room-${index}`,
      name: zone?.name ?? ventZone?.name ?? `${index + 1}`,
      named: Boolean(zone ?? ventZone),
      polygon: ring,
      labelPoint,
      areaM2: areasMm2[index] / 1e6,
      temperatureC: zone?.targetRoomTempC ?? indoorC,
      hOutside: 0,
      envelopeM2: 0,
      ventilationW: 0,
      internalW: 0,
    };
  });

  // Outside walls: each room takes its stretch, scaled so the stretches add up to the wall's centreline.
  for (const wall of walls.filter((candidate) => exterior.has(candidate.id))) {
    const own = stretches.filter((stretch) => stretch.wallId === wall.id);
    if (own.length === 0) continue;
    const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    const scale = length / own.reduce((sum, stretch) => sum + (stretch.to - stretch.from), 0);
    // Each opening goes to the stretch its centre is in, or the nearest one.
    const placed = new Map<FaceStretch, Opening[]>(own.map((stretch) => [stretch, []]));
    for (const opening of outsideOpenings.filter((candidate) => candidate.wallId === wall.id)) {
      const at = opening.positionFraction * length;
      const nearest = own.reduce((best, stretch) => {
        const distance = at < stretch.from ? stretch.from - at : at > stretch.to ? at - stretch.to : 0;
        return distance < best.distance ? { stretch, distance } : best;
      }, { stretch: own[0], distance: Infinity }).stretch;
      placed.get(nearest)!.push(opening);
    }
    for (const stretch of own) {
      const room = rooms[stretch.room];
      const alongMm = (stretch.to - stretch.from) * scale;
      const inStretch = placed.get(stretch)!;
      let openingsMm2 = 0;
      for (const opening of inStretch) {
        const [bottom, top] = openingExtentMm(opening, height);
        const area = opening.widthMm * (top - bottom);
        openingsMm2 += area;
        const assumed = opening.kind === 'door' ? ASSUMED_U.door : ASSUMED_U.window;
        room.hOutside += (area / 1e6) * (opening.uw ?? assumed);
      }
      const plinthMm2 = plinthBoard ? plinthZoneAreaMm2(wall, inStretch, construction.soklHeightMm, height, { start: stretch.from, end: stretch.to, alongMm }) : 0;
      const wallMm2 = alongMm * height - openingsMm2 - plinthMm2;
      room.hOutside += (wallMm2 / 1e6) * wallU(wall, thermal.masonryLambda);
      if (plinthBoard) room.hOutside += (plinthMm2 / 1e6) * wallU(wall, thermal.masonryLambda, plinthBoard);
      room.envelopeM2 += (alongMm * height) / 1e6;
    }
  }

  // Roof windows over the room they are placed in; any without a place are shared out by floor area.
  const building = buildingQuantities(walls, construction, openings);
  const skylightArea = (s: (typeof skylights)[number]) => (s.widthMm * s.heightMm) / 1e6;
  const unplaced = skylights.filter((s) => !s.position || !rooms.some((room) => isPointInPolygon(s.position!, { points: room.polygon })));
  const unplacedH = unplaced.reduce((sum, s) => sum + skylightArea(s) * (s.uw ?? ASSUMED_U.roofWindow), 0);
  const unplacedArea = unplaced.reduce((sum, s) => sum + skylightArea(s), 0);
  const ceilingUValue = ceilingU(construction);
  const floorUValue = floorU(construction);

  rooms.forEach((room, index) => {
    const share = totalAreaMm2 > 0 ? areasMm2[index] / totalAreaMm2 : 0;
    const over = skylights.filter((s) => s.position && !unplaced.includes(s) && isPointInPolygon(s.position, { points: room.polygon }));
    const roofArea = over.reduce((sum, s) => sum + skylightArea(s), 0) + unplacedArea * share;
    room.hOutside += over.reduce((sum, s) => sum + skylightArea(s) * (s.uw ?? ASSUMED_U.roofWindow), 0) + unplacedH * share;
    const ceilingArea = Math.max(0, building.ceilingAreaM2 * share - roofArea);
    room.hOutside += ceilingArea * ceilingUValue * ROOF_SPACE_B;
    room.envelopeM2 += roofArea + ceilingArea + room.areaM2;
  });

  // Partitions: heat passes between rooms on the two faces of a wall where they overlap.
  for (const wall of walls.filter((candidate) => !exterior.has(candidate.id))) {
    const own = stretches.filter((stretch) => stretch.wallId === wall.id);
    const u = partitionU(wall, thermal.masonryLambda);
    for (const a of own.filter((stretch) => stretch.side === 1)) {
      for (const b of own.filter((stretch) => stretch.side === -1)) {
        const overlap = Math.min(a.to, b.to) - Math.max(a.from, b.from);
        if (overlap <= 0 || a.room === b.room) continue;
        const h = ((overlap * height) / 1e6) * u;
        const difference = rooms[a.room].temperatureC - rooms[b.room].temperatureC;
        rooms[a.room].internalW += h * difference;
        rooms[b.room].internalW -= h * difference;
      }
    }
  }

  return rooms.map((room, index) => {
    const deltaT = Math.max(0, room.temperatureC - outdoorC);
    const ground = groundFactor(room.temperatureC, outdoorC, thermal.meanAnnualTempC);
    const transmissionW = (room.hOutside + room.envelopeM2 * thermal.thermalBridgeU) * deltaT + room.areaM2 * floorUValue * ground * deltaT;
    const volume = room.areaM2 * (height / 1000);
    const infiltration = 2 * volume * thermal.n50 * SHIELDING_E;
    let effective: number;
    if (thermal.ventilation === 'mechanical') {
      const share = totalAreaMm2 > 0 ? areasMm2[index] / totalAreaMm2 : 0;
      const supply =
        thermal.supplyAirflowM3h === null
          ? deflectors.filter((d) => d.ductType === 'supply' && isPointInPolygon(d.position, { points: room.polygon })).reduce((sum, d) => sum + d.airflowM3h, 0)
          : thermal.supplyAirflowM3h * share;
      effective = infiltration + supply * (1 - thermal.heatRecoveryPct / 100);
    } else {
      effective = Math.max(infiltration, thermal.airChangePerH * volume);
    }
    const ventilationW = AIR_HEAT_CAPACITY * effective * deltaT;
    const totalW = transmissionW + ventilationW + room.internalW;
    return {
      id: room.id,
      name: room.name,
      named: room.named,
      polygon: room.polygon,
      labelPoint: room.labelPoint,
      areaM2: room.areaM2,
      temperatureC: room.temperatureC,
      transmissionW,
      ventilationW,
      internalW: room.internalW,
      totalW,
      perAreaWm2: room.areaM2 > 0 ? totalW / room.areaM2 : 0,
    };
  });
}

/** Whether every room is at the indoor design temperature, so the rooms add up to the building total. */
export function roomsAtOneTemperature(rooms: readonly RoomHeatLoss[], indoorC: number): boolean {
  return rooms.every((room) => room.temperatureC === indoorC);
}
