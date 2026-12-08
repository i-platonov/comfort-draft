import { describe, expect, it } from 'vitest';
import { DrawContext } from '../context';
import { chainSegments, normalizeStations, placeChainLabels, renderDimensionChains } from '../dimensions';
import { createTheme } from '../theme';

const ctx = (scale = 50) => new DrawContext(scale, createTheme(false), (key) => key, 'cs');

describe('dimension chain values', () => {
  it('measures the distance between neighbouring stations, in whole mm', () => {
    expect(chainSegments([0, 300, 1800.4, 9000]).map((segment) => segment.value)).toEqual([300, 1500, 7200]);
  });

  it('sorts stations and merges ones within 1 mm (the same face reached twice)', () => {
    expect(normalizeStations([5575, 150, -150, 5575.4, 5425])).toEqual([-150, 150, 5425, 5575]);
    expect(chainSegments([300, 0, 300.5]).map((segment) => segment.value)).toEqual([300]);
  });

  it('adds up to the overall size when no rounding is involved', () => {
    const stations = [-150, 150, 4025, 4175, 5425, 5575, 8850, 9150];
    const total = chainSegments(stations).reduce((sum, segment) => sum + segment.value, 0);
    expect(total).toBe(9300);
  });

  it('has no segments for fewer than two stations', () => {
    expect(chainSegments([42])).toEqual([]);
  });
});

describe('dimension figure placement', () => {
  it('keeps a figure on the line, full size, when its segment can hold it', () => {
    const [placement] = placeChainLabels(ctx(), chainSegments([0, 3000]));
    expect(placement).toMatchObject({ size: 'dim', level: 0 });
  });

  it('uses the small size for a short segment that holds it only at that size', () => {
    // 200 mm at 1:50 is 4 mm of paper: "200" needs ~3.2 mm at full size plus padding, ~2.3 mm small.
    const [placement] = placeChainLabels(ctx(), chainSegments([0, 200]));
    expect(placement.size).toBe('dimSmall');
    expect(placement.level).toBe(0);
  });

  it('lifts figures that fit nowhere, staggering neighbours so they never collide', () => {
    const placements = placeChainLabels(ctx(), chainSegments([0, 100, 200, 300]));
    expect(placements.every((placement) => placement.level >= 1)).toBe(true);
    expect(new Set(placements.map((placement) => placement.level)).size).toBeGreaterThan(1);
  });

  it('draws vertical chains with text rotated to read upward', () => {
    const band = renderDimensionChains(ctx(), 'left', [[0, 2600, 4100]], 0);
    expect(band.svg).toContain('rotate(-90');
    expect(band.svg).toContain('>2600<');
    expect(band.depth).toBeGreaterThan(0);
  });

  it('drops an inner tier too dense to read at the scale but always keeps the overall size', () => {
    const dense = Array.from({ length: 30 }, (_, index) => index * 40);
    const band = renderDimensionChains(ctx(200), 'top', [dense, [0, 1160]], 0);
    expect(band.svg).toContain('>1160<');
    expect(band.svg).not.toContain('>40<');
  });
});
