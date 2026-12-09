import { describe, expect, it } from 'vitest';
import type { Opening, Wall } from '../types';
import { doorSwing, hingeFor, hingeSeenFrom, openingExtentMm, openingHeightMm, openingSillMm, swingSideFor, swingTowards } from './openingDimensions';

const door: Opening = { id: 'd', kind: 'door', wallId: 'w', positionFraction: 0.5, widthMm: 900 };
const window: Opening = { id: 'n', kind: 'window', wallId: 'w', positionFraction: 0.5, widthMm: 1200 };

describe('opening dimensions', () => {
  it('fall back to the standard size for the kind', () => {
    expect([openingHeightMm(door), openingSillMm(door)]).toEqual([2100, 0]);
    expect([openingHeightMm(window), openingSillMm(window)]).toEqual([1200, 900]);
  });

  it('take the opening\'s own height and raise when it has them, including a raise of zero', () => {
    expect([openingHeightMm({ ...window, heightMm: 1500 }), openingSillMm({ ...window, sillMm: 0 })]).toEqual([1500, 0]);
  });

  it('keep the cut inside the wall', () => {
    expect(openingExtentMm(window, 2600)).toEqual([900, 2100]);
    expect(openingExtentMm({ ...window, sillMm: 2000, heightMm: 1500 }, 2600)).toEqual([2000, 2600]);
    expect(openingExtentMm({ ...door, heightMm: 3000 }, 2600)).toEqual([0, 2600]);
    expect(openingExtentMm({ ...window, sillMm: 3000 }, 2600)).toEqual([2600, 2600]);
  });
});

describe('door swing', () => {
  // A square building, walls drawn clockwise; the top wall's normal points into the building (+y).
  const walls: Wall[] = [
    { id: 'top', a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, thicknessMm: 200 },
    { id: 'right', a: { x: 4000, y: 0 }, b: { x: 4000, y: 3000 }, thicknessMm: 200 },
    { id: 'bottom', a: { x: 4000, y: 3000 }, b: { x: 0, y: 3000 }, thicknessMm: 200 },
    { id: 'left', a: { x: 0, y: 3000 }, b: { x: 0, y: 0 }, thicknessMm: 200 },
  ];

  it('defaults to the +normal face and a hinge at the start', () => {
    expect(doorSwing(door)).toEqual({ side: 1, hinge: 'a' });
    expect(doorSwing({ swingSide: -1, hinge: 'b' })).toEqual({ side: -1, hinge: 'b' });
  });

  it('tells inside from outside by which way the wall faces out, on every wall', () => {
    for (const wall of walls) {
      const outside = swingSideFor(wall, walls, 'outside');
      const inside = swingSideFor(wall, walls, 'inside');
      expect(inside).toBe(-outside);
      expect(swingTowards(wall, walls, outside)).toBe('outside');
      expect(swingTowards(wall, walls, inside)).toBe('inside');
    }
    // The top wall's +normal points into the building, so opening outward is the -1 side.
    expect(swingSideFor(walls[0], walls, 'outside')).toBe(-1);
  });

  it('reads the hinge hand as seen from the side the door opens toward', () => {
    const top = walls[0];
    // Standing inside the building facing the top wall (looking up the plan), the wall's start (x = 0) is on the left.
    expect(hingeSeenFrom(top, { side: 1, hinge: 'a' })).toBe('left');
    expect(hingeSeenFrom(top, { side: 1, hinge: 'b' })).toBe('right');
    // From outside, looking the other way, the hands swap.
    expect(hingeSeenFrom(top, { side: -1, hinge: 'a' })).toBe('right');
    expect(hingeSeenFrom(top, { side: -1, hinge: 'b' })).toBe('left');
  });

  it('turns a hand back into the hinge end, for any wall direction and side', () => {
    for (const wall of walls) {
      for (const side of [1, -1] as const) {
        for (const hand of ['left', 'right'] as const) {
          expect(hingeSeenFrom(wall, { side, hinge: hingeFor(wall, side, hand) })).toBe(hand);
        }
      }
    }
  });
});
