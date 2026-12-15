import { useMemo } from 'react';
import type { FloorContext } from '../geometry/floorStack';
import { floorContextFor, floorDrawings } from './floors';
import { useStore } from './store';

/** Where the floor being worked on stands in the building, for its heat loss: what is under it and over it. */
export function useFloorContext(): FloorContext {
  const floors = useStore((state) => state.floors);
  const activeFloorId = useStore((state) => state.activeFloorId);
  const otherFloorData = useStore((state) => state.otherFloorData);
  const indoorC = useStore((state) => state.designIndoorTempC);
  return useMemo(() => {
    // Only the other floors matter here, so this floor's own drawing is left out of the dependencies.
    const drawings = floorDrawings({
      floors,
      activeFloorId,
      otherFloorData,
      walls: [],
      openings: [],
      skylights: [],
      deflectors: [],
      zones: [],
      ventZones: [],
      roomDefinitions: [],
    });
    return floorContextFor(drawings, activeFloorId, indoorC);
  }, [floors, activeFloorId, otherFloorData, indoorC]);
}
