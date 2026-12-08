import { beforeEach, describe, expect, it } from 'vitest';
import type { Manifold, Point, Zone } from '../types';
import { createUfhStore, partializeStoreState } from './store';
import {
  circuitLengthMm,
  closestPointOnPath,
  getCircuitZones,
  getLeaderCenterline,
} from '../geometry/zoneMerge';

const square = (x: number, y: number, size = 2000) => ({
  points: [
    { x, y },
    { x: x + size, y },
    { x: x + size, y: y + size },
    { x, y: y + size },
  ],
});

const baseZone: Zone = {
  id: 'zone-a',
  name: 'Zone A',
  color: '#3498db',
  polygon: square(0, 0),
  floorElevationMm: 0,
  ceilingHeightMm: 2400,
  spacingMm: 150,
  paddingMm: 100,
  flowLpmPer100m: 2,
  targetRoomTempC: 21,
  heatLossWeight: 1,
  connectionCorner: 'bottom-left',
  startDirection: 'vertical',
  spiral: null,
  spiralOverride: null,
  spiralLengthMm: 0,
  leaderLengthMm: 0,
  areaMm2: 0,
  leaderWaypoints: null,
  manifoldPortOffsetMm: null,
  manifoldId: null,
  mergedIntoZoneId: null,
};

const manifold: Manifold = { id: 'manifold-1', name: 'Manifold 1', position: { x: 5000, y: 1000 }, rotationDeg: 90 };

/** A routed to the manifold, B (below it) not routed yet. */
function setup() {
  const store = createUfhStore();
  const zoneB: Zone = { ...baseZone, id: 'zone-b', name: 'Zone B', polygon: square(0, 5000) };
  store.setState({ manifolds: [manifold], zones: [baseZone, zoneB] });
  store.getState().recomputeZoneSpiral('zone-a');
  store.getState().recomputeZoneSpiral('zone-b');

  store.getState().startRouteZone('zone-a');
  store.getState().addRoutePoint({ x: 3000, y: 1900 });
  store.getState().addRoutePoint({ x: 5000, y: 1000 }); // hits the manifold
  return store;
}

const zoneById = (zones: Zone[], id: string) => zones.find((zone) => zone.id === id)!;

/** The midpoint of the longest segment of A's leader — an unambiguous point to click on it. */
function pointOnLeader(zone: Zone, manifolds: Manifold[]): Point {
  const path = getLeaderCenterline(zone, manifolds)!;
  let best = { len: -1, point: path[0] };
  for (let i = 0; i < path.length - 1; i++) {
    const len = Math.hypot(path[i + 1].x - path[i].x, path[i + 1].y - path[i].y);
    if (len > best.len) {
      best = { len, point: { x: (path[i].x + path[i + 1].x) / 2, y: (path[i].y + path[i + 1].y) / 2 } };
    }
  }
  return best.point;
}

function distanceToLeader(point: Point, zone: Zone, manifolds: Manifold[]): number {
  return closestPointOnPath(point, getLeaderCenterline(zone, manifolds)!)!.distanceMm;
}

