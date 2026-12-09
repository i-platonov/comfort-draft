import { describe, expect, it } from 'vitest';
import type { Wall } from '../types';
import { placeOpeningOnWall } from './openingPlacement';

const top: Wall = { id: 'top', a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, thicknessMm: 300 };
const left: Wall = { id: 'left', a: { x: 0, y: 4000 }, b: { x: 0, y: 0 }, thicknessMm: 300 };

describe('placing an opening on a wall', () => {
  it('centres it on the pointer along the wall', () => {
    const placement = placeOpeningOnWall([top], { x: 1000, y: 40 }, 900, 100);
    expect(placement?.wallId).toBe('top');
    expect(placement?.positionFraction).toBeCloseTo(0.25, 9);
  });

  it('keeps the opening wholly inside the wall near an end', () => {
    expect(placeOpeningOnWall([top], { x: 50, y: 0 }, 900, 100)?.positionFraction).toBeCloseTo(450 / 4000, 9);
    expect(placeOpeningOnWall([top], { x: 3990, y: 0 }, 900, 100)?.positionFraction).toBeCloseTo(3550 / 4000, 9);
  });

  it('puts it in the middle of a wall shorter than itself', () => {
    const stub: Wall = { id: 's', a: { x: 0, y: 0 }, b: { x: 600, y: 0 }, thicknessMm: 150 };
    expect(placeOpeningOnWall([stub], { x: 100, y: 0 }, 900, 100)?.positionFraction).toBe(0.5);
  });

  it('is nothing when the pointer is too far from every wall', () => {
    // Half the thickness (150) plus the tolerance (100) is 250.
    expect(placeOpeningOnWall([top], { x: 1000, y: 300 }, 900, 100)).toBeNull();
    expect(placeOpeningOnWall([top], { x: 1000, y: 240 }, 900, 100)).not.toBeNull();
    expect(placeOpeningOnWall([], { x: 0, y: 0 }, 900, 100)).toBeNull();
  });

  it('reports which face of the wall the pointer is on', () => {
    // An eastward wall's normal points to +y.
    expect(placeOpeningOnWall([top], { x: 1000, y: 100 }, 900, 100)?.side).toBe(1);
    expect(placeOpeningOnWall([top], { x: 1000, y: -100 }, 900, 100)?.side).toBe(-1);
    // A northward wall's normal points to +x.
    expect(placeOpeningOnWall([left], { x: 100, y: 2000 }, 900, 100)?.side).toBe(1);
    expect(placeOpeningOnWall([left], { x: -100, y: 2000 }, 900, 100)?.side).toBe(-1);
  });

  it('chooses the nearest wall where two are close', () => {
    const near: Wall = { id: 'near', a: { x: 0, y: 200 }, b: { x: 4000, y: 200 }, thicknessMm: 100 };
    expect(placeOpeningOnWall([top, near], { x: 1000, y: 180 }, 900, 400)?.wallId).toBe('near');
    expect(placeOpeningOnWall([top, near], { x: 1000, y: 20 }, 900, 400)?.wallId).toBe('top');
  });

  it('works along the wall direction for a wall drawn backwards', () => {
    // `left` runs from y = 4000 to y = 0, so fraction 0 is at y = 4000.
    const placement = placeOpeningOnWall([left], { x: 20, y: 3000 }, 900, 100);
    expect(placement?.positionFraction).toBeCloseTo(0.25, 9);
  });
});
