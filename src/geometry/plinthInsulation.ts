import type { ConstructionSettings, Opening, Wall } from '../types';
import { exteriorWallIds } from './exteriorWalls';
import { openingExtentMm } from './openingDimensions';
import { openingSpans } from './wallInsulation';

/**
 * Insulation on the plinth: on the outside walls, up to the plinth height, in place of the
 * wall insulation there. These helpers say which walls it is on and how much face it covers.
 */

/** The walls whose plinth is insulated: the outside walls, when a plinth with insulation is set; otherwise none. */
export function plinthInsulatedWalls(walls: readonly Wall[], construction: ConstructionSettings): Wall[] {
  if (!construction.plinthInsulation || construction.soklHeightMm <= 0) return [];
  const outside = exteriorWallIds(walls);
  return walls.filter((wall) => outside.has(wall.id));
}

/**
 * The area of the plinth zone (the foot of the wall, `soklMm` tall) over the stretch
 * `[start, end]` of `wall`, mm², with the doors and windows that reach into it taken out.
 * `alongMm` is the stretch's length: given separately as a mitred strip's mean length differs from `end - start`.
 */
export function plinthZoneAreaMm2(
  wall: Wall,
  openings: readonly Opening[],
  soklMm: number,
  wallHeightMm: number,
  stretch: { start: number; end: number; alongMm: number },
): number {
  return bandAreaMm2(wall, openings, 0, soklMm, wallHeightMm, stretch);
}

/**
 * The area of a horizontal band of a wall, from `bottomMm` to `topMm` above the floor, over the stretch
 * `[start, end]`, mm², with the parts of doors and windows that reach into it taken out.
 */
export function bandAreaMm2(
  wall: Wall,
  openings: readonly Opening[],
  bottomMm: number,
  topMm: number,
  wallHeightMm: number,
  stretch: { start: number; end: number; alongMm: number },
): number {
  const low = Math.min(Math.max(bottomMm, 0), wallHeightMm);
  const high = Math.min(Math.max(topMm, low), wallHeightMm);
  let area = stretch.alongMm * (high - low);
  for (const span of openingSpans(wall, openings)) {
    const overlap = Math.min(stretch.end, span.to) - Math.max(stretch.start, span.from);
    if (overlap <= 0) continue;
    const [bottom, top] = openingExtentMm(span.opening, wallHeightMm);
    area -= overlap * Math.max(0, Math.min(top, high) - Math.max(bottom, low));
  }
  return area;
}

/** The ring beam's band of a wall's stretch, mm²: from its underside to the top of the wall, openings reaching into it out. */
export function ringBeamZoneAreaMm2(
  wall: Wall,
  openings: readonly Opening[],
  construction: Pick<ConstructionSettings, 'ringBeam' | 'wallHeightMm'>,
  stretch: { start: number; end: number; alongMm: number },
): number {
  if (!construction.ringBeam) return 0;
  const height = construction.wallHeightMm;
  return bandAreaMm2(wall, openings, height - construction.ringBeam.heightMm, height, height, stretch);
}

/** The face of a wall's plinth, mm²: its length and square ends, openings out. */
export function wallPlinthAreaMm2(wall: Wall, openings: readonly Opening[], soklMm: number, wallHeightMm: number): number {
  const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
  const half = wall.thicknessMm / 2;
  return plinthZoneAreaMm2(wall, openings, soklMm, wallHeightMm, { start: -half, end: length + half, alongMm: length + wall.thicknessMm });
}
