import { describe, expect, it } from 'vitest';
import type { Opening, Wall } from '../../../types';
import { cutWallRegions, openingSymbolParts } from '../walls';

const wall: Wall = { id: 'w', a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, thicknessMm: 200 };
const door: Opening = { id: 'd', kind: 'door', wallId: 'w', positionFraction: 0.5, widthMm: 900 };
const window: Opening = { id: 'n', kind: 'window', wallId: 'w', positionFraction: 0.25, widthMm: 1200 };

describe('opening symbols', () => {
  it('gives a window three lines across its opening: both wall faces and the glazing between', () => {
    const parts = openingSymbolParts([wall], [window]);
    expect(parts).toHaveLength(3);
    expect(parts.every((part) => part.kind === 'line' && part.role === 'thin')).toBe(true);
    const ys = parts.map((part) => (part.kind === 'line' ? part.a.y : NaN)).sort((a, b) => a - b);
    expect(ys).toEqual([-100, 0, 100]);
  });

  it('gives a door an open leaf as wide as the door and a quarter-turn arc from its tip to the strike jamb', () => {
    const [leaf, arc] = openingSymbolParts([wall], [door]);
    expect(leaf.kind).toBe('line');
    if (leaf.kind !== 'line' || arc.kind !== 'arc') throw new Error('expected a leaf line and an arc');
    expect(Math.hypot(leaf.b.x - leaf.a.x, leaf.b.y - leaf.a.y)).toBeCloseTo(900, 9);
    expect(arc.radius).toBe(900);
    expect(arc.hinge).toEqual(leaf.a);
    expect(arc.from).toEqual(leaf.b);
    // Hinge to strike is the door's width, so the arc's ends are a quarter turn apart.
    expect(Math.hypot(arc.to.x - arc.hinge.x, arc.to.y - arc.hinge.y)).toBeCloseTo(900, 9);
  });

  it('skips openings whose wall is gone', () => {
    expect(openingSymbolParts([], [door])).toEqual([]);
  });
});

describe('cut wall regions', () => {
  it('merges walls into one outline and cuts openings out of it', () => {
    const whole = cutWallRegions([wall], []);
    expect(whole).toHaveLength(1);
    const cut = cutWallRegions([wall], [door]);
    // The door splits the wall into two separate pieces.
    expect(cut).toHaveLength(2);
  });
});
