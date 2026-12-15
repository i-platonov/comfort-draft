import type { BuildingLocation, ConstructionSettings, FloorInsulationMaterial, InsulationBoard, PlinthInsulationMaterial, RingBeamInsulationMaterial, ThermalSettings } from '../types';
import { isValidLambda } from '../geometry/thermalConductivity';
import { FLOOR_INSULATION_MATERIALS, INSULATION_MATERIALS, PLINTH_INSULATION_MATERIALS, RING_BEAM_INSULATION_MATERIALS } from '../types';

/** The building parameters of a new project. */
export const DEFAULT_CONSTRUCTION: ConstructionSettings = {
  wallHeightMm: 2600,
  soklHeightMm: 300,
  plinthInsulation: null,
  floorInsulation: null,
  ringBeam: null,
  ceiling: { areaSqM: null, slopeDeg: 0, insulation: null },
  northOffsetDeg: 0,
  thermal: {
    masonryLambda: 0.2,
    thermalBridgeU: 0.05,
    meanAnnualTempC: 8,
    n50: 1.5,
    ventilation: 'mechanical',
    airChangePerH: 0.5,
    heatRecoveryPct: 80,
    supplyAirflowM3h: null,
  },
  location: null,
};

export const WALL_HEIGHT_RANGE_MM = { min: 500, max: 10000 } as const;
/** A new ring beam's height, mm: a typical one in a family house. */
export const DEFAULT_RING_BEAM_HEIGHT_MM = 250;
const MAX_INSULATION_THICKNESS_MM = 1000;

/** The steepest a ceiling can be set to, degrees: past this it is a wall more than a ceiling. */
export const MAX_CEILING_SLOPE_DEG = 75;

/** How much larger a ceiling is than its plan area: 1 / cos(slope). */
export function ceilingSlopeFactor(construction: Pick<ConstructionSettings, 'ceiling'>): number {
  const slope = construction.ceiling.slopeDeg ?? 0;
  return 1 / Math.cos((Math.min(MAX_CEILING_SLOPE_DEG, Math.max(0, slope)) * Math.PI) / 180);
}

/** A change to the building parameters; `null` for an insulation or the ceiling area clears it. */
export interface ConstructionPatch {
  wallHeightMm?: number;
  soklHeightMm?: number;
  plinthInsulation?: InsulationBoard<PlinthInsulationMaterial> | null;
  floorInsulation?: InsulationBoard<FloorInsulationMaterial> | null;
  /** null removes the ring beam; a patch adds one (250 mm, no insulation, unless given) or changes it. */
  ringBeam?: { heightMm?: number; insulation?: InsulationBoard<RingBeamInsulationMaterial> | null } | null;
  ceiling?: { areaSqM?: number | null; slopeDeg?: number; insulation?: InsulationBoard | null };
  northOffsetDeg?: number;
  thermal?: Partial<ThermalSettings>;
  location?: BuildingLocation | null;
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Any angle as degrees clockwise from the top, in [0, 360). */
export function normalizeDegrees(degrees: number): number {
  return ((degrees % 360) + 360) % 360;
}

function board<M extends string>(raw: unknown, materials: readonly M[]): InsulationBoard<M> | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as { material?: unknown; thicknessMm?: unknown; lambda?: unknown };
  const material = materials.find((candidate) => candidate === value.material);
  if (!material || !isNumber(value.thicknessMm) || value.thicknessMm <= 0 || value.thicknessMm > MAX_INSULATION_THICKNESS_MM) return null;
  // A λ that makes no sense is dropped, falling back to the material's typical value.
  return { material, thicknessMm: value.thicknessMm, ...(isValidLambda(value.lambda) ? { lambda: value.lambda } : {}) };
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
  if (patch.ringBeam !== undefined) {
    if (patch.ringBeam === null) next.ringBeam = null;
    else {
      const base = current.ringBeam ?? { heightMm: DEFAULT_RING_BEAM_HEIGHT_MM, insulation: null };
      const height = patch.ringBeam.heightMm;
      const insulation = patch.ringBeam.insulation;
      next.ringBeam = {
        heightMm: isNumber(height) && height > 0 ? height : base.heightMm,
        insulation: insulation === undefined ? base.insulation : insulation === null ? null : (board(insulation, RING_BEAM_INSULATION_MATERIALS) ?? base.insulation),
      };
    }
  }
  // The ring beam sits on top of the plinth at the most.
  if (next.ringBeam) next.ringBeam = { ...next.ringBeam, heightMm: Math.min(next.ringBeam.heightMm, next.wallHeightMm - next.soklHeightMm) };
  if (next.ringBeam && next.ringBeam.heightMm <= 0) next.ringBeam = null;
  if (patch.ceiling?.areaSqM !== undefined) {
    const area = patch.ceiling.areaSqM;
    next.ceiling.areaSqM = area === null ? null : isNumber(area) && area >= 0 ? area : current.ceiling.areaSqM;
  }
  if (patch.ceiling?.slopeDeg !== undefined) {
    const slope = patch.ceiling.slopeDeg;
    next.ceiling.slopeDeg = isNumber(slope) ? Math.min(MAX_CEILING_SLOPE_DEG, Math.max(0, slope)) : current.ceiling.slopeDeg;
  }
  if (patch.ceiling?.insulation !== undefined) {
    next.ceiling.insulation = patch.ceiling.insulation === null ? null : (board(patch.ceiling.insulation, INSULATION_MATERIALS) ?? current.ceiling.insulation);
  }
  if (isNumber(patch.northOffsetDeg)) next.northOffsetDeg = normalizeDegrees(patch.northOffsetDeg);
  if (patch.thermal) next.thermal = applyThermalPatch(current.thermal, patch.thermal);
  if (patch.location !== undefined) next.location = patch.location === null ? null : (location(patch.location) ?? current.location);
  return next;
}

