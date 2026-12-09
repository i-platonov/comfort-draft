import type { Point, Wall } from '../types';

/** The standard width of a new door or window, mm. */
export const DEFAULT_OPENING_WIDTH_MM = { door: 900, window: 1200 } as const;

/** The size of a new roof window: a common 78 × 118 cm. */
export const DEFAULT_SKYLIGHT_SIZE_MM = { widthMm: 780, heightMm: 1180 } as const;

export interface OpeningPlacement {
  wallId: string;
  /** 0 (at the wall's `a` end) to 1 (at `b`): where the opening's centre goes. */
  positionFraction: number;
  /** Which face of the wall the pointer is on: the sign of the wall's normal. A door opens toward it. */
  side: 1 | -1;
}

/**
 * Where an opening of `widthMm` would go if placed with the pointer at `point`: on the nearest
 * wall the pointer is over (within the wall's half-thickness plus `toleranceMm`), centred on the
 * pointer's position along it but kept wholly inside the wall. Null when no wall is close enough.
 */
export function placeOpeningOnWall(walls: readonly Wall[], point: Point, widthMm: number, toleranceMm: number): OpeningPlacement | null {
  let best: { placement: OpeningPlacement; distance: number } | null = null;
  for (const wall of walls) {
    const dx = wall.b.x - wall.a.x;
    const dy = wall.b.y - wall.a.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    const u = { x: dx / length, y: dy / length };
    const n = { x: -u.y, y: u.x };
    const along = (point.x - wall.a.x) * u.x + (point.y - wall.a.y) * u.y;
    const across = (point.x - wall.a.x) * n.x + (point.y - wall.a.y) * n.y;
    // Distance to the segment itself, not its infinite line.
    const clamped = Math.max(0, Math.min(length, along));
    const distance = Math.hypot(along - clamped, across);
    if (distance > wall.thicknessMm / 2 + toleranceMm) continue;
    const half = widthMm / 2;
    // A wall too short for the opening gets it in the middle; otherwise it is kept inside.
    const centre = length <= widthMm ? length / 2 : Math.max(half, Math.min(length - half, along));
    if (!best || distance < best.distance) {
      best = { placement: { wallId: wall.id, positionFraction: centre / length, side: across < 0 ? -1 : 1 }, distance };
    }
  }
  return best?.placement ?? null;
}
