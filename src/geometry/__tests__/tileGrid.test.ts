import { describe, expect, it } from 'vitest';
import { generateTileGridLines, polygonBoundsMm } from '../tileGrid';

describe('polygonBoundsMm', () => {
  it('computes the axis-aligned bounding box of a set of points', () => {
    const bounds = polygonBoundsMm([
      { x: 0, y: 0 },
      { x: 500, y: 0 },
      { x: 500, y: 300 },
      { x: 0, y: 300 },
    ]);
    expect(bounds).toEqual({ minX: 0, minY: 0, maxX: 500, maxY: 300 });
  });
});

describe('generateTileGridLines – grid layout', () => {
  const rect = [
    { x: 0, y: 0 },
    { x: 1000, y: 0 },
    { x: 1000, y: 600 },
    { x: 0, y: 600 },
  ];

  it('spaces vertical seams and horizontal rows by tile width/length', () => {
    const lines = generateTileGridLines(rect, { x: 0, y: 0 }, 300, 200);
    expect(lines.verticalPaths.some((p) => p.startsWith('M 0 '))).toBe(true);
    expect(lines.verticalPaths.some((p) => p.startsWith('M 300 '))).toBe(true);
    expect(lines.verticalPaths.some((p) => p.startsWith('M -300 '))).toBe(true);
    expect(lines.horizontalYs).toContain(0);
    expect(lines.horizontalYs).toContain(200);
    expect(lines.horizontalYs).toContain(-200);
  });

  it('draws every vertical seam as a single full-height path (one node per seam)', () => {
    const lines = generateTileGridLines(rect, { x: 0, y: 0 }, 300, 200);
    for (const path of lines.verticalPaths) {
      expect(path.match(/M /g)?.length).toBe(1);
    }
  });

  it('covers the full polygon bounding box from any offset, regardless of the (external) rotation', () => {
    const offset = { x: 100, y: 50 };
    const lines = generateTileGridLines(rect, offset, 300, 200);
    const farthestCorner = Math.max(
      Math.hypot(rect[0].x - offset.x, rect[0].y - offset.y),
      Math.hypot(rect[1].x - offset.x, rect[1].y - offset.y),
      Math.hypot(rect[2].x - offset.x, rect[2].y - offset.y),
      Math.hypot(rect[3].x - offset.x, rect[3].y - offset.y),
    );
    expect(lines.halfExtentMm).toBeGreaterThanOrEqual(farthestCorner);
  });

  it('falls back to a minimal grid for an empty polygon', () => {
    const lines = generateTileGridLines([], { x: 0, y: 0 }, 300, 200);
    expect(lines.verticalPaths).toHaveLength(1);
    expect(lines.horizontalYs).toEqual([0]);
  });

  it('clamps degenerate tile sizes to at least 1mm to avoid an infinite loop', () => {
    const lines = generateTileGridLines(rect, { x: 0, y: 0 }, 0, -5);
    expect(lines.verticalPaths.length).toBeGreaterThan(0);
    expect(lines.horizontalYs.length).toBeGreaterThan(0);
  });
});

describe('generateTileGridLines – brick layout', () => {
  const rect = [
    { x: 0, y: 0 },
    { x: 1200, y: 0 },
    { x: 1200, y: 900 },
    { x: 0, y: 900 },
  ];

  it('keeps horizontal rows continuous, same as a plain grid', () => {
    const grid = generateTileGridLines(rect, { x: 0, y: 0 }, 300, 300, 'grid');
    const brick = generateTileGridLines(rect, { x: 0, y: 0 }, 300, 300, 'brick', 50);
    expect(brick.horizontalYs.sort()).toEqual(grid.horizontalYs.sort());
  });

  it('offsets alternating rows by the requested percent of a tile width', () => {
    const lines = generateTileGridLines(rect, { x: 0, y: 0 }, 300, 300, 'brick', 50);
    // Row 0 (y in [0, 300]) keeps the un-shifted seam at x=0; row 1 (y in [300, 600]) shifts
    // to x=150 (50% of the 300mm tile) instead.
    const row0Seam = lines.verticalPaths.find((p) => p.includes('M 0 0 L 0 300'));
    const row1Seam = lines.verticalPaths.find((p) => p.includes('M 150 300 L 150 600'));
    expect(row0Seam).toBeDefined();
    expect(row1Seam).toBeDefined();
    // The shifted seam must not also claim row 0's span.
    expect(row1Seam).not.toMatch(/M 150 0 L 150 300/);
  });

  it('groups every row sharing a seam phase into one path, so node count stays independent of row count', () => {
    // Same boundary and offset (so the same halfExtentMm, hence the same seam-column count)
    // but 10x more rows from a 10x smaller tile length — the seam path count must not scale
    // with the row count, only with the (unchanged) column count.
    const fewRows = generateTileGridLines(rect, { x: 0, y: 0 }, 300, 300, 'brick', 50);
    const manyRows = generateTileGridLines(rect, { x: 0, y: 0 }, 300, 30, 'brick', 50);
    expect(manyRows.horizontalYs.length).toBeGreaterThan(fewRows.horizontalYs.length * 5);
    expect(manyRows.verticalPaths.length).toBe(fewRows.verticalPaths.length);
  });

  it('supports a non-default offset percent (e.g. a third-brick stagger)', () => {
    const lines = generateTileGridLines(rect, { x: 0, y: 0 }, 300, 300, 'brick', 33);
    const shifted = lines.verticalPaths.find((p) => p.includes(`M ${99} 300`));
    expect(shifted).toBeDefined();
  });
});
