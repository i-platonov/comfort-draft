import type { InsulationMaterial, PlinthInsulationMaterial } from '../types';

/** Typical declared thermal conductivity of the insulation boards, W/(m·K): the value a new layer starts with. */
export const INSULATION_LAMBDA: Record<InsulationMaterial | PlinthInsulationMaterial, number> = {
  eps: 0.038,
  greyEps: 0.031,
  stoneWool: 0.036,
  glassWool: 0.035,
  xps: 0.034,
};

/** The range a typed-in thermal conductivity has to fall in to be believed, W/(m·K). */
export const LAMBDA_RANGE = { min: 0.005, max: 5 } as const;

export function isValidLambda(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= LAMBDA_RANGE.min && value <= LAMBDA_RANGE.max;
}

/** The λ to calculate with: the one given for the product, or the material's typical value. */
export function insulationLambda(board: { material: InsulationMaterial | PlinthInsulationMaterial; lambda?: number }): number {
  return isValidLambda(board.lambda) ? board.lambda : INSULATION_LAMBDA[board.material];
}
