import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONSTRUCTION, applyConstructionPatch, hydrateConstruction, normalizeDegrees } from './construction';
import { createUfhStore } from './store';

describe('building parameters', () => {
  it('start with a 2.6 m wall on a 300 mm plinth, no floor or ceiling insulation, north up', () => {
    expect(DEFAULT_CONSTRUCTION).toEqual({
      wallHeightMm: 2600,
      soklHeightMm: 300,
      plinthInsulation: null,
      floorInsulation: null,
      ringBeam: null,
      ceiling: { areaSqM: null, slopeDeg: 0, insulation: null },
      northOffsetDeg: 0,
      thermal: DEFAULT_CONSTRUCTION.thermal,
      location: null,
    });
  });

  it('set plinth insulation to XPS or EPS only, with a real thickness, and clear it with null', () => {
    const xps = applyConstructionPatch(DEFAULT_CONSTRUCTION, { plinthInsulation: { material: 'xps', thicknessMm: 120 } });
    expect(xps.plinthInsulation).toEqual({ material: 'xps', thicknessMm: 120 });
    expect(applyConstructionPatch(xps, { plinthInsulation: { material: 'eps', thicknessMm: 100 } }).plinthInsulation).toEqual({ material: 'eps', thicknessMm: 100 });
    for (const bad of [{ material: 'stoneWool', thicknessMm: 100 }, { material: 'greyEps', thicknessMm: 100 }, { material: 'xps', thicknessMm: 0 }, { material: 'xps', thicknessMm: 5000 }]) {
      expect(applyConstructionPatch(xps, { plinthInsulation: bad as never }).plinthInsulation).toEqual({ material: 'xps', thicknessMm: 120 });
    }
    expect(applyConstructionPatch(xps, { plinthInsulation: null }).plinthInsulation).toBeNull();
  });

  it('add a ring beam (250 mm, uninsulated), change its height and insulation, and remove it with null', () => {
    const added = applyConstructionPatch(DEFAULT_CONSTRUCTION, { ringBeam: {} });
    expect(added.ringBeam).toEqual({ heightMm: 250, insulation: null });
    const insulated = applyConstructionPatch(added, { ringBeam: { heightMm: 300, insulation: { material: 'xps', thicknessMm: 80, lambda: 0.033 } } });
    expect(insulated.ringBeam).toEqual({ heightMm: 300, insulation: { material: 'xps', thicknessMm: 80, lambda: 0.033 } });
    // Nonsense leaves it as it was; a beam can't reach below the plinth.
    expect(applyConstructionPatch(insulated, { ringBeam: { heightMm: -5, insulation: { material: 'glassWool', thicknessMm: 80 } as never } }).ringBeam).toEqual(insulated.ringBeam);
    expect(applyConstructionPatch(insulated, { ringBeam: { heightMm: 9000 } }).ringBeam!.heightMm).toBe(2600 - 300);
    expect(applyConstructionPatch(insulated, { ringBeam: { insulation: null } }).ringBeam!.insulation).toBeNull();
    expect(applyConstructionPatch(insulated, { ringBeam: null }).ringBeam).toBeNull();
    // Saved and loaded with the project.
    expect(hydrateConstruction(JSON.parse(JSON.stringify(insulated))).ringBeam).toEqual(insulated.ringBeam);
    expect(hydrateConstruction({ ...DEFAULT_CONSTRUCTION, ringBeam: 'oops' }).ringBeam).toBeNull();
  });

  it('take a wall height and plinth height, ignoring nonsense', () => {
    const tall = applyConstructionPatch(DEFAULT_CONSTRUCTION, { wallHeightMm: 3000, soklHeightMm: 450 });
    expect([tall.wallHeightMm, tall.soklHeightMm]).toEqual([3000, 450]);
    for (const bad of [0, -5, 100, 20000, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(applyConstructionPatch(tall, { wallHeightMm: bad }).wallHeightMm).toBe(3000);
    }
    for (const bad of [-1, Number.NaN]) expect(applyConstructionPatch(tall, { soklHeightMm: bad }).soklHeightMm).toBe(450);
    // A plinth of zero is a real choice: none.
    expect(applyConstructionPatch(tall, { soklHeightMm: 0 }).soklHeightMm).toBe(0);
  });

  it('never let the plinth rise above the wall, whichever one changes', () => {
    expect(applyConstructionPatch(DEFAULT_CONSTRUCTION, { soklHeightMm: 5000 }).soklHeightMm).toBe(2600);
    expect(applyConstructionPatch({ ...DEFAULT_CONSTRUCTION, soklHeightMm: 1200 }, { wallHeightMm: 800 }).soklHeightMm).toBe(800);
  });

  it('set floor insulation to EPS or grey EPS only, and clear it with null', () => {
    const eps = applyConstructionPatch(DEFAULT_CONSTRUCTION, { floorInsulation: { material: 'eps', thicknessMm: 150 } });
    expect(eps.floorInsulation).toEqual({ material: 'eps', thicknessMm: 150 });
    const wool = applyConstructionPatch(eps, { floorInsulation: { material: 'stoneWool', thicknessMm: 100 } as never });
    expect(wool.floorInsulation).toEqual({ material: 'eps', thicknessMm: 150 });
    expect(applyConstructionPatch(eps, { floorInsulation: { material: 'greyEps', thicknessMm: 0 } }).floorInsulation).toEqual({ material: 'eps', thicknessMm: 150 });
    expect(applyConstructionPatch(eps, { floorInsulation: null }).floorInsulation).toBeNull();
  });

  it('set the ceiling area and insulation, any of the four materials', () => {
    const base = applyConstructionPatch(DEFAULT_CONSTRUCTION, { ceiling: { areaSqM: 82.5, insulation: { material: 'glassWool', thicknessMm: 300 } } });
    expect(base.ceiling).toEqual({ areaSqM: 82.5, slopeDeg: 0, insulation: { material: 'glassWool', thicknessMm: 300 } });
    // Changing one half leaves the other alone.
    expect(applyConstructionPatch(base, { ceiling: { areaSqM: null } }).ceiling).toEqual({ areaSqM: null, slopeDeg: 0, insulation: { material: 'glassWool', thicknessMm: 300 } });
    expect(applyConstructionPatch(base, { ceiling: { insulation: null } }).ceiling).toEqual({ areaSqM: 82.5, slopeDeg: 0, insulation: null });
    expect(applyConstructionPatch(base, { ceiling: { areaSqM: -4 } }).ceiling.areaSqM).toBe(82.5);
    expect(applyConstructionPatch(base, { ceiling: { areaSqM: 0 } }).ceiling.areaSqM).toBe(0);
  });

  it('keep north as degrees clockwise from the top, wrapped into one turn', () => {
    expect(normalizeDegrees(370)).toBe(10);
    expect(normalizeDegrees(-30)).toBe(330);
    expect(normalizeDegrees(360)).toBe(0);
    expect(applyConstructionPatch(DEFAULT_CONSTRUCTION, { northOffsetDeg: -90 }).northOffsetDeg).toBe(270);
    expect(applyConstructionPatch(DEFAULT_CONSTRUCTION, { northOffsetDeg: Number.NaN }).northOffsetDeg).toBe(0);
  });

  it('change nothing in the object it was given', () => {
    const before = JSON.stringify(DEFAULT_CONSTRUCTION);
    applyConstructionPatch(DEFAULT_CONSTRUCTION, { wallHeightMm: 3000, ceiling: { areaSqM: 10 }, northOffsetDeg: 45 });
    expect(JSON.stringify(DEFAULT_CONSTRUCTION)).toBe(before);
  });
});

describe('loading building parameters', () => {
  it('fall back to the defaults for an old project, or garbage', () => {
    expect(hydrateConstruction(undefined)).toEqual(DEFAULT_CONSTRUCTION);
    expect(hydrateConstruction('nope')).toEqual(DEFAULT_CONSTRUCTION);
    expect(hydrateConstruction({ wallHeightMm: 'tall', ceiling: 5, floorInsulation: 'eps' })).toEqual(DEFAULT_CONSTRUCTION);
  });

  it('keep what is valid and default the rest', () => {
    const loaded = hydrateConstruction({
      wallHeightMm: 2800,
      soklHeightMm: -3,
      plinthInsulation: { material: 'xps', thicknessMm: 80 },
      floorInsulation: { material: 'greyEps', thicknessMm: 120 },
      ceiling: { areaSqM: 64, insulation: { material: 'bogus', thicknessMm: 200 } },
      northOffsetDeg: 725,
    });
    expect(loaded).toEqual({
      wallHeightMm: 2800,
      soklHeightMm: 300,
      plinthInsulation: { material: 'xps', thicknessMm: 80 },
      floorInsulation: { material: 'greyEps', thicknessMm: 120 },
      ringBeam: null,
      ceiling: { areaSqM: 64, slopeDeg: 0, insulation: null },
      northOffsetDeg: 5,
      thermal: DEFAULT_CONSTRUCTION.thermal,
      location: null,
    });
  });
});

describe('construction in the store', () => {
  beforeEach(() => window.localStorage.clear());

  it('is saved with the project and restored on reload', async () => {
    const store = createUfhStore();
    store.getState().updateConstruction({ wallHeightMm: 2900, floorInsulation: { material: 'eps', thicknessMm: 100 }, northOffsetDeg: 135 });
    store.getState().updateConstruction({ ceiling: { insulation: { material: 'stoneWool', thicknessMm: 250 } } });
    const reloaded = createUfhStore();
    await reloaded.persist.rehydrate();
    expect(reloaded.getState().construction).toMatchObject({
      wallHeightMm: 2900,
      floorInsulation: { material: 'eps', thicknessMm: 100 },
      ceiling: { insulation: { material: 'stoneWool', thicknessMm: 250 } },
      northOffsetDeg: 135,
    });
  });
});

describe('thermal settings', () => {
  it('start with sensible defaults', () => {
    expect(DEFAULT_CONSTRUCTION.thermal).toEqual({
      masonryLambda: 0.2,
      thermalBridgeU: 0.05,
      meanAnnualTempC: 8,
      n50: 1.5,
      ventilation: 'mechanical',
      airChangePerH: 0.5,
      heatRecoveryPct: 80,
      supplyAirflowM3h: null,
    });
  });

  it('change one at a time and refuse values out of range', () => {
    const next = applyConstructionPatch(DEFAULT_CONSTRUCTION, { thermal: { masonryLambda: 0.12, ventilation: 'natural', supplyAirflowM3h: 150 } });
    expect(next.thermal).toMatchObject({ masonryLambda: 0.12, ventilation: 'natural', supplyAirflowM3h: 150, n50: 1.5 });
    const refused = applyConstructionPatch(next, { thermal: { masonryLambda: 0, heatRecoveryPct: 120, n50: -1, ventilation: 'fan' as never, thermalBridgeU: 3 } });
    expect(refused.thermal).toEqual(next.thermal);
    expect(applyConstructionPatch(next, { thermal: { supplyAirflowM3h: null } }).thermal.supplyAirflowM3h).toBeNull();
  });

  it('load what is valid from a saved project', () => {
    expect(hydrateConstruction({ thermal: { masonryLambda: 0.9, n50: 'x' } }).thermal).toEqual({ ...DEFAULT_CONSTRUCTION.thermal, masonryLambda: 0.9 });
  });
});

describe('insulation boards with their own λ', () => {
  it('keep a sensible λ and drop a nonsense one', () => {
    const next = applyConstructionPatch(DEFAULT_CONSTRUCTION, { floorInsulation: { material: 'eps', thicknessMm: 150, lambda: 0.033 } });
    expect(next.floorInsulation).toEqual({ material: 'eps', thicknessMm: 150, lambda: 0.033 });
    const dropped = applyConstructionPatch(DEFAULT_CONSTRUCTION, { plinthInsulation: { material: 'xps', thicknessMm: 100, lambda: 40 } });
    expect(dropped.plinthInsulation).toEqual({ material: 'xps', thicknessMm: 100 });
    expect(hydrateConstruction({ ceiling: { insulation: { material: 'glassWool', thicknessMm: 300, lambda: 0.032 } } }).ceiling.insulation).toEqual({ material: 'glassWool', thicknessMm: 300, lambda: 0.032 });
  });
});

describe('building location', () => {
  const brno = { name: 'Brno, South Moravian, Czechia', latitude: 49.195, longitude: 16.608, climate: { outdoorDesignC: -14, meanAnnualC: 9.8, fromYear: 1991, toYear: 2020 } };

  it('is set with its climate estimate, cleared with null, and a malformed one is refused', () => {
    const set = applyConstructionPatch(DEFAULT_CONSTRUCTION, { location: brno });
    expect(set.location).toEqual(brno);
    expect(applyConstructionPatch(set, { location: { ...brno, latitude: 200 } }).location).toEqual(brno);
    expect(applyConstructionPatch(set, { location: null }).location).toBeNull();
  });

  it('is loaded from a saved project, without a climate that is not whole', () => {
    expect(hydrateConstruction({ location: brno }).location).toEqual(brno);
    expect(hydrateConstruction({ location: { ...brno, climate: { outdoorDesignC: -14 } } }).location).toEqual({ name: brno.name, latitude: brno.latitude, longitude: brno.longitude });
    expect(hydrateConstruction({ location: { name: 'x' } }).location).toBeNull();
  });
});
