import type { FloorContext } from '../../geometry/floorStack';
import type {
  RoomDefinition,
  Background,
  ConstructionSettings,
  Skylight,
  ElectricalCircuit,
  ElectricalDevice,
  Manifold,
  DrawingSheetSettings,
  Opening,
  Point,
  TitleBlockFields,
  VentDeflector,
  VentDistributionBox,
  VentZone,
  Wall,
  Zone,
} from '../../types';

/**
 * Coordinates in this module are SVG user units, and **1 user unit = 1 mm of the
 * building** — the same millimetres the model stores. Paper size and drawing scale meet
 * only at the outer `<svg>`: its width/height are given in paper millimetres, so a sheet
 * at 1:50 is a viewBox 50× larger than the paper, and printing it at 100 % gives an exact
 * scale. Sheet furniture (text, frames, tables) is sized in paper mm and multiplied by the
 * scale on its way into user units — see `DrawContext.p`.
 */
export type { Point, TitleBlockFields };

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The parts of the project a drawing sheet is generated from — a read-only slice of the store. */
export interface DrawingSource {
  zones: Zone[];
  manifolds: Manifold[];
  walls: Wall[];
  openings: Opening[];
  supplyTempC: number;
  returnTempC: number;
  pipeOuterDiameterMm: number;
  deflectors: VentDeflector[];
  distributionBoxes: VentDistributionBox[];
  ventZones: VentZone[];
  ductDiameterMm: number;
  electricalDevices: ElectricalDevice[];
  electricalCircuits: ElectricalCircuit[];
  /**
   * The uploaded floor plan. A raster image stands in for the walls on the plan sheets when
   * none have been drawn; it is ignored once there are walls.
   */
  background?: Background | null;
  /** Wall height, plinth, floor and ceiling insulation, north. */
  construction: ConstructionSettings;
  /** Windows in the roof, for the openings schedule. */
  skylights: Skylight[];
  /** Names and temperatures given to rooms: a room's temperature caps what its floor heating can give. */
  roomDefinitions?: RoomDefinition[];
  /** Design temperatures, for the heat-loss table. */
  designIndoorTempC: number;
  outdoorDesignTempC: number;
  /** What lies under and over the floor drawn, for the heat-loss table; left out, a single storey. */
  floorContext?: FloorContext;
}

export const EMPTY_TITLE_BLOCK: TitleBlockFields = {
  drawnBy: '',
  checkedBy: '',
  investor: '',
  project: '',
  jobNumber: '',
  drawingNumber: '',
  copyNumber: '',
};

export type SheetKind = 'heating' | 'ventilation' | 'electrical' | 'axonometric' | 'schedule';
export const SHEET_KINDS: readonly SheetKind[] = ['heating', 'ventilation', 'electrical', 'axonometric', 'schedule'];
/** How the axonometric sheet looks at the building: parallel (isometric) or through a camera. */
export type SolidView = 'isometric' | 'perspective';
export type PaperSize = DrawingSheetSettings['paper'];

/** Drawing scales offered, as the denominator of 1:N. */
export const STANDARD_SCALES = [20, 25, 50, 75, 100, 200] as const;

export interface SheetOptions {
  kind: SheetKind;
  paper: PaperSize;
  /** 1:N, or `'auto'` for the largest standard scale the content fits on the paper at. */
  scale: number | 'auto';
  /** Keep material and system colours; otherwise black on white, materials told apart by hatch. */
  color: boolean;
  /** Axonometric sheet only: the projection (isometric when omitted). */
  view?: SolidView;
  /** Axonometric sheet only: lower the walls nearest the viewer, in steps, to show the inside. */
  cutaway?: boolean;
  /** BCP 47 locale for number formatting (decimal comma for `cs`/`de`). */
  locale: string;
  /** Printed in the title block, already formatted — passed in so output is deterministic. */
  date: string;
  titleBlock: TitleBlockFields;
}

/** Translation function — `i18next`'s `t`, narrowed to what the export uses. */
export type Translate = (key: string, options?: Record<string, unknown>) => string;

export interface RenderedSheet {
  svg: string;
  /** The 1:N scale actually used. */
  scale: number;
  /** Whether the drawing and its tables fit the paper at that scale. */
  fits: boolean;
  paperWidthMm: number;
  paperHeightMm: number;
  /**
   * Layout problems found while building the sheet: text overlapping text, text leaving
   * the sheet, content too big for the paper at the chosen scale. Empty for a clean sheet.
   */
  issues: string[];
}
