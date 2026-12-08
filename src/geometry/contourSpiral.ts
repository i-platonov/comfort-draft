import { Point, PipePath, Polygon } from '../types';
import { centroid, signedArea } from './offset';

/**
 * Counter-flow ("double") spiral for zones with genuine diagonal walls, where the
 * rectilinear generator in `spiral.ts` cannot be used.
 *
 * The pipe follows contour-parallel rings: ring k sits `padding + spacing/2 + k·spacing`
 * inside the wall. Supply runs inward on the even rings, return runs outward on the odd
 * rings, so neighbouring pipes stay one spacing apart and supply/return alternate.
 *
 * Every ring is cut open at a seam that faces the manifold. Around the seam each ring
 * leaves out a window of length W; the connectors between rings are short diagonals
 * through those windows:
 *
 *   supply  ring k   (seam)  →  ring k+2 (seam + W)
 *   return  ring m   (seam + W) →  ring m-2 (seam)
 *
 * Measured along the ring, both kinds of connector advance W/2 per ring pitch, so where
 * they share an annulus they run parallel, W/2 apart, and never cross. At the centre a
 * single hop links the innermost supply ring to the innermost return ring. Both ends
 * leave from the manifold-facing wall, one spacing apart.
 */
export function generateContourSerpentine(
  polygon: Polygon,
  spacingMm: number,
  hint: Point,
  paddingMm: number,
  mirror: boolean,
): PipePath {
  const outer = cleanPolygon(polygon.points);
  if (!outer || signedArea(outer) <= 0) return [];

  const window = 2 * spacingMm;

  const wall = paddingMm > 0 ? offsetRing(outer, paddingMm, signedArea(outer)) : outer;
  if (!wall) return [];

  const rings: Point[][] = [];
  let previousArea = signedArea(outer);
  for (let k = 0; k < 10_000; k++) {
    const ring = offsetRing(outer, paddingMm + spacingMm / 2 + k * spacingMm, previousArea);
    // A ring must leave room for its seam window plus a real run of pipe.
    if (!ring || perimeter(ring) < window + 2 * spacingMm) break;
    rings.push(ring);
    previousArea = signedArea(ring);
  }

  // Supply and return each need at least one ring.
  if (rings.length < 2) return [];

  // Traversal runs in list order; mirroring just flips which way round the rings go.
  const ordered = mirror ? rings.map((ring) => [...ring].reverse()) : rings;
  const orderedWall = mirror ? [...wall].reverse() : wall;

  // Irregular zones can still trip up the seam layout deep inside; give up rings from the
  // middle outward until the pipe is clean, rather than draw one that crosses itself.
  for (let count = ordered.length; count >= 2; count--) {
    const path = buildPath(ordered.slice(0, count), orderedWall, hint, window);
    if (path.length > 0 && isAcceptablePath(path, spacingMm)) return path;
  }
  return [];
}

function buildPath(ordered: Point[][], orderedWall: Point[], hint: Point, window: number): Point[] {
  const center = centroid(ordered[ordered.length - 1]);
  const seamTarget = closestEdgeMidpoint(orderedWall, hint);
  const direction = normalize({ x: seamTarget.x - center.x, y: seamTarget.y - center.y });
  if (!direction) return [];

  const measured: SeamedRing[] = [];
  for (const ring of ordered) {
    const m = measure(ring);
    const seam = raySeamParam(m, center, direction);
    if (seam === null) return [];
    measured.push({ ...m, seam });
  }

  const last = measured.length - 1;
  const lastSupply = last % 2 === 0 ? last : last - 1;
  const firstReturn = last % 2 === 1 ? last : last - 1;

  const path: Point[] = [];
  const push = (point: Point) => {
    const previous = path[path.length - 1];
    if (!previous || Math.hypot(previous.x - point.x, previous.y - point.y) > 1e-6) {
      path.push(point);
    }
  };

  // Supply: in from the wall, round each even ring, diagonal to the next one.
  push(closestPointOnRing(orderedWall, pointAt(measured[0], measured[0].seam)));
  for (let k = 0; k <= lastSupply; k += 2) {
    for (const point of arc(measured[k], measured[k].seam, measured[k].length - window)) push(point);
  }

  // Return: the hop at the centre lands on the start of the innermost return ring, then
  // each odd ring is run the other way round and left by its own diagonal.
  for (let m = firstReturn; m >= 1; m -= 2) {
    const forward = arc(measured[m], measured[m].seam, measured[m].length - window);
    for (const point of forward.reverse()) push(point);
  }

  // Out through the supply's window on ring 0 to the wall, one spacing from the inlet.
  const exitOnRing0 = pointAt(measured[0], measured[0].seam - window / 2);
  push(exitOnRing0);
  push(closestPointOnRing(orderedWall, exitOnRing0));

  return path;
}

