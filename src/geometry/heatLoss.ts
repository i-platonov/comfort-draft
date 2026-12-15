import type { ConstructionSettings, Opening, PlinthInsulationMaterial, RingBeam, Skylight, VentDeflector, Wall } from '../types';
import { buildingQuantities } from './buildingQuantities';
import { ceilingSlopeFactor } from '../state/construction';
import { exteriorWallIds, isExteriorOpening } from './exteriorWalls';
import { openingExtentMm } from './openingDimensions';
import { plinthZoneAreaMm2, ringBeamZoneAreaMm2 } from './plinthInsulation';
import { ventTotals } from './quantities';
import { insulationLambda } from './thermalConductivity';
import { wallLambda } from './masonry';
import { detectRooms } from './rooms';
import { splitSurface, type FloorContext } from './floorStack';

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
/** Temperature reduction for an unheated floor of the building (a cellar, a storage attic): EN 12831's b_u. */
export const UNHEATED_SPACE_B = 0.5;

export type HeatLossElementKey =
  | 'walls'
  | 'groundWalls'
  | 'plinth'
  | 'ringBeam'
  | 'windows'
  | 'doors'
  | 'roofWindows'
  | 'floor'
  | 'floorOverUnheated'
  | 'floorOverOutside'
  | 'ceiling'
  | 'ceilingUnderUnheated'
  | 'thermalBridges';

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
  /** True for a floor that isn't heated: it has no heat loss of its own. */
  unheated: boolean;
}

export interface HeatLossInput {
  walls: readonly Wall[];
  openings: readonly Opening[];
  skylights: readonly Skylight[];
  deflectors: readonly VentDeflector[];
  construction: ConstructionSettings;
  indoorC: number;
  outdoorC: number;
  /**
   * Where the floor stands in the building: what is under it and over it. Left out, it is a
   * single storey — on the ground, under the roof space.
   */
  floorContext?: FloorContext;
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

/** U of the slab between two floors: the ceiling lining under it and the bare slab, an inside surface on both faces. */
export function interFloorU(): number {
  return uFrom([R_SI_CEILING, CEILING_LINING_R, SLAB_R, R_SI_FLOOR]);
}

/** U of a floor over an unheated floor (a cellar): the slab with the floor insulation, inside surfaces on both faces. */
export function floorOverUnheatedU(construction: ConstructionSettings): number {
  const board = construction.floorInsulation;
  return uFrom([R_SI_FLOOR, SLAB_R, ...(board ? [board.thicknessMm / 1000 / insulationLambda(board)] : []), R_SI_FLOOR]);
}

/** U of a floor over the outside air (an overhang past the floor below): the slab with the floor insulation. */
export function exposedFloorU(construction: ConstructionSettings): number {
  const board = construction.floorInsulation;
  return uFrom([R_SI_FLOOR, SLAB_R, ...(board ? [board.thicknessMm / 1000 / insulationLambda(board)] : []), R_SE]);
}

/** U of a ceiling under an unheated floor: the lining, the ceiling insulation and the slab, inside surfaces on both faces. */
export function ceilingUnderUnheatedU(construction: ConstructionSettings): number {
  const board = construction.ceiling.insulation;
  return uFrom([R_SI_CEILING, CEILING_LINING_R, ...(board ? [board.thicknessMm / 1000 / insulationLambda(board)] : []), SLAB_R, R_SI_CEILING]);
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
  const context = input.floorContext;
  const { thermal } = construction;
  const deltaT = Math.max(0, indoorC - outdoorC);
  if (context && !context.heated) return unheatedResult(input, deltaT);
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
  const ground = groundFactor(indoorC, outdoorC, thermal.meanAnnualTempC);
  const floorArea = building.floorAreaM2;
  // Each row's factor scales the full temperature difference to the one across it, so its thermal bridges lose heat the same way.
  type Row = Omit<HeatLossElement, 'heatW' | 'hWK'> & { factor: number };
  const surface = (key: HeatLossElementKey, areaM2: number, uValue: number, factor: number): Row[] =>
    areaM2 > 0 ? [{ key, areaM2, uValue, factor, assumed: 0 }] : [];

  // What the floor and the ceiling face: the ground and the roof space for a single storey, else the floors around it.
  const floorRows: Row[] = [];
  const ceilingRows: Row[] = [];
  const ceilingU0 = ceilingU(construction);
  if (!context?.below) {
    floorRows.push(...surface('floor', floorArea, floorU(construction), ground));
  } else {
    const split = splitAcrossRooms(walls, context.below);
    const coveredM2 = context.below.heated ? 0 : split.coveredM2;
    floorRows.push(...surface('floorOverUnheated', coveredM2, floorOverUnheatedU(construction), UNHEATED_SPACE_B));
    floorRows.push(...surface('floorOverOutside', split.beyondM2, exposedFloorU(construction), 1));
  }
  if (!context?.above) {
    // Under the roof space, less the roof windows in it.
    ceilingRows.push(...surface('ceiling', Math.max(0, building.ceilingAreaM2 - roofWindows.areaM2), ceilingU0, ROOF_SPACE_B));
  } else {
    const split = splitAcrossRooms(walls, context.above);
    // Past the floor above, the ceiling is under the roof — sloped with it.
    ceilingRows.push(...surface('ceiling', Math.max(0, split.beyondM2 * ceilingSlopeFactor(construction) - roofWindows.areaM2), ceilingU0, ROOF_SPACE_B));
    if (!context.above.heated) ceilingRows.push(...surface('ceilingUnderUnheated', split.coveredM2, ceilingUnderUnheatedU(construction), UNHEATED_SPACE_B));
  }

  // Below ground the outside walls lose heat to the ground, tempered like a floor on it.
  const wallFactor = context?.belowGround ? ground : 1;
  const rows: Row[] = [
    ...(wallArea > 0 ? [{ key: context?.belowGround ? ('groundWalls' as const) : ('walls' as const), areaM2: wallArea, uValue: wallH / wallArea, factor: wallFactor, assumed: 0 }] : []),
    ...(plinthArea > 0 ? [{ key: 'plinth' as const, areaM2: plinthArea, uValue: plinthH / plinthArea, factor: wallFactor, assumed: 0 }] : []),
    ...(ringArea > 0 ? [{ key: 'ringBeam' as const, areaM2: ringArea, uValue: ringH / ringArea, factor: wallFactor, assumed: 0 }] : []),
    { ...windows, factor: 1 },
    { ...doors, factor: 1 },
    { ...roofWindows, factor: 1 },
    ...floorRows,
    ...ceilingRows,
  ];
  const withH = rows.map(({ factor, ...row }) => ({ ...row, hWK: rowH(row) * factor, factor }));
  const envelopeArea = rows.reduce((sum, row) => sum + row.areaM2, 0);
  // The thermal-bridge allowance ΔU is added to every element's U (EN 12831), so it loses heat the way that element does:
  // the floor at the ground's reduced temperature difference, the ceiling at the roof space's — not the full one.
  const bridgedArea = rows.reduce((sum, row) => sum + row.areaM2 * row.factor, 0);
  const elements: HeatLossElement[] = [
    ...withH.map(({ factor: _factor, ...row }) => {
      void _factor;
      return row;
    }),
    { key: 'thermalBridges' as const, areaM2: envelopeArea, uValue: null, hWK: bridgedArea * thermal.thermalBridgeU, assumed: 0 },
  ]
    .filter((row) => row.areaM2 > 0)
    .map((row) => ({ ...row, heatW: row.hWK * deltaT }));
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
    unheated: false,
  };
}

