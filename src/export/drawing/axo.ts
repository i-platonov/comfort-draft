import { INSULATION_HATCH, insulationStrips, openingSpans, outwardSide, runsAround } from '../../geometry/wallInsulation';
import type { OpeningSpan } from '../../geometry/wallInsulation';
import { openingExtentMm } from '../../geometry/openingDimensions';
import type { Opening, Wall } from '../../types';
import type { Material } from './hatches';
import { hatchRegion } from './hatches';
import { polygon } from './primitives';
import { el, num } from './svg';
import type { DrawingTheme } from './theme';
import { styleSheet } from './theme';
import type { Box, Point } from './types';

/**
 * Axonometric and perspective views of the building as solid boxes.
 *
 * Coordinates are the model's: x east, y south (as in the plan), z up, all in building mm.
 * A box is drawn as up to three faces — its top and the two sides turned toward the
 * viewer — with the top in the material's own colour and the sides darker. Boxes are drawn
 * far to near (the painter's algorithm) in an order derived from how the boxes are
 * separated in space, not from a sort on one number, which is wrong for boxes of different
 * sizes. As everywhere in this module, 1 output unit is 1 building mm, so the view can sit
 * on a sheet at a drawing scale like any plan.
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type Axis = 'x' | 'y' | 'z';
const AXES: readonly Axis[] = ['x', 'y', 'z'];

/** How 3D points reach the page — the isometric projection below or a `perspectiveCamera`. */
export interface Projection {
  project(point: Vec3): Point;
  /** Which side of the plane `axis = at` the viewer is on: 1 for the high side, -1 for the low side. */
  viewerSide(axis: Axis, at: number): 1 | -1;
  /** How near the viewer a point is — larger is nearer. Only breaks ties the geometry leaves open. */
  depth(point: Vec3): number;
  /** False for a point that cannot be drawn, such as one behind a camera. */
  visible(point: Vec3): boolean;
}

const SQRT2 = Math.SQRT2;
const SQRT6 = Math.sqrt(6);

/** P(X, Y, Z) = ((X − Y)/√2, (X + Y − 2Z)/√6): the viewer sits toward +x, +y and +z. */
export function isoPoint(p: Vec3): Point {
  return { x: (p.x - p.y) / SQRT2, y: (p.x + p.y - 2 * p.z) / SQRT6 };
}

export const isometric: Projection = {
  project: isoPoint,
  viewerSide: () => 1,
  depth: (p) => p.x + p.y + p.z,
  visible: () => true,
};

/** The isometric view's direction: halfway between +x and +y, and up at atan(1/√2) ≈ 35.26°. */
export const ISOMETRIC_AZIMUTH_DEG = 45;
export const ISOMETRIC_ELEVATION_DEG = (Math.atan(Math.SQRT1_2) * 180) / Math.PI;

/**
 * A parallel view from any direction: the viewer stands toward azimuth `azimuthDeg` in plan
 * (0 is +x, 90 is +y, the plan's south) and `elevationDeg` above the horizon. At 45° and
 * ISOMETRIC_ELEVATION_DEG it is the isometric view. The image keeps building mm along the
 * horizontal, as the isometric view does along each axis.
 */
export function axonometric(azimuthDeg: number, elevationDeg: number): Projection {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  // Toward the viewer; a component that is exactly 0 is nudged so every axis has a viewer side.
  const nudge = (v: number) => (Math.abs(v) < 1e-9 ? 1e-9 : v);
  const toward: Vec3 = { x: nudge(Math.cos(el) * Math.cos(az)), y: nudge(Math.cos(el) * Math.sin(az)), z: nudge(Math.sin(el)) };
  // Right and down on the page.
  const right: Vec3 = { x: Math.sin(az), y: -Math.cos(az), z: 0 };
  const down: Vec3 = { x: Math.sin(el) * Math.cos(az), y: Math.sin(el) * Math.sin(az), z: -Math.cos(el) };
  const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
  return {
    project: (p) => ({ x: dot(p, right), y: dot(p, down) }),
    viewerSide: (axis) => (toward[axis] > 0 ? 1 : -1),
    depth: (p) => dot(p, toward),
    visible: () => true,
  };
}

