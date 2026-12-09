import type { Point, Wall } from '../types';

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
