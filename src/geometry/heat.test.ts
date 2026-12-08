import { describe, expect, it } from 'vitest';
import { allocateRequiredHeatW, requiredFlowLpmPer100m, zoneHeatOutputW } from './heat';

const settings = { houseHeatLossW: 6000, floorHeatingSharePct: 100, designIndoorTempC: 20, outdoorDesignTempC: -10 };
const zone = (areaM2: number, weight = 1, targetRoomTempC = 20) => ({ areaM2, weight, targetRoomTempC });

describe('allocateRequiredHeatW', () => {
  it('shares the house loss by area', () => {
    const [a, b] = allocateRequiredHeatW([zone(10), zone(30)], settings);
    expect(a).toBeCloseTo(1500);
    expect(b).toBeCloseTo(4500);
  });

  it('weights shift the split but the total is preserved at design temp', () => {
    const result = allocateRequiredHeatW([zone(10, 2), zone(10, 1)], settings);
    expect(result[0]).toBeCloseTo(4000);
    expect(result[1]).toBeCloseTo(2000);
  });

  it('scales a zone with a warmer target', () => {
    const [warm] = allocateRequiredHeatW([zone(10, 1, 24)], settings);
    expect(warm).toBeCloseTo(6000 * (34 / 30));
  });

  it('applies the floor heating share', () => {
    const [a] = allocateRequiredHeatW([zone(10)], { ...settings, floorHeatingSharePct: 50 });
    expect(a).toBeCloseTo(3000);
  });

  it('returns zeros when nothing can be allocated', () => {
    expect(allocateRequiredHeatW([zone(10)], { ...settings, houseHeatLossW: 0 })).toEqual([0]);
    expect(allocateRequiredHeatW([zone(0)], settings)).toEqual([0]);
  });
});

describe('requiredFlowLpmPer100m', () => {
  it('is the inverse of zoneHeatOutputW', () => {
    const rate = requiredFlowLpmPer100m(800, 80, 40, 35) as number;
    expect(zoneHeatOutputW(80, rate, 40, 35)).toBeCloseTo(800, 5);
  });

  it('returns null when it cannot be solved', () => {
    expect(requiredFlowLpmPer100m(500, 0, 40, 35)).toBeNull();
    expect(requiredFlowLpmPer100m(500, 80, 35, 35)).toBeNull();
  });
});
