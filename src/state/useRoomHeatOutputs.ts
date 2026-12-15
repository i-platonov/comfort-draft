import { useMemo } from 'react';
import { useStore } from './store';
import { useFloorContext } from './useFloorContext';
import { otherFloorsZoneWeightM2 } from './floors';
import { zoneHeatDemand, type ZoneHeatDemand } from '../geometry/zoneHeatDemand';
import type { RoomHeatLoss } from '../geometry/roomHeatLoss';
import { zoneMaxPracticalOutputW, zoneQuantities } from '../geometry/quantities';
import { pipeHeatByRoom } from '../geometry/leaderHeat';
import { zoneRoomTempsC } from '../geometry/floorEmission';

export interface RoomHeatOutput {
  room: RoomHeatLoss;
  /** The heating zones in the room, as indices into the store's `zones`. */
  zoneIndices: number[];
  /**
   * What floor heating gives the room at the current flows, W: the loops of its zones, and every
   * leader while it runs through the room — its own zones' and other rooms'.
   */
  deliveredW: number;
  /** The part of `deliveredW` from other rooms' leaders running through, W. */
  passingLeadersW: number;
  /** What the room needs: its heat loss, W (a room gaining heat needs none). */
  requiredW: number;
  /** `deliveredW` as a share of `requiredW`, %, or null when the room needs nothing. */
  coveragePct: number | null;
}

export interface RoomHeatOutputs {
  demand: ZoneHeatDemand;
  /** Per room, when the walls enclose rooms; empty otherwise. */
  rooms: RoomHeatOutput[];
  /** Zones that lie in no room, as indices into `zones`. */
  zonesOutsideRooms: number[];
  /** Per zone (as `zones`): what its leader gives off outside the zone's own room, W. */
  leaderElsewhereW: number[];
  /** Per zone (as `zones`): the temperature of the room it heats, °C, which caps what its floor can give. */
  roomTempsC: number[];
}

/**
 * What each heating zone has to give, and per room what it needs against what its zones give.
 * Shared by the Heat tab and the heating plan's room labels, so the two always agree.
 */
export function useRoomHeatOutputs(): RoomHeatOutputs {
  const zones = useStore((state) => state.zones);
  const manifolds = useStore((state) => state.manifolds);
  const walls = useStore((state) => state.walls);
  const openings = useStore((state) => state.openings);
  const skylights = useStore((state) => state.skylights);
  const deflectors = useStore((state) => state.deflectors);
  const ventZones = useStore((state) => state.ventZones);
  const roomDefinitions = useStore((state) => state.roomDefinitions);
  const construction = useStore((state) => state.construction);
  const designIndoorTempC = useStore((state) => state.designIndoorTempC);
  const outdoorDesignTempC = useStore((state) => state.outdoorDesignTempC);
  const houseHeatLossW = useStore((state) => state.houseHeatLossW);
  const floorHeatingSharePct = useStore((state) => state.floorHeatingSharePct);
  const supplyTempC = useStore((state) => state.supplyTempC);
  const returnTempC = useStore((state) => state.returnTempC);
  const floors = useStore((state) => state.floors);
  const activeFloorId = useStore((state) => state.activeFloorId);
  const otherFloorData = useStore((state) => state.otherFloorData);
  const floorContext = useFloorContext();
  const otherZonesWeight = useMemo(
    () => otherFloorsZoneWeightM2({ floors, activeFloorId, otherFloorData }),
    [floors, activeFloorId, otherFloorData],
  );
  const roomTempsC = useMemo(
    () => zoneRoomTempsC({ zones, walls, roomDefinitions, ventZones, designIndoorTempC }),
    [zones, walls, roomDefinitions, ventZones, designIndoorTempC],
  );
  // No room counts on more than a zone can give at the highest practical flow.
  const zoneMaxOutputW = useMemo(
    () => zones.map((zone, index) => zoneMaxPracticalOutputW(zone, { supplyTempC, returnTempC }, roomTempsC[index])),
    [zones, supplyTempC, returnTempC, roomTempsC],
  );
  const demand = useMemo(
    () =>
      zoneHeatDemand({
        zones,
        manifolds,
        zoneMaxOutputW,
        walls,
        openings,
        skylights,
        deflectors,
        ventZones,
        roomDefinitions,
        construction,
        designIndoorTempC,
        outdoorDesignTempC,
        houseHeatLossW,
        floorHeatingSharePct,
        floorContext,
        otherFloorsZoneWeightM2: otherZonesWeight,
      }),
    [zones, manifolds, zoneMaxOutputW, walls, openings, skylights, deflectors, ventZones, roomDefinitions, construction, designIndoorTempC, outdoorDesignTempC, houseHeatLossW, floorHeatingSharePct, floorContext, otherZonesWeight],
  );
  return useMemo(() => {
    if (demand.mode !== 'rooms') return { demand, rooms: [], zonesOutsideRooms: [], leaderElsewhereW: zones.map(() => 0), roomTempsC };
    // Each zone's output goes where its tube runs: the loop in its own room, the leader in the rooms it crosses.
    const pipeHeat = pipeHeatByRoom({
      zones,
      manifolds,
      rooms: demand.rooms,
      roomOfZone: demand.roomOfZone.map((room) => (room ? demand.rooms.indexOf(room) : null)),
      heatW: zones.map((zone, index) => zoneQuantities(zone, { supplyTempC, returnTempC }, roomTempsC[index]).heatW),
    });
    const rooms = demand.rooms.map((room, roomIndex) => {
      const zoneIndices = zones.flatMap((_, index) => (demand.roomOfZone[index] === room ? [index] : []));
      const { ownZonesW, passingLeadersW } = pipeHeat.rooms[roomIndex];
      const deliveredW = ownZonesW + passingLeadersW;
      const requiredW = Math.max(0, room.totalW);
      return { room, zoneIndices, deliveredW, passingLeadersW, requiredW, coveragePct: requiredW > 0 ? (deliveredW / requiredW) * 100 : null };
    });
    const zonesOutsideRooms = zones.flatMap((_, index) => (demand.roomOfZone[index] === null ? [index] : []));
    return { demand, rooms, zonesOutsideRooms, leaderElsewhereW: pipeHeat.leaderElsewhereW, roomTempsC };
  }, [demand, zones, manifolds, supplyTempC, returnTempC, roomTempsC]);
}
