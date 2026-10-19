import { Opening, OpeningKind, Point, Wall } from '../types';
import { distanceMm } from './length';

/**
 * What a vision LLM is asked to return for one uploaded floor-plan image: walls as
 * straight segments in **image pixel** coordinates (the one frame the model actually
 * sees), plus door/window openings located along a wall by index and a 0..1 fraction.
 * This is deliberately the smallest shape that round-trips through JSON reliably —
 * anything richer (curves, arbitrary polygons) both costs more tokens and gives the
 * model more ways to return something we can't place.
 */
export interface RawExtractedWall {
  /** [x, y] pixel coordinates of each end. */
  a: [number, number];
  b: [number, number];
  /** Wall thickness in pixels, if the model estimated one. */
  thicknessPx?: number;
}

export interface RawExtractedOpening {
  kind: 'door' | 'window';
  /** Index into the `walls` array this opening is cut into. */
  wallIndex: number;
  /** 0 (at the wall's `a` end) to 1 (at `b`) — the opening's centre. */
  positionFraction: number;
  /** Opening width in pixels. */
  widthPx: number;
}

export interface RawExtractedFloorPlan {
  walls: RawExtractedWall[];
  openings: RawExtractedOpening[];
}

/** Assumed wall thickness, mm, for a wall the model didn't estimate a thickness for. */
const DEFAULT_WALL_THICKNESS_MM = 150;
/** Assumed opening width, mm, for one the model didn't estimate a width for. */
const DEFAULT_OPENING_WIDTH_MM = 900;

/**
 * A vision model reads pixel coordinates off a raster image, not a CAD file — two walls
 * that share a real corner almost never come back with exactly matching endpoints, and a
 * wall that's really dead straight almost never comes back at exactly 0°/90°. Endpoints
 * within this distance of each other are treated as the same corner and welded together.
 * Generous relative to a typical wall thickness (100–300mm), since the error is in the
 * model's read of the image, not in the drawing itself.
 */
const CORNER_WELD_DISTANCE_MM = 300;
/** A wall within this many degrees of horizontal/vertical is snapped to exactly that axis. */
const AXIS_SNAP_TOLERANCE_DEG = 12;

let wallCounter = 1;
let openingCounter = 1;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPixelPoint(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && isFiniteNumber(value[0]) && isFiniteNumber(value[1]);
}

/**
 * Snaps every wall endpoint that's close to another wall's endpoint onto their shared
 * centroid — merges near-duplicate corner points a vision model reads slightly apart into
 * one exact point, using union-find over all endpoints so a corner where three or more
 * walls meet welds together in one pass, not just pairwise.
 */
function weldWallEndpoints(walls: Wall[], thresholdMm: number): Wall[] {
  const points: Point[] = [];
  walls.forEach((wall) => points.push(wall.a, wall.b));

  const parent = points.map((_, index) => index);
  const find = (index: number): number => {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]];
      index = parent[index];
    }
    return index;
  };
  const union = (i: number, j: number) => {
    const rootI = find(i);
    const rootJ = find(j);
    if (rootI !== rootJ) parent[rootI] = rootJ;
  };

  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      if (distanceMm(points[i], points[j]) <= thresholdMm) union(i, j);
    }
  }

  const clusterPoints = new Map<number, Point[]>();
  points.forEach((point, index) => {
    const root = find(index);
    const cluster = clusterPoints.get(root);
    if (cluster) cluster.push(point);
    else clusterPoints.set(root, [point]);
  });

  const centroids = new Map<number, Point>();
  clusterPoints.forEach((clustered, root) => {
    centroids.set(root, {
      x: clustered.reduce((sum, point) => sum + point.x, 0) / clustered.length,
      y: clustered.reduce((sum, point) => sum + point.y, 0) / clustered.length,
    });
  });

  return walls.map((wall, index) => ({
    ...wall,
    a: centroids.get(find(2 * index))!,
    b: centroids.get(find(2 * index + 1))!,
  }));
}

/**
 * Rotates a wall about its own midpoint onto the nearest axis (horizontal or vertical)
 * when it's already close to one — the vast majority of walls in a floor plan really are
 * orthogonal, and a vision model's pixel-space read is rarely exactly 0°/90° even when the
 * wall is. A wall further off-axis than the tolerance (a real diagonal wall) is left alone.
 */
