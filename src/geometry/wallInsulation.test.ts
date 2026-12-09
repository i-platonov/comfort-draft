import { describe, expect, it } from 'vitest';
import type { InsulationMaterial, Opening, Point, Wall } from '../types';
import { insulationStrips, outwardSide } from './wallInsulation';
import { isPointInPolygon } from './ventZones';

const wall = (id: string, a: Point, b: Point, layers: Array<[InsulationMaterial, number]> = [], side: 1 | -1 = 1): Wall => ({
  id,
  a,
  b,
  thicknessMm: 200,
  insulation: layers.length > 0 ? { side, layers: layers.map(([material, thicknessMm], index) => ({ id: `${id}-l${index}`, material, thicknessMm })) } : undefined,
});

/** A 4 × 3 m room of 200 mm walls, drawn clockwise from the top-left. */
function room(layers: Array<[InsulationMaterial, number]>): Wall[] {
  const corners: Point[] = [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }];
  const bare = corners.map((a, i) => wall(`w${i}`, a, corners[(i + 1) % 4]));
  return bare.map((w) => (layers.length === 0 ? w : { ...w, insulation: { side: outwardSide(w, bare), layers: layers.map(([material, thicknessMm], i) => ({ id: `${w.id}-l${i}`, material, thicknessMm })) } }));
}

const covered = (strips: ReturnType<typeof insulationStrips>, point: Point) => strips.some((strip) => isPointInPolygon(point, { points: strip.polygon }));

describe('outward side', () => {
  it('points away from the middle of the building for every wall of a room', () => {
    const walls = room([]);
    // Each wall's outward normal sign puts its face on the outside: top goes up (-y), right goes +x, bottom +y, left -x.
    const normal = (w: Wall) => ({ x: -(w.b.y - w.a.y), y: w.b.x - w.a.x });
    const outward = walls.map((w) => {
      const n = normal(w);
      const s = outwardSide(w, walls);
      return { x: Math.sign(n.x * s) || 0, y: Math.sign(n.y * s) || 0 };
    });
    expect(outward).toEqual([{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }]);
  });
});

describe('insulation strips', () => {
  it('makes none for walls without insulation', () => {
    expect(insulationStrips(room([]))).toEqual([]);
  });

  it('puts a layer against the wall face and the next one outside it', () => {
    const walls = [wall('top', { x: 0, y: 0 }, { x: 4000, y: 0 }, [['eps', 100], ['stoneWool', 50]], -1)];
    const [first, second] = insulationStrips(walls);
    const ys = (strip: typeof first) => [Math.min(...strip.polygon.map((p) => p.y)), Math.max(...strip.polygon.map((p) => p.y))];
    expect(ys(first)).toEqual([-200, -100]);
    expect(ys(second)).toEqual([-250, -200]);
    expect([first.material, second.material]).toEqual(['eps', 'stoneWool']);
    // Along the wall it covers the wall's own length and its square ends.
    expect(Math.min(...first.polygon.map((p) => p.x))).toBe(-100);
    expect(Math.max(...first.polygon.map((p) => p.x))).toBe(4100);
  });

  it('follows the face the wall asks for', () => {
    const inside = insulationStrips([wall('top', { x: 0, y: 0 }, { x: 4000, y: 0 }, [['eps', 100]], 1)]);
    expect(Math.min(...inside[0].polygon.map((p) => p.y))).toBe(100);
  });

  it('wraps the layers round the outside corners of an insulated room, with no notch', () => {
    const strips = insulationStrips(room([['eps', 100], ['stoneWool', 50]]));
    // Each corner has an outer cell for each layer: 100 mm of EPS, then 50 mm of wool, diagonally out from the wall corner.
    expect(covered(strips, { x: 4150, y: -150 })).toBe(true);
    expect(covered(strips, { x: -150, y: -150 })).toBe(true);
    expect(covered(strips, { x: 4150, y: 3150 })).toBe(true);
    expect(covered(strips, { x: -150, y: 3150 })).toBe(true);
    expect(covered(strips, { x: 4225, y: -225 })).toBe(true);
    // Nothing spills into the room or beyond the outer layer.
    expect(covered(strips, { x: 2000, y: 1500 })).toBe(false);
    expect(covered(strips, { x: 4300, y: -300 })).toBe(false);
    expect(covered(strips, { x: 2000, y: -260 })).toBe(false);
  });

  it('does not reach round a corner when the neighbour is bare', () => {
    const walls = room([]);
    walls[0] = wall('w0', walls[0].a, walls[0].b, [['eps', 100]], -1);
    const strips = insulationStrips(walls);
    expect(Math.max(...strips[0].polygon.map((p) => p.x))).toBe(4100);
    expect(covered(strips, { x: 4150, y: -150 })).toBe(false);
  });
});

describe('insulation at openings', () => {
  const top = wall('top', { x: 0, y: 0 }, { x: 4000, y: 0 }, [['eps', 100], ['stoneWool', 50]], -1);
  const window: Opening = { id: 'win', kind: 'window', wallId: 'top', positionFraction: 0.5, widthMm: 1000 };
  const door: Opening = { id: 'door', kind: 'door', wallId: 'top', positionFraction: 0.1, widthMm: 800 };
  const xs = (strip: { polygon: Point[] }) => [Math.min(...strip.polygon.map((p) => p.x)), Math.max(...strip.polygon.map((p) => p.x))];

  it('stops each layer at a window and starts again on the far side', () => {
    const strips = insulationStrips([top], [window]);
    const first = strips.filter((strip) => strip.layerId === 'top-l0').map(xs);
    expect(first).toEqual([[-100, 1500], [2500, 4100]]);
    expect(strips.filter((strip) => strip.layerId === 'top-l1').map(xs)).toEqual([[-100, 1500], [2500, 4100]]);
  });

  it('cuts every opening of the wall, in order along it', () => {
    const strips = insulationStrips([top], [window, door]).filter((strip) => strip.layerId === 'top-l0').map(xs);
    expect(strips).toEqual([[-100, 0], [800, 1500], [2500, 4100]]);
  });

  it('ignores openings of other walls and drops an opening that overlaps an earlier one', () => {
    const other: Opening = { id: 'x', kind: 'door', wallId: 'elsewhere', positionFraction: 0.5, widthMm: 900 };
    expect(insulationStrips([top], [other])).toHaveLength(2);
    const overlapping: Opening = { id: 'win2', kind: 'window', wallId: 'top', positionFraction: 0.55, widthMm: 1000 };
    expect(insulationStrips([top], [window, overlapping]).filter((strip) => strip.layerId === 'top-l0')).toHaveLength(2);
  });

  it('leaves a layer whole when the opening is wider than the wall run it sits on', () => {
    const wide: Opening = { id: 'wide', kind: 'door', wallId: 'top', positionFraction: 0.5, widthMm: 6000 };
    expect(insulationStrips([top], [wide])).toEqual([]);
  });
});
