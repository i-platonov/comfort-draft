import { describe, expect, it } from 'vitest';
import type { VentDeflector, Zone } from '../../types';
import { pipeVolumeLitres, zoneHeatOutputW } from '../heat';
import { heatingTotals, ventTotals, zonePipeLengthM, zoneQuantities } from '../quantities';

function zone(overrides: Partial<Zone>): Zone {
  return {
    id: 'z',
    name: 'Z',
    color: '#000',
    polygon: { points: [] },
    floorElevationMm: 0,
    ceilingHeightMm: 2400,
    spacingMm: 150,
    paddingMm: 100,
    flowLpmPer100m: 2,
    targetRoomTempC: 20,
    heatLossWeight: 1,
    connectionCorner: 'bottom-left',
    startDirection: 'vertical',
    spiral: null,
    spiralOverride: null,
    spiralLengthMm: 0,
    leaderLengthMm: 0,
    areaMm2: 0,
    leaderWaypoints: null,
    manifoldPortOffsetMm: null,
    manifoldId: null,
    mergedIntoZoneId: null,
    ...overrides,
  };
}

function deflector(overrides: Partial<VentDeflector>): VentDeflector {
  return {
    id: 'd',
    name: 'D',
    position: { x: 0, y: 0 },
    ductType: 'supply',
    airflowM3h: 25,
    airflowLabelPosition: 'top',
    distributionBoxId: null,
    ductWaypoints: null,
    ductLengthMm: 0,
    ...overrides,
  };
}

const temps = { supplyTempC: 35, returnTempC: 30 };

describe('zone quantities', () => {
  it('counts the spiral and the leader pair as one tube length', () => {
    expect(zonePipeLengthM({ spiralLengthMm: 60_000, leaderLengthMm: 15_000 })).toBe(75);
  });

  it('derives flow, heat and W/m² from that length', () => {
    const q = zoneQuantities(zone({ spiralLengthMm: 80_000, leaderLengthMm: 20_000, areaMm2: 10_000_000 }), temps);
    expect(q.pipeLengthM).toBe(100);
    expect(q.areaM2).toBe(10);
    expect(q.flowLpm).toBe(2);
    expect(q.heatW).toBeCloseTo(zoneHeatOutputW(100, 2, 35, 30));
    expect(q.wPerM2).toBeCloseTo(q.heatW / 10);
  });

  it('reports 0 W/m² for a zone with no area rather than dividing by zero', () => {
    expect(zoneQuantities(zone({ spiralLengthMm: 1000 }), temps).wPerM2).toBe(0);
  });
});

describe('heatingTotals', () => {
  it('sums every zone and sizes the water volume from the whole tube length', () => {
    const zones = [
      zone({ spiralLengthMm: 50_000, leaderLengthMm: 10_000, areaMm2: 8_000_000 }),
      zone({ spiralLengthMm: 30_000, leaderLengthMm: 10_000, areaMm2: 4_000_000 }),
    ];
    const totals = heatingTotals(zones, temps, 16);
    expect(totals.totalPipeM).toBe(100);
    expect(totals.totalAreaM2).toBe(12);
    expect(totals.totalFlowLpm).toBeCloseTo(2);
    expect(totals.totalVolumeL).toBeCloseTo(pipeVolumeLitres(100, 16));
  });
});

describe('ventTotals', () => {
  it('splits airflow by duct type and sums every duct length', () => {
    const totals = ventTotals([
      deflector({ airflowM3h: 30, ductLengthMm: 4000 }),
      deflector({ airflowM3h: 20, ductLengthMm: 2500 }),
      deflector({ ductType: 'extract', airflowM3h: 45, ductLengthMm: 3500 }),
    ]);
    expect(totals).toEqual({
      supplyCount: 2,
      extractCount: 1,
      totalSupplyM3h: 50,
      totalExtractM3h: 45,
      totalDuctLengthM: 10,
    });
  });
});
