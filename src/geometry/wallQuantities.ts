import type { InsulationMaterial, Opening, Wall } from '../types';
import { INSULATION_MATERIALS } from '../types';
import { exteriorWallIds } from './exteriorWalls';
import { openingExtentMm } from './openingDimensions';
import { plinthZoneAreaMm2 } from './plinthInsulation';
import { insulationStrips, openingSpans } from './wallInsulation';

/**
 * What the walls and their insulation come to, for ordering. The model stores walls in plan
 * only, so the wall height (and the plinth height) are inputs, and each opening's own height
 * (or the standard one for its kind) is taken out.
 */

/** How tall an opening is, mm, within a wall of the given height. */
function openingHeightWithin(opening: Opening, wallHeight: number): number {
  const [bottom, top] = openingExtentMm(opening, wallHeight);
  return top - bottom;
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
  /** Face area of the outside walls along their centrelines, their openings taken out, m². */
  wallAreaM2: number;
  /** The part of that below the top of the plinth, m²; the rest is the wall above it. */
  plinthAreaM2: number;
  /** What the doors and windows in the outside walls take out of that, m². */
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

export function wallQuantities(
  walls: readonly Wall[],
  openings: readonly Opening[],
  heightMm: number,
  soklHeightMm = 0,
  /** Walls whose plinth carries its own insulation: the wall insulation stops at the plinth top there. */
  plinthInsulatedIds: ReadonlySet<string> = new Set(),
): WallQuantities {
  const plinthMm = Math.min(Math.max(soklHeightMm, 0), heightMm);
  const byId = new Map(walls.map((wall) => [wall.id, wall]));
  let wallAreaMm2 = 0;
  let openingAreaMm2 = 0;
  let plinthAreaMm2 = 0;
  // The face area counts the outside walls only: partitions are no part of the building's envelope.
  const outside = exteriorWallIds(walls);
  for (const wall of walls.filter((candidate) => outside.has(candidate.id))) {
    const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    wallAreaMm2 += length * heightMm;
    plinthAreaMm2 += length * plinthMm;
    for (const span of openingSpans(wall, openings)) {
      openingAreaMm2 += (span.to - span.from) * openingHeightWithin(span.opening, heightMm);
      // The part of the opening below the top of the plinth takes its share out of the plinth.
      const [bottom, top] = openingExtentMm(span.opening, heightMm);
      plinthAreaMm2 -= (span.to - span.from) * Math.max(0, Math.min(top, plinthMm) - bottom);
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
      if (overlap > 0) areaMm2 -= overlap * openingHeightWithin(span.opening, heightMm);
    }
    if (plinthInsulatedIds.has(wall.id)) {
      // The plinth's own insulation takes the foot of this strip's face, so the wall insulation doesn't count it.
      areaMm2 -= plinthZoneAreaMm2(wall, openings, plinthMm, heightMm, { start, end, alongMm: polygonAreaMm2(strip.polygon) / strip.thicknessMm });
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
    plinthAreaM2: plinthAreaMm2 * M2_PER_MM2,
    openingAreaM2: openingAreaMm2 * M2_PER_MM2,
    insulation: [...groups.values()].sort((a, b) => order(a.material) - order(b.material) || a.thicknessMm - b.thicknessMm),
  };
}
