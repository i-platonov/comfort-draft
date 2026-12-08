import { describe, expect, it } from 'vitest';
import { pathLengthMm } from '../length';
import { generateSerpentine, getSpiralStubs } from '../spiral';

const rect = (w: number, h: number) => ({
  points: [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ],
});

describe('generateSerpentine – degenerate inputs', () => {
  it('returns empty path for too few polygon points', () => {
    expect(generateSerpentine({ points: [] }, 10)).toHaveLength(0);
    expect(generateSerpentine({ points: [{ x: 0, y: 0 }] }, 10)).toHaveLength(0);
  });

  it('returns empty path for zero spacing', () => {
    expect(generateSerpentine(rect(200, 200), 0)).toHaveLength(0);
  });

  it('returns empty path when zone is smaller than spacing', () => {
    expect(generateSerpentine(rect(5, 5), 50)).toHaveLength(0);
  });
});

describe('generateSerpentine – pass count', () => {
  it('generates an even number of passes for a 400×300 rect at 50 px spacing (V passes)', () => {
    const spacing = 50;
    const hint = { x: 200, y: 10000 }; // far below → manifoldAtBottom
    const path = generateSerpentine(rect(400, 300), spacing, hint);
    expect(path.length).toBeGreaterThan(4);

    // Both endpoints exit on the manifold-facing (bottom) wall, one spacing apart.
    const start = path[0];
    const end = path[path.length - 1];
    expect(start.y).toBeCloseTo(300, 0);
    expect(end.y).toBeCloseTo(300, 0);
    expect(start.x).toBeCloseTo(spacing / 2, 0);
    expect(end.x).toBeCloseTo(spacing * 1.5, 0);
  });

  it('generates an even number of passes for a 300×400 rect at 50 px spacing (H passes)', () => {
    const spacing = 50;
    const hint = { x: -10000, y: 200 }; // far left → manifoldAtLeft
    const path = generateSerpentine(rect(300, 400), spacing, hint);
    expect(path.length).toBeGreaterThan(4);

    // Both endpoints exit on the manifold-facing (left) wall, one spacing apart.
    const start = path[0];
    const end = path[path.length - 1];
    expect(start.x).toBeCloseTo(0, 0);
    expect(end.x).toBeCloseTo(0, 0);
    expect(start.y).toBeCloseTo(spacing / 2, 0);
    expect(end.y).toBeCloseTo(spacing * 1.5, 0);
  });
});

describe('generateSerpentine – both endpoints near manifold edge', () => {
  it('V passes – both ends at the bottom for a wide zone', () => {
    const spacing = 60;
    const hint = { x: 200, y: 9999 }; // manifold far below
    const path = generateSerpentine(rect(600, 300), spacing, hint);
    expect(path.length).toBeGreaterThan(2);
    const start = path[0];
    const end = path[path.length - 1];
    expect(Math.abs(start.y - 300)).toBeLessThan(5);
    expect(Math.abs(end.y - 300)).toBeLessThan(5);
    expect(Math.abs(end.x - start.x - spacing)).toBeLessThan(5);
  });

  it('H passes – both ends at the left for a tall zone', () => {
    const spacing = 60;
    const hint = { x: -9999, y: 300 }; // manifold far left
    const path = generateSerpentine(rect(300, 600), spacing, hint);
    expect(path.length).toBeGreaterThan(2);
    const start = path[0];
    const end = path[path.length - 1];
    expect(Math.abs(start.x)).toBeLessThan(5);
    expect(Math.abs(end.x)).toBeLessThan(5);
    expect(Math.abs(end.y - start.y - spacing)).toBeLessThan(5);
  });

  it('turns in the center and returns toward the manifold side', () => {
    const spacing = 50;
    const hint = { x: 200, y: 10000 }; // manifold below
    const path = generateSerpentine(rect(400, 300), spacing, hint);
    expect(path.length).toBeGreaterThan(10);

    let minY = Infinity;
    let minIdx = -1;
    for (let i = 0; i < path.length; i++) {
      if (path[i].y < minY) {
        minY = path[i].y;
        minIdx = i;
      }
    }

    expect(minIdx).toBeGreaterThan(0);
    const returns = path.slice(minIdx + 1).some((p) => p.y > minY + spacing / 2);
    expect(returns).toBe(true);
  });
});

describe('generateSerpentine – path quality', () => {
  it('generates a longer path for smaller spacing (same zone)', () => {
    const loose = generateSerpentine(rect(4000, 4000), 300);
    const tight = generateSerpentine(rect(4000, 4000), 150);
    expect(pathLengthMm(tight)).toBeGreaterThan(pathLengthMm(loose));
  });

  it('path length for a 2 × 2 m zone at 200 mm spacing is within expected bounds', () => {
    // ~10 passes × 2000 mm each ≈ 20 m + arc overhead
    const path = generateSerpentine(rect(2000, 2000), 200);
    const len = pathLengthMm(path);
    // At least as long as 5 × 2000 (conservative) and not more than 50 × 2000 (very loose upper)
    expect(len).toBeGreaterThan(5 * 2000);
    expect(len).toBeLessThan(50 * 2000);
  });
});

describe('getSpiralStubs', () => {
  it('returns null for empty / single-point paths', () => {
    expect(getSpiralStubs([])).toBeNull();
    expect(getSpiralStubs([{ x: 0, y: 0 }])).toBeNull();
  });

  it('returns first and last point', () => {
    const path = generateSerpentine(rect(200, 200), 30);
    if (path.length > 1) {
      const stubs = getSpiralStubs(path);
      expect(stubs).not.toBeNull();
      expect(stubs?.start).toEqual(path[0]);
      expect(stubs?.end).toEqual(path[path.length - 1]);
    }
  });
});
