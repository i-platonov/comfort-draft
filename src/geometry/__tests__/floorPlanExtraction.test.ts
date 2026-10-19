import { describe, expect, it } from 'vitest';
import { convertExtractedFloorPlan, openingCenter } from '../floorPlanExtraction';

describe('convertExtractedFloorPlan', () => {
  it('converts pixel-space walls/openings into millimetre entities using the background transform', () => {
    const { walls, openings } = convertExtractedFloorPlan(
      {
        walls: [
          { a: [0, 0], b: [100, 0], thicknessPx: 10 },
          { a: [100, 0], b: [100, 50] },
        ],
        openings: [{ kind: 'door', wallIndex: 0, positionFraction: 0.5, widthPx: 8 }],
      },
      { x: 1000, y: 2000 },
      10,
    );

    expect(walls).toHaveLength(2);
    expect(walls[0].a).toEqual({ x: 1000, y: 2000 });
    expect(walls[0].b).toEqual({ x: 2000, y: 2000 });
    expect(walls[0].thicknessMm).toBe(100);
    // No thickness estimate given for the second wall — falls back to a sane default.
    expect(walls[1].thicknessMm).toBeGreaterThan(0);

    expect(openings).toHaveLength(1);
    expect(openings[0].wallId).toBe(walls[0].id);
    expect(openings[0].widthMm).toBe(80);
    expect(openings[0].positionFraction).toBe(0.5);
  });

  it('drops malformed walls and openings instead of throwing', () => {
    const { walls, openings } = convertExtractedFloorPlan(
      {
        // @ts-expect-error deliberately malformed input, as an untrusted LLM response might send
        walls: [{ a: [0, 0], b: 'nope' }, { a: [0, 0], b: [10, 10] }],
        openings: [
          { kind: 'door', wallIndex: 99, positionFraction: 0.5, widthPx: 8 }, // no such wall
          { kind: 'door', wallIndex: 1, positionFraction: 0.5, widthPx: 8 }, // the one wall that survives
        ],
      },
      { x: 0, y: 0 },
      1,
    );

    expect(walls).toHaveLength(1);
    expect(openings).toHaveLength(1);
  });

  it('clamps an out-of-range positionFraction into 0..1', () => {
    const { openings } = convertExtractedFloorPlan(
      {
        walls: [{ a: [0, 0], b: [10, 0] }],
        openings: [{ kind: 'window', wallIndex: 0, positionFraction: 1.4, widthPx: 2 }],
      },
      { x: 0, y: 0 },
      1,
    );
    expect(openings[0].positionFraction).toBe(1);
  });
});

describe('convertExtractedFloorPlan – regularization', () => {
  it('snaps a near-horizontal and a near-vertical wall onto exact axes, and welds their shared corner', () => {
    const { walls } = convertExtractedFloorPlan(
      {
        walls: [
          // Almost horizontal (15mm of drift over 3000mm) — within the axis-snap tolerance.
          { a: [0, 0], b: [3000, 15] },
          // Almost vertical, and its near end sits a few mm from the first wall's far end —
          // a corner a vision model would plausibly report as two slightly separate points.
          { a: [3005, 20], b: [3010, 3000] },
        ],
        openings: [],
      },
      { x: 0, y: 0 },
      1,
    );

    // Snapped near-exactly onto their axis — not bit-for-bit, since the final corner weld
    // (after snapping) nudges the shared endpoint back off-axis by a few mm to close the gap.
    expect(Math.abs(walls[0].a.y - walls[0].b.y)).toBeLessThan(10);
    expect(Math.abs(walls[1].a.x - walls[1].b.x)).toBeLessThan(10);
    // The corner is welded to one exact shared point, not left a few millimetres apart.
    expect(walls[0].b).toEqual(walls[1].a);
  });

  it('leaves a genuinely diagonal wall alone', () => {
    const { walls } = convertExtractedFloorPlan(
      { walls: [{ a: [0, 0], b: [1000, 1000] }], openings: [] },
      { x: 0, y: 0 },
      1,
    );
    expect(walls[0].a).toEqual({ x: 0, y: 0 });
    expect(walls[0].b).toEqual({ x: 1000, y: 1000 });
  });
});

describe('openingCenter', () => {
  it('interpolates between the wall endpoints', () => {
    const wall = { id: 'w', a: { x: 0, y: 0 }, b: { x: 100, y: 200 }, thicknessMm: 100 };
    expect(openingCenter(wall, 0)).toEqual({ x: 0, y: 0 });
    expect(openingCenter(wall, 1)).toEqual({ x: 100, y: 200 });
    expect(openingCenter(wall, 0.5)).toEqual({ x: 50, y: 100 });
  });
});
