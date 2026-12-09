import { cutWallRegions } from '../export/drawing/walls';
import type { Opening, Point, Wall } from '../types';

/** A wall counts as outside if its centreline lies within its half-thickness (plus this) of the building's outline. */
const OUTLINE_TOLERANCE_MM = 5;

function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

/**
 * The walls that form the building's outer skin: those whose middle lies on the outline of
 * all the walls merged together (the outer face of an outside wall is its own half-thickness
 * from its centreline; an inside wall is nowhere near it).
 */
export function exteriorWallIds(walls: readonly Wall[]): Set<string> {
  const outlines = cutWallRegions([...walls], []).map(([outer]) => outer);
  const ids = new Set<string>();
  for (const wall of walls) {
    const middle = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 };
    const reach = wall.thicknessMm / 2 + OUTLINE_TOLERANCE_MM;
    const onOutline = outlines.some((ring) => ring.some((p, i) => distanceToSegment(middle, p, ring[(i + 1) % ring.length]) <= reach));
    if (onOutline) ids.add(wall.id);
  }
  return ids;
}

/**
 * Whether an opening is in the building's outer skin. A door can be marked outside or inside
 * by hand; otherwise, like a window, it is outside when its wall is. `exterior` is the result
 * of `exteriorWallIds` for the same walls, passed in so it is worked out once for many openings.
 */
export function isExteriorOpening(opening: Opening, exterior: ReadonlySet<string>): boolean {
  if (opening.kind === 'door' && opening.exterior !== undefined) return opening.exterior;
  // A portal has no door to count as an outside door, unless it is marked as one.
  if (opening.kind === 'door' && opening.doorType === 'opening') return false;
  return exterior.has(opening.wallId);
}
