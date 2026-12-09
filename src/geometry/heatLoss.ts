import type { ConstructionSettings, Opening, PlinthInsulationMaterial, RingBeam, Skylight, VentDeflector, Wall } from '../types';
import { buildingQuantities } from './buildingQuantities';
import { exteriorWallIds, isExteriorOpening } from './exteriorWalls';
import { openingExtentMm } from './openingDimensions';
import { plinthZoneAreaMm2, ringBeamZoneAreaMm2 } from './plinthInsulation';
import { ventTotals } from './quantities';
import { insulationLambda } from './thermalConductivity';
import { wallLambda } from './masonry';

/**
 * The building's design heat loss, simplified after EN 12831-1: the transmission loss through
 * the envelope (each element's area × U × temperature difference, the floor tempered by the
 * ground, the ceiling by the roof space above it, plus a thermal-bridge allowance on every
 * element) and the ventilation loss (infiltration, and natural air change or mechanical
 * supply after heat recovery). It uses only what the model holds: the outside walls with their
 * insulation, the openings with their Uw, the floor and ceiling build-ups and the ventilation.
 */

export { INSULATION_LAMBDA } from './thermalConductivity';

/** Surface resistances, m²·K/W (EN ISO 6946): horizontal flow for walls, downward for floors, upward for ceilings. */
export const R_SI_WALL = 0.13;
const R_SI_FLOOR = 0.17;
const R_SI_CEILING = 0.1;
const R_SE = 0.04;
/** The floor slab under the insulation: 200 mm of concrete. */
const SLAB_R = 0.2 / 1.58;
/** The ceiling lining: 12.5 mm plasterboard. */
const CEILING_LINING_R = 0.0125 / 0.22;
/** EN 12831: the ground's correction for the yearly swing in its temperature. */
export const GROUND_FG1 = 1.45;
/** Temperature reduction for a ceiling under an unheated, ventilated roof space. */
export const ROOF_SPACE_B = 0.9;
/** Uw assumed for an opening with none set, W/(m²·K). */
export const ASSUMED_U = { window: 1.2, door: 1.5, roofWindow: 1.4 } as const;
/** Volumetric heat capacity of air, Wh/(m³·K). */
export const AIR_HEAT_CAPACITY = 0.34;
/** EN 12831 shielding coefficient for infiltration (moderately shielded building). */
export const SHIELDING_E = 0.02;

export type HeatLossElementKey = 'walls' | 'plinth' | 'ringBeam' | 'windows' | 'doors' | 'roofWindows' | 'floor' | 'ceiling' | 'thermalBridges';

export interface HeatLossElement {
  key: HeatLossElementKey;
  areaM2: number;
  /** The element's U, W/(m²·K) — the area-weighted mean where it is several; null for the thermal bridges. */
  uValue: number | null;
  /** Heat transfer coefficient, W/K: area × U × any temperature factor. */
  hWK: number;
  /** Design heat loss, W. */
  heatW: number;
  /** How many items of the element had no Uw of their own and took the assumed one. */
  assumed: number;
}

export interface HeatLossResult {
  indoorC: number;
  outdoorC: number;
  deltaT: number;
  elements: HeatLossElement[];
  transmissionW: number;
  ventilation: {
    volumeM3: number;
    infiltrationM3h: number;
    /** Supply airflow: mechanical supply, or the natural minimum air change. */
    supplyM3h: number;
    /** The airflow that has to be heated from outdoor temperature, after any heat recovery. */
    effectiveM3h: number;
    heatW: number;
  };
  totalW: number;
  floorAreaM2: number;
  /** W/m² of floor; 0 with no floor. */
  perFloorAreaWm2: number;
}

export interface HeatLossInput {
  walls: readonly Wall[];
  openings: readonly Opening[];
  skylights: readonly Skylight[];
  deflectors: readonly VentDeflector[];
  construction: ConstructionSettings;
  indoorC: number;
  outdoorC: number;
}

/** U of a layered build-up from its resistances, W/(m²·K). */
function uFrom(resistances: number[]): number {
  return 1 / resistances.reduce((sum, r) => sum + r, 0);
}

/** U of a wall: its masonry (its own λ, its material's, or `masonryLambda`) and its insulation layers, or the plinth board in their place. */
export function wallU(wall: Wall, masonryLambda: number, plinthBoard?: { material: PlinthInsulationMaterial; thicknessMm: number; lambda?: number }): number {
  const insulation = plinthBoard
    ? [plinthBoard.thicknessMm / 1000 / insulationLambda(plinthBoard)]
    : (wall.insulation?.layers ?? []).map((layer) => layer.thicknessMm / 1000 / insulationLambda(layer));
  return uFrom([R_SI_WALL, wall.thicknessMm / 1000 / wallLambda(wall, masonryLambda), ...insulation, R_SE]);
}

