import { useMemo } from 'react';
import { useStore } from './store';
import { useFloorContext } from './useFloorContext';
import { otherFloorsZoneWeightM2 } from './floors';
import { zoneHeatDemand, type ZoneHeatDemand } from '../geometry/zoneHeatDemand';
import type { RoomHeatLoss } from '../geometry/roomHeatLoss';
import { zoneQuantities } from '../geometry/quantities';

export interface RoomHeatOutput {
  room: RoomHeatLoss;
  /** The heating zones in the room, as indices into the store's `zones`. */
  zoneIndices: number[];
  /** What the room's zones give at their current flow, W. */
  deliveredW: number;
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
}

/**
 * What each heating zone has to give, and per room what it needs against what its zones give.
 * Shared by the Heat tab and the heating plan's room labels, so the two always agree.
 */
export function useRoomHeatOutputs(): RoomHeatOutputs {
  const zones = useStore((state) => state.zones);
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
  const demand = useMemo(
    () =>
      zoneHeatDemand({
        zones,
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
    [zones, walls, openings, skylights, deflectors, ventZones, roomDefinitions, construction, designIndoorTempC, outdoorDesignTempC, houseHeatLossW, floorHeatingSharePct, floorContext, otherZonesWeight],
  );
  return useMemo(() => {
    if (demand.mode !== 'rooms') return { demand, rooms: [], zonesOutsideRooms: [] };
    const rooms = demand.rooms.map((room) => {
      const zoneIndices = zones.flatMap((_, index) => (demand.roomOfZone[index] === room ? [index] : []));
      const deliveredW = zoneIndices.reduce((sum, index) => sum + zoneQuantities(zones[index], { supplyTempC, returnTempC }).heatW, 0);
      const requiredW = Math.max(0, room.totalW);
      return { room, zoneIndices, deliveredW, requiredW, coveragePct: requiredW > 0 ? (deliveredW / requiredW) * 100 : null };
    });
    const zonesOutsideRooms = zones.flatMap((_, index) => (demand.roomOfZone[index] === null ? [index] : []));
    return { demand, rooms, zonesOutsideRooms };
  }, [demand, zones, supplyTempC, returnTempC]);
}