describe('merging heating zones', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("finishes a route on another zone's leader, merging it into that circuit without touching that zone", () => {
    const store = setup();
    const zoneABefore = zoneById(store.getState().zones, 'zone-a');
    expect(zoneABefore.manifoldId).toBe('manifold-1');

    const click = pointOnLeader(zoneABefore, store.getState().manifolds);
    store.getState().startRouteZone('zone-b');
    store.getState().addRoutePoint({ x: 3000, y: 5000 });
    store.getState().addRoutePoint(click);

    const state = store.getState();
    expect(state.routing).toBeNull();
    const zoneA = zoneById(state.zones, 'zone-a');
    const zoneB = zoneById(state.zones, 'zone-b');

    // A keeps its spiral, leader and manifold port exactly as they were.
    expect(zoneA).toEqual(zoneABefore);

    expect(zoneB.mergedIntoZoneId).toBe('zone-a');
    expect(zoneB.manifoldId).toBeNull();
    expect(zoneB.manifoldPortOffsetMm).toBeNull();
    const junction = zoneB.leaderWaypoints![zoneB.leaderWaypoints!.length - 1];
    expect(distanceToLeader(junction, zoneA, state.manifolds)).toBeLessThan(1e-6);
    expect(zoneB.leaderLengthMm).toBeGreaterThan(0);

    // One loop on one manifold port: A is the root, and the circuit carries both rooms' pipe.
    expect(getCircuitZones(zoneB, state.zones).map((zone) => zone.id)).toEqual(['zone-a', 'zone-b']);
    expect(circuitLengthMm(zoneA, state.zones)).toBeCloseTo(
      zoneA.spiralLengthMm + zoneA.leaderLengthMm + zoneB.spiralLengthMm + zoneB.leaderLengthMm,
    );
  });

  it('treats a click beside a leader (outside its drawn pair) as an ordinary elbow', () => {
    const store = setup();
    const zoneA = zoneById(store.getState().zones, 'zone-a');
    const onLeader = pointOnLeader(zoneA, store.getState().manifolds);
    const path = getLeaderCenterline(zoneA, store.getState().manifolds)!;
    // Step off the leader perpendicular to whichever way its longest run goes.
    const horizontal = path.some(
      (p, i) => i > 0 && Math.abs(p.y - path[i - 1].y) < 1 && Math.abs(p.x - path[i - 1].x) > 500,
    );
    const beside = horizontal ? { x: onLeader.x, y: onLeader.y + 400 } : { x: onLeader.x + 400, y: onLeader.y };

    store.getState().startRouteZone('zone-b');
    store.getState().addRoutePoint(beside);

    expect(store.getState().routing).not.toBeNull();
    expect(zoneById(store.getState().zones, 'zone-b').mergedIntoZoneId).toBeNull();
  });

  it('keeps the tap attached as the leader it joins moves', () => {
    const store = setup();
    const zoneA = zoneById(store.getState().zones, 'zone-a');
    store.getState().startRouteZone('zone-b');
    store.getState().addRoutePoint({ x: 3000, y: 5000 });
    store.getState().addRoutePoint(pointOnLeader(zoneA, store.getState().manifolds));
    const before = zoneById(store.getState().zones, 'zone-b');

    store.getState().updateManifoldPosition('manifold-1', { x: 6000, y: 1500 });

    const state = store.getState();
    const zoneB = zoneById(state.zones, 'zone-b');
    const junction = zoneB.leaderWaypoints![zoneB.leaderWaypoints!.length - 1];
    expect(zoneB.mergedIntoZoneId).toBe('zone-a');
    expect(distanceToLeader(junction, zoneById(state.zones, 'zone-a'), state.manifolds)).toBeLessThan(1e-6);
    // Only the junction slides; the elbows B's tap was drawn with stay put.
    expect(zoneB.leaderWaypoints!.slice(0, -1)).toEqual(before.leaderWaypoints!.slice(0, -1));
  });

  it('snaps a dragged junction back onto the leader it joins', () => {
    const store = setup();
    const zoneA = zoneById(store.getState().zones, 'zone-a');
    store.getState().startRouteZone('zone-b');
    store.getState().addRoutePoint({ x: 3000, y: 5000 });
    store.getState().addRoutePoint(pointOnLeader(zoneA, store.getState().manifolds));
    const last = zoneById(store.getState().zones, 'zone-b').leaderWaypoints!.length - 1;

    store.getState().updateLeaderWaypoint('zone-b', last, { x: 9000, y: 9000 }, false);

    const state = store.getState();
    const zoneB = zoneById(state.zones, 'zone-b');
    expect(distanceToLeader(zoneB.leaderWaypoints![last], zoneById(state.zones, 'zone-a'), state.manifolds)).toBeLessThan(
      1e-6,
    );
  });

  it('refuses to merge a zone into one that is already merged into it', () => {
    const store = setup();
    const zoneA = zoneById(store.getState().zones, 'zone-a');
    store.getState().startRouteZone('zone-b');
    store.getState().addRoutePoint({ x: 3000, y: 5000 });
    store.getState().addRoutePoint(pointOnLeader(zoneA, store.getState().manifolds));

    // Re-route A and click straight onto B's tap: that would make a loop, so it's just an elbow.
    const zoneB = zoneById(store.getState().zones, 'zone-b');
    const tapPoint = zoneB.leaderWaypoints![0];
    store.getState().startRouteZone('zone-a');
    store.getState().addRoutePoint(tapPoint);

    expect(store.getState().routing).not.toBeNull();
    expect(zoneById(store.getState().zones, 'zone-a').mergedIntoZoneId).toBeNull();
  });

  it('turns the tap into an open-ended leader when unmerged or when the target zone is deleted', () => {
    const store = setup();
    const zoneA = zoneById(store.getState().zones, 'zone-a');
    store.getState().startRouteZone('zone-b');
    store.getState().addRoutePoint({ x: 3000, y: 5000 });
    store.getState().addRoutePoint(pointOnLeader(zoneA, store.getState().manifolds));
    const merged = zoneById(store.getState().zones, 'zone-b');

    store.getState().unmergeZone('zone-b');
    const unmerged = zoneById(store.getState().zones, 'zone-b');
    expect(unmerged.mergedIntoZoneId).toBeNull();
    expect(unmerged.leaderWaypoints).toEqual(merged.leaderWaypoints);
    expect(unmerged.leaderLengthMm).toBeCloseTo(merged.leaderLengthMm);

    // Merge again, then delete the zone it joins.
    store.getState().startRouteZone('zone-b');
    store.getState().addRoutePoint({ x: 3000, y: 5000 });
    store.getState().addRoutePoint(pointOnLeader(zoneA, store.getState().manifolds));
    const remerged = zoneById(store.getState().zones, 'zone-b');
    expect(remerged.mergedIntoZoneId).toBe('zone-a');

    store.getState().deleteZone('zone-a');
    const orphan = zoneById(store.getState().zones, 'zone-b');
    expect(orphan.mergedIntoZoneId).toBeNull();
    expect(orphan.leaderWaypoints).toEqual(remerged.leaderWaypoints);
  });

  it('persists the merge and restores it attached on reload', async () => {
    const store = setup();
    const zoneA = zoneById(store.getState().zones, 'zone-a');
    store.getState().startRouteZone('zone-b');
    store.getState().addRoutePoint({ x: 3000, y: 5000 });
    store.getState().addRoutePoint(pointOnLeader(zoneA, store.getState().manifolds));

    const persisted = partializeStoreState(store.getState());
    expect(zoneById(persisted.zones as Zone[], 'zone-b').mergedIntoZoneId).toBe('zone-a');

    const reloaded = createUfhStore();
    await reloaded.persist.rehydrate();
    const state = reloaded.getState();
    const zoneB = zoneById(state.zones, 'zone-b');
    expect(zoneB.mergedIntoZoneId).toBe('zone-a');
    expect(zoneB.leaderLengthMm).toBeGreaterThan(0);
    const junction = zoneB.leaderWaypoints![zoneB.leaderWaypoints!.length - 1];
    expect(distanceToLeader(junction, zoneById(state.zones, 'zone-a'), state.manifolds)).toBeLessThan(1e-6);
  });
});