/** An axis-aligned box: `x`, `y`, `z` is its low corner, `w`, `d`, `h` its extent along x, y and z. */
export interface AxoBox {
  id: string;
  x: number;
  y: number;
  z: number;
  w: number;
  d: number;
  h: number;
  material: Material;
  /** The box was sliced by a cutaway: its top is a section, drawn hatched with a heavy outline. */
  cut?: boolean;
  /** Hatch the visible faces with the material's pattern, so materials the monochrome tones can't tell apart (insulation) still read; `'sides'` leaves the top plain. */
  hatched?: boolean | 'sides';
}

function low(box: AxoBox, axis: Axis): number {
  return box[axis];
}

function high(box: AxoBox, axis: Axis): number {
  return box[axis] + { x: box.w, y: box.d, z: box.h }[axis];
}

function centre(box: AxoBox): Vec3 {
  return { x: box.x + box.w / 2, y: box.y + box.d / 2, z: box.z + box.h / 2 };
}

function corners(box: AxoBox): Vec3[] {
  const out: Vec3[] = [];
  for (const x of [box.x, box.x + box.w]) {
    for (const y of [box.y, box.y + box.d]) {
      for (const z of [box.z, box.z + box.h]) out.push({ x, y, z });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// Painter's order
// ---------------------------------------------------------------------------------------

/**
 * Whether `a` must be drawn before `b` (1), after it (-1), or the geometry doesn't say (0).
 * Boxes separated by a plane `axis = c` are ordered by which side of it the viewer is on:
 * the box on the viewer's side is nearer, so it goes later. Separations along different
 * axes that disagree only happen when the boxes' images cannot overlap, so they say nothing.
 */
function paintOrder(a: AxoBox, b: AxoBox, view: Projection): 1 | -1 | 0 {
  let verdict: 1 | -1 | 0 = 0;
  for (const axis of AXES) {
    let candidate: 1 | -1 | null = null;
    if (high(a, axis) <= low(b, axis)) {
      const side = view.viewerSide(axis, (high(a, axis) + low(b, axis)) / 2);
      candidate = side === 1 ? 1 : -1; // viewer beyond the plane → b is nearer → a first
    } else if (high(b, axis) <= low(a, axis)) {
      const side = view.viewerSide(axis, (high(b, axis) + low(a, axis)) / 2);
      candidate = side === 1 ? -1 : 1;
    }
    if (candidate === null) continue;
    if (verdict !== 0 && verdict !== candidate) return 0;
    verdict = candidate;
  }
  return verdict;
}

/** The convex outline of a box's image: the hull of its eight corners' projections; null when a corner can't be drawn. */
export function imageHull(box: AxoBox, view: Projection): Point[] | null {
  const cs = corners(box);
  if (!cs.every((corner) => view.visible(corner))) return null;
  const points = cs.map((corner) => view.project(corner)).sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(points), ...half([...points].reverse())];
}

/** Whether two convex outlines overlap by more than `slack` (touching edges don't count): no edge of either separates them. */
export function hullsOverlap(a: readonly Point[], b: readonly Point[], slack: number): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i += 1) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      const nx = q.y - p.y;
      const ny = p.x - q.x;
      const length = Math.hypot(nx, ny);
      if (length === 0) continue;
      const project = (point: Point) => (point.x * nx + point.y * ny) / length;
      let aMin = Infinity;
      let aMax = -Infinity;
      let bMin = Infinity;
      let bMax = -Infinity;
      for (const point of a) {
        const v = project(point);
        aMin = Math.min(aMin, v);
        aMax = Math.max(aMax, v);
      }
      for (const point of b) {
        const v = project(point);
        bMin = Math.min(bMin, v);
        bMax = Math.max(bMax, v);
      }
      if (aMax - bMin <= slack || bMax - aMin <= slack) return false;
    }
  }
  return true;
}

