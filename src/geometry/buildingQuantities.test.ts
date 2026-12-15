import { describe, expect, it } from 'vitest';
import type { Wall } from '../types';
import { DEFAULT_CONSTRUCTION } from '../state/construction';
import { buildingQuantities, floorAreaM2 } from './buildingQuantities';

const wall = (id: string, ax: number, ay: number, bx: number, by: number): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thicknessMm: 200 });
/** A 6 × 4 m room measured to the wall centres, so 5.8 × 3.8 m clear. */
const room = [wall('n', 0, 0, 6000, 0), wall('e', 6000, 0, 6000, 4000), wall('s', 6000, 4000, 0, 4000), wall('w', 0, 4000, 0, 0)];

describe('floor area', () => {
  it('is the clear area inside the walls', () => {
    const { areaM2, enclosed } = floorAreaM2(room);
    expect(enclosed).toBe(true);
    expect(areaM2).toBeCloseTo(5.8 * 3.8, 6);
  });

  it('adds up the rooms when partitions divide the building', () => {
    const divided = [...room, wall('p', 3000, 0, 3000, 4000)];
    // Two rooms, 2.8 + 2.8 m wide (a 200 mm partition between them), 3.8 m deep.
    expect(floorAreaM2(divided).areaM2).toBeCloseTo((2.9 - 0.1) * 3.8 * 2, 6);
  });

  it('is not changed by a doorway in a wall', () => {
    expect(floorAreaM2(room).areaM2).toBeCloseTo(5.8 * 3.8, 6);
  });

  it('falls back to the outline when the walls enclose nothing, and is zero with no walls', () => {
    const open = room.slice(0, 3);
    const { areaM2, enclosed } = floorAreaM2(open);
    expect(enclosed).toBe(false);
    expect(areaM2).toBeGreaterThan(0);
    expect(floorAreaM2([])).toEqual({ areaM2: 0, enclosed: false });
  });
});

describe('building quantities', () => {
  const area = 5.8 * 3.8;

  it('has no insulation until some is set', () => {
    const q = buildingQuantities(room, DEFAULT_CONSTRUCTION);
    expect(q.floorInsulation).toBeNull();
    expect(q.ceilingInsulation).toBeNull();
    expect(q.ceilingAreaM2).toBeCloseTo(area, 6);
    expect(q.ceilingAreaIsManual).toBe(false);
  });

  it('measures floor insulation over the floor area, and its volume by its thickness', () => {
    const q = buildingQuantities(room, { ...DEFAULT_CONSTRUCTION, floorInsulation: { material: 'greyEps', thicknessMm: 150 } });
    expect(q.floorInsulation?.areaM2).toBeCloseTo(area, 6);
    expect(q.floorInsulation?.volumeM3).toBeCloseTo(area * 0.15, 6);
    expect(q.floorInsulation?.board).toEqual({ material: 'greyEps', thicknessMm: 150 });
  });

  it('takes the ceiling area from the floor unless one is given, and insulates that area', () => {
    const auto = buildingQuantities(room, { ...DEFAULT_CONSTRUCTION, ceiling: { areaSqM: null, slopeDeg: 0, insulation: { material: 'glassWool', thicknessMm: 300 } } });
    expect(auto.ceilingInsulation?.areaM2).toBeCloseTo(area, 6);
    const manual = buildingQuantities(room, { ...DEFAULT_CONSTRUCTION, ceiling: { areaSqM: 100, slopeDeg: 0, insulation: { material: 'glassWool', thicknessMm: 300 } } });
    expect(manual.ceilingAreaM2).toBe(100);
    expect(manual.ceilingAreaIsManual).toBe(true);
    expect(manual.ceilingInsulation?.volumeM3).toBeCloseTo(30, 9);
    // The floor area itself is not affected by the ceiling figure.
    expect(manual.floorAreaM2).toBeCloseTo(area, 6);
  });
});

describe('plinth insulation quantities', () => {
  const settings = { ...DEFAULT_CONSTRUCTION, soklHeightMm: 300, plinthInsulation: { material: 'xps' as const, thicknessMm: 100 } };

  it('covers the foot of the outside walls only, ends included', () => {
    // Four outside walls of 6 and 4 m, 200 thick: each a length plus a thickness long, 0.3 m tall.
    const perimeter = (6.2 + 4.2) * 2;
    const q = buildingQuantities(room, settings);
    expect(q.plinthInsulation?.areaM2).toBeCloseTo(perimeter * 0.3, 6);
    expect(q.plinthInsulation?.volumeM3).toBeCloseTo(q.plinthInsulation!.areaM2 * 0.1, 9);
    expect(q.plinthInsulation?.board).toEqual({ material: 'xps', thicknessMm: 100 });
  });

  it('leaves out a partition, which is not on the outside', () => {
    const withPartition = [...room, wall('p', 3000, 0, 3000, 4000)];
    expect(buildingQuantities(withPartition, settings).plinthInsulation?.areaM2).toBeCloseTo(buildingQuantities(room, settings).plinthInsulation!.areaM2, 9);
  });

  it('takes out a door that opens to the floor, but not a window above the plinth', () => {
    const door = { id: 'd', kind: 'door' as const, wallId: 'n', positionFraction: 0.5, widthMm: 1000 };
    const window = { id: 'w', kind: 'window' as const, wallId: 'n', positionFraction: 0.5, widthMm: 1000 };
    const without = buildingQuantities(room, settings).plinthInsulation!.areaM2;
    expect(buildingQuantities(room, settings, [door]).plinthInsulation!.areaM2).toBeCloseTo(without - 1 * 0.3, 9);
    expect(buildingQuantities(room, settings, [window]).plinthInsulation!.areaM2).toBeCloseTo(without, 9);
  });

  it('is none without insulation, or without a plinth', () => {
    expect(buildingQuantities(room, { ...settings, plinthInsulation: null }).plinthInsulation).toBeNull();
    expect(buildingQuantities(room, { ...settings, soklHeightMm: 0 }).plinthInsulation?.areaM2 ?? 0).toBe(0);
  });
});
