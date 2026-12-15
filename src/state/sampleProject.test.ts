import { beforeEach, describe, expect, it } from 'vitest';
import type { Point } from '../types';
import { createUfhStore } from './store';
import { generateSampleProject, isProjectEmpty } from './sampleProject';
import { detectRooms } from '../geometry/rooms';
import { zonePipeLengthM } from '../geometry/quantities';
import { pathCrossesWalls } from '../geometry/wallAvoidance';
import { assembleLeaderPath, midpoint } from '../geometry/manualRouting';
import { getSpiralStubs } from '../geometry/spiral';
import { getZoneManifoldPorts } from '../geometry/manifoldRouting';

describe('sample project', () => {
  // Each store saves itself; without this a later test would load the house an earlier one made.
  beforeEach(() => localStorage.clear());

  it('fills an empty project with a connected house', () => {
    const store = createUfhStore();
    expect(isProjectEmpty(store.getState())).toBe(true);
    generateSampleProject(store);
    const state = store.getState();

    expect(isProjectEmpty(state)).toBe(false);
    expect(detectRooms(state.walls)).toHaveLength(7);
    expect(state.roomDefinitions).toHaveLength(7);
    expect(state.openings.filter((o) => o.kind === 'door')).toHaveLength(7);
    expect(state.openings.filter((o) => o.kind === 'window').length).toBeGreaterThan(0);

    // Every loop reaches the manifold, on its own port, and stays under 100 m.
    expect(new Set(state.zones.map((z) => z.id)).size).toBe(state.zones.length);
    for (const zone of state.zones) {
      expect(zone.manifoldId).toBe(state.manifolds[0].id);
      expect(zonePipeLengthM(zone)).toBeLessThan(100);
      // …and its leader goes through doors, not walls.
      const stubs = getSpiralStubs(zone.spiral!)!;
      const ports = getZoneManifoldPorts(state.manifolds[0], zone)!;
      const leader = assembleLeaderPath(midpoint(stubs.start, stubs.end), zone.leaderWaypoints ?? [], midpoint(ports.supplyPort, ports.returnPort));
      expect(pathCrossesWalls(leader, state.walls, state.openings)).toBe(false);
    }
    expect(new Set(state.zones.map((z) => z.manifoldPortOffsetMm)).size).toBe(state.zones.length);

    // No leader crosses another, away from the manifold where they all land side by side.
    const manifold = state.manifolds[0];
    const leaders = state.zones.map((zone) => {
      const stubs = getSpiralStubs(zone.spiral!)!;
      const ports = getZoneManifoldPorts(manifold, zone)!;
      return assembleLeaderPath(midpoint(stubs.start, stubs.end), zone.leaderWaypoints ?? [], midpoint(ports.supplyPort, ports.returnPort));
    });
    const side = (p: Point, q: Point, r: Point) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
    const cross = (a: Point, b: Point, c: Point, d: Point) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
    const nearManifold = (p: Point) => Math.hypot(p.x - manifold.position.x, p.y - manifold.position.y) < 800;
    for (let i = 0; i < leaders.length; i++) {
      for (let j = i + 1; j < leaders.length; j++) {
        for (let a = 1; a < leaders[i].length; a++) {
          for (let b = 1; b < leaders[j].length; b++) {
            const [p, q] = [leaders[i][a - 1], leaders[i][a]];
            if (nearManifold(p) && nearManifold(q)) continue;
            expect(cross(p, q, leaders[j][b - 1], leaders[j][b])).toBe(false);
          }
        }
      }
    }

    // Every vent ducted to the unit; every circuit wired.
    expect(state.distributionBoxes).toHaveLength(1);
    for (const deflector of state.deflectors) expect(deflector.distributionBoxId).toBe(state.distributionBoxes[0].id);
    expect(state.electricalDevices.some((d) => d.kind === 'mainUnit')).toBe(true);
    for (const circuit of state.electricalCircuits) expect(circuit.wires.length).toBeGreaterThan(0);

    expect(state.furniture.length).toBeGreaterThan(20);
  });

  it('leaves a project that already has something in it alone', () => {
    const store = createUfhStore();
    store.getState().addWall({ x: 0, y: 0 }, { x: 1000, y: 0 });
    generateSampleProject(store);
    expect(store.getState().walls).toHaveLength(1);
    expect(store.getState().zones).toHaveLength(0);
  });
});
