import { describe, expect, it } from 'vitest';
import type { Wall } from '../types';
import { snapToWallEnds } from './wallSnap';

const walls: Wall[] = [
  { id: 'a', a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, thicknessMm: 150 },
  { id: 'b', a: { x: 4000, y: 0 }, b: { x: 4000, y: 3000 }, thicknessMm: 150 },
];

describe('snapToWallEnds', () => {
  it('lands on the nearest wall end within the radius', () => {
    expect(snapToWallEnds({ x: 3990, y: 12 }, walls, 50)).toEqual({ x: 4000, y: 0 });
    expect(snapToWallEnds({ x: 20, y: -10 }, walls, 50)).toEqual({ x: 0, y: 0 });
  });

  it('leaves a point alone when no end is close enough, or there are no walls', () => {
    expect(snapToWallEnds({ x: 2000, y: 0 }, walls, 50)).toEqual({ x: 2000, y: 0 });
    expect(snapToWallEnds({ x: 5, y: 5 }, [], 50)).toEqual({ x: 5, y: 5 });
  });

  it('returns a fresh point, so editing it cannot move the wall it snapped to', () => {
    const snapped = snapToWallEnds({ x: 1, y: 1 }, walls, 50);
    expect(snapped).not.toBe(walls[0].a);
  });
});
