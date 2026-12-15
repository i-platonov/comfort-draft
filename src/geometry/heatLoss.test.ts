import { describe, expect, it } from 'vitest';
import type { ConstructionSettings, Opening, VentDeflector, Wall } from '../types';
import { DEFAULT_CONSTRUCTION } from '../state/construction';
import { ASSUMED_U, INSULATION_LAMBDA, RING_BEAM_CONCRETE_LAMBDA, ROOF_SPACE_B, calculateHeatLoss, groundFactor, wallU } from './heatLoss';

const wall = (id: string, ax: number, ay: number, bx: number, by: number, extra: Partial<Wall> = {}): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thicknessMm: 300, ...extra });
/** A 6 × 4 m room to the wall centres, 300 mm walls: 5.7 × 3.7 m clear inside. */
const room = [wall('n', 0, 0, 6000, 0), wall('e', 6000, 0, 6000, 4000), wall('s', 6000, 4000, 0, 4000), wall('w', 0, 4000, 0, 0)];
const clearArea = 5.7 * 3.7;

/** The defaults with no plinth insulation, no thermal bridges and natural ventilation, to check one thing at a time. */
const plain: ConstructionSettings = {
  ...DEFAULT_CONSTRUCTION,
  soklHeightMm: 0,
  thermal: { ...DEFAULT_CONSTRUCTION.thermal, thermalBridgeU: 0, ventilation: 'natural', airChangePerH: 0.5, n50: 1.5, meanAnnualTempC: 8, masonryLambda: 0.2 },
};
const run = (overrides: Partial<Parameters<typeof calculateHeatLoss>[0]> = {}) =>
  calculateHeatLoss({ walls: room, openings: [], skylights: [], deflectors: [], construction: plain, indoorC: 20, outdoorC: -10, ...overrides });
const element = (result: ReturnType<typeof calculateHeatLoss>, key: string) => result.elements.find((e) => e.key === key);

describe('U of a wall', () => {
  it('adds up the surface resistances, the masonry and each insulation layer', () => {
    const bare = wallU(wall('x', 0, 0, 1, 0), 0.2);
    expect(bare).toBeCloseTo(1 / (0.13 + 0.3 / 0.2 + 0.04), 9);
    const insulated = wallU(wall('x', 0, 0, 1, 0, { insulation: { side: 1, layers: [{ id: 'a', material: 'eps', thicknessMm: 100 }, { id: 'b', material: 'stoneWool', thicknessMm: 50 }] } }), 0.2);
    expect(insulated).toBeCloseTo(1 / (0.13 + 1.5 + 0.1 / INSULATION_LAMBDA.eps + 0.05 / INSULATION_LAMBDA.stoneWool + 0.04), 9);
  });

  it('uses a layer\'s own λ where it has one', () => {
    const own = wallU(wall('x', 0, 0, 1, 0, { insulation: { side: 1, layers: [{ id: 'a', material: 'eps', thicknessMm: 100, lambda: 0.032 }] } }), 0.2);
    expect(own).toBeCloseTo(1 / (0.13 + 1.5 + 0.1 / 0.032 + 0.04), 9);
  });

  it('uses the wall\'s material, or its own λ, before the project default', () => {
    expect(wallU(wall('x', 0, 0, 1, 0, { material: 'porotherm30' }), 0.9)).toBeCloseTo(1 / (0.13 + 0.3 / 0.14 + 0.04), 9);
    expect(wallU(wall('x', 0, 0, 1, 0, { material: 'porotherm30', lambda: 0.12 }), 0.9)).toBeCloseTo(1 / (0.13 + 0.3 / 0.12 + 0.04), 9);
  });

  it('takes the plinth board in place of the wall insulation', () => {
    const insulated = wall('x', 0, 0, 1, 0, { insulation: { side: 1, layers: [{ id: 'a', material: 'eps', thicknessMm: 100 }] } });
    expect(wallU(insulated, 0.2, { material: 'xps', thicknessMm: 120 })).toBeCloseTo(1 / (0.13 + 1.5 + 0.12 / INSULATION_LAMBDA.xps + 0.04), 9);
  });
});