/** A row's own heat transfer coefficient, before any temperature factor: the openings already carry theirs. */
function rowH(row: { areaM2: number; uValue: number | null; hWK?: number }): number {
  return row.hWK ?? row.areaM2 * (row.uValue ?? 0);
}

/** How much of the floor's rooms lie against the neighbouring floor (its rooms or walls) and how much past its outline, m². */
function splitAcrossRooms(walls: readonly Wall[], neighbour: NonNullable<FloorContext['below']>): { coveredM2: number; beyondM2: number } {
  let coveredM2 = 0;
  let beyondM2 = 0;
  for (const room of detectRooms(walls)) {
    const split = splitSurface(room.polygon, room.areaM2, neighbour);
    coveredM2 += room.areaM2 - split.beyondM2;
    beyondM2 += split.beyondM2;
  }
  return { coveredM2, beyondM2 };
}

function unheatedResult(input: HeatLossInput, deltaT: number): HeatLossResult {
  const floorArea = buildingQuantities(input.walls, input.construction, input.openings).floorAreaM2;
  return {
    indoorC: input.indoorC,
    outdoorC: input.outdoorC,
    deltaT,
    elements: [],
    transmissionW: 0,
    ventilation: { volumeM3: floorArea * (input.construction.wallHeightMm / 1000), infiltrationM3h: 0, supplyM3h: 0, effectiveM3h: 0, heatW: 0 },
    totalW: 0,
    floorAreaM2: floorArea,
    perFloorAreaWm2: 0,
    unheated: true,
  };
}