function snapWallToNearestAxis(wall: Wall, toleranceDeg: number): Wall {
  const dx = wall.b.x - wall.a.x;
  const dy = wall.b.y - wall.a.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return wall;

  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  const offsetFromAxis = ((angleDeg % 90) + 90) % 90;
  const distanceToNearestAxis = Math.min(offsetFromAxis, 90 - offsetFromAxis);
  if (distanceToNearestAxis > toleranceDeg) return wall;

  const snappedAngleRad = (Math.round(angleDeg / 90) * 90 * Math.PI) / 180;
  const midX = (wall.a.x + wall.b.x) / 2;
  const midY = (wall.a.y + wall.b.y) / 2;
  const halfDx = (Math.cos(snappedAngleRad) * length) / 2;
  const halfDy = (Math.sin(snappedAngleRad) * length) / 2;

  return {
    ...wall,
    a: { x: midX - halfDx, y: midY - halfDy },
    b: { x: midX + halfDx, y: midY + halfDy },
  };
}

/**
 * Cleans up the geometric noise inherent in reading a floor plan off a raster image: welds
 * corners that should coincide, then straightens walls that are meant to be orthogonal —
 * and welds once more, since snapping a wall's angle shifts its endpoints slightly and can
 * reopen a corner the first weld just closed.
 */
function regularizeWalls(walls: Wall[]): Wall[] {
  if (walls.length === 0) return walls;
  const welded = weldWallEndpoints(walls, CORNER_WELD_DISTANCE_MM);
  const snapped = welded.map((wall) => snapWallToNearestAxis(wall, AXIS_SNAP_TOLERANCE_DEG));
  return weldWallEndpoints(snapped, CORNER_WELD_DISTANCE_MM / 2);
}

/**
 * Converts one raw extraction result (image-pixel space) into `Wall`/`Opening` entities
 * in drawing millimetres, using the same `mmPerPixel` + origin the raster background was
 * placed with. Silently drops any wall or opening that's malformed or out of range rather
 * than throwing — a vision model's JSON is untrusted input, and one bad entry shouldn't
 * lose the rest of an otherwise-useful extraction. The converted walls are then
 * regularized (see `regularizeWalls`) to paper over the model's inherent pixel-reading
 * imprecision — real corners welded shut, real right angles made exact.
 */
export function convertExtractedFloorPlan(
  raw: RawExtractedFloorPlan,
  origin: Point,
  mmPerPixel: number,
): { walls: Wall[]; openings: Opening[] } {
  const pixelToMm = (px: [number, number]): Point => ({
    x: origin.x + px[0] * mmPerPixel,
    y: origin.y + px[1] * mmPerPixel,
  });

  const walls: Wall[] = [];
  const wallIdByRawIndex = new Map<number, string>();

  (Array.isArray(raw.walls) ? raw.walls : []).forEach((rawWall, index) => {
    if (!rawWall || !isPixelPoint(rawWall.a) || !isPixelPoint(rawWall.b)) return;
    const a = pixelToMm(rawWall.a);
    const b = pixelToMm(rawWall.b);
    if (a.x === b.x && a.y === b.y) return;

    const id = `wall-${Date.now()}-${wallCounter++}`;
    wallIdByRawIndex.set(index, id);
    walls.push({
      id,
      a,
      b,
      thicknessMm:
        isFiniteNumber(rawWall.thicknessPx) && rawWall.thicknessPx > 0
          ? rawWall.thicknessPx * mmPerPixel
          : DEFAULT_WALL_THICKNESS_MM,
    });
  });

  const openings: Opening[] = (Array.isArray(raw.openings) ? raw.openings : [])
    .filter(
      (rawOpening): rawOpening is RawExtractedOpening =>
        !!rawOpening &&
        (rawOpening.kind === 'door' || rawOpening.kind === 'window') &&
        wallIdByRawIndex.has(rawOpening.wallIndex) &&
        isFiniteNumber(rawOpening.positionFraction),
    )
    .map((rawOpening) => ({
      id: `opening-${Date.now()}-${openingCounter++}`,
      kind: rawOpening.kind as OpeningKind,
      wallId: wallIdByRawIndex.get(rawOpening.wallIndex)!,
      positionFraction: Math.max(0, Math.min(1, rawOpening.positionFraction)),
      widthMm:
        isFiniteNumber(rawOpening.widthPx) && rawOpening.widthPx > 0
          ? rawOpening.widthPx * mmPerPixel
          : DEFAULT_OPENING_WIDTH_MM,
    }));

  return { walls: regularizeWalls(walls), openings };
}

/** The point on a wall where an opening with this `positionFraction` sits, in mm. */
export function openingCenter(wall: Wall, positionFraction: number): Point {
  return {
    x: wall.a.x + (wall.b.x - wall.a.x) * positionFraction,
    y: wall.a.y + (wall.b.y - wall.a.y) * positionFraction,
  };
}
