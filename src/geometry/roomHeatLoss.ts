import type { Opening, Point, RoomDefinition, VentZone, Wall, Zone } from '../types';
import { detectRooms, resolveRoom } from './rooms';
import { buildingQuantities } from './buildingQuantities';
import { ceilingSlopeFactor } from '../state/construction';
import { exteriorWallIds, isExteriorOpening } from './exteriorWalls';
import {
  AIR_HEAT_CAPACITY,
  ASSUMED_U,
  ROOF_SPACE_B,
  SHIELDING_E,
  UNHEATED_SPACE_B,
  ceilingU,
  ceilingUnderUnheatedU,
  exposedFloorU,
  floorOverUnheatedU,
  floorU,
  interFloorU,
  groundFactor,
  partitionU,
  ringBeamU,
  wallU,
} from './heatLoss';
import type { HeatLossInput } from './heatLoss';
import { openingExtentMm } from './openingDimensions';
import { plinthZoneAreaMm2, ringBeamZoneAreaMm2 } from './plinthInsulation';
import { isPointInPolygon } from './ventZones';
import { splitSurface } from './floorStack';

/**
 * The design heat loss room by room. The rooms are the spaces the walls enclose. Each takes its
 * share of every outside wall it lies against (by the length of wall it faces, scaled so the
 * shares add up to the wall), the windows and doors in that stretch, its own floor, its share of
 * the ceiling, the roof windows placed over it, thermal bridges on its own envelope, its share
 * of infiltration and the supply valves in it (or the natural air change), and the heat that
 * passes through partitions to neighbouring rooms at another temperature. A room's name and
 * temperature are its own if given in the Construction workspace, else those of the heating zone
 * (or the ventilation zone's name) it holds, else its number at the indoor design temperature.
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
  /** To (positive) or from (negative) neighbouring rooms at another temperature — beside it, above or below — W. */
  internalW: number;
  totalW: number;
  perAreaWm2: number;
}

