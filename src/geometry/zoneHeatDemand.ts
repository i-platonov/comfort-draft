import type { FloorContext } from './floorStack';
import { labelCandidates } from '../export/drawing/sheets/common';
import type {
  ConstructionSettings,
  Opening,
  RoomDefinition,
  Skylight,
  VentDeflector,
  VentZone,
  Wall,
  Zone,
} from '../types';
import { allocateRequiredHeatW } from './heat';
import { calculateRoomHeatLoss } from './roomHeatLoss';
import type { RoomHeatLoss } from './roomHeatLoss';
import { isPointInPolygon } from './ventZones';

/**
 * How much heat each heating zone has to deliver. With rooms (walls that enclose spaces), each
 * zone takes its share of the heat loss of the room it lies in — split by area × weight among
 * the zones of that room — and the share of the building the floor heating covers follows from
 * which rooms have zones. Without rooms it falls back to the whole-house figure typed in,
 * scaled by the percentage typed in, as before.
 */

export interface ZoneHeatDemandInput {
  zones: readonly Zone[];
  walls: readonly Wall[];
  openings: readonly Opening[];
  skylights: readonly Skylight[];
  deflectors: readonly VentDeflector[];
  ventZones: readonly VentZone[];
  roomDefinitions: readonly RoomDefinition[];
  construction: ConstructionSettings;
  designIndoorTempC: number;
  outdoorDesignTempC: number;
  houseHeatLossW: number;
  floorHeatingSharePct: number;
  /** Where the floor stands in the building; left out, a single storey. */
  floorContext?: FloorContext;
  /**
   * Σ area × weight of the heating zones on the building's other heated floors, m²: the house
   * figure is the whole building's, so its share for this floor's zones is spread over all of them.
   */
  otherFloorsZoneWeightM2?: number;
}

export type ZoneHeatDemand =
  | {
      mode: 'rooms';
      /** Watts per zone, in the order of `zones`. */
      requiredW: number[];
      /** The room each zone lies in, or null for a zone outside every room. */
      roomOfZone: Array<RoomHeatLoss | null>;
      rooms: RoomHeatLoss[];
      /** The heat loss of all rooms together, W (a room gaining heat counts as zero). */
      buildingW: number;
      /** The heat loss of the rooms with a heating zone, W. */
      coveredW: number;
      /** `coveredW` as a share of `buildingW`, 0–100. */
      coveragePct: number;
      /** Rooms with no heating zone, whose loss floor heating doesn't cover. */
      uncoveredRooms: RoomHeatLoss[];
    }
  | { mode: 'house'; requiredW: number[] };

export function zoneHeatDemand(input: ZoneHeatDemandInput): ZoneHeatDemand {
  const rooms = calculateRoomHeatLoss({
    walls: input.walls,
    openings: input.openings,
    skylights: input.skylights,
    deflectors: input.deflectors,
    construction: input.construction,
    indoorC: input.designIndoorTempC,
    outdoorC: input.outdoorDesignTempC,
    zones: input.zones,
    ventZones: input.ventZones,
    roomDefinitions: input.roomDefinitions,
    floorContext: input.floorContext,
  });
  if (rooms.length === 0) {
    const requiredW = allocateRequiredHeatW(
      input.zones.map((zone) => ({
        areaM2: zone.areaMm2 / 1e6,
        weight: zone.heatLossWeight,
        targetRoomTempC: zone.targetRoomTempC,
      })),
      { ...input, otherZonesWeightM2: input.otherFloorsZoneWeightM2 },
    );
    return { mode: 'house', requiredW };
  }

  // A zone belongs to the room its label point (well inside the zone) falls in.
  const roomOfZone = input.zones.map((zone) => {
    const point = labelCandidates(zone.polygon)[0] ?? zone.polygon.points[0];
    return point ? (rooms.find((room) => isPointInPolygon(point, { points: room.polygon })) ?? null) : null;
  });
  const share = (zone: Zone) => Math.max(0, zone.areaMm2) * Math.max(0, zone.heatLossWeight);
  const requiredW = input.zones.map((zone, index) => {
    const room = roomOfZone[index];
    if (!room) return 0;
    const siblings = input.zones.filter((_, other) => roomOfZone[other] === room);
    const total = siblings.reduce((sum, sibling) => sum + share(sibling), 0);
    // Zones whose weights are all zero split the room by area alone.
    const fraction =
      total > 0 ? share(zone) / total : zone.areaMm2 / siblings.reduce((sum, sibling) => sum + sibling.areaMm2, 0) || 0;
    return Math.max(0, room.totalW) * fraction;
  });
  const heated = new Set(roomOfZone.filter((room): room is RoomHeatLoss => room !== null));
  const buildingW = rooms.reduce((sum, room) => sum + Math.max(0, room.totalW), 0);
  const coveredW = [...heated].reduce((sum, room) => sum + Math.max(0, room.totalW), 0);
  return {
    mode: 'rooms',
    requiredW,
    roomOfZone,
    rooms,
    buildingW,
    coveredW,
    coveragePct: buildingW > 0 ? (coveredW / buildingW) * 100 : 0,
    uncoveredRooms: rooms.filter((room) => !heated.has(room)),
  };
}
