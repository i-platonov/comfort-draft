import type { Material } from '../export/drawing/hatches';
import type { InsulationMaterial, Opening, Point, Wall } from '../types';

/**
 * Where a wall's insulation layers lie in the plan. Shared by the canvas and the exported
 * sheets so both draw the same strips. Each layer is a strip along the wall's face, the
 * first against the masonry and the rest stacked outward; at a corner where both walls are
 * insulated, one wall's strips run on to meet the other's, layer by layer, so the layers wrap
 * the corner instead of leaving a notch.
 */

/** How each insulation board is hatched on a drawing. Glass wool takes the existing "mineral wool" loops. */
export const INSULATION_HATCH: Record<InsulationMaterial, Material> = {
  eps: 'eps',
  greyEps: 'greyEps',
  stoneWool: 'stoneWool',
  glassWool: 'mineralWool',
};

export interface InsulationStrip {
  wallId: string;
  layerId: string;
  material: InsulationMaterial;
  thicknessMm: number;
  /** The strip's four corners, in model mm. */
  polygon: Point[];
}

/** Two wall ends this close count as one corner. */
const CORNER_TOLERANCE_MM = 5;
/** How squarely the other wall's insulated face must face along this wall for the corner to be an outside corner. */
const OUTSIDE_CORNER_DOT = 0.7;

interface Axes {
  u: Point;
  n: Point;
  length: number;
}

function axesOf(wall: Wall): Axes {
  const dx = wall.b.x - wall.a.x;
  const dy = wall.b.y - wall.a.y;
  const length = Math.hypot(dx, dy) || 1;
  const u = { x: dx / length, y: dy / length };
  return { u, n: { x: -u.y, y: u.x }, length };
}

function totalThickness(wall: Wall, upToLayer = Infinity): number {
  return (wall.insulation?.layers ?? []).slice(0, upToLayer + 1).reduce((sum, layer) => sum + layer.thicknessMm, 0);
}

/**
 * The face that looks outward from the middle of the building — where insulation normally
 * goes — as the sign of the wall's normal.
 */
export function outwardSide(wall: Wall, walls: readonly Wall[]): 1 | -1 {
  if (walls.length === 0) return 1;
  const centre = walls.reduce(
    (sum, other) => ({ x: sum.x + (other.a.x + other.b.x) / 2 / walls.length, y: sum.y + (other.a.y + other.b.y) / 2 / walls.length }),
    { x: 0, y: 0 },
  );
  const { n } = axesOf(wall);
  const away = ((wall.a.x + wall.b.x) / 2 - centre.x) * n.x + ((wall.a.y + wall.b.y) / 2 - centre.y) * n.y;
  return away >= 0 ? 1 : -1;
}

/** How far the strip of layer `index` runs past the wall's end at `end`: to the other wall's matching face at an outside corner. */
function endReach(wall: Wall, end: 'a' | 'b', index: number, walls: readonly Wall[]): number {
  const own = wall.thicknessMm / 2;
  const { u } = axesOf(wall);
  const point = wall[end];
  const away = end === 'b' ? u : { x: -u.x, y: -u.y };
  for (const other of walls) {
    if (other.id === wall.id || !other.insulation || other.insulation.layers.length === 0) continue;
    const touches = [other.a, other.b].some((p) => Math.hypot(p.x - point.x, p.y - point.y) <= CORNER_TOLERANCE_MM);
    if (!touches) continue;
    const m = axesOf(other).n;
    const facing = (m.x * other.insulation.side) * away.x + (m.y * other.insulation.side) * away.y;
    // Only one of the two walls closes the corner; the lower id does.
    if (facing > OUTSIDE_CORNER_DOT && wall.id < other.id) {
      return Math.max(own, other.thicknessMm / 2 + totalThickness(other, index));
    }
  }
  return own;
}

export interface OpeningSpan {
  opening: Opening;
  /** Distances along the wall from its `a` end, mm. */
  from: number;
  to: number;
}

/**
 * Where a wall's openings lie along it, nearest the `a` end first. An opening that overlaps
 * an earlier one is dropped, so the spans never overlap.
 */
export function openingSpans(wall: Wall, openings: readonly Opening[]): OpeningSpan[] {
  const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
  const spans = openings
    .filter((opening) => opening.wallId === wall.id)
    .map((opening) => ({ opening, from: opening.positionFraction * length - opening.widthMm / 2, to: opening.positionFraction * length + opening.widthMm / 2 }))
    .sort((a, b) => a.from - b.from);
  const kept: OpeningSpan[] = [];
  for (const span of spans) if (kept.length === 0 || span.from >= kept[kept.length - 1].to) kept.push(span);
  return kept;
}

/** The parts of `[from, to]` along a wall that no span covers, each at least a millimetre long. */
export function runsAround(from: number, to: number, spans: readonly OpeningSpan[]): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  let cursor = from;
  for (const span of spans) {
    if (span.to <= cursor) continue;
    if (span.from >= to) break;
    if (span.from - cursor >= 1) runs.push([cursor, span.from]);
    cursor = Math.max(cursor, span.to);
  }
  if (to - cursor >= 1) runs.push([cursor, to]);
  return runs;
}

/**
 * The insulation strips of every wall. Doors and windows cut through them, so a layer is
 * several strips where openings interrupt it; pass no openings for each layer whole.
 */
export function insulationStrips(walls: readonly Wall[], openings: readonly Opening[] = []): InsulationStrip[] {
  const strips: InsulationStrip[] = [];
  for (const wall of walls) {
    const insulation = wall.insulation;
    if (!insulation || insulation.layers.length === 0) continue;
    const { u, n, length } = axesOf(wall);
    const spans = openingSpans(wall, openings);
    let near = wall.thicknessMm / 2;
    insulation.layers.forEach((layer, index) => {
      const far = near + layer.thicknessMm;
      const from = -endReach(wall, 'a', index, walls);
      const to = length + endReach(wall, 'b', index, walls);
      const at = (s: number, d: number): Point => ({
        x: wall.a.x + u.x * s + n.x * insulation.side * d,
        y: wall.a.y + u.y * s + n.y * insulation.side * d,
      });
      for (const [s0, s1] of runsAround(from, to, spans)) {
        strips.push({
          wallId: wall.id,
          layerId: layer.id,
          material: layer.material,
          thicknessMm: layer.thicknessMm,
          polygon: [at(s0, near), at(s1, near), at(s1, far), at(s0, far)],
        });
      }
      near = far;
    });
  }
  return strips;
}
