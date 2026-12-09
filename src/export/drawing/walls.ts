import ClipperLib from 'clipper-lib';
import type { Opening, Wall } from '../../types';
import { openingCenter } from '../../geometry/floorPlanExtraction';
import { doorSwing } from '../../geometry/openingDimensions';
import { isPointInPolygon } from '../../geometry/ventZones';
import { hatchRegion, materialBackground } from './hatches';
import { line, path, rings } from './primitives';
import { num } from './svg';
import type { Box, Point } from './types';

/**
 * Walls as a plan cuts them: every wall's rectangle merged into one outline (so junctions
 * don't show the seams between walls), openings cut out of it, drawn with the masonry
 * hatch and a heavy cut line.
 */

/** Clipper works in integers; 0.1 mm is plenty. */
const CLIPPER_UNITS_PER_MM = 10;

function wallAxes(wall: Wall): { u: Point; n: Point; length: number } {
  const dx = wall.b.x - wall.a.x;
  const dy = wall.b.y - wall.a.y;
  const length = Math.hypot(dx, dy) || 1;
  const u = { x: dx / length, y: dy / length };
  return { u, n: { x: -u.y, y: u.x }, length };
}

/** A wall's footprint, its ends extended half a thickness (square caps, as the canvas draws it). */
export function wallFootprint(wall: Wall): Point[] {
  const { u, n } = wallAxes(wall);
  const half = wall.thicknessMm / 2;
  const a = { x: wall.a.x - u.x * half, y: wall.a.y - u.y * half };
  const b = { x: wall.b.x + u.x * half, y: wall.b.y + u.y * half };
  return [
    { x: a.x + n.x * half, y: a.y + n.y * half },
    { x: b.x + n.x * half, y: b.y + n.y * half },
    { x: b.x - n.x * half, y: b.y - n.y * half },
    { x: a.x - n.x * half, y: a.y - n.y * half },
  ];
}

interface OpeningFrame {
  centre: Point;
  u: Point;
  n: Point;
  halfWidth: number;
  halfThickness: number;
}

function openingFrame(wall: Wall, opening: Opening): OpeningFrame {
  const { u, n } = wallAxes(wall);
  return {
    centre: openingCenter(wall, opening.positionFraction),
    u,
    n,
    halfWidth: opening.widthMm / 2,
    halfThickness: wall.thicknessMm / 2,
  };
}

const frameAt = (f: OpeningFrame, along: number, across: number): Point => ({
  x: f.centre.x + f.u.x * along + f.n.x * across,
  y: f.centre.y + f.u.y * along + f.n.y * across,
});

/** The hole an opening cuts — a little deeper than the wall so it cuts cleanly through both faces. */
export function openingCutout(wall: Wall, opening: Opening): Point[] {
  const f = openingFrame(wall, opening);
  const depth = f.halfThickness + 5;
  return [frameAt(f, -f.halfWidth, -depth), frameAt(f, f.halfWidth, -depth), frameAt(f, f.halfWidth, depth), frameAt(f, -f.halfWidth, depth)];
}

function toClipper(points: Point[]): Array<{ X: number; Y: number }> {
  const path = points.map((point) => ({ X: Math.round(point.x * CLIPPER_UNITS_PER_MM), Y: Math.round(point.y * CLIPPER_UNITS_PER_MM) }));
  // Every input ring must wind the same way, or overlapping walls cancel under non-zero fill.
  return ClipperLib.Clipper.Orientation(path) ? path : path.reverse();
}

const fromClipper = (path: Array<{ X: number; Y: number }>): Point[] =>
  path.map((point) => ({ x: point.X / CLIPPER_UNITS_PER_MM, y: point.Y / CLIPPER_UNITS_PER_MM }));