/** λ of the reinforced concrete of a ring beam, W/(m·K). */
export const RING_BEAM_CONCRETE_LAMBDA = 1.58;

/**
 * U of a wall where the ring beam runs: concrete through the wall's thickness, less the ring beam's
 * own insulation set into its outer side, and the wall's insulation layers, which carry on over it.
 */
export function ringBeamU(wall: Wall, ringBeam: RingBeam): number {
  const board = ringBeam.insulation;
  const boardMm = board ? Math.min(board.thicknessMm, wall.thicknessMm) : 0;
  const layers = (wall.insulation?.layers ?? []).map((layer) => layer.thicknessMm / 1000 / insulationLambda(layer));
  return uFrom([
    R_SI_WALL,
    (wall.thicknessMm - boardMm) / 1000 / RING_BEAM_CONCRETE_LAMBDA,
    ...(board ? [boardMm / 1000 / insulationLambda(board)] : []),
    ...layers,
    R_SE,
  ]);
}

/** U of the floor on ground: the slab and any floor insulation. */
export function floorU(construction: ConstructionSettings): number {
  const board = construction.floorInsulation;
  return uFrom([R_SI_FLOOR, SLAB_R, ...(board ? [board.thicknessMm / 1000 / insulationLambda(board)] : [])]);
}

/** U of the ceiling under the roof space: the lining and any ceiling insulation. */
export function ceilingU(construction: ConstructionSettings): number {
  const board = construction.ceiling.insulation;
  return uFrom([R_SI_CEILING, CEILING_LINING_R, ...(board ? [board.thicknessMm / 1000 / insulationLambda(board)] : []), R_SE]);
}

/** U of a wall between two heated rooms: its masonry and any layers, with an inside surface on both faces. */
export function partitionU(wall: Wall, masonryLambda: number): number {
  const layers = (wall.insulation?.layers ?? []).map((layer) => layer.thicknessMm / 1000 / insulationLambda(layer));
  return uFrom([R_SI_WALL, wall.thicknessMm / 1000 / wallLambda(wall, masonryLambda), ...layers, R_SI_WALL]);
}

/** The ground's factor for a floor at `indoorC`: EN 12831's fg1 × fg2. */
export function groundFactor(indoorC: number, outdoorC: number, meanAnnualC: number): number {
  const deltaT = indoorC - outdoorC;
  return deltaT > 0 ? GROUND_FG1 * Math.max(0, (indoorC - meanAnnualC) / deltaT) : 0;
}

