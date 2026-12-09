import { describe, expect, it } from 'vitest';
import type { Wall } from '../types';
import { wallBuildUps } from './wallBuildUp';

const wall = (id: string, ax: number, ay: number, bx: number, by: number, extra: Partial<Wall> = {}): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thicknessMm: 300, ...extra });

describe('wall build-ups', () => {
  const insulated = { insulation: { side: -1 as const, layers: [{ id: 'l', material: 'eps' as const, thicknessMm: 100 }] } };
  const walls = [
    wall('n', 0, 0, 6000, 0, insulated),
    wall('e', 6000, 0, 6000, 4000),
    wall('s', 6000, 4000, 0, 4000),
    wall('w', 0, 4000, 0, 0),
    wall('p', 3000, 0, 3000, 4000, { thicknessMm: 150, ...insulated }),
  ];

  it('tell outside walls from partitions and list each one\'s layers and U', () => {
    const rows = wallBuildUps(walls, 0.2);
    expect(rows.map((row) => [row.wallId, row.outside])).toEqual([['n', true], ['e', true], ['s', true], ['w', true], ['p', false]]);
    expect(rows[0].layers).toEqual([{ material: 'eps', thicknessMm: 100, lambda: 0.038 }]);
    expect(rows[0].uValue).toBeCloseTo(1 / (0.13 + 1.5 + 0.1 / 0.038 + 0.04), 9);
    expect(rows[1].uValue).toBeCloseTo(1 / (0.13 + 1.5 + 0.04), 9);
    expect(rows[0]).toMatchObject({ number: 1, lengthM: 6, masonryLambda: 0.2 });
  });

  it('show an insulated wall the calculation does not count as outside', () => {
    const rows = wallBuildUps(walls, 0.2);
    expect(rows.filter((row) => !row.outside && row.layers.length > 0).map((row) => row.wallId)).toEqual(['p']);
  });
});