/**
 * Boxes in drawing order, farthest first. Only boxes whose images overlap need an order: for
 * those, each pair the geometry orders is respected; pairs it leaves open (overlapping boxes)
 * fall back to the centres' depth, and a cycle — rare, three boxes wrapped around one another —
 * is broken at the farthest box left. Pairs whose images don't overlap are left unordered, as
 * ordering them anyway (by a plane that separates them but says nothing about the picture)
 * builds cycles across the drawing — a floor's slab ending up under the walls beneath it —
 * once the view is turned off the isometric corner. The result doesn't depend on the order of `boxes`.
 */
export function sortBoxes(boxes: readonly AxoBox[], view: Projection): AxoBox[] {
  const n = boxes.length;
  const depth = boxes.map((box) => view.depth(centre(box)));
  const hulls = boxes.map((box) => imageHull(box, view));
  // Images closer than this (image units, building mm at the target) only touch.
  const slack = 0.5;
  const after: number[][] = boxes.map(() => []);
  const blockers = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const hi = hulls[i];
      const hj = hulls[j];
      if (hi && hj && !hullsOverlap(hi, hj, slack)) continue;
      const order = paintOrder(boxes[i], boxes[j], view);
      if (order === 1) {
        after[i].push(j);
        blockers[j] += 1;
      } else if (order === -1) {
        after[j].push(i);
        blockers[i] += 1;
      }
    }
  }
  const tieBreak = (i: number, j: number) => depth[i] - depth[j] || boxes[i].id.localeCompare(boxes[j].id);
  const placed = new Array<boolean>(n).fill(false);
  const result: AxoBox[] = [];
  for (let count = 0; count < n; count += 1) {
    let pick = -1;
    for (let i = 0; i < n; i += 1) {
      if (placed[i] || blockers[i] > 0) continue;
      if (pick < 0 || tieBreak(i, pick) < 0) pick = i;
    }
    if (pick < 0) {
      for (let i = 0; i < n; i += 1) {
        if (!placed[i] && (pick < 0 || tieBreak(i, pick) < 0)) pick = i;
      }
    }
    placed[pick] = true;
    result.push(boxes[pick]);
    for (const next of after[pick]) blockers[next] -= 1;
  }
  return result;
}

// ---------------------------------------------------------------------------------------
// Cutaway
// ---------------------------------------------------------------------------------------

export interface CutawayOptions {
  /** A point on the plan; everything toward the viewer from the line through it is lowered. */
  origin: Point;
  /** Plan direction toward the viewer — (1, 1) for the isometric view. */
  toward: Point;
  /** Height above `floorZ` that boxes just past the line are cut down to. */
  heightMm: number;
  /** How much lower the cut gets every `runMm` further toward the viewer — the steps. */
  stepMm: number;
  runMm: number;
  /** The cut never goes below this height above `floorZ`. */
  minHeightMm: number;
  floorZ?: number;
}

/**
 * Lower the boxes in front of a line so the interior behind them shows, in steps: boxes
 * just past the line keep `heightMm`, each further `runMm` toward the viewer takes off
 * another `stepMm`. A box's step comes from its far corner, so a long wall straddling the
 * line is left whole. Boxes entirely above the cut disappear; the others are trimmed and
 * marked `cut`, so their tops draw as sections.
 */
