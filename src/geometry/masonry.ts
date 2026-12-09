import type { MasonryMaterial, Wall } from '../types';
import { isValidLambda } from './thermalConductivity';

/**
 * Wall materials to pick from, with a typical declared thermal conductivity and, for blocks
 * sold by width, the wall thickness that comes with them. The values are typical of the
 * product line; a project should use the figure from the manufacturer's data sheet, which can
 * be typed in to override them.
 */
export const MASONRY: Record<MasonryMaterial, { lambda: number; thicknessMm?: number }> = {
  porotherm30: { lambda: 0.14, thicknessMm: 300 },
  porotherm38: { lambda: 0.13, thicknessMm: 380 },
  porotherm44: { lambda: 0.08, thicknessMm: 440 },
  heluzFamily30: { lambda: 0.11, thicknessMm: 300 },
  heluzFamily38: { lambda: 0.107, thicknessMm: 380 },
  ytong30: { lambda: 0.1, thicknessMm: 300 },
  solidBrick: { lambda: 0.8 },
  sandLime: { lambda: 0.86 },
  concrete: { lambda: 1.58 },
};

/** The λ a wall's masonry is calculated with: its own, its material's, or the project default. */
export function wallLambda(wall: Pick<Wall, 'material' | 'lambda'>, fallback: number): number {
  if (isValidLambda(wall.lambda)) return wall.lambda;
  return wall.material ? MASONRY[wall.material].lambda : fallback;
}
