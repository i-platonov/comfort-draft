import type { Material } from '../export/drawing/hatches';
import type { InsulationMaterial, Opening, Point, Wall } from '../types';

/**
 * Where a wall's insulation layers lie in the plan. Shared by the canvas, the exported
 * sheets and the quantities so all agree. Each layer is a strip along the wall's face, the
 * first against the masonry and the rest stacked outward. Where two insulated walls meet at
 * an outside corner the layers wrap it, concentrically: the wall that closes the corner runs
 * its layer on to the other wall's matching outer face, and the other wall's layer stops
 * against the closing wall's layer inside it.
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
  /**
   * The strip's four corners, in model mm: the start and end of its edge against the wall,
   * then the end and start of its outer edge. The ends are square except at a corner between
   * walls that aren't at right angles, where they follow the mitre.
   */
  polygon: Point[];
}

/** Centrelines must cross at least this far from parallel (the sine of the angle) to make a corner. */
const MIN_CORNER_SINE = 0.2;
/** How far the insulated face must point away from the other wall's body (cosine) for an outside corner. */
const OUTSIDE_CORNER_DOT = -0.2;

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

const cross = (p: Point, q: Point) => p.x * q.y - p.y * q.x;
const dot = (p: Point, q: Point) => p.x * q.x + p.y * q.y;
const sub = (p: Point, q: Point): Point => ({ x: p.x - q.x, y: p.y - q.y });

/** The direction of the wall's insulated face: its normal, turned to the side the insulation is on. */
function faceNormal(wall: Wall): Point {
  const { n } = axesOf(wall);
  const side = wall.insulation?.side ?? 1;
  return { x: n.x * side, y: n.y * side };
}

function layerCount(wall: Wall): number {
  return wall.insulation?.layers.length ?? 0;
}

/** The combined thickness of a wall's first `count` insulation layers (all of them if it has fewer). */
function stack(wall: Wall, count: number): number {
  return (wall.insulation?.layers ?? []).slice(0, Math.max(0, count)).reduce((sum, layer) => sum + layer.thicknessMm, 0);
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

interface Corner {
  other: Wall;
  /** This wall runs its layers on past the corner; the other stops against them. */
  closes: boolean;
}

/**
 * The insulated wall this wall's `end` meets in an outside corner, if any. Walls needn't
 * share an endpoint: it is enough that their centrelines cross close to both walls' ends
 * (within the two thicknesses), which also covers walls drawn a little short or long.
 */
function cornerAt(wall: Wall, end: 'a' | 'b', walls: readonly Wall[]): Corner | null {
  const { u, length } = axesOf(wall);
  const endS = end === 'a' ? 0 : length;
  const bodyDir = end === 'a' ? u : { x: -u.x, y: -u.y };
  const own = faceNormal(wall);
  let best: { corner: Corner; gap: number } | null = null;
  for (const other of walls) {
    if (other.id === wall.id || layerCount(other) === 0) continue;
    const o = axesOf(other);
    const denominator = cross(u, o.u);
    if (Math.abs(denominator) < MIN_CORNER_SINE) continue;
    const between = sub(other.a, wall.a);
    const s = cross(between, o.u) / denominator;
    const t = cross(between, u) / denominator;
    const reach = wall.thicknessMm + other.thicknessMm;
    const gapSelf = Math.abs(s - endS);
    const gapOther = Math.min(Math.abs(t), Math.abs(t - o.length));
    if (gapSelf > reach || gapOther > reach) continue;
    const otherBody = Math.abs(t) <= Math.abs(t - o.length) ? o.u : { x: -o.u.x, y: -o.u.y };
    if (dot(own, otherBody) > OUTSIDE_CORNER_DOT || dot(faceNormal(other), bodyDir) > OUTSIDE_CORNER_DOT) continue;
    if (!best || gapSelf + gapOther < best.gap) best = { corner: { other, closes: wall.id < other.id }, gap: gapSelf + gapOther };
  }
  return best?.corner ?? null;
}

/**
 * Where, along `wall`, the line `d` out from its axis (on its insulated side) meets the face
 * of `other` that lies `offset` out from `other`'s axis (on its insulated side).
 */
function meetOther(wall: Wall, d: number, other: Wall, offset: number): number {
  const { u } = axesOf(wall);
  const mine = faceNormal(wall);
  const theirs = faceNormal(other);
  return (offset - dot(sub(wall.a, other.a), theirs) - d * dot(mine, theirs)) / dot(u, theirs);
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
    const { u, length } = axesOf(wall);
    const normal = faceNormal(wall);
    const spans = openingSpans(wall, openings);
    const half = wall.thicknessMm / 2;
    const cornerA = cornerAt(wall, 'a', walls);
    const cornerB = cornerAt(wall, 'b', walls);

    /** The strip's end along the wall at `end`, for a given edge `d` out from the axis, in layer `index`. */
    const endAt = (end: 'a' | 'b', corner: Corner | null, index: number, d: number): number => {
      if (!corner) return end === 'a' ? -half : length + half;
      const { other } = corner;
      const count = layerCount(other);
      // The closing wall's layer runs out to the matching outer face of the other; the other's layer stops at the inner one.
      const offset = other.thicknessMm / 2 + stack(other, corner.closes ? Math.min(index + 1, count) : Math.min(index, count));
      return meetOther(wall, d, other, offset);
    };

    let near = half;
    insulation.layers.forEach((layer, index) => {
      const far = near + layer.thicknessMm;
      const startNear = endAt('a', cornerA, index, near);
      const startFar = endAt('a', cornerA, index, far);
      const endNear = endAt('b', cornerB, index, near);
      const endFar = endAt('b', cornerB, index, far);
      const rangeStart = Math.min(startNear, startFar);
      const rangeEnd = Math.max(endNear, endFar);
      const point = (s: number, d: number): Point => ({ x: wall.a.x + u.x * s + normal.x * d, y: wall.a.y + u.y * s + normal.y * d });
      for (const [s0, s1] of runsAround(rangeStart, rangeEnd, spans)) {
        // Only the run that starts (ends) the layer follows the mitre; cuts at openings are square.
        const fromEdge = s0 === rangeStart ? [startNear, startFar] : [s0, s0];
        const toEdge = s1 === rangeEnd ? [endNear, endFar] : [s1, s1];
        strips.push({
          wallId: wall.id,
          layerId: layer.id,
          material: layer.material,
          thicknessMm: layer.thicknessMm,
          polygon: [point(fromEdge[0], near), point(toEdge[0], near), point(toEdge[1], far), point(fromEdge[1], far)],
        });
      }
      near = far;
    });
  }
  return strips;
}
