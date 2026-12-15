import type { FloorContext } from './floorStack';
import { labelCandidates } from '../export/drawing/sheets/common';
import type {
  ConstructionSettings,
  Manifold,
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
import { requiredZoneOutputsW, tubeSharesByRoom } from './leaderHeat';

/**
 * How much heat each heating zone has to deliver. With rooms (walls that enclose spaces), each
 * room's heat loss is met by its zones — split by area among them — less what the leaders of
 * other rooms running through it already give; each zone's output covers its part through the
 * tube in its own room, the rest going where its leader runs (see `requiredZoneOutputsW`). And the share of the building the floor heating covers follows from
 * which rooms have zones. Without rooms it falls back to the whole-house figure typed in,
 * scaled by the percentage typed in, as before.
 */

export interface ZoneHeatDemandInput {
  zones: readonly Zone[];
  /** Where the leaders end, to follow them through the rooms; left out, leaders count in their own room. */
  manifolds?: readonly Manifold[];
  /** The most each zone can give (as `zones`), W, so no room counts on more; left out, no limit. */
  zoneMaxOutputW?: readonly number[];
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
      /** Per zone: whether it would have to give more than its `zoneMaxOutputW` to cover its room. */
      limited: boolean[];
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
  const roomIndexOfZone = roomOfZone.map((room) => (room ? rooms.indexOf(room) : null));
  const { outputW: requiredW, limited } = requiredZoneOutputsW({
    zones: input.zones,
    shares: input.manifolds
      ? tubeSharesByRoom({ zones: input.zones, manifolds: input.manifolds, rooms, roomOfZone: roomIndexOfZone })
      : input.zones.map((_, index) => {
          const own = roomIndexOfZone[index];
          return { byRoom: new Map(own === null ? [] : [[own, 1]]), leaderShare: 0, leaderInOwnRoomShare: 0 };
        }),
    roomNeedW: rooms.map((room) => Math.max(0, room.totalW)),
    roomOfZone: roomIndexOfZone,
    maxOutputW: input.zoneMaxOutputW,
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
    limited,
  };
}