export function cutaway(boxes: readonly AxoBox[], options: CutawayOptions): AxoBox[] {
  const floor = options.floorZ ?? 0;
  const length = Math.hypot(options.toward.x, options.toward.y) || 1;
  const toward = { x: options.toward.x / length, y: options.toward.y / length };
  const out: AxoBox[] = [];
  for (const box of boxes) {
    let nearest = Infinity;
    for (const x of [box.x, box.x + box.w]) {
      for (const y of [box.y, box.y + box.d]) {
        nearest = Math.min(nearest, (x - options.origin.x) * toward.x + (y - options.origin.y) * toward.y);
      }
    }
    if (nearest <= 0) {
      out.push(box);
      continue;
    }
    const steps = Math.floor(nearest / options.runMm);
    const limit = floor + Math.max(options.minHeightMm, options.heightMm - steps * options.stepMm);
    if (box.z >= limit) continue;
    if (box.z + box.h <= limit) {
      out.push(box);
    } else {
      out.push({ ...box, h: limit - box.z, cut: true });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// Boxes from the model
// ---------------------------------------------------------------------------------------

export interface WallBoxOptions {
  wallHeightMm: number;
  material?: Material;
}

export interface WallBoxes {
  boxes: AxoBox[];
  /** Walls that aren't parallel to an axis — boxes can't stand for them, so they are left out. */
  skipped: string[];
}

/** A wall's direction if it runs along x or y, within half a degree; otherwise null. */
function axisDirection(wall: Wall): Point | null {
  const dx = wall.b.x - wall.a.x;
  const dy = wall.b.y - wall.a.y;
  const slope = Math.tan((0.5 * Math.PI) / 180);
  if (Math.abs(dy) <= Math.abs(dx) * slope) return { x: Math.sign(dx), y: 0 };
  if (Math.abs(dx) <= Math.abs(dy) * slope) return { x: 0, y: Math.sign(dy) };
  return null;
}

/**
 * The boxes that fill `[from, to]` along an axis-aligned wall, `cross` wide, standing
 * `height` tall: runs between the openings at full height, a lintel over each opening and a
 * sill under each window. Wall and insulation use the same cut so a window's reveal lines up.
 */
function carveAlongWall(
  wall: Wall,
  dir: Point,
  spans: readonly OpeningSpan[],
  range: { from: number; to: number },
  cross: { lo: number; hi: number },
  height: number,
  material: Material,
  idPrefix: string,
  out: AxoBox[],
): void {
  const at = (s: number): Point => ({ x: wall.a.x + dir.x * s, y: wall.a.y + dir.y * s });
  const piece = (s0: number, s1: number, z0: number, z1: number, tag: string) => {
    if (s1 - s0 < 1 || z1 - z0 < 1) return;
    const p = at(s0);
    const q = at(s1);
    const alongX = dir.y === 0;
    const x0 = alongX ? Math.min(p.x, q.x) : cross.lo;
    const x1 = alongX ? Math.max(p.x, q.x) : cross.hi;
    const y0 = alongX ? cross.lo : Math.min(p.y, q.y);
    const y1 = alongX ? cross.hi : Math.max(p.y, q.y);
    out.push({ id: `${idPrefix}:${tag}`, x: x0, y: y0, z: z0, w: x1 - x0, d: y1 - y0, h: z1 - z0, material });
  };
  let run = 0;
  for (const span of spans) {
    if (span.to <= range.from || span.from >= range.to) continue;
    const from = Math.max(span.from, range.from);
    const to = Math.min(span.to, range.to);
    const [bottom, top] = openingExtentMm(span.opening, height);
    // Clamped to the height being carved, which may be a low band (the plinth) the opening only partly reaches.
    piece(from, to, 0, Math.min(bottom, height), `${span.opening.id}-sill`);
    piece(from, to, Math.min(top, height), height, `${span.opening.id}-lintel`);
  }
  for (const [s0, s1] of runsAround(range.from, range.to, spans)) {
    piece(s0, s1, 0, height, `run${run}`);
    run += 1;
  }
}

/**
 * Walls as boxes. A wall with openings becomes several: the runs between openings at full
 * height, a lintel over each door and window, and a sill under each window. Openings are
 * given a standard height as the model stores only their width; any that overlap an
 * earlier opening of the same wall are ignored.
 */
export function wallBoxes(walls: readonly Wall[], openings: readonly Opening[], options: WallBoxOptions): WallBoxes {
  const material = options.material ?? 'masonry';
  const boxes: AxoBox[] = [];
  const skipped: string[] = [];

  for (const wall of walls) {
    const dir = axisDirection(wall);
    if (!dir) {
      skipped.push(wall.id);
      continue;
    }
    const half = wall.thicknessMm / 2;
    const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    // Positions along the wall run from -half to length + half: the footprint's square ends.
    const centre = dir.x === 0 ? wall.a.x : wall.a.y;
    carveAlongWall(wall, dir, openingSpans(wall, openings), { from: -half, to: length + half }, { lo: centre - half, hi: centre + half }, options.wallHeightMm, material, wall.id, boxes);
  }
  return { boxes, skipped };
}

/**
 * Insulation as boxes, as tall as the walls: every layer of every insulated axis-aligned wall,
 * cut at the wall's openings the same way the wall is. Ids read `wallId:ins:layerId:piece`.
 */
export function insulationBoxes(walls: readonly Wall[], openings: readonly Opening[], options: WallBoxOptions): AxoBox[] {
  const boxes: AxoBox[] = [];
  const byId = new Map(walls.map((wall) => [wall.id, wall]));
  // Strips without openings, one per layer, give each layer's extent along and across its wall.
  for (const strip of insulationStrips(walls)) {
    const wall = byId.get(strip.wallId);
    const dir = wall ? axisDirection(wall) : null;
    if (!wall || !dir) continue;
    const xs = strip.polygon.map((p) => p.x);
    const ys = strip.polygon.map((p) => p.y);
    const alongX = dir.y === 0;
    const lo = alongX ? Math.min(...ys) : Math.min(...xs);
    const hi = alongX ? Math.max(...ys) : Math.max(...xs);
    // Distances along the wall from `a`, in the wall's own direction.
    const sOf = (p: Point) => (p.x - wall.a.x) * dir.x + (p.y - wall.a.y) * dir.y;
    const along = strip.polygon.map(sOf);
    carveAlongWall(
      wall,
      dir,
      openingSpans(wall, openings),
      { from: Math.min(...along), to: Math.max(...along) },
      { lo, hi },
      options.wallHeightMm,
      INSULATION_HATCH[strip.material],
      `${wall.id}:ins:${strip.layerId}`,
      boxes,
    );
  }
  return boxes.map((box) => ({ ...box, hatched: true }));
}

/** The footprint of the given boxes in plan, or null for none. */
function boxesFootprint(boxes: readonly AxoBox[]): { x: number; y: number; w: number; d: number } | null {
  if (boxes.length === 0) return null;
  const x0 = Math.min(...boxes.map((box) => box.x));
  const y0 = Math.min(...boxes.map((box) => box.y));
  const x1 = Math.max(...boxes.map((box) => box.x + box.w));
  const y1 = Math.max(...boxes.map((box) => box.y + box.d));
  return { x: x0, y: y0, w: x1 - x0, d: y1 - y0 };
}

export interface PlinthInsulationOptions {
  /** The plinth's height, mm. */
  soklMm: number;
  thicknessMm: number;
  hatch: Material;
  /** The walls it is on: the outside walls. */
  wallIds: ReadonlySet<string>;
}

/**
 * Insulation on the plinth: a board of the given thickness against the outer face of each of
 * the walls, from the floor up to the plinth height, cut at doors that reach into it.
 */
export function plinthInsulationBoxes(walls: readonly Wall[], openings: readonly Opening[], options: PlinthInsulationOptions): AxoBox[] {
  const boxes: AxoBox[] = [];
  for (const wall of walls) {
    const dir = axisDirection(wall);
    if (!dir || !options.wallIds.has(wall.id)) continue;
    const half = wall.thicknessMm / 2;
    const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    const centre = dir.x === 0 ? wall.a.x : wall.a.y;
    // The wall's normal along the cross axis, then the face the insulation is on.
    const normalSign = dir.y === 0 ? dir.x : -dir.y;
    const outward = (wall.insulation?.side ?? outwardSide(wall, walls)) * normalSign;
    const cross = outward > 0 ? { lo: centre + half, hi: centre + half + options.thicknessMm } : { lo: centre - half - options.thicknessMm, hi: centre - half };
    carveAlongWall(wall, dir, openingSpans(wall, openings), { from: -half, to: length + half }, cross, options.soklMm, options.hatch, `${wall.id}:plint`, boxes);
  }
  return boxes.map((box) => ({ ...box, hatched: true }));
}

export interface RingBeamBoardOptions {
  /** Where the ring beam starts, above the floor: the wall height less the ring beam's. */
  fromZ: number;
  wallHeightMm: number;
  thicknessMm: number;
  hatch: Material;
  /** The walls it is on: the outside walls. */
  wallIds: ReadonlySet<string>;
}

/**
 * The ring beam's insulation: a board set into the outer side of each of the walls, taking
 * `thicknessMm` of the wall's thickness (never more than all of it), from `fromZ` up to the top,
 * cut at the openings that reach into it. Ids read `wallId:ringins:piece`.
 */
export function ringBeamBoardBoxes(walls: readonly Wall[], openings: readonly Opening[], options: RingBeamBoardOptions): AxoBox[] {
  const carved: AxoBox[] = [];
  for (const wall of walls) {
    const dir = axisDirection(wall);
    if (!dir || !options.wallIds.has(wall.id)) continue;
    const half = wall.thicknessMm / 2;
    const thickness = Math.min(options.thicknessMm, wall.thicknessMm);
    const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    const centre = dir.x === 0 ? wall.a.x : wall.a.y;
    const normalSign = dir.y === 0 ? dir.x : -dir.y;
    const outward = (wall.insulation?.side ?? outwardSide(wall, walls)) * normalSign;
    const cross = outward > 0 ? { lo: centre + half - thickness, hi: centre + half } : { lo: centre - half, hi: centre - half + thickness };
    carveAlongWall(wall, dir, openingSpans(wall, openings), { from: -half, to: length + half }, cross, options.wallHeightMm, options.hatch, `${wall.id}:ringins`, carved);
  }
  // Carved the full height like the wall, then cut down to the band.
  const out: AxoBox[] = [];
  for (const box of carved) {
    const top = box.z + box.h;
    if (top - options.fromZ < 1) continue;
    const z = Math.max(box.z, options.fromZ);
    out.push({ ...box, z, h: top - z, hatched: true });
  }
  return out;
}

/**
 * The walls listed (ids start with the wall's id) with their part above `z` in concrete — the
 * ring beam — hatched, its id ending `:ring`. Boxes of other walls, and parts below, are left alone.
 */
export function ringBeamAbove(boxes: readonly AxoBox[], z: number, wallIds: ReadonlySet<string>): AxoBox[] {
  const out: AxoBox[] = [];
  for (const box of boxes) {
    const top = box.z + box.h;
    if (!wallIds.has(box.id.split(':')[0]) || top - z < 1) {
      out.push(box);
      continue;
    }
    if (z - box.z >= 1) out.push({ ...box, h: z - box.z });
    const from = Math.max(z, box.z);
    out.push({ ...box, id: `${box.id}:ring`, z: from, h: top - from, material: 'concrete', hatched: true });
  }
  return out;
}

/**
 * `box` less the plan area of `cutter`, where the cutter spans all of the box's height: up to four
 * boxes around the hole, keeping the box's id with `-k` before any `:tag` at its end. Otherwise
 * (no overlap, or the cutter only part of the way up) the box itself.
 */
export function subtractInPlan(box: AxoBox, cutter: AxoBox): AxoBox[] {
  const x0 = box.x;
  const x1 = box.x + box.w;
  const y0 = box.y;
  const y1 = box.y + box.d;
  const cx0 = Math.max(x0, cutter.x);
  const cx1 = Math.min(x1, cutter.x + cutter.w);
  const cy0 = Math.max(y0, cutter.y);
  const cy1 = Math.min(y1, cutter.y + cutter.d);
  const spansHeight = cutter.z <= box.z + 0.5 && cutter.z + cutter.h >= box.z + box.h - 0.5;
  if (cx1 - cx0 < 1 || cy1 - cy0 < 1 || !spansHeight) return [box];
  const tagAt = box.id.lastIndexOf(':');
  const id = (k: number) => (tagAt >= 0 ? `${box.id.slice(0, tagAt)}-${k}${box.id.slice(tagAt)}` : `${box.id}-${k}`);
  const pieces: Array<[number, number, number, number]> = [
    [x0, cx0, y0, y1],
    [cx1, x1, y0, y1],
    [cx0, cx1, y0, cy0],
    [cx0, cx1, cy1, y1],
  ];
  return pieces
    .filter(([px0, px1, py0, py1]) => px1 - px0 >= 1 && py1 - py0 >= 1)
    .map(([px0, px1, py0, py1], k) => ({ ...box, id: id(k), x: px0, y: py0, w: px1 - px0, d: py1 - py0 }));
}

/** The boxes listed in plan difference with every cutter, in turn. */
export function subtractAllInPlan(boxes: readonly AxoBox[], cutters: readonly AxoBox[]): AxoBox[] {
  let out = [...boxes];
  for (const cutter of cutters) out = out.flatMap((box) => subtractInPlan(box, cutter));
  return out;
}

/** The boxes with the part below height `z` taken away from those of the walls listed (ids start with the wall's id). */
export function dropBelow(boxes: readonly AxoBox[], z: number, wallIds: ReadonlySet<string>): AxoBox[] {
  const out: AxoBox[] = [];
  for (const box of boxes) {
    const top = box.z + box.h;
    if (!wallIds.has(box.id.split(':')[0]) || z <= box.z) out.push(box);
    else if (top > z) out.push({ ...box, z, h: top - z });
  }
  return out;
}

/** A slab under the whole building: the bounds of the given boxes, `thicknessMm` thick, its top `topZ` below z = 0. */
export function floorSlab(boxes: readonly AxoBox[], thicknessMm: number, material: Material = 'concrete', topZ = 0): AxoBox | null {
  const footprint = boxesFootprint(boxes);
  return footprint ? { id: 'slab', ...footprint, z: -topZ - thicknessMm, h: thicknessMm, material } : null;
}

/** Floor insulation: a board `thicknessMm` thick over the same footprint, between the slab and z = 0, hatched so its material reads. */
export function floorInsulationBox(boxes: readonly AxoBox[], thicknessMm: number, hatch: Material): AxoBox | null {
  const footprint = boxesFootprint(boxes);
  return footprint ? { id: 'floor-insulation', ...footprint, z: -thicknessMm, h: thicknessMm, material: hatch, hatched: 'sides' } : null;
}

/**
 * Split boxes at height `z`: the part below takes the `below` material (and is hatched), the
 * part above is unchanged. A box entirely on one side is just recoloured or left alone.
 */
export function splitAtHeight(boxes: readonly AxoBox[], z: number, below: Material): AxoBox[] {
  const out: AxoBox[] = [];
  for (const box of boxes) {
    const top = box.z + box.h;
    if (z <= box.z) {
      out.push(box);
    } else if (z >= top) {
      out.push({ ...box, id: `${box.id}:plinth`, material: below, hatched: true });
    } else {
      out.push({ ...box, id: `${box.id}:plinth`, h: z - box.z, material: below, hatched: true });
      out.push({ ...box, z, h: top - z });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------

interface Face {
  axis: Axis;
  /** The face's outward normal along `axis`. */
  sign: 1 | -1;
  points: Vec3[];
}

function faces(box: AxoBox): Face[] {
  const x1 = box.x + box.w;
  const y1 = box.y + box.d;
  const z1 = box.z + box.h;
  return [
    { axis: 'z', sign: 1, points: [{ x: box.x, y: box.y, z: z1 }, { x: x1, y: box.y, z: z1 }, { x: x1, y: y1, z: z1 }, { x: box.x, y: y1, z: z1 }] },
    { axis: 'z', sign: -1, points: [{ x: box.x, y: box.y, z: box.z }, { x: box.x, y: y1, z: box.z }, { x: x1, y: y1, z: box.z }, { x: x1, y: box.y, z: box.z }] },
    { axis: 'y', sign: 1, points: [{ x: box.x, y: y1, z: box.z }, { x: x1, y: y1, z: box.z }, { x: x1, y: y1, z: z1 }, { x: box.x, y: y1, z: z1 }] },
    { axis: 'y', sign: -1, points: [{ x: x1, y: box.y, z: box.z }, { x: box.x, y: box.y, z: box.z }, { x: box.x, y: box.y, z: z1 }, { x: x1, y: box.y, z: z1 }] },
    { axis: 'x', sign: 1, points: [{ x: x1, y: y1, z: box.z }, { x: x1, y: box.y, z: box.z }, { x: x1, y: box.y, z: z1 }, { x: x1, y: y1, z: z1 }] },
    { axis: 'x', sign: -1, points: [{ x: box.x, y: box.y, z: box.z }, { x: box.x, y: y1, z: box.z }, { x: box.x, y: y1, z: z1 }, { x: box.x, y: box.y, z: z1 }] },
  ];
}

function planeOf(face: Face): number {
  return face.points[0][face.axis];
}

/** Tone of a face: the top keeps the material colour, the y-facing side is a little darker, the x-facing one darker still. */
function faceFill(material: Material, axis: Axis): `b-${string}` {
  return axis === 'z' ? `b-${material}` : axis === 'y' ? `b-${material}-l` : `b-${material}-r`;
}

/** The SVG for the boxes seen through `view`, in painter's order, with the box's id on each group. */
export function renderBoxes(boxes: readonly AxoBox[], view: Projection, scale: number): string {
  const out: string[] = [];
  for (const box of sortBoxes(boxes, view)) {
    if (!corners(box).every((corner) => view.visible(corner))) continue;
    const parts: string[] = [];
    for (const face of faces(box)) {
      // A face shows when the viewer is on the side its normal points to.
      if (view.viewerSide(face.axis, planeOf(face)) !== face.sign) continue;
      const points = face.points.map((point) => view.project(point));
      const isCutTop = box.cut === true && face.axis === 'z' && face.sign === 1;
      parts.push(polygon(points, { role: isCutTop ? 'cut' : 'outline', fill: faceFill(box.material, face.axis) }));
      if (isCutTop || box.hatched === true || (box.hatched === 'sides' && face.axis !== 'z')) parts.push(hatchRegion([points], box.material, scale));
    }
    out.push(el('g', { 'data-id': box.id }, parts));
  }
  return out.join('');
}

export interface AxoSvgOptions {
  theme: DrawingTheme;
  /** Drawing scale 1:N: sets the paper size of the output, and the line weights. */
  scale: number;
  /** Space around the drawing, paper mm. */
  marginMm?: number;
  /** The part of the image plane to show, instead of the drawing's own bounds — a camera's `frame`. */
  view?: Box;
}

/** The bounds of the boxes' images, or null when none can be drawn. */
export function projectedBounds(boxes: readonly AxoBox[], view: Projection): Box | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const box of boxes) {
    for (const corner of corners(box)) {
      if (!view.visible(corner)) continue;
      const p = view.project(corner);
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** A standalone SVG of the boxes through `view`, sized in paper mm at the drawing scale. */
export function renderAxoSvg(boxes: readonly AxoBox[], view: Projection, options: AxoSvgOptions): string {
  const frame = options.view ?? projectedBounds(boxes, view) ?? { x: 0, y: 0, w: 1, h: 1 };
  const margin = (options.marginMm ?? 10) * options.scale;
  const box = { x: frame.x - margin, y: frame.y - margin, w: frame.w + 2 * margin, h: frame.h + 2 * margin };
  const widthMm = box.w / options.scale;
  const heightMm = box.h / options.scale;
  return el(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg',
      viewBox: `${num(box.x)} ${num(box.y)} ${num(box.w)} ${num(box.h)}`,
      width: `${num(widthMm)}mm`,
      height: `${num(heightMm)}mm`,
    },
    [
      el('style', {}, styleSheet(options.theme, options.scale)),
      el('rect', { x: box.x, y: box.y, width: box.w, height: box.h, fill: options.theme.paper }),
      el('g', { id: 'solids' }, renderBoxes(boxes, view, options.scale)),
    ],
  );
}
