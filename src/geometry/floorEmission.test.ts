import { describe, expect, it } from 'vitest';
import { floorEmissionCoefficient, floorOutputAtFlowW, flowForFloorOutputLpm, maxFloorOutputW } from './floorEmission';
import { requiredFlowLpmPer100m, zoneHeatOutputW } from './heat';

const floor = { areaM2: 10, spacingMm: 150, roomTempC: 20 };

describe('floorEmission', () => {
  it('reads the coefficient off the spacing, interpolating and holding at the ends', () => {
    expect(floorEmissionCoefficient(150)).toBeCloseTo(5.8);
    expect(floorEmissionCoefficient(125)).toBeCloseTo(6.15);
    expect(floorEmissionCoefficient(20)).toBeCloseTo(7.2);
    expect(floorEmissionCoefficient(500)).toBeCloseTo(4.0);
  });

  it('gives nothing when the supply is no warmer than the room', () => {
    expect(floorOutputAtFlowW(floor, 5, 20)).toBe(0);
    expect(floorOutputAtFlowW(floor, 5, 18)).toBe(0);
    expect(maxFloorOutputW(floor, 19)).toBe(0);
    // The water-side figure alone would still claim heat from a 19/15 °C loop.
    expect(zoneHeatOutputW(100, 2, 19, 15)).toBeGreaterThan(0);
    expect(zoneHeatOutputW(100, 2, 19, 15, floor)).toBe(0);
  });

  it('rises with the flow towards K·A·(supply − room) but never past it', () => {
    const max = maxFloorOutputW(floor, 35); // 10 m² × 5.8 × 15 K
    expect(max).toBeCloseTo(870);
    const slow = floorOutputAtFlowW(floor, 0.5, 35);
    const fast = floorOutputAtFlowW(floor, 20, 35);
    expect(slow).toBeLessThan(fast);
    expect(fast).toBeLessThan(max);
    expect(fast).toBeGreaterThan(max * 0.95);
  });

  it('finds the flow for an output the floor can give, and none for one it cannot', () => {
    const flow = flowForFloorOutputLpm(floor, 600, 35)!;
    expect(floorOutputAtFlowW(floor, flow, 35)).toBeCloseTo(600, 3);
    expect(flowForFloorOutputLpm(floor, 900, 35)).toBeNull();
    expect(requiredFlowLpmPer100m(900, 100, 35, 30, floor)).toBeNull();
  });

  it('sizes the flow for the floor where the water-side spread alone would ask too little', () => {
    // 600 W over a 5 K spread needs 1.72 L/min; with only 15 K between water and room the floor needs more.
    const waterOnly = requiredFlowLpmPer100m(600, 100, 35, 30)!;
    const withFloor = requiredFlowLpmPer100m(600, 100, 35, 30, floor)!;
    expect(withFloor).toBeGreaterThanOrEqual(waterOnly);
    expect(zoneHeatOutputW(100, withFloor, 35, 30, floor)).toBeGreaterThanOrEqual(600 - 0.01);
  });
});
