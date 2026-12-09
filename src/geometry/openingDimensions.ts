import type { Opening, Wall } from '../types';
import { outwardSide } from './wallInsulation';

/**
 * An opening's size and, for a door, its swing. The model stores each as optional so older
 * projects, and openings never touched, keep the standard sizes below.
 */

export const OPENING_DEFAULTS = {
  door: { heightMm: 2100, sillMm: 0 },
  window: { heightMm: 1200, sillMm: 900 },
} as const;

export function openingHeightMm(opening: Pick<Opening, 'kind' | 'heightMm'>): number {
  return opening.heightMm ?? OPENING_DEFAULTS[opening.kind].heightMm;
}

export function openingSillMm(opening: Pick<Opening, 'kind' | 'sillMm'>): number {
  return opening.sillMm ?? OPENING_DEFAULTS[opening.kind].sillMm;
}

/**
 * The vertical extent an opening cuts in a wall of the given height, `[bottom, top]` in mm
 * above the floor, kept inside the wall.
 */
export function openingExtentMm(opening: Pick<Opening, 'kind' | 'heightMm' | 'sillMm'>, wallHeightMm: number): [number, number] {
  const bottom = Math.min(Math.max(openingSillMm(opening), 0), wallHeightMm);
  const top = Math.min(bottom + openingHeightMm(opening), wallHeightMm);
  return [bottom, top];
}

export interface DoorSwing {
  /** The face the leaf opens toward: the sign of the wall's normal. */
  side: 1 | -1;
  /** The end of the opening the hinge is at. */
  hinge: 'a' | 'b';
}

export function doorSwing(opening: Pick<Opening, 'swingSide' | 'hinge'>): DoorSwing {
  return { side: opening.swingSide ?? 1, hinge: opening.hinge ?? 'a' };
}

/** Whether a swing side is toward the inside or the outside of the building, judged by which way the wall faces out. */
export function swingTowards(wall: Wall, walls: readonly Wall[], side: 1 | -1): 'inside' | 'outside' {
  return side === outwardSide(wall, walls) ? 'outside' : 'inside';
}

/** The swing side that opens toward the inside or outside. */
export function swingSideFor(wall: Wall, walls: readonly Wall[], towards: 'inside' | 'outside'): 1 | -1 {
  const outward = outwardSide(wall, walls);
  return towards === 'outside' ? outward : outward === 1 ? -1 : 1;
}

/** Which hand the hinge is on, seen standing on the side the door opens toward, facing the wall. */
export function hingeSeenFrom(wall: Wall, swing: DoorSwing): 'left' | 'right' {
  const length = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) || 1;
  const u = { x: (wall.b.x - wall.a.x) / length, y: (wall.b.y - wall.a.y) / length };
  const n = { x: -u.y, y: u.x };
  // Facing the wall from the swing side, in plan coordinates (y down): forward is -side·n, right-hand is (-forward.y, forward.x).
  const forward = { x: -swing.side * n.x, y: -swing.side * n.y };
  const right = { x: -forward.y, y: forward.x };
  const hingeDir = swing.hinge === 'a' ? { x: -u.x, y: -u.y } : u;
  return hingeDir.x * right.x + hingeDir.y * right.y > 0 ? 'right' : 'left';
}

/** The hinge end that puts the hinge on the given hand, seen from the side the door opens toward. */
export function hingeFor(wall: Wall, side: 1 | -1, hand: 'left' | 'right'): 'a' | 'b' {
  return hingeSeenFrom(wall, { side, hinge: 'a' }) === hand ? 'a' : 'b';
}
