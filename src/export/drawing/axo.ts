import type { Opening, Wall } from '../../types';
import type { Material } from './hatches';
import { hatchDefs } from './hatches';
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

/**
 * Boxes in drawing order, farthest first. Each pair the geometry orders is respected;
 * pairs it leaves open (overlapping boxes, or boxes whose images can't overlap) fall back
 * to the centres' depth, and a cycle — rare, three boxes wrapped around one another — is
 * broken at the farthest box left. The result doesn't depend on the order of `boxes`.
 */
export function sortBoxes(boxes: readonly AxoBox[], view: Projection): AxoBox[] {
  const n = boxes.length;
  const depth = boxes.map((box) => view.depth(centre(box)));
  const after: number[][] = boxes.map(() => []);
  const blockers = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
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
  doorHeightMm?: number;
  windowSillMm?: number;
  windowHeadMm?: number;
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
 * Walls as boxes. A wall with openings becomes several: the runs between openings at full
 * height, a lintel over each door and window, and a sill under each window. Openings are
 * given a standard height as the model stores only their width; any that overlap an
 * earlier opening of the same wall are ignored.
 */
export function wallBoxes(walls: readonly Wall[], openings: readonly Opening[], options: WallBoxOptions): WallBoxes {
  const doorHeight = options.doorHeightMm ?? 2100;
  const sill = options.windowSillMm ?? 900;
  const head = options.windowHeadMm ?? 2100;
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
    const crossX = dir.x === 0 ? [wall.a.x - half, wall.a.x + half] : null;
    const crossY = dir.y === 0 ? [wall.a.y - half, wall.a.y + half] : null;
    const at = (s: number): Point => ({ x: wall.a.x + dir.x * s, y: wall.a.y + dir.y * s });
    const piece = (s0: number, s1: number, z0: number, z1: number, tag: string) => {
      if (s1 - s0 < 1 || z1 - z0 < 1) return;
      const p = at(s0);
      const q = at(s1);
      const x0 = crossX ? crossX[0] : Math.min(p.x, q.x);
      const x1 = crossX ? crossX[1] : Math.max(p.x, q.x);
      const y0 = crossY ? crossY[0] : Math.min(p.y, q.y);
      const y1 = crossY ? crossY[1] : Math.max(p.y, q.y);
      boxes.push({ id: `${wall.id}:${tag}`, x: x0, y: y0, z: z0, w: x1 - x0, d: y1 - y0, h: z1 - z0, material });
    };

    const holes = openings
      .filter((opening) => opening.wallId === wall.id)
      .map((opening) => {
        const middle = opening.positionFraction * length;
        const kind = opening.kind;
        return {
          id: opening.id,
          from: middle - opening.widthMm / 2,
          to: middle + opening.widthMm / 2,
          z0: kind === 'door' ? 0 : sill,
          z1: kind === 'door' ? doorHeight : head,
        };
      })
      .sort((a, b) => a.from - b.from);

    let cursor = -half;
    for (const hole of holes) {
      if (hole.from < cursor) continue;
      piece(cursor, hole.from, 0, options.wallHeightMm, `run${boxes.length}`);
      piece(hole.from, hole.to, 0, hole.z0, `${hole.id}-sill`);
      piece(hole.from, hole.to, hole.z1, options.wallHeightMm, `${hole.id}-lintel`);
      cursor = hole.to;
    }
    piece(cursor, length + half, 0, options.wallHeightMm, `run${boxes.length}`);
  }
  return { boxes, skipped };
}

/** A slab under the whole building: the bounds of the given boxes, `thicknessMm` thick, below z = 0. */
export function floorSlab(boxes: readonly AxoBox[], thicknessMm: number, material: Material = 'concrete'): AxoBox | null {
  if (boxes.length === 0) return null;
  const x0 = Math.min(...boxes.map((box) => box.x));
  const y0 = Math.min(...boxes.map((box) => box.y));
  const x1 = Math.max(...boxes.map((box) => box.x + box.w));
  const y1 = Math.max(...boxes.map((box) => box.y + box.d));
  return { id: 'slab', x: x0, y: y0, z: -thicknessMm, w: x1 - x0, d: y1 - y0, h: thicknessMm, material };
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
export function renderBoxes(boxes: readonly AxoBox[], view: Projection): string {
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
      if (isCutTop) parts.push(polygon(points, { role: null, fill: `h-${box.material}` }));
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
      el('defs', {}, hatchDefs(new Set(boxes.map((b) => b.material)), options.scale)),
      el('rect', { x: box.x, y: box.y, width: box.w, height: box.h, fill: options.theme.paper }),
      el('g', { id: 'solids' }, renderBoxes(boxes, view)),
    ],
  );
}
