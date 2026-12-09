import type { ConstructionSettings, FloorInsulationMaterial, InsulationBoard, PlinthInsulationMaterial } from '../types';
import { FLOOR_INSULATION_MATERIALS, INSULATION_MATERIALS, PLINTH_INSULATION_MATERIALS } from '../types';

/** The building parameters of a new project. */
export const DEFAULT_CONSTRUCTION: ConstructionSettings = {
  wallHeightMm: 2600,
  soklHeightMm: 300,
  plinthInsulation: null,
  floorInsulation: null,
  ceiling: { areaSqM: null, insulation: null },
  northOffsetDeg: 0,
};

export const WALL_HEIGHT_RANGE_MM = { min: 500, max: 10000 } as const;
const MAX_INSULATION_THICKNESS_MM = 1000;

/** A change to the building parameters; `null` for an insulation or the ceiling area clears it. */
export interface ConstructionPatch {
  wallHeightMm?: number;
  soklHeightMm?: number;
  plinthInsulation?: InsulationBoard<PlinthInsulationMaterial> | null;
  floorInsulation?: InsulationBoard<FloorInsulationMaterial> | null;
  ceiling?: { areaSqM?: number | null; insulation?: InsulationBoard | null };
  northOffsetDeg?: number;
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Any angle as degrees clockwise from the top, in [0, 360). */
export function normalizeDegrees(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

function board<M extends string>(raw: unknown, materials: readonly M[]): InsulationBoard<M> | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as { material?: unknown; thicknessMm?: unknown };
  const material = materials.find((candidate) => candidate === value.material);
  if (!material || !isNumber(value.thicknessMm) || value.thicknessMm <= 0 || value.thicknessMm > MAX_INSULATION_THICKNESS_MM) return null;
  return { material, thicknessMm: value.thicknessMm };
}

/**
 * Apply a patch, keeping every setting sensible: a value that makes no sense (negative,
 * not a number, a plinth taller than the wall) leaves that setting as it was.
 */
export function applyConstructionPatch(current: ConstructionSettings, patch: ConstructionPatch): ConstructionSettings {
  const next: ConstructionSettings = { ...current, ceiling: { ...current.ceiling } };
  if (isNumber(patch.wallHeightMm) && patch.wallHeightMm >= WALL_HEIGHT_RANGE_MM.min && patch.wallHeightMm <= WALL_HEIGHT_RANGE_MM.max) {
    next.wallHeightMm = patch.wallHeightMm;
  }
  if (isNumber(patch.soklHeightMm) && patch.soklHeightMm >= 0) next.soklHeightMm = patch.soklHeightMm;
  // The plinth can't be taller than the wall it is the foot of, whichever of the two was just changed.
  next.soklHeightMm = Math.min(next.soklHeightMm, next.wallHeightMm);
  if (patch.plinthInsulation !== undefined) {
    next.plinthInsulation = patch.plinthInsulation === null ? null : (board(patch.plinthInsulation, PLINTH_INSULATION_MATERIALS) ?? current.plinthInsulation);
  }
  if (patch.floorInsulation !== undefined) {
    next.floorInsulation = patch.floorInsulation === null ? null : (board(patch.floorInsulation, FLOOR_INSULATION_MATERIALS) ?? current.floorInsulation);
  }
  if (patch.ceiling?.areaSqM !== undefined) {
    const area = patch.ceiling.areaSqM;
    next.ceiling.areaSqM = area === null ? null : isNumber(area) && area >= 0 ? area : current.ceiling.areaSqM;
  }
  if (patch.ceiling?.insulation !== undefined) {
    next.ceiling.insulation = patch.ceiling.insulation === null ? null : (board(patch.ceiling.insulation, INSULATION_MATERIALS) ?? current.ceiling.insulation);
  }
  if (isNumber(patch.northOffsetDeg)) next.northOffsetDeg = normalizeDegrees(patch.northOffsetDeg);
  return next;
}

/** Building parameters from a saved project: whatever is missing or invalid takes its default. */
export function hydrateConstruction(raw: unknown): ConstructionSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_CONSTRUCTION;
  const value = raw as Record<string, unknown>;
  const ceiling = value.ceiling && typeof value.ceiling === 'object' ? (value.ceiling as Record<string, unknown>) : {};
  return applyConstructionPatch(DEFAULT_CONSTRUCTION, {
    wallHeightMm: value.wallHeightMm as number,
    soklHeightMm: value.soklHeightMm as number,
    plinthInsulation: board(value.plinthInsulation, PLINTH_INSULATION_MATERIALS),
    floorInsulation: board(value.floorInsulation, FLOOR_INSULATION_MATERIALS),
    ceiling: {
      areaSqM: ceiling.areaSqM === null ? null : (ceiling.areaSqM as number),
      insulation: board(ceiling.insulation, INSULATION_MATERIALS),
    },
    northOffsetDeg: value.northOffsetDeg as number,
  });
}
