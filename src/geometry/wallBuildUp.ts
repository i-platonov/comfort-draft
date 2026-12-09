import type { Wall } from '../types';
import { exteriorWallIds } from './exteriorWalls';
import { wallU } from './heatLoss';
import { wallLambda } from './masonry';
import { insulationLambda } from './thermalConductivity';

/**
 * Each wall as the heat-loss calculation sees it: whether it counts as an outside wall, its
 * masonry λ, its insulation layers with their λ, and its U — so the user can check what the
 * figures rest on, and spot an insulated wall that isn't counted because it isn't on the
 * building's outline.
 */
export interface WallBuildUp {
  wallId: string;
  /** 1-based position in the wall list, to name the wall by. */
  number: number;
  lengthM: number;
  outside: boolean;
  masonryLambda: number;
  layers: Array<{ material: string; thicknessMm: number; lambda: number }>;
  uValue: number;
}

export function wallBuildUps(walls: readonly Wall[], defaultMasonryLambda: number): WallBuildUp[] {
  const exterior = exteriorWallIds(walls);
  return walls.map((wall, index) => ({
    wallId: wall.id,
    number: index + 1,
    lengthM: Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) / 1000,
    outside: exterior.has(wall.id),
    masonryLambda: wallLambda(wall, defaultMasonryLambda),
    layers: (wall.insulation?.layers ?? []).map((layer) => ({ material: layer.material, thicknessMm: layer.thicknessMm, lambda: insulationLambda(layer) })),
    uValue: wallU(wall, defaultMasonryLambda),
  }));
}
