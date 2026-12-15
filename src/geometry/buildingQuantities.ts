import { ceilingSlopeFactor } from '../state/construction';
import { cutWallRegions } from '../export/drawing/walls';
import type { ConstructionSettings, InsulationBoard, Opening, Wall } from '../types';
import { plinthInsulatedWalls, wallPlinthAreaMm2 } from './plinthInsulation';

/**
 * What the floor and ceiling of the building come to: the areas, and the insulation on each.
 * The floor is the clear area of the rooms the walls enclose; the ceiling takes the same area
 * unless the user set one.
 */

export interface SurfaceInsulation {
  board: InsulationBoard<string>;
  areaM2: number;
  /** Board volume, m³ — the area times the thickness. */
  volumeM3: number;
}

export interface BuildingQuantities {
  /** Clear floor area of the enclosed rooms, m². */
  floorAreaM2: number;
  /** False when the walls enclose no room, so the floor area is the outline of the walls instead. */
  enclosed: boolean;
  floorInsulation: SurfaceInsulation | null;
  /** Insulation on the plinth of the outside walls (the area is the face it covers, openings out). */
  plinthInsulation: SurfaceInsulation | null;
  ceilingAreaM2: number;
  /** Whether the ceiling area is the user's own figure rather than the floor area. */
  ceilingAreaIsManual: boolean;
  ceilingInsulation: SurfaceInsulation | null;
}

function ringAreaMm2(ring: ReadonlyArray<{ x: number; y: number }>): number {
  let sum = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    sum += p.x * q.y - q.x * p.y;
  });
  return Math.abs(sum) / 2;
}

/** The clear area of the rooms the walls enclose (the holes in the merged wall outline), and the area inside the outline as a fallback. */
export function floorAreaM2(walls: readonly Wall[]): { areaM2: number; enclosed: boolean } {
  // Openings are left out so a doorway doesn't join two rooms' areas with a sliver of wall.
  const regions = cutWallRegions([...walls], []);
  const rooms = regions.flatMap(([, ...holes]) => holes).reduce((sum, hole) => sum + ringAreaMm2(hole), 0);
  if (rooms > 0) return { areaM2: rooms / 1e6, enclosed: true };
  return { areaM2: regions.reduce((sum, [outer]) => sum + ringAreaMm2(outer), 0) / 1e6, enclosed: false };
}

function onSurface(board: InsulationBoard<string> | null, areaM2: number): SurfaceInsulation | null {
  return board ? { board, areaM2, volumeM3: (areaM2 * board.thicknessMm) / 1000 } : null;
}

export function buildingQuantities(walls: readonly Wall[], construction: ConstructionSettings, openings: readonly Opening[] = []): BuildingQuantities {
  const floor = floorAreaM2(walls);
  const plinthAreaM2 =
    plinthInsulatedWalls(walls, construction).reduce((sum, wall) => sum + wallPlinthAreaMm2(wall, openings, construction.soklHeightMm, construction.wallHeightMm), 0) / 1e6;
  // A sloped ceiling follows the roof, so it is larger than the floor under it.
  const ceilingAreaM2 = construction.ceiling.areaSqM ?? floor.areaM2 * ceilingSlopeFactor(construction);
  return {
    floorAreaM2: floor.areaM2,
    enclosed: floor.enclosed,
    floorInsulation: onSurface(construction.floorInsulation, floor.areaM2),
    plinthInsulation: onSurface(construction.plinthInsulation, plinthAreaM2),
    ceilingAreaM2,
    ceilingAreaIsManual: construction.ceiling.areaSqM !== null,
    ceilingInsulation: onSurface(construction.ceiling.insulation, ceilingAreaM2),
  };
}
