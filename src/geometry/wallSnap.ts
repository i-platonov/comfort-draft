import type { Point, Wall } from '../types';

/** How close, in screen pixels, a wall end has to come to another wall's end to snap onto it. */
export const WALL_SNAP_RADIUS_PX = 12;

/**
 * Where a wall point clicked at `point` should land: on the nearest existing wall end within
 * `radiusMm`, so walls drawn one after another meet at a shared corner (and their insulation
 * and masonry join up) instead of ending a hair short of each other. Otherwise `point` itself.
 */
export function snapToWallEnds(point: Point, walls: readonly Wall[], radiusMm: number): Point {
  let best: Point | null = null;
  let bestDistance = radiusMm;
  for (const wall of walls) {
    for (const end of [wall.a, wall.b]) {
      const distance = Math.hypot(end.x - point.x, end.y - point.y);
      if (distance <= bestDistance) {
        best = end;
        bestDistance = distance;
      }
    }
  }
  return best ? { x: best.x, y: best.y } : point;
}

/**
 * Where the wall being drawn from `start` ends with the pointer at `point`. Snapped to 90°, it runs
 * horizontally or vertically, whichever is nearer the pointer, and its end lines up with a wall end
 * within `radiusMm` along that line — so the last wall of a room closes squarely on its first corner.
 * Otherwise (or for the first point) it snaps onto a nearby wall end as before.
 */
export function wallEndPoint(start: Point | null, point: Point, walls: readonly Wall[], radiusMm: number, ortho: boolean): Point {
  if (!start || !ortho) return snapToWallEnds(point, walls, radiusMm);
  const horizontal = Math.abs(point.x - start.x) >= Math.abs(point.y - start.y);
  const end = horizontal ? { x: point.x, y: start.y } : { x: start.x, y: point.y };
  // Line the free coordinate up with the nearest wall end within reach of it.
  let best: number | null = null;
  let bestDistance = radiusMm;
  for (const wall of walls) {
    for (const corner of [wall.a, wall.b]) {
      const along = horizontal ? corner.x : corner.y;
      const distance = Math.abs(along - (horizontal ? end.x : end.y));
      if (distance <= bestDistance) {
        best = along;
        bestDistance = distance;
      }
    }
  }
  if (best === null) return end;
  return horizontal ? { x: best, y: end.y } : { x: end.x, y: best };
}
