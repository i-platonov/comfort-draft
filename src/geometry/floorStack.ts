import ClipperLib from 'clipper-lib';
import type { Point, Wall } from '../types';
import { cutWallRegions } from '../export/drawing/walls';

/**
 * How the floors of a building stack, for the heat loss: what lies under a floor and over it.
 * A floor's own floor loses heat to the ground only when nothing is built under it; under it
 * may instead be another floor — heated (heat passes only where rooms differ in temperature),
 * unheated (a cellar, tempered between indoors and out) — or, past the floor below's outline,
 * the outside air. Its ceiling likewise meets the floor above, or the roof space past it.
 */

/** A room of the adjoining floor: its clear outline and the temperature it is kept at. */
export interface StackRoom {
  polygon: Point[];
  temperatureC: number;
}

export interface FloorNeighbour {
  heated: boolean;
  /** The floor's outline: everything inside its outside walls, mm. */
  footprint: Point[][];
  rooms: StackRoom[];
}

export interface FloorContext {
  /** The floor under this one, or null where it stands on the ground. */
  below: FloorNeighbour | null;
  /** The floor over this one, or null where the roof space is over it. */
  above: FloorNeighbour | null;
  /** True for a floor below ground level: its outside walls are against the ground. */
  belowGround: boolean;
  /** Whether this floor is heated at all; an unheated floor has no heat loss of its own. */
  heated: boolean;
}

/** A surface of a room (its floor or its ceiling) split by what is on the other side of it, m². */
export interface SurfaceSplit {
  /** Over/under each room of the adjoining floor, with that room's temperature. */
  rooms: Array<{ areaM2: number; temperatureC: number }>;
  /** Over/under the adjoining floor but not one of its rooms: its walls. */
  structureM2: number;
  /** Past the adjoining floor's outline: outside air (under a floor) or the roof space (over a ceiling). */
  beyondM2: number;
}

const SCALE = 10; // clipper works in integers: 0.1 mm

function toPath(points: readonly Point[]) {
  const path = points.map((point) => ({ X: Math.round(point.x * SCALE), Y: Math.round(point.y * SCALE) }));
  return ClipperLib.Clipper.Orientation(path) ? path : path.reverse();
}

function ringAreaMm2(ring: ReadonlyArray<{ X: number; Y: number }>): number {
  let sum = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    sum += p.X * q.Y - q.X * p.Y;
  });
  return Math.abs(sum) / 2 / (SCALE * SCALE);
}

/** Area of a polygon's overlap with a set of polygons, mm². */
export function overlapAreaMm2(polygon: readonly Point[], others: ReadonlyArray<readonly Point[]>): number {
  if (polygon.length < 3 || others.length === 0) return 0;
  const clipper = new ClipperLib.Clipper();
  clipper.AddPaths([toPath(polygon)], ClipperLib.PolyType.ptSubject, true);
  clipper.AddPaths(others.filter((other) => other.length >= 3).map(toPath), ClipperLib.PolyType.ptClip, true);
  const tree = new ClipperLib.PolyTree();
  clipper.Execute(ClipperLib.ClipType.ctIntersection, tree, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return ClipperLib.JS.PolyTreeToExPolygons(tree).reduce(
    (sum, part) => sum + ringAreaMm2(part.outer) - part.holes.reduce((holes, hole) => holes + ringAreaMm2(hole), 0),
    0,
  );
}

/** The outline of a floor: the outer edge of its walls, rooms and walls inside it included. */
export function floorFootprint(walls: readonly Wall[]): Point[][] {
  return cutWallRegions([...walls], []).map(([outer]) => outer);
}

/** Split a room's floor or ceiling, of `areaM2`, by what the adjoining floor has on the other side. */
export function splitSurface(polygon: readonly Point[], areaM2: number, neighbour: FloorNeighbour): SurfaceSplit {
  const rooms = neighbour.rooms
    .map((room) => ({ areaM2: overlapAreaMm2(polygon, [room.polygon]) / 1e6, temperatureC: room.temperatureC }))
    .filter((room) => room.areaM2 > 0.005);
  const insideM2 = Math.min(areaM2, overlapAreaMm2(polygon, neighbour.footprint) / 1e6);
  const roomsM2 = Math.min(insideM2, rooms.reduce((sum, room) => sum + room.areaM2, 0));
  return { rooms, structureM2: insideM2 - roomsM2, beyondM2: Math.max(0, areaM2 - insideM2) };
}
