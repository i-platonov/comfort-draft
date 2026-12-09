import { describe, expect, it } from 'vitest';
import { summarizeOpenings } from './openingQuantities';

describe('summarizeOpenings', () => {
  it('counts and adds up the areas', () => {
    const s = summarizeOpenings([{ widthMm: 1000, heightMm: 1200 }, { widthMm: 2000, heightMm: 1500, uw: 1 }]);
    expect(s.count).toBe(2);
    expect(s.areaM2).toBeCloseTo(1.2 + 3, 9);
  });

  it('weights the mean Uw by area, over the openings that have one', () => {
    const s = summarizeOpenings([
      { widthMm: 1000, heightMm: 1000, uw: 1.0 },
      { widthMm: 3000, heightMm: 1000, uw: 0.8 },
      { widthMm: 5000, heightMm: 1000 },
    ]);
    // (1 × 1.0 + 3 × 0.8) / 4 — the unrated one doesn't dilute it.
    expect(s.meanUw).toBeCloseTo(0.85, 9);
    expect(s.withoutUw).toBe(1);
  });

  it('has no mean when nothing is rated, and is empty for no openings', () => {
    expect(summarizeOpenings([{ widthMm: 1000, heightMm: 1000 }]).meanUw).toBeNull();
    expect(summarizeOpenings([])).toEqual({ count: 0, areaM2: 0, meanUw: null, withoutUw: 0 });
    // A nonsense Uw is treated as missing.
    expect(summarizeOpenings([{ widthMm: 1000, heightMm: 1000, uw: -2 }]).meanUw).toBeNull();
  });
});