export interface RoomHeatLossInput extends HeatLossInput {
  zones: readonly Zone[];
  ventZones: readonly VentZone[];
  /** Names and temperatures given to rooms; they take precedence over the zones'. */
  roomDefinitions?: readonly RoomDefinition[];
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

export function calculateRoomHeatLoss(input: RoomHeatLossInput): RoomHeatLoss[] {
  const { walls, openings, skylights, deflectors, construction, indoorC, outdoorC, zones, ventZones } = input;
  const context = input.floorContext;
  // An unheated floor (a cellar) has no heat loss to cover.
  if (context && !context.heated) return [];
  const { thermal } = construction;
  const height = construction.wallHeightMm;
  const plinthBoard = construction.soklHeightMm > 0 ? construction.plinthInsulation : null;
  const detected = detectRooms(walls);
  if (detected.length === 0) return [];
  const rings = detected.map((room) => room.polygon);

  const exterior = exteriorWallIds(walls);
  const outsideOpenings = openings.filter((opening) => isExteriorOpening(opening, exterior));
  const areasMm2 = detected.map((room) => room.areaM2 * 1e6);
  const totalAreaMm2 = areasMm2.reduce((sum, area) => sum + area, 0);
  const stretches = rings.flatMap((ring, room) => faceStretches(room, ring, walls));

  const rooms = detected.map((room, index) => {
    const resolved = resolveRoom(room, input.roomDefinitions ?? [], zones, ventZones, indoorC);
    return {
      id: `room-${index}`,
      name: resolved.name,
      named: resolved.named,
      polygon: room.polygon,
      labelPoint: room.labelPoint,
      areaM2: room.areaM2,
      temperatureC: resolved.temperatureC,
      hOutside: 0,
      /** Outside walls below ground: they lose heat to the ground, tempered like a floor on it. */
      hGround: 0,
      envelopeM2: 0,
      groundEnvelopeM2: 0,
      /** Floor and ceiling against other floors, the outside air or the roof space, already scaled to the full temperature difference. */
      hStack: 0,
      stackEnvelopeM2: 0,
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
      const ringMm2 = ringBeamZoneAreaMm2(wall, inStretch, construction, { start: stretch.from, end: stretch.to, alongMm });
      const wallMm2 = alongMm * height - openingsMm2 - plinthMm2 - ringMm2;
      let hWall = (wallMm2 / 1e6) * wallU(wall, thermal.masonryLambda);
      if (construction.ringBeam) hWall += (ringMm2 / 1e6) * ringBeamU(wall, construction.ringBeam);
      if (plinthBoard) hWall += (plinthMm2 / 1e6) * wallU(wall, thermal.masonryLambda, plinthBoard);
      if (context?.belowGround) {
        room.hGround += hWall;
        room.groundEnvelopeM2 += (alongMm * height - openingsMm2) / 1e6;
        room.envelopeM2 += openingsMm2 / 1e6;
      } else {
        room.hOutside += hWall;
        room.envelopeM2 += (alongMm * height) / 1e6;
      }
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

  const between = interFloorU();
  rooms.forEach((room, index) => {
    const share = totalAreaMm2 > 0 ? areasMm2[index] / totalAreaMm2 : 0;
    const over = skylights.filter((s) => s.position && !unplaced.includes(s) && isPointInPolygon(s.position, { points: room.polygon }));
    const roofArea = over.reduce((sum, s) => sum + skylightArea(s), 0) + unplacedArea * share;
    room.hOutside += over.reduce((sum, s) => sum + skylightArea(s) * (s.uw ?? ASSUMED_U.roofWindow), 0) + unplacedH * share;
    room.envelopeM2 += roofArea;
    // The ceiling: under the roof space, or under the floor above — its rooms, or past its outline the roof space again.
    let roofCeilingArea: number;
    if (!context?.above) {
      roofCeilingArea = Math.max(0, building.ceilingAreaM2 * share - roofArea);
    } else {
      const split = splitSurface(room.polygon, room.areaM2, context.above);
      roofCeilingArea = Math.max(0, split.beyondM2 * ceilingSlopeFactor(construction) - roofArea);
      const coveredM2 = room.areaM2 - split.beyondM2;
      if (context.above.heated) {
        for (const neighbour of split.rooms) room.internalW += neighbour.areaM2 * between * (room.temperatureC - neighbour.temperatureC);
      } else {
        room.hStack += coveredM2 * ceilingUnderUnheatedU(construction) * UNHEATED_SPACE_B;
        room.stackEnvelopeM2 += coveredM2 * UNHEATED_SPACE_B;
      }
    }
    room.hOutside += roofCeilingArea * ceilingUValue * ROOF_SPACE_B;
    // The ceiling's bridges lose heat to the roof space, at its reduced temperature difference.
    room.envelopeM2 += roofCeilingArea * ROOF_SPACE_B;
    // The floor, when another floor is under it: its rooms, an unheated cellar, or past its outline the outside air.
    if (context?.below) {
      const split = splitSurface(room.polygon, room.areaM2, context.below);
      const coveredM2 = room.areaM2 - split.beyondM2;
      if (context.below.heated) {
        for (const neighbour of split.rooms) room.internalW += neighbour.areaM2 * between * (room.temperatureC - neighbour.temperatureC);
      } else {
        room.hStack += coveredM2 * floorOverUnheatedU(construction) * UNHEATED_SPACE_B;
        room.stackEnvelopeM2 += coveredM2 * UNHEATED_SPACE_B;
      }
      room.hStack += split.beyondM2 * exposedFloorU(construction);
      room.stackEnvelopeM2 += split.beyondM2;
    }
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
    // On the ground, the floor (its thermal-bridge allowance included) loses heat at the ground's reduced temperature difference;
    // so do outside walls below ground.
    const groundFloorM2 = context?.below ? 0 : room.areaM2;
    const transmissionW =
      (room.hOutside + room.envelopeM2 * thermal.thermalBridgeU) * deltaT +
      (room.hStack + room.stackEnvelopeM2 * thermal.thermalBridgeU) * deltaT +
      (groundFloorM2 * (floorUValue + thermal.thermalBridgeU) + room.hGround + room.groundEnvelopeM2 * thermal.thermalBridgeU) * ground * deltaT;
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