interface MeasuredRing {
  points: Point[];
  /** cumulative[i] = arc length from points[0] to points[i]. */
  cumulative: number[];
  length: number;
}

interface SeamedRing extends MeasuredRing {
  seam: number;
}

function cleanPolygon(points: Point[]): Point[] | null {
  const result: Point[] = [];
  for (const point of points) {
    const previous = result[result.length - 1];
    if (!previous || Math.hypot(previous.x - point.x, previous.y - point.y) > 1e-6) {
      result.push({ x: point.x, y: point.y });
    }
  }
  if (
    result.length > 1 &&
    Math.hypot(result[0].x - result[result.length - 1].x, result[0].y - result[result.length - 1].y) <= 1e-6
  ) {
    result.pop();
  }
  if (result.length < 3) return null;
  return signedArea(result) < 0 ? result.reverse() : result;
}

/**
 * Offset straight from the original outline (not ring-from-ring, so errors don't pile up).
 * Edges that shrink to nothing are dropped and the neighbours meet directly — the same
 * events a straight skeleton would produce. Rings that are no longer simple, or that come
 * closer to some other wall than the offset distance, are rejected: the zone has split or
 * folded there and contour rings can't go any deeper.
 */
function offsetRing(outer: Point[], distance: number, previousArea: number): Point[] | null {
  let edges = outer.map((point, i) => ({ from: point, to: outer[(i + 1) % outer.length] }));

  for (let attempt = 0; attempt < outer.length && edges.length >= 3; attempt++) {
    const lines = edges.map(({ from, to }) => {
      const length = Math.hypot(to.x - from.x, to.y - from.y);
      const d = { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
      // Left normal points inward for a counter-clockwise (positive-area) outline.
      return { point: { x: from.x - d.y * distance, y: from.y + d.x * distance }, d };
    });

    const vertices: Point[] = [];
    for (let i = 0; i < lines.length; i++) {
      const a = lines[(i - 1 + lines.length) % lines.length];
      const b = lines[i];
      vertices.push(intersectLines(a.point, a.d, b.point, b.d) ?? b.point);
    }

    const collapsed = edges
      .map((_, i) => i)
      .filter((i) => {
        const from = vertices[i];
        const to = vertices[(i + 1) % vertices.length];
        return (to.x - from.x) * lines[i].d.x + (to.y - from.y) * lines[i].d.y <= 1e-9;
      });
    if (collapsed.length === 0) {
      const area = signedArea(vertices);
      if (area <= 1 || area >= previousArea) return null;
      if (!isSimple(vertices)) return null;
      const tolerance = distance * 0.02 + 1e-6;
      for (const vertex of vertices) {
        if (distanceToOutline(outer, vertex) < distance - tolerance) return null;
      }
      return vertices;
    }
    edges = edges.filter((_, i) => !collapsed.includes(i));
  }
  return null;
}

function intersectLines(p: Point, r: Point, q: Point, s: Point): Point | null {
  const denominator = r.x * s.y - r.y * s.x;
  if (Math.abs(denominator) < 1e-12) return null;
  const t = ((q.x - p.x) * s.y - (q.y - p.y) * s.x) / denominator;
  return { x: p.x + r.x * t, y: p.y + r.y * t };
}

function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const orient = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0;
}

function isSimple(points: Point[]): boolean {
  const n = points.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsCross(points[i], points[(i + 1) % n], points[j], points[(j + 1) % n])) return false;
    }
  }
  return true;
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

function distanceToOutline(points: Point[], p: Point): number {
  let best = Infinity;
  for (let i = 0; i < points.length; i++) {
    best = Math.min(best, distanceToSegment(p, points[i], points[(i + 1) % points.length]));
  }
  return best;
}

/**
 * True when the pipe never crosses itself and runs that are far apart along the pipe keep
 * at least half a spacing between them (the seam diagonals sit at ~0.7 spacing by design).
 */