/** The cut-wall outline: all walls merged, openings removed. Each entry is an outer ring then its holes. */
export function cutWallRegions(walls: Wall[], openings: Opening[]): Point[][][] {
  if (walls.length === 0) return [];
  const wallsById = new Map(walls.map((wall) => [wall.id, wall]));
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths(walls.map((wall) => toClipper(wallFootprint(wall))), ClipperLib.PolyType.ptSubject, true);
  const cutouts = openings.flatMap((opening) => {
    const wall = wallsById.get(opening.wallId);
    return wall ? [toClipper(openingCutout(wall, opening))] : [];
  });
  if (cutouts.length > 0) clipper.AddPaths(cutouts, ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  clipper.Execute(ClipperLib.ClipType.ctDifference, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return ClipperLib.JS.PolyTreeToExPolygons(tree).map((polygon) => [fromClipper(polygon.outer), ...polygon.holes.map(fromClipper)]);
}

export function boundsOf(points: Point[]): Box | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function renderCutWalls(regions: Point[][][], scale: number): string {
  return regions
    .map((region) => rings(region, { fill: materialBackground('masonry') }) + hatchRegion(region, 'masonry', scale) + rings(region, { role: 'cut' }))
    .join('');
}

/** A sliding door's track, clear of the wall face, and how far its leaf laps past each jamb, mm. */
const SLIDING_CLEARANCE_MM = 30;
const SLIDING_LAP_MM = 50;

/** One stroke of a door or window symbol, in model mm. */
export type OpeningSymbolPart =
  | { kind: 'line'; a: Point; b: Point; role: 'thin' | 'outline' }
  /** A circular arc centred on `hinge`, from `from` to `to` — always a quarter turn. */
  | { kind: 'arc'; hinge: Point; from: Point; to: Point; radius: number; sweep: 0 | 1; role: 'thin' }

/**
 * Door and window symbols in their openings. A door gets its leaf drawn open at 90° with
 * the swing arc; a window gets the two wall-face lines and the glazing line between them.
 * A door opens to the face and hinges at the end its opening says (by default the +normal face, hinged at the wall's start).
 * The sheet and the app's canvas both draw from these parts.
 */
export function openingSymbolParts(walls: Wall[], openings: Opening[]): OpeningSymbolPart[] {
  const wallsById = new Map(walls.map((wall) => [wall.id, wall]));
  const parts: OpeningSymbolPart[] = [];
  for (const opening of openings) {
    const wall = wallsById.get(opening.wallId);
    if (!wall) continue;
    const f = openingFrame(wall, opening);
    if (opening.kind === 'window') {
      for (const across of [-f.halfThickness, 0, f.halfThickness]) {
        parts.push({ kind: 'line', a: frameAt(f, -f.halfWidth, across), b: frameAt(f, f.halfWidth, across), role: 'thin' });
      }
    } else if (opening.doorType === 'opening') {
      // A portal: just the gap in the wall.
      continue;
    } else if (opening.doorType === 'sliding' || opening.doorType === 'pocket') {
      // Open toward the `hinge` end: the leaf is drawn closed, plus where it goes when open.
      const swing = doorSwing(opening);
      const toward = swing.hinge === 'a' ? -1 : 1;
      if (opening.doorType === 'pocket') {
        // Closed across the middle of the wall; open, inside the wall beyond the jamb.
        parts.push({ kind: 'line', a: frameAt(f, -f.halfWidth, 0), b: frameAt(f, f.halfWidth, 0), role: 'outline' });
        parts.push({ kind: 'line', a: frameAt(f, toward * f.halfWidth, 0), b: frameAt(f, toward * (f.halfWidth + opening.widthMm), 0), role: 'thin' });
      } else {
        // Running on one face, a little clear of it, lapping the jambs; open, alongside the wall.
        const across = swing.side * (f.halfThickness + SLIDING_CLEARANCE_MM);
        const from = -f.halfWidth - SLIDING_LAP_MM;
        const to = f.halfWidth + SLIDING_LAP_MM;
        parts.push({ kind: 'line', a: frameAt(f, from, across), b: frameAt(f, to, across), role: 'outline' });
        // Open, the same leaf moved a door's width along, on a track just outside the first.
        const shift = toward * opening.widthMm;
        const openAcross = swing.side * (f.halfThickness + 2 * SLIDING_CLEARANCE_MM);
        parts.push({ kind: 'line', a: frameAt(f, from + shift, openAcross), b: frameAt(f, to + shift, openAcross), role: 'thin' });
      }
    } else {
      // The leaf swings open to the chosen face, hinged at the chosen end; mirroring the
      // default (hinge at the start, opening to the +normal face) in each way flips the arc.
      const swing = doorSwing(opening);
      const hingeAlong = swing.hinge === 'a' ? -f.halfWidth : f.halfWidth;
      const hinge = frameAt(f, hingeAlong, swing.side * f.halfThickness);
      const leafEnd = frameAt(f, hingeAlong, swing.side * (f.halfThickness + opening.widthMm));
      const strike = frameAt(f, -hingeAlong, swing.side * f.halfThickness);
      parts.push({ kind: 'line', a: hinge, b: leafEnd, role: 'outline' });
      const mirrored = (swing.side === -1 ? 1 : 0) + (swing.hinge === 'b' ? 1 : 0);
      const sweep = mirrored % 2 === 0 ? 0 : 1;
      parts.push({ kind: 'arc', hinge, from: leafEnd, to: strike, radius: opening.widthMm, sweep, role: 'thin' });
    }
  }
  return parts;
}

export function renderOpeningSymbols(walls: Wall[], openings: Opening[]): string {
  return openingSymbolParts(walls, openings)
    .map((part) =>
      part.kind === 'line'
        ? line(part.a, part.b, { role: part.role })
        : path(`M${num(part.from.x)} ${num(part.from.y)}A${num(part.radius)} ${num(part.radius)} 0 0 ${part.sweep} ${num(part.to.x)} ${num(part.to.y)}`, {
            role: part.role,
          }),
    )
    .join('');
}

/** Whether a point lies in solid cut wall (inside an outline, not in one of its holes or openings). */
export function isInsideCutWall(point: Point, regions: Point[][][]): boolean {
  return regions.some(
    ([outer, ...holes]) => isPointInPolygon(point, { points: outer }) && !holes.some((hole) => isPointInPolygon(point, { points: hole })),
  );
}
