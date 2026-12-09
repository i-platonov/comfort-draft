import { describe, expect, it } from 'vitest';
import type { Wall } from '../types';
import { snapToWallEnds, wallEndPoint } from './wallSnap';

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

describe('wallEndPoint', () => {
  const start = { x: 0, y: 0 };
  it('runs the wall straight across or down, whichever is nearer the pointer', () => {
    expect(wallEndPoint(start, { x: 4000, y: 300 }, [], 200, true)).toEqual({ x: 4000, y: 0 });
    expect(wallEndPoint(start, { x: -250, y: 3000 }, [], 200, true)).toEqual({ x: 0, y: 3000 });
  });
  it('lines the end up with a nearby wall corner, so a room closes squarely', () => {
    const first = { id: 'w', a: { x: 0, y: 0 }, b: { x: 5000, y: 0 }, thicknessMm: 300 } as Wall;
    // Drawing the last wall back toward x = 0 from (5000, 4000), released a little short.
    expect(wallEndPoint({ x: 5000, y: 4000 }, { x: 120, y: 4100 }, [first], 200, true)).toEqual({ x: 0, y: 4000 });
  });
  it('draws at any angle, snapping only onto wall ends, when snapping is off or for the first point', () => {
    expect(wallEndPoint(start, { x: 4000, y: 300 }, [], 200, false)).toEqual({ x: 4000, y: 300 });
    expect(wallEndPoint(null, { x: 4000, y: 300 }, [], 200, true)).toEqual({ x: 4000, y: 300 });
  });
});
