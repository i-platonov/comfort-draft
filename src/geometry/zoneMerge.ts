import { Manifold, Point, Zone } from '../types';
import { getSpiralStubs } from './spiral';
import { getZoneManifoldPorts } from './manifoldRouting';
import { assembleLeaderPath, midpoint, openLeaderLengthMm } from './manualRouting';

/**
 * Merging two heating zones into one circuit.
 *
 * A merged zone ("B") doesn't run its own supply+return pair back to a manifold. Its leader
 * is routed like any other, but it ends on another zone's ("A") leader instead: there A's
 * return is cut and fed through B's spiral before carrying on to the manifold. Physically
 * that is one loop through both rooms on a single manifold port, so neither zone's spiral or
 * leader has to change — B just gains a short tap into A's trunk.
 *
 * B stores the junction as the last of its own `leaderWaypoints` plus `mergedIntoZoneId`.
 * Everything else about B's leader (drawing, dragging, length) is the existing "open leader"
 * behaviour. `reattachMergedLeaders` keeps that last waypoint glued to A's centreline as A's
 * leader is edited, so the tap slides along with it instead of floating off.
 *
 * Merges may chain (C into B into A): the junction then sits on B's tap, which is still part
 * of the same loop. Cycles are refused — see `wouldCreateMergeCycle`.
 */

const MOVE_EPSILON_MM = 1e-6;

/** Midpoint between the spiral's two stub ends — where every leader starts. */
export function getLeaderAnchor(zone: Zone): Point | null {
  if (!zone.spiral || zone.spiral.length < 2) return null;
  const stubs = getSpiralStubs(zone.spiral);
  return stubs ? midpoint(stubs.start, stubs.end) : null;
}

/**
 * The centreline of a zone's leader as drawn: anchor, waypoints and — for a leader that
 * finishes on a manifold — the derived approach into its ports. A zone with no routed leader
 * yet still has a one-point centreline at its anchor, so another zone can tap straight into
 * its spiral ends. Null when the zone has no spiral at all.
 */
export function getLeaderCenterline(zone: Zone, manifolds: Manifold[]): Point[] | null {
  const anchor = getLeaderAnchor(zone);
  if (!anchor) return null;
  if (!zone.leaderWaypoints) return [anchor];

  if (zone.manifoldId) {
    const manifold = manifolds.find((candidate) => candidate.id === zone.manifoldId);
    const ports = manifold ? getZoneManifoldPorts(manifold, zone) : null;
    if (ports) {
      return assembleLeaderPath(anchor, zone.leaderWaypoints, midpoint(ports.supplyPort, ports.returnPort));
    }
  }
  return [anchor, ...zone.leaderWaypoints];
}

/** Closest point on a polyline to `point`, and how far away it is. */
export function closestPointOnPath(point: Point, path: Point[]): { point: Point; distanceMm: number } | null {
  if (path.length === 0) return null;
  let best = path[0];
  let bestDist = Math.hypot(point.x - best.x, point.y - best.y);

  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq > 0 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lenSq)) : 0;
    const candidate = { x: a.x + dx * t, y: a.y + dy * t };
    const dist = Math.hypot(point.x - candidate.x, point.y - candidate.y);
    if (dist < bestDist) {
      best = candidate;
      bestDist = dist;
    }
  }
  return { point: best, distanceMm: bestDist };
}

/** True if merging `zoneId` into `targetId` would close a loop (including onto itself). */
export function wouldCreateMergeCycle(zoneId: string, targetId: string, zones: Zone[]): boolean {
  const byId = new Map(zones.map((zone) => [zone.id, zone]));
  const seen = new Set<string>();
  let current: string | null = targetId;
  while (current) {
    if (current === zoneId) return true;
    if (seen.has(current)) return true;
    seen.add(current);
    current = byId.get(current)?.mergedIntoZoneId ?? null;
  }
  return false;
}

/**
 * The zone a merge chain ends at — the one whose leader actually reaches the manifold (or
 * ends open). A zone that isn't merged is its own root.
 */