export function calculateHeatLoss(input: HeatLossInput): HeatLossResult {
  const { walls, openings, skylights, construction, indoorC, outdoorC } = input;
  const { thermal } = construction;
  const deltaT = Math.max(0, indoorC - outdoorC);
  const height = construction.wallHeightMm;
  const exterior = exteriorWallIds(walls);
  const outsideWalls = walls.filter((wall) => exterior.has(wall.id));
  const outsideOpenings = openings.filter((opening) => isExteriorOpening(opening, exterior));
  const plinthBoard = construction.soklHeightMm > 0 ? construction.plinthInsulation : null;

  // Walls: the face along each outside wall's centreline, less its openings; the plinth apart when it has its own board.
  let wallArea = 0;
  let wallH = 0;
  let plinthArea = 0;
  let plinthH = 0;
  let ringArea = 0;
  let ringH = 0;
  for (const wall of outsideWalls) {
    const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    let net = length * height;
    for (const opening of outsideOpenings.filter((candidate) => candidate.wallId === wall.id)) {
      const [bottom, top] = openingExtentMm(opening, height);
      net -= opening.widthMm * (top - bottom);
    }
    const plinth = plinthBoard ? plinthZoneAreaMm2(wall, openings, construction.soklHeightMm, height, { start: 0, end: length, alongMm: length }) : 0;
    const ring = ringBeamZoneAreaMm2(wall, openings, construction, { start: 0, end: length, alongMm: length });
    if (construction.ringBeam && ring > 0) {
      ringArea += ring / 1e6;
      ringH += (ring / 1e6) * ringBeamU(wall, construction.ringBeam);
    }
    const above = (net - plinth - ring) / 1e6;
    wallArea += above;
    wallH += above * wallU(wall, thermal.masonryLambda);
    if (plinthBoard && plinth > 0) {
      plinthArea += plinth / 1e6;
      plinthH += (plinth / 1e6) * wallU(wall, thermal.masonryLambda, plinthBoard);
    }
  }

  const openingRow = (key: 'windows' | 'doors' | 'roofWindows', items: Array<{ areaM2: number; uw?: number }>, assumedU: number) => {
    const area = items.reduce((sum, item) => sum + item.areaM2, 0);
    const h = items.reduce((sum, item) => sum + item.areaM2 * (item.uw ?? assumedU), 0);
    return { key, areaM2: area, uValue: area > 0 ? h / area : assumedU, hWK: h, assumed: items.filter((item) => item.uw === undefined).length };
  };
  const areaOf = (opening: Opening) => {
    const [bottom, top] = openingExtentMm(opening, height);
    return (opening.widthMm * (top - bottom)) / 1e6;
  };
  const windows = openingRow('windows', outsideOpenings.filter((o) => o.kind === 'window').map((o) => ({ areaM2: areaOf(o), uw: o.uw })), ASSUMED_U.window);
  const doors = openingRow('doors', outsideOpenings.filter((o) => o.kind === 'door').map((o) => ({ areaM2: areaOf(o), uw: o.uw })), ASSUMED_U.door);
  const roofWindows = openingRow('roofWindows', skylights.map((s) => ({ areaM2: (s.widthMm * s.heightMm) / 1e6, uw: s.uw })), ASSUMED_U.roofWindow);

  // Floor on ground: tempered by the ground, whose temperature follows the yearly mean rather than the design cold.
  const building = buildingQuantities(walls, construction, openings);
  const floorUValue = floorU(construction);
  const ground = groundFactor(indoorC, outdoorC, thermal.meanAnnualTempC);
  const floorArea = building.floorAreaM2;

  // Ceiling under the roof space, less the roof windows in it.
  const ceilingArea = Math.max(0, building.ceilingAreaM2 - roofWindows.areaM2);
  const ceilingUValue = ceilingU(construction);

  const rows: Array<Omit<HeatLossElement, 'heatW'>> = [
    { key: 'walls', areaM2: wallArea, uValue: wallArea > 0 ? wallH / wallArea : null, hWK: wallH, assumed: 0 },
    ...(plinthArea > 0 ? [{ key: 'plinth' as const, areaM2: plinthArea, uValue: plinthH / plinthArea, hWK: plinthH, assumed: 0 }] : []),
    ...(ringArea > 0 ? [{ key: 'ringBeam' as const, areaM2: ringArea, uValue: ringH / ringArea, hWK: ringH, assumed: 0 }] : []),
    windows,
    doors,
    roofWindows,
    { key: 'floor', areaM2: floorArea, uValue: floorUValue, hWK: floorArea * floorUValue * ground, assumed: 0 },
    { key: 'ceiling', areaM2: ceilingArea, uValue: ceilingUValue, hWK: ceilingArea * ceilingUValue * ROOF_SPACE_B, assumed: 0 },
  ];
  const envelopeArea = rows.reduce((sum, row) => sum + row.areaM2, 0);
  // The thermal-bridge allowance ΔU is added to every element's U (EN 12831), so it loses heat the way that element does:
  // the floor at the ground's reduced temperature difference, the ceiling at the roof space's — not the full one.
  const bridgedArea = envelopeArea - floorArea * (1 - ground) - ceilingArea * (1 - ROOF_SPACE_B);
  rows.push({ key: 'thermalBridges', areaM2: envelopeArea, uValue: null, hWK: bridgedArea * thermal.thermalBridgeU, assumed: 0 });
  const elements: HeatLossElement[] = rows.filter((row) => row.areaM2 > 0).map((row) => ({ ...row, heatW: row.hWK * deltaT }));
  const transmissionW = elements.reduce((sum, element) => sum + element.heatW, 0);

  // Ventilation: infiltration through the envelope, plus the supply air that is not warmed by heat recovery.
  const volumeM3 = floorArea * (height / 1000);
  const infiltrationM3h = 2 * volumeM3 * thermal.n50 * SHIELDING_E;
  const mechanical = thermal.ventilation === 'mechanical';
  const supplyM3h = mechanical ? (thermal.supplyAirflowM3h ?? ventTotals([...input.deflectors]).totalSupplyM3h) : thermal.airChangePerH * volumeM3;
  const effectiveM3h = mechanical ? infiltrationM3h + supplyM3h * (1 - thermal.heatRecoveryPct / 100) : Math.max(infiltrationM3h, supplyM3h);
  const ventilationW = AIR_HEAT_CAPACITY * effectiveM3h * deltaT;

  const totalW = transmissionW + ventilationW;
  return {
    indoorC,
    outdoorC,
    deltaT,
    elements,
    transmissionW,
    ventilation: { volumeM3, infiltrationM3h, supplyM3h, effectiveM3h, heatW: ventilationW },
    totalW,
    floorAreaM2: floorArea,
    perFloorAreaWm2: floorArea > 0 ? totalW / floorArea : 0,
  };
}
