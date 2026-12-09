import { describe, expect, it } from 'vitest';
import type { Opening, Wall } from '../types';
import { exteriorWallIds, isExteriorOpening } from './exteriorWalls';

const wall = (id: string, ax: number, ay: number, bx: number, by: number, thicknessMm = 300): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thicknessMm });
const house = [
  wall('n', 0, 0, 8000, 0),
  wall('e', 8000, 0, 8000, 6000),
  wall('s', 8000, 6000, 0, 6000),
  wall('w', 0, 6000, 0, 0),
  wall('mid', 4000, 0, 4000, 6000, 150),
  wall('cross', 4000, 3000, 8000, 3000, 150),
];

describe('exterior walls', () => {
  it('are the ones on the outline, not the partitions', () => {
    expect([...exteriorWallIds(house)].sort()).toEqual(['e', 'n', 's', 'w']);
  });

  it('count a wall drawn in several pieces, each piece being on the outline', () => {
    const pieces = [wall('n1', 0, 0, 4000, 0), wall('n2', 4000, 0, 8000, 0), ...house.slice(1)];
    expect([...exteriorWallIds(pieces)].sort()).toEqual(['e', 'n1', 'n2', 's', 'w']);
  });

  it('are none for no walls', () => {
    expect(exteriorWallIds([]).size).toBe(0);
  });
});

describe('exterior openings', () => {
  const exterior = exteriorWallIds(house);
  const open = (kind: 'door' | 'window', wallId: string, exteriorFlag?: boolean): Opening => ({ id: 'o', kind, wallId, positionFraction: 0.5, widthMm: 900, exterior: exteriorFlag });

  it('follow their wall unless a door is marked by hand', () => {
    expect(isExteriorOpening(open('window', 'n'), exterior)).toBe(true);
    expect(isExteriorOpening(open('door', 'n'), exterior)).toBe(true);
    expect(isExteriorOpening(open('door', 'mid'), exterior)).toBe(false);
    expect(isExteriorOpening(open('door', 'mid', true), exterior)).toBe(true);
    expect(isExteriorOpening(open('door', 'n', false), exterior)).toBe(false);
    // A portal has no door to count, unless it is marked as an outside door.
    expect(isExteriorOpening({ ...open('door', 'n'), doorType: 'opening' }, exterior)).toBe(false);
    expect(isExteriorOpening({ ...open('door', 'n', true), doorType: 'opening' }, exterior)).toBe(true);
  });

  it('ignore a hand mark on a window', () => {
    expect(isExteriorOpening(open('window', 'mid', true), exterior)).toBe(false);
  });
});