/** A location that makes sense: a name, coordinates on the globe, and a climate estimate if it carries a whole one. */
function location(raw: unknown): BuildingLocation | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (typeof value.name !== 'string' || !isNumber(value.latitude) || !isNumber(value.longitude)) return null;
  if (Math.abs(value.latitude) > 90 || Math.abs(value.longitude) > 180) return null;
  const climate = value.climate as Record<string, unknown> | undefined;
  const wholeClimate =
    climate && isNumber(climate.outdoorDesignC) && isNumber(climate.meanAnnualC) && isNumber(climate.fromYear) && isNumber(climate.toYear);
  return {
    name: value.name,
    latitude: value.latitude,
    longitude: value.longitude,
    ...(wholeClimate
      ? { climate: { outdoorDesignC: climate.outdoorDesignC as number, meanAnnualC: climate.meanAnnualC as number, fromYear: climate.fromYear as number, toYear: climate.toYear as number } }
      : {}),
  };
}

/** Each thermal setting kept within a sensible range; anything outside it leaves the setting as it was. */
function applyThermalPatch(current: ThermalSettings, patch: Partial<ThermalSettings>): ThermalSettings {
  const next = { ...current };
  const within = (value: unknown, min: number, max: number): value is number => isNumber(value) && value >= min && value <= max;
  if (within(patch.masonryLambda, 0.02, 3)) next.masonryLambda = patch.masonryLambda;
  if (within(patch.thermalBridgeU, 0, 0.5)) next.thermalBridgeU = patch.thermalBridgeU;
  if (within(patch.meanAnnualTempC, -20, 30)) next.meanAnnualTempC = patch.meanAnnualTempC;
  if (within(patch.n50, 0, 20)) next.n50 = patch.n50;
  if (patch.ventilation === 'natural' || patch.ventilation === 'mechanical') next.ventilation = patch.ventilation;
  if (within(patch.airChangePerH, 0, 5)) next.airChangePerH = patch.airChangePerH;
  if (within(patch.heatRecoveryPct, 0, 100)) next.heatRecoveryPct = patch.heatRecoveryPct;
  if (patch.supplyAirflowM3h === null) next.supplyAirflowM3h = null;
  else if (within(patch.supplyAirflowM3h, 0, 100000)) next.supplyAirflowM3h = patch.supplyAirflowM3h;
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
    ringBeam:
      value.ringBeam && typeof value.ringBeam === 'object'
        ? {
            heightMm: (value.ringBeam as Record<string, unknown>).heightMm as number,
            insulation: board((value.ringBeam as Record<string, unknown>).insulation, RING_BEAM_INSULATION_MATERIALS),
          }
        : null,
    ceiling: {
      areaSqM: ceiling.areaSqM === null ? null : (ceiling.areaSqM as number),
      slopeDeg: ceiling.slopeDeg as number,
      insulation: board(ceiling.insulation, INSULATION_MATERIALS),
    },
    northOffsetDeg: value.northOffsetDeg as number,
    thermal: value.thermal && typeof value.thermal === 'object' ? (value.thermal as Partial<ThermalSettings>) : undefined,
    location: location(value.location),
  });
}
