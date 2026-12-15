import { describe, expect, it } from 'vitest';
import type { Opening, Point, Wall } from '../types';
import { pathCrossesWalls, pathHitsKeepOuts, routeAroundWalls } from './wallAvoidance';

// Two rooms side by side, split by a long wall at x = 3000 (y −20 m … +20 m, so going round
// its ends is far longer) with a 900 mm door centred at y = 2500.
const walls: Wall[] = [{ id: 'w', a: { x: 3000, y: -20000 }, b: { x: 3000, y: 20000 }, thicknessMm: 150 }];
const door: Opening = { id: 'd', kind: 'door', wallId: 'w', positionFraction: 22500 / 40000, widthMm: 900 };

describe('wall avoidance', () => {
  it('sees a straight line through a wall, but not one through its door', () => {
    expect(pathCrossesWalls([{ x: 1000, y: 1000 }, { x: 5000, y: 1000 }], walls, [door])).toBe(true);
    expect(pathCrossesWalls([{ x: 1000, y: 2500 }, { x: 5000, y: 2500 }], walls, [door])).toBe(false);
    // A window is no way through.
    expect(pathCrossesWalls([{ x: 1000, y: 2500 }, { x: 5000, y: 2500 }], walls, [{ ...door, kind: 'window' }])).toBe(true);
  });

  it('routes square through the door instead of through the wall', () => {
    const start: Point = { x: 1000, y: 1000 };
    const goal: Point = { x: 5000, y: 1000 };
    const route = routeAroundWalls(start, { x: 1, y: 0 }, goal, walls, [door], 135)!;
    expect(route).not.toBeNull();
    const path = [start, ...route];
    expect(path[path.length - 1]).toEqual(goal);
    expect(pathCrossesWalls(path, walls, [door])).toBe(false);
    // Every leg is horizontal or vertical.
    for (let i = 1; i < path.length; i++) {
      const dx = Math.abs(path[i].x - path[i - 1].x);
      const dy = Math.abs(path[i].y - path[i - 1].y);
      expect(Math.min(dx, dy)).toBeLessThan(1);
    }
    // And it goes through the door's opening.
    const throughDoor = path.some((p, i) => i > 0 && Math.min(p.y, path[i - 1].y) <= 2500 + 315 && Math.max(p.y, path[i - 1].y) >= 2500 - 315 && Math.min(p.x, path[i - 1].x) < 3000 && Math.max(p.x, path[i - 1].x) > 3000);
    expect(throughDoor).toBe(true);
  });

  it('gives up when there is no way through', () => {
    // A closed box with no door: nothing gets out.
    const box: Wall[] = [
      { id: '1', a: { x: 0, y: 0 }, b: { x: 4000, y: 0 }, thicknessMm: 150 },
      { id: '2', a: { x: 4000, y: 0 }, b: { x: 4000, y: 4000 }, thicknessMm: 150 },
      { id: '3', a: { x: 4000, y: 4000 }, b: { x: 0, y: 4000 }, thicknessMm: 150 },
      { id: '4', a: { x: 0, y: 4000 }, b: { x: 0, y: 0 }, thicknessMm: 150 },
    ];
    expect(routeAroundWalls({ x: 2000, y: 2000 }, { x: 1, y: 0 }, { x: 6000, y: 2000 }, box, [], 135)).toBeNull();
  });

  it('goes round another run rather than across it', () => {
    const other = { path: [{ x: 0, y: 1000 }, { x: 4000, y: 1000 }], clearanceMm: 170 };
    const start: Point = { x: 2000, y: 0 };
    const goal: Point = { x: 2000, y: 2000 };
    expect(pathHitsKeepOuts([start, goal], [other], goal, 0)).toBe(true);
    const route = routeAroundWalls(start, { x: 0, y: 1 }, goal, [], [], 100, [other])!;
    expect(route).not.toBeNull();
    expect(pathHitsKeepOuts([start, ...route], [other], goal, 0)).toBe(false);
  });

  it('crosses another run only when there is no way round it', () => {
    // A run spanning far past everything: crossing it is the only way, so it's crossed.
    const other = { path: [{ x: -50000, y: 1000 }, { x: 50000, y: 1000 }], clearanceMm: 170 };
    const route = routeAroundWalls({ x: 2000, y: 0 }, { x: 0, y: 1 }, { x: 2000, y: 2000 }, walls, [door], 100, [other]);
    expect(route).not.toBeNull();
  });
});

