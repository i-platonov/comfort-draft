import { describe, expect, it } from 'vitest';
import type { Point, Polygon } from '../../types';
import { generateSerpentine } from '../spiral';

const diamond: Polygon = {
  points: [
    { x: 100, y: 0 },
    { x: 200, y: 100 },
    { x: 100, y: 200 },
    { x: 0, y: 100 },
  ],
};

/** Ray-casting point-in-polygon with a small outward tolerance. */
function pointInPolygon(point: Point, polygon: Polygon, tolerance = 1): boolean {
  const { x, y } = point;
  let inside = false;
  const pts = polygon.points;

  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].x;
    const yi = pts[i].y;
    const xj = pts[j].x;
    const yj = pts[j].y;

    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }

  if (inside) return true;

  // Allow points sitting essentially on the boundary (offset rounding).
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const dist = distanceToSegment(point, pts[j], pts[i]);
    if (dist <= tolerance) return true;
  }

  return false;
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

describe('generateSerpentine – non-rectangular zones (contour parallel)', () => {
  it('keeps every point inside a diamond zone (no loops outside the polygon)', () => {
    const path = generateSerpentine(diamond, 15, { x: 100, y: 1e9 }, 8);

    expect(path.length).toBeGreaterThan(4);
    for (const point of path) {
      expect(pointInPolygon(point, diamond, 2)).toBe(true);
    }
  });

  it('stays well inside the bounding box corners of the diamond', () => {
    const path = generateSerpentine(diamond, 15, { x: 100, y: 1e9 }, 8);

    // A bounding-box spiral would reach the rectangle corners (0,0)/(200,0)/...
    // The contour spiral must not: every point stays clear of those corners.
    const cornerRegions: Point[] = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 200 },
      { x: 0, y: 200 },
    ];

    for (const corner of cornerRegions) {
      const nearCorner = path.some(
        (point) => Math.hypot(point.x - corner.x, point.y - corner.y) < 40,
      );
      expect(nearCorner).toBe(false);
    }
  });

  it('still uses the rectangular generator for axis-aligned rectangles', () => {
    const rect: Polygon = {
      points: [
        { x: 0, y: 0 },
        { x: 4000, y: 0 },
        { x: 4000, y: 3000 },
        { x: 0, y: 3000 },
      ],
    };
    const path = generateSerpentine(rect, 150, { x: 2000, y: 1e9 });
    expect(path.length).toBeGreaterThan(4);

    // Rectangular counter-flow spiral keeps both ends near the manifold edge.
    const start = path[0];
    const end = path[path.length - 1];
    expect(start.y).toBeGreaterThan(2000);
    expect(end.y).toBeGreaterThan(1500);
  });
});


describe('generateSerpentine – contour spiral quality on diagonal-walled zones', () => {
  const shapes: Record<string, Polygon> = {
    triangle: { points: [{ x: 0, y: 3000 }, { x: 4000, y: 3000 }, { x: 1500, y: 0 }] },
    trapezoid: { points: [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 4000, y: 3000 }, { x: 1000, y: 3000 }] },
    bayWindow: {
      points: [
        { x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 2500 },
        { x: 3200, y: 3300 }, { x: 800, y: 3300 }, { x: 0, y: 2500 },
      ],
    },
    slantedL: {
      points: [
        { x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 1500 },
        { x: 1800, y: 2500 }, { x: 1800, y: 4000 }, { x: 0, y: 4000 },
      ],
    },
  };

  const crosses = (a: Point, b: Point, c: Point, d: Point) => {
    const orient = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    return orient(a, b, c) * orient(a, b, d) < 0 && orient(c, d, a) * orient(c, d, b) < 0;
  };

  for (const [name, polygon] of Object.entries(shapes)) {
    for (const mirror of [false, true]) {
      it(`${name}${mirror ? ' (mirrored)' : ''}: stays inside, never crosses itself, both ends on the wall`, () => {
        const spacing = 200;
        const path = generateSerpentine(polygon, spacing, { x: 0, y: 1e9 }, 100, mirror);

        expect(path.length).toBeGreaterThan(4);
        for (const point of path) expect(pointInPolygon(point, polygon, 2)).toBe(true);
        for (let i = 0; i + 1 < path.length; i++) {
          for (let j = i + 2; j + 1 < path.length; j++) {
            expect(crosses(path[i], path[i + 1], path[j], path[j + 1])).toBe(false);
          }
        }

        // Inlet and outlet leave from the (padded) wall, one spacing apart.
        const start = path[0];
        const end = path[path.length - 1];
        expect(Math.hypot(start.x - end.x, start.y - end.y)).toBeCloseTo(spacing, -1);
      });
    }
  }
});