describe('transmission heat loss', () => {
  it('loses through the outside walls, the floor (tempered by the ground) and the ceiling (under the roof space)', () => {
    const result = run();
    expect(result.deltaT).toBe(30);
    // Walls: 20 m of centreline, 2.6 m high.
    const walls = element(result, 'walls')!;
    expect(walls.areaM2).toBeCloseTo(20 * 2.6, 9);
    expect(walls.heatW).toBeCloseTo(52 * (1 / (0.13 + 1.5 + 0.04)) * 30, 6);
    // Floor: the ground factor 1.45 × (20 − 8) / 30.
    const floor = element(result, 'floor')!;
    expect(floor.areaM2).toBeCloseTo(clearArea, 6);
    expect(floor.hWK).toBeCloseTo(clearArea * (1 / (0.17 + 0.2 / 1.58)) * 1.45 * (12 / 30), 6);
    // Ceiling: under an unheated roof space, factor 0.9.
    const ceiling = element(result, 'ceiling')!;
    expect(ceiling.hWK).toBeCloseTo(clearArea * (1 / (0.1 + 0.0125 / 0.22 + 0.04)) * 0.9, 6);
    expect(result.transmissionW).toBeCloseTo(result.elements.reduce((sum, e) => sum + e.heatW, 0), 9);
  });

  it('drops with insulation on the walls, the floor and the ceiling', () => {
    const base = run().transmissionW;
    const insulatedWalls = room.map((w) => ({ ...w, insulation: { side: -1 as const, layers: [{ id: `${w.id}-i`, material: 'greyEps' as const, thicknessMm: 160 }] } }));
    const better = run({
      walls: insulatedWalls,
      construction: { ...plain, floorInsulation: { material: 'eps', thicknessMm: 150 }, ceiling: { areaSqM: null, slopeDeg: 0, insulation: { material: 'glassWool', thicknessMm: 300 } } },
    });
    expect(better.transmissionW).toBeLessThan(base / 3);
    expect(element(better, 'ceiling')!.uValue).toBeCloseTo(1 / (0.1 + 0.0125 / 0.22 + 0.3 / INSULATION_LAMBDA.glassWool + 0.04), 9);
  });

  it('uses the floor and ceiling boards\' own λ', () => {
    const typical = run({ construction: { ...plain, floorInsulation: { material: 'eps', thicknessMm: 150 } } });
    const better = run({ construction: { ...plain, floorInsulation: { material: 'eps', thicknessMm: 150, lambda: 0.03 } } });
    expect(element(better, 'floor')!.uValue).toBeCloseTo(1 / (0.17 + 0.2 / 1.58 + 0.15 / 0.03), 9);
    expect(element(better, 'floor')!.heatW).toBeLessThan(element(typical, 'floor')!.heatW);
  });

  it('counts windows and outside doors at their Uw, the assumed Uw when unset, and takes them out of the wall', () => {
    const openings: Opening[] = [
      { id: 'w1', kind: 'window', wallId: 'n', positionFraction: 0.3, widthMm: 1500, uw: 0.8 },
      { id: 'w2', kind: 'window', wallId: 's', positionFraction: 0.5, widthMm: 1000 },
      { id: 'd1', kind: 'door', wallId: 'e', positionFraction: 0.5, widthMm: 1000, uw: 1.1 },
    ];
    const result = run({ openings });
    const windows = element(result, 'windows')!;
    expect(windows.areaM2).toBeCloseTo(1.5 * 1.2 + 1 * 1.2, 9);
    expect(windows.hWK).toBeCloseTo(1.8 * 0.8 + 1.2 * ASSUMED_U.window, 9);
    expect(windows.assumed).toBe(1);
    expect(element(result, 'doors')!.hWK).toBeCloseTo(1 * 2.1 * 1.1, 9);
    expect(element(result, 'walls')!.areaM2).toBeCloseTo(52 - 1.8 - 1.2 - 2.1, 9);
  });

  it('ignores doors inside the building', () => {
    const divided = [...room, wall('p', 3000, 0, 3000, 4000, { thicknessMm: 150 })];
    const result = run({ walls: divided, openings: [{ id: 'd', kind: 'door', wallId: 'p', positionFraction: 0.5, widthMm: 900 }] });
    expect(element(result, 'doors')).toBeUndefined();
  });

  it('counts roof windows and takes them out of the ceiling', () => {
    const result = run({ skylights: [{ id: 's', name: 'R', widthMm: 1000, heightMm: 1000 }] });
    expect(element(result, 'roofWindows')!.hWK).toBeCloseTo(1 * ASSUMED_U.roofWindow, 9);
    expect(element(result, 'ceiling')!.areaM2).toBeCloseTo(clearArea - 1, 6);
  });

  it('splits off an insulated plinth at its own U', () => {
    const result = run({ construction: { ...plain, soklHeightMm: 300, plinthInsulation: { material: 'xps', thicknessMm: 100 } } });
    expect(element(result, 'plinth')!.areaM2).toBeCloseTo(20 * 0.3, 9);
    expect(element(result, 'walls')!.areaM2).toBeCloseTo(20 * 2.3, 9);
    expect(element(result, 'plinth')!.uValue).toBeCloseTo(1 / (0.13 + 1.5 + 0.1 / INSULATION_LAMBDA.xps + 0.04), 9);
  });

  it('splits off the ring beam at the top of the walls, through concrete, less its own insulation, plus the wall\'s layers', () => {
    const insulated = room.map((w) => ({ ...w, insulation: { side: 1 as const, layers: [{ id: 'e', material: 'eps' as const, thicknessMm: 150 }] } }));
    const ringBeam = { heightMm: 250, insulation: { material: 'xps' as const, thicknessMm: 80 } };
    const result = run({ walls: insulated, construction: { ...plain, ringBeam } });
    expect(element(result, 'ringBeam')!.areaM2).toBeCloseTo(20 * 0.25, 9);
    expect(element(result, 'walls')!.areaM2).toBeCloseTo(20 * 2.35, 9);
    expect(element(result, 'ringBeam')!.uValue).toBeCloseTo(
      1 / (0.13 + 0.22 / RING_BEAM_CONCRETE_LAMBDA + 0.08 / INSULATION_LAMBDA.xps + 0.15 / INSULATION_LAMBDA.eps + 0.04),
      9,
    );
    // Bare concrete loses more than the masonry it replaces; set-in insulation can more than make up for it.
    const bare = run({ walls: insulated, construction: { ...plain, ringBeam: { heightMm: 250, insulation: null } } });
    expect(bare.transmissionW).toBeGreaterThan(run({ walls: insulated }).transmissionW);
    expect(result.transmissionW).toBeLessThan(bare.transmissionW);
  });

  it('takes from the ring beam only the part of an opening that reaches into it', () => {
    const tall: Opening = { id: 'o', kind: 'window', wallId: 'n', positionFraction: 0.5, widthMm: 1000, heightMm: 2000, sillMm: 500 };
    const ringBeam = { heightMm: 250, insulation: null };
    // The window's top at 2500 reaches 150 mm into the beam (2350–2600).
    const result = run({ openings: [tall], construction: { ...plain, ringBeam } });
    expect(element(result, 'ringBeam')!.areaM2).toBeCloseTo(20 * 0.25 - 1 * 0.15, 9);
  });

  it('adds the thermal-bridge allowance over the whole envelope, the floor and ceiling at their reduced temperature difference', () => {
    const construction = { ...plain, thermal: { ...plain.thermal, thermalBridgeU: 0.05 } };
    const result = run({ construction });
    const others = result.elements.filter((e) => e.key !== 'thermalBridges');
    const envelope = others.reduce((sum, e) => sum + e.areaM2, 0);
    const bridges = element(result, 'thermalBridges')!;
    expect(bridges.areaM2).toBeCloseTo(envelope, 9);
    const area = (key: string) => others.find((e) => e.key === key)?.areaM2 ?? 0;
    const ground = groundFactor(20, -10, construction.thermal.meanAnnualTempC);
    const weighted = envelope - area('floor') * (1 - ground) - area('ceiling') * (1 - ROOF_SPACE_B);
    expect(bridges.hWK).toBeCloseTo(weighted * 0.05, 9);
    expect(bridges.hWK).toBeLessThan(envelope * 0.05);
  });
});

