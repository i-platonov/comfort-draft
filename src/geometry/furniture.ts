import { FURNITURE_KINDS } from '../types';
import type { FurnitureItem, FurnitureKind, Point } from '../types';

/** Typical real-world footprints, mm: width along the front, depth front to back. */
export const DEFAULT_FURNITURE_SIZE_MM: Record<FurnitureKind, { widthMm: number; depthMm: number }> = {
  sofa: { widthMm: 2200, depthMm: 950 },
  /** Folded; it opens forwards to `SOFA_BED_OPEN_DEPTH_MM`. */
  sofaBed: { widthMm: 2000, depthMm: 950 },
  cornerSofa: { widthMm: 2800, depthMm: 1700 },
  armchair: { widthMm: 850, depthMm: 850 },
  tv: { widthMm: 1450, depthMm: 400 },
  /** A low TV cabinet (lowboard). */
  tvStand: { widthMm: 1800, depthMm: 400 },
  coffeeTable: { widthMm: 1100, depthMm: 600 },
  diningTable: { widthMm: 1600, depthMm: 900 },
  chair: { widthMm: 450, depthMm: 500 },
  bed: { widthMm: 1600, depthMm: 2100 },
  singleBed: { widthMm: 900, depthMm: 2000 },
  nightstand: { widthMm: 450, depthMm: 400 },
  wardrobe: { widthMm: 2000, depthMm: 600 },
  desk: { widthMm: 1400, depthMm: 700 },
  kitchenCounter: { widthMm: 2400, depthMm: 600 },
  kitchenSink: { widthMm: 800, depthMm: 600 },
  oven: { widthMm: 600, depthMm: 600 },
  fridge: { widthMm: 600, depthMm: 650 },
  dishwasher: { widthMm: 600, depthMm: 600 },
  washingMachine: { widthMm: 600, depthMm: 600 },
  bathtub: { widthMm: 1700, depthMm: 750 },
  shower: { widthMm: 900, depthMm: 900 },
  toilet: { widthMm: 360, depthMm: 540 },
  /** Wall-hung, back against the wall. */
  urinal: { widthMm: 360, depthMm: 330 },
  washbasin: { widthMm: 600, depthMm: 450 },
  installationWall: { widthMm: 1200, depthMm: 200 },
  /** A floor-standing hydrobox with a built-in hot-water tank. */
  heatPumpIndoor: { widthMm: 600, depthMm: 680 },
  /** An air-to-water outdoor unit, fan side to the front. */
  heatPumpOutdoor: { widthMm: 1100, depthMm: 450 },
  /** A heat-recovery ventilation unit (rekuperace), duct connections at the back. */
  mvhrUnit: { widthMm: 750, depthMm: 600 },
  /** A built-in system chimney block (casing, insulation, round flue liner). */
  chimney: { widthMm: 450, depthMm: 450 },
  /** A photovoltaic home battery (floor-standing stack), back against the wall. */
  pvBattery: { widthMm: 650, depthMm: 250 },
  /** A wall-mounted PV inverter. */
  inverter: { widthMm: 450, depthMm: 200 },
  /** The house's main electrical distribution board, wall-mounted. */
  distributionBoard: { widthMm: 600, depthMm: 150 },
  rug: { widthMm: 2000, depthMm: 1400 },
};

/** How deep a sofa bed is when opened out, measured from its back, mm. */
export const SOFA_BED_OPEN_DEPTH_MM = 2100;

/**
 * How far in front of a piece it reaches when opened out (a sofa bed unfolded), mm; 0 for
 * a piece that doesn't open. Drawn as a dashed outline so the space it needs is visible.
 */
export function unfoldedExtraDepthMm(item: Pick<FurnitureItem, 'kind' | 'depthMm'>): number {
  return item.kind === 'sofaBed' ? Math.max(0, SOFA_BED_OPEN_DEPTH_MM - item.depthMm) : 0;
}

/** The id a piece's group carries on the canvas stage, so its resize handles can find it. */
export const furnitureNodeId = (id: string) => `furniture-${id}`;

/** Smallest a piece can be resized to on either side, mm. */
export const MIN_FURNITURE_SIZE_MM = 100;
/** Largest, so a typo can't turn a chair into a 50 m slab. */
export const MAX_FURNITURE_SIZE_MM = 20000;

export function isFurnitureKind(value: unknown): value is FurnitureKind {
  return typeof value === 'string' && (FURNITURE_KINDS as readonly string[]).includes(value);
}

export function clampFurnitureSize(mm: number): number {
  return Math.min(MAX_FURNITURE_SIZE_MM, Math.max(MIN_FURNITURE_SIZE_MM, Math.round(mm)));
}

export function normalizeRotationDeg(degrees: number): number {
  const wrapped = degrees % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

/** Restores furniture from a saved project, dropping anything malformed rather than failing the load. */
export function hydrateFurniture(raw: unknown): FurnitureItem[] {
  if (!Array.isArray(raw)) return [];
  const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  return raw.flatMap((entry): FurnitureItem[] => {
    if (!entry || typeof entry !== 'object') return [];
    const value = entry as Partial<Record<keyof FurnitureItem, unknown>>;
    const position = value.position as { x?: unknown; y?: unknown } | undefined;
    if (
      typeof value.id !== 'string' ||
      !isFurnitureKind(value.kind) ||
      !position ||
      !finite(position.x) ||
      !finite(position.y) ||
      !finite(value.widthMm) ||
      !finite(value.depthMm) ||
      value.widthMm <= 0 ||
      value.depthMm <= 0
    ) {
      return [];
    }
    return [
      {
        id: value.id,
        kind: value.kind,
        name: typeof value.name === 'string' ? value.name : '',
        position: { x: position.x, y: position.y },
        widthMm: value.widthMm,
        depthMm: value.depthMm,
        rotationDeg: finite(value.rotationDeg) ? normalizeRotationDeg(value.rotationDeg) : 0,
        ...(value.mirrored === true ? { mirrored: true } : {}),
      },
    ];
  });
}

/** A label's footprint on the plan: centred on its piece, `widthMm` along the piece's own x axis. */
export interface FurnitureLabelBox {
  id: string;
  center: Point;
  widthMm: number;
  heightMm: number;
  rotationDeg: number;
}

/** Axis-aligned bounds of a label box once turned with its piece. */
function labelBounds(box: FurnitureLabelBox) {
  const angle = (box.rotationDeg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  const halfX = (box.widthMm * cos + box.heightMm * sin) / 2;
  const halfY = (box.widthMm * sin + box.heightMm * cos) / 2;
  return { minX: box.center.x - halfX, maxX: box.center.x + halfX, minY: box.center.y - halfY, maxY: box.center.y + halfY };
}

/**
 * Which labels to leave out so none overlap: where two collide, the piece drawn underneath
 * (earlier in the list) gives way to the one on top — a sink set into a counter, a TV on its
 * stand — whose label is the more specific of the two.
 */
export function hiddenFurnitureLabelIds(boxes: FurnitureLabelBox[]): Set<string> {
  const hidden = new Set<string>();
  const bounds = boxes.map(labelBounds);
  for (let lower = 0; lower < boxes.length; lower++) {
    for (let upper = lower + 1; upper < boxes.length; upper++) {
      if (hidden.has(boxes[upper].id)) continue;
      const a = bounds[lower];
      const b = bounds[upper];
      if (a.minX < b.maxX && b.minX < a.maxX && a.minY < b.maxY && b.minY < a.maxY) {
        hidden.add(boxes[lower].id);
        break;
      }
    }
  }
  return hidden;
}