function isAcceptablePath(path: Point[], spacingMm: number): boolean {
  const along = [0];
  for (let i = 1; i < path.length; i++) {
    along.push(along[i - 1] + Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y));
  }
  const neighbourhood = 3 * spacingMm;
  for (let i = 0; i + 1 < path.length; i++) {
    for (let j = i + 2; j + 1 < path.length; j++) {
      if (segmentsCross(path[i], path[i + 1], path[j], path[j + 1])) return false;
    }
  }
  for (let i = 0; i < path.length; i++) {
    for (let j = 0; j + 1 < path.length; j++) {
      if (Math.abs(along[j] - along[i]) < neighbourhood || Math.abs(along[j + 1] - along[i]) < neighbourhood) {
        continue;
      }
      if (distanceToSegment(path[i], path[j], path[j + 1]) < spacingMm / 2) return false;
    }
  }
  return true;
}

function perimeter(points: Point[]): number {
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

function normalize(v: Point): Point | null {
  const length = Math.hypot(v.x, v.y);
  return length < 1e-9 ? null : { x: v.x / length, y: v.y / length };
}

function measure(points: Point[]): MeasuredRing {
  const cumulative = [0];
  for (let i = 1; i <= points.length; i++) {
    const a = points[i - 1];
    const b = points[i % points.length];
    cumulative.push(cumulative[i - 1] + Math.hypot(b.x - a.x, b.y - a.y));
  }
  return { points, cumulative, length: cumulative[points.length] };
}

function wrap(s: number, length: number): number {
  const r = s % length;
  return r < 0 ? r + length : r;
}

function segmentIndexAt(ring: MeasuredRing, s: number): number {
  let lo = 0;
  let hi = ring.points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ring.cumulative[mid] <= s) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function pointAt(ring: MeasuredRing, s: number): Point {
  const t = wrap(s, ring.length);
  const i = segmentIndexAt(ring, t);
  const a = ring.points[i];
  const b = ring.points[(i + 1) % ring.points.length];
  const segment = ring.cumulative[i + 1] - ring.cumulative[i];
  const f = segment < 1e-12 ? 0 : (t - ring.cumulative[i]) / segment;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
}

/** Points along the ring from arc position `from`, forward by `length` (both ends included). */
function arc(ring: MeasuredRing, from: number, length: number): Point[] {
  const start = wrap(from, ring.length);
  const result: Point[] = [pointAt(ring, start)];
  const end = start + length;
  // Walk vertex boundaries, possibly wrapping once past the ring's first vertex.
  for (let lap = 0; lap < 2; lap++) {
    for (let i = 1; i <= ring.points.length; i++) {
      const s = ring.cumulative[i] + lap * ring.length;
      if (s > start && s < end) result.push(ring.points[i % ring.points.length]);
    }
  }
  result.push(pointAt(ring, end));
  return result;
}

/** Arc position where the ray from `origin` along `direction` first crosses the ring. */
function raySeamParam(ring: MeasuredRing, origin: Point, direction: Point): number | null {
  let bestT = Infinity;
  let bestS: number | null = null;
  const n = ring.points.length;
  for (let i = 0; i < n; i++) {
    const a = ring.points[i];
    const b = ring.points[(i + 1) % n];
    const e = { x: b.x - a.x, y: b.y - a.y };
    const denominator = direction.x * e.y - direction.y * e.x;
    if (Math.abs(denominator) < 1e-12) continue;
    const w = { x: a.x - origin.x, y: a.y - origin.y };
    const t = (w.x * e.y - w.y * e.x) / denominator;
    const u = (w.x * direction.y - w.y * direction.x) / denominator;
    if (t > 1e-9 && u >= 0 && u <= 1 && t < bestT) {
      bestT = t;
      bestS = ring.cumulative[i] + u * (ring.cumulative[i + 1] - ring.cumulative[i]);
    }
  }
  return bestS;
}

function closestEdgeMidpoint(points: Point[], target: Point): Point {
  let best = points[0];
  let bestDistance = Infinity;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const distance = Math.hypot(mid.x - target.x, mid.y - target.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = mid;
    }
  }
  return best;
}

function closestPointOnRing(points: Point[], p: Point): Point {
  let best = points[0];
  let bestDistance = Infinity;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lengthSq = dx * dx + dy * dy;
    const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
    const candidate = { x: a.x + t * dx, y: a.y + t * dy };
    const distance = Math.hypot(candidate.x - p.x, candidate.y - p.y);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return best;
}