export function getCircuitRootId(zone: Zone, zones: Zone[]): string {
  const byId = new Map(zones.map((candidate) => [candidate.id, candidate]));
  const seen = new Set<string>([zone.id]);
  let current = zone;
  while (current.mergedIntoZoneId) {
    const next = byId.get(current.mergedIntoZoneId);
    if (!next || seen.has(next.id)) break;
    seen.add(next.id);
    current = next;
  }
  return current.id;
}

/** Every zone sharing `zone`'s circuit, root first, then in list order. */
export function getCircuitZones(zone: Zone, zones: Zone[]): Zone[] {
  const rootId = getCircuitRootId(zone, zones);
  const members = zones.filter((candidate) => getCircuitRootId(candidate, zones) === rootId);
  return [...members.filter((m) => m.id === rootId), ...members.filter((m) => m.id !== rootId)];
}

/** Total pipe in a circuit: every member's spiral plus its own leader (or tap). */
export function circuitLengthMm(zone: Zone, zones: Zone[]): number {
  return getCircuitZones(zone, zones).reduce((sum, member) => sum + member.spiralLengthMm + member.leaderLengthMm, 0);
}

function chainDepth(zone: Zone, byId: Map<string, Zone>): number {
  let depth = 0;
  const seen = new Set<string>([zone.id]);
  let current = zone;
  while (current.mergedIntoZoneId) {
    const next = byId.get(current.mergedIntoZoneId);
    if (!next || seen.has(next.id)) break;
    seen.add(next.id);
    current = next;
    depth++;
  }
  return depth;
}

function openLeader(zone: Zone, anchor: Point | null, waypoints: Point[] | null): Zone {
  return {
    ...zone,
    leaderWaypoints: waypoints,
    leaderLengthMm: anchor && waypoints ? openLeaderLengthMm(anchor, waypoints) : 0,
  };
}

/**
 * Keep every merged zone's tap attached to the leader it joins, and drop merges that no
 * longer make sense (target deleted, the tap's own routing cleared, or the zone re-routed to
 * a manifold). A dropped merge keeps its drawn path as an ordinary open-ended leader, so
 * nothing the user drew is lost.
 *
 * Returns the input array untouched when nothing moved, so it's safe to run after every
 * store update.
 */
export function reattachMergedLeaders(zones: Zone[], manifolds: Manifold[]): Zone[] {
  if (!zones.some((zone) => zone.mergedIntoZoneId)) return zones;

  const byId = new Map(zones.map((zone) => [zone.id, zone]));
  // Shallowest first, so a chained tap is snapped onto its target's already-updated tap.
  const merged = zones
    .filter((zone) => zone.mergedIntoZoneId)
    .sort((a, b) => chainDepth(a, byId) - chainDepth(b, byId));

  let changed = false;
  for (const original of merged) {
    const zone = byId.get(original.id)!;
    const target = zone.mergedIntoZoneId ? byId.get(zone.mergedIntoZoneId) : undefined;
    const anchor = getLeaderAnchor(zone);
    const waypoints = zone.leaderWaypoints;

    const invalid =
      !target ||
      !anchor ||
      !waypoints ||
      waypoints.length === 0 ||
      zone.manifoldId !== null ||
      wouldCreateMergeCycle(zone.id, target.id, zones);
    const centerline = target && !invalid ? getLeaderCenterline(target, manifolds) : null;

    if (invalid || !centerline) {
      byId.set(zone.id, { ...openLeader(zone, anchor, waypoints), mergedIntoZoneId: null });
      changed = true;
      continue;
    }

    const end = waypoints[waypoints.length - 1];
    const snapped = closestPointOnPath(end, centerline)!.point;
    const moved = Math.hypot(snapped.x - end.x, snapped.y - end.y) > MOVE_EPSILON_MM;
    const nextWaypoints = moved ? [...waypoints.slice(0, -1), snapped] : waypoints;
    const nextLength = openLeaderLengthMm(anchor, nextWaypoints);
    if (moved || Math.abs(nextLength - zone.leaderLengthMm) > MOVE_EPSILON_MM) {
      byId.set(zone.id, { ...zone, leaderWaypoints: nextWaypoints, leaderLengthMm: nextLength });
      changed = true;
    }
  }

  return changed ? zones.map((zone) => byId.get(zone.id)!) : zones;
}
