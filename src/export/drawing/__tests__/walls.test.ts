import { describe, expect, it } from 'vitest';
import type { Opening, Wall } from '../../../types';
import { cutWallRegions, openingSymbolParts } from '../walls';
import type { OpeningSymbolPart } from '../walls';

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

  it('draws nothing in a portal, just the gap', () => {
    expect(openingSymbolParts([wall], [{ ...door, doorType: 'opening' }])).toEqual([]);
  });

  it('draws a pocket door closed across the middle of the wall, and its pocket inside the wall toward the end it slides to', () => {
    const [leaf, pocket] = openingSymbolParts([wall], [{ ...door, doorType: 'pocket', hinge: 'b' }]) as Extract<OpeningSymbolPart, { kind: 'line' }>[];
    // The opening spans x 1550–2450 on the wall's centreline.
    expect([leaf.a, leaf.b]).toEqual([{ x: 1550, y: 0 }, { x: 2450, y: 0 }]);
    expect(leaf.role).toBe('outline');
    expect([pocket.a, pocket.b]).toEqual([{ x: 2450, y: 0 }, { x: 3350, y: 0 }]);
  });

  it('draws a sliding door on its face, lapping the jambs, and again moved a door\'s width along when open', () => {
    const [closed, open] = openingSymbolParts([wall], [{ ...door, doorType: 'sliding', swingSide: -1, hinge: 'a' }]) as Extract<OpeningSymbolPart, { kind: 'line' }>[];
    expect(closed.a.y).toBe(-130);
    expect([closed.a.x, closed.b.x]).toEqual([1500, 2500]);
    expect(open.a.y).toBe(-160);
    expect([open.a.x, open.b.x]).toEqual([600, 1600]);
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

/** The centre an SVG arc (radius r, small arc) with this sweep flag is drawn about, per the SVG spec's endpoint-to-centre conversion. */
function svgArcCentre(arc: Extract<OpeningSymbolPart, { kind: 'arc' }>): { x: number; y: number } {
  const { from, to, radius, sweep } = arc;
  const hx = (from.x - to.x) / 2;
  const hy = (from.y - to.y) / 2;
  const factor = Math.sqrt(Math.max(0, (radius * radius - hx * hx - hy * hy) / (hx * hx + hy * hy)));
  // Small arc (large-arc flag 0): the sign is - when the sweep flag is 0 ... see SVG 1.1 F.6.5.
  const sign = sweep === 0 ? -1 : 1;
  return { x: sign * factor * hy + (from.x + to.x) / 2, y: sign * factor * -hx + (from.y + to.y) / 2 };
}

describe('door swing', () => {
  const walls: Wall[] = [
    { id: 'east', a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, thicknessMm: 200 },
    { id: 'south', a: { x: 0, y: 0 }, b: { x: 0, y: 4000 }, thicknessMm: 200 },
    { id: 'slant', a: { x: 0, y: 0 }, b: { x: 3000, y: 2000 }, thicknessMm: 200 },
  ];
  const doorOn = (wallId: string, swingSide?: 1 | -1, hinge?: 'a' | 'b'): Opening => ({ id: 'd', kind: 'door', wallId, positionFraction: 0.5, widthMm: 900, swingSide, hinge });

  it('opens to the +normal face, hinged at the start, unless told otherwise', () => {
    const [leaf] = openingSymbolParts([walls[0]], [doorOn('east')]);
    if (leaf.kind !== 'line') throw new Error('expected the leaf line');
    // Normal of an eastward wall points to +y; hinge at the start end (x = 2000 - 450).
    expect(leaf.a).toEqual({ x: 1550, y: 100 });
    expect(leaf.b).toEqual({ x: 1550, y: 1000 });
  });

  it('opens to the other face when asked', () => {
    const [leaf] = openingSymbolParts([walls[0]], [doorOn('east', -1)]);
    if (leaf.kind !== 'line') throw new Error('expected the leaf line');
    expect(leaf.a).toEqual({ x: 1550, y: -100 });
    expect(leaf.b).toEqual({ x: 1550, y: -1000 });
  });

  it('hinges at the other end when asked', () => {
    const [leaf] = openingSymbolParts([walls[0]], [doorOn('east', 1, 'b')]);
    if (leaf.kind !== 'line') throw new Error('expected the leaf line');
    expect(leaf.a).toEqual({ x: 2450, y: 100 });
    expect(leaf.b).toEqual({ x: 2450, y: 1000 });
  });

  it('draws the swing arc about the hinge for every combination, on every wall direction', () => {
    for (const wall of walls) {
      for (const side of [1, -1] as const) {
        for (const hinge of ['a', 'b'] as const) {
          const [, arc] = openingSymbolParts([wall], [doorOn(wall.id, side, hinge)]);
          if (arc.kind !== 'arc') throw new Error('expected the arc');
          const centre = svgArcCentre(arc);
          expect(centre.x).toBeCloseTo(arc.hinge.x, 6);
          expect(centre.y).toBeCloseTo(arc.hinge.y, 6);
        }
      }
    }
  });
});