describe('ventilation heat loss', () => {
  const volume = clearArea * 2.6;
  const infiltration = 2 * volume * 1.5 * 0.02;

  it('heats the natural air change, or the infiltration if that is more', () => {
    const result = run();
    expect(result.ventilation.volumeM3).toBeCloseTo(volume, 6);
    expect(result.ventilation.infiltrationM3h).toBeCloseTo(infiltration, 6);
    expect(result.ventilation.effectiveM3h).toBeCloseTo(0.5 * volume, 6);
    expect(result.ventilation.heatW).toBeCloseTo(0.34 * 0.5 * volume * 30, 6);
    const leaky = run({ construction: { ...plain, thermal: { ...plain.thermal, n50: 15 } } });
    expect(leaky.ventilation.effectiveM3h).toBeCloseTo(2 * volume * 15 * 0.02, 6);
  });

  it('with mechanical ventilation heats the infiltration and what heat recovery leaves of the supply', () => {
    const deflectors = [
      { ductType: 'supply', airflowM3h: 70, ductLengthMm: 0 },
      { ductType: 'supply', airflowM3h: 50, ductLengthMm: 0 },
      { ductType: 'extract', airflowM3h: 120, ductLengthMm: 0 },
    ] as VentDeflector[];
    const mechanical = { ...plain, thermal: { ...plain.thermal, ventilation: 'mechanical' as const, heatRecoveryPct: 80, supplyAirflowM3h: null } };
    const fromDesign = run({ deflectors, construction: mechanical });
    expect(fromDesign.ventilation.supplyM3h).toBe(120);
    expect(fromDesign.ventilation.effectiveM3h).toBeCloseTo(infiltration + 120 * 0.2, 6);
    const typedIn = run({ deflectors, construction: { ...mechanical, thermal: { ...mechanical.thermal, supplyAirflowM3h: 200 } } });
    expect(typedIn.ventilation.supplyM3h).toBe(200);
  });
});

describe('design heat loss', () => {
  it('is transmission plus ventilation, per square metre of floor too', () => {
    const result = run();
    expect(result.totalW).toBeCloseTo(result.transmissionW + result.ventilation.heatW, 9);
    expect(result.perFloorAreaWm2).toBeCloseTo(result.totalW / clearArea, 9);
  });

  it('is nothing when it is no colder outside than in, or with no building', () => {
    expect(run({ outdoorC: 20 }).totalW).toBe(0);
    expect(run({ outdoorC: 25 }).totalW).toBe(0);
    const empty = run({ walls: [] });
    expect(empty.totalW).toBe(0);
    expect(empty.perFloorAreaWm2).toBe(0);
  });
});
