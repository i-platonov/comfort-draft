import type { InsulationMaterial, Opening, Wall } from '../types';
import { INSULATION_MATERIALS } from '../types';
import { insulationStrips, openingSpans } from './wallInsulation';

/**
 * What the walls and their insulation come to, for ordering. The model stores walls in plan
 * only, so the height is an input (the tallest room's ceiling height, see `wallHeightMm`), and
 * doors and windows are given the standard heights the 3D view uses.
 */

export const DEFAULT_WALL_HEIGHT_MM = 2600;

/** Standard opening heights: the model records only an opening's width. */
export const OPENING_HEIGHTS_MM = { door: 2100, windowSill: 900, windowHead: 2100 } as const;

/** Wall height for a design: the tallest room's ceiling, but never under the default. */
export function wallHeightMm(rooms: ReadonlyArray<{ ceilingHeightMm: number }>): number {
  return Math.max(DEFAULT_WALL_HEIGHT_MM, ...rooms.map((room) => room.ceilingHeightMm));
}

/** How tall an opening is, mm, within a wall of the given height. */
function openingHeightMm(kind: Opening['kind'], wallHeight: number): number {
  const height = kind === 'door' ? OPENING_HEIGHTS_MM.door : OPENING_HEIGHTS_MM.windowHead - OPENING_HEIGHTS_MM.windowSill;
  return Math.min(height, wallHeight);
}

export interface InsulationQuantity {
  material: InsulationMaterial;
  thicknessMm: number;
  /** Face area covered, m². */
  areaM2: number;
  /** Board volume, m³ — the area times the thickness. */
  volumeM3: number;
}

export interface WallQuantities {
  /** Wall face area along the centrelines, openings taken out, m². */
  wallAreaM2: number;
  /** What doors and windows take out of that, m². */
  openingAreaM2: number;
  /** One entry per material and thickness, in the order EPS, grey EPS, stone wool, glass wool, thinnest first. */
  insulation: InsulationQuantity[];
}

/** Shoelace area of a simple polygon, mm². */
function polygonAreaMm2(points: ReadonlyArray<{ x: number; y: number }>): number {
  let sum = 0;
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    sum += p.x * q.y - q.x * p.y;
  });
  return Math.abs(sum) / 2;
}

const M2_PER_MM2 = 1e-6;
const M3_PER_MM3 = 1e-9;

export function wallQuantities(walls: readonly Wall[], openings: readonly Opening[], heightMm: number): WallQuantities {
  const byId = new Map(walls.map((wall) => [wall.id, wall]));
  let wallAreaMm2 = 0;
  let openingAreaMm2 = 0;
  for (const wall of walls) {
    wallAreaMm2 += Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) * heightMm;
    for (const span of openingSpans(wall, openings)) {
      openingAreaMm2 += (span.to - span.from) * openingHeightMm(span.opening.kind, heightMm);
    }
  }

  const groups = new Map<string, InsulationQuantity>();
  // Each layer whole, then the openings taken out of the stretch of wall it covers.
  for (const strip of insulationStrips(walls)) {
    const wall = byId.get(strip.wallId);
    if (!wall) continue;
    const wallLength = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) || 1;
    const u = { x: (wall.b.x - wall.a.x) / wallLength, y: (wall.b.y - wall.a.y) / wallLength };
    const along = strip.polygon.map((p) => (p.x - wall.a.x) * u.x + (p.y - wall.a.y) * u.y);
    const start = Math.min(...along);
    const end = Math.max(...along);
    // The strip's plan area over its thickness is its mean length along the wall; mitred ends make that differ from a plain rectangle.
    let areaMm2 = (polygonAreaMm2(strip.polygon) / strip.thicknessMm) * heightMm;
    for (const span of openingSpans(wall, openings)) {
      const overlap = Math.min(end, span.to) - Math.max(start, span.from);
      if (overlap > 0) areaMm2 -= overlap * openingHeightMm(span.opening.kind, heightMm);
    }
    const key = `${strip.material}|${strip.thicknessMm}`;
    const entry = groups.get(key) ?? { material: strip.material, thicknessMm: strip.thicknessMm, areaM2: 0, volumeM3: 0 };
    entry.areaM2 += areaMm2 * M2_PER_MM2;
    entry.volumeM3 += areaMm2 * strip.thicknessMm * M3_PER_MM3;
    groups.set(key, entry);
  }

  const order = (material: InsulationMaterial) => INSULATION_MATERIALS.indexOf(material);
  return {
    wallAreaM2: (wallAreaMm2 - openingAreaMm2) * M2_PER_MM2,
    openingAreaM2: openingAreaMm2 * M2_PER_MM2,
    insulation: [...groups.values()].sort((a, b) => order(a.material) - order(b.material) || a.thicknessMm - b.thicknessMm),
  };
}
