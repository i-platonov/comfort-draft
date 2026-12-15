import type { Manifold, Point, Zone } from '../types';
import { buildManualLeaderPaths, buildOpenLeaderPaths } from './manualRouting';
import { isPointInPolygon } from './ventZones';

/**
 * Length of a polyline that lies inside a polygon, mm. Each segment is cut where it crosses the
 * polygon's edges, and the pieces whose middle is inside are summed.
 */
export function polylineLengthInPolygonMm(path: readonly Point[], polygon: readonly Point[]): number {
  let total = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i];
    const b = path[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) continue;
    // Where along a→b (0–1) the segment crosses an edge of the polygon.
    const cuts = [0, 1];
    for (let j = 0; j < polygon.length; j++) {
      const p = polygon[j];
      const q = polygon[(j + 1) % polygon.length];
      const ex = q.x - p.x;
      const ey = q.y - p.y;
      const denominator = dx * ey - dy * ex;
      if (Math.abs(denominator) < 1e-12) continue;
      const t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / denominator;
      const u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / denominator;
      if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
    }
    cuts.sort((x, y) => x - y);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const from = cuts[k];
      const to = cuts[k + 1];
      if (to - from < 1e-12) continue;
      const middle = { x: a.x + dx * ((from + to) / 2), y: a.y + dy * ((from + to) / 2) };
      if (isPointInPolygon(middle, { points: [...polygon] })) total += (to - from) * length;
    }
  }
  return total;
}

/** The centreline of each zone's leader (one line for the supply+return pair), by zone id. */
export function leaderPathsByZone(zones: Zone[], manifolds: Manifold[]): Map<string, Point[]> {
  const paths = new Map<string, Point[]>();
  for (const { zoneId, leaderPath } of buildManualLeaderPaths(zones, manifolds)) {
    if (leaderPath) paths.set(zoneId, leaderPath);
  }
  for (const { zoneId, leaderPath } of buildOpenLeaderPaths(zones)) paths.set(zoneId, leaderPath);
  return paths;
}

/** Where one zone's tube lies: the share of its length in each room. */
export interface ZoneTubeShares {
  /** Room index → share of the zone's whole tube (loop and leader) in that room, 0–1. */
  byRoom: Map<number, number>;
  /** The share of the tube that is leader, 0–1. */
  leaderShare: number;
  /** The share of the tube that is leader inside the zone's own room, 0–1. */
  leaderInOwnRoomShare: number;
}

const tubeMm = (zone: Zone) => (Number(zone.spiralLengthMm) || 0) + (Number(zone.leaderLengthMm) || 0);

/**
 * For each zone, the share of its tube in each room: the loop in its own room, the leader — twice
 * the centreline, for supply and return — in the rooms it runs through. Leader inside walls or
 * outside every room lies in no room. A zone with no tube yet counts as all in its own room.
 */
export function tubeSharesByRoom(input: {
  zones: readonly Zone[];
  manifolds: readonly Manifold[];
  rooms: ReadonlyArray<{ polygon: readonly Point[] }>;
  /** The room each zone lies in, as an index into `rooms`, or null. */
  roomOfZone: ReadonlyArray<number | null>;
}): ZoneTubeShares[] {
  const paths = leaderPathsByZone([...input.zones], [...input.manifolds]);
  return input.zones.map((zone, index) => {
    const own = input.roomOfZone[index];
    const byRoom = new Map<number, number>();
    const total = tubeMm(zone);
    if (total <= 0) {
      if (own !== null) byRoom.set(own, 1);
      return { byRoom, leaderShare: 0, leaderInOwnRoomShare: 0 };
    }
    const add = (room: number, share: number) => byRoom.set(room, (byRoom.get(room) ?? 0) + share);
    if (own !== null) add(own, (Number(zone.spiralLengthMm) || 0) / total);
    const leaderMm = Number(zone.leaderLengthMm) || 0;
    const path = paths.get(zone.id);
    let leaderInOwnRoomShare = 0;
    if (path && leaderMm > 0) {
      input.rooms.forEach((room, roomIndex) => {
        const share = (2 * polylineLengthInPolygonMm(path, room.polygon)) / total;
        if (share <= 0) return;
        add(roomIndex, share);
        if (roomIndex === own) leaderInOwnRoomShare += share;
      });
    }
    return { byRoom, leaderShare: leaderMm / total, leaderInOwnRoomShare };
  });
}

export interface RoomPipeHeat {
  /** From the zones that lie in the room: their loops, and their leaders while still in the room, W. */
  ownZonesW: number;
  /** From other rooms' leaders running through the room, W. */
  passingLeadersW: number;
}

export interface PipeHeatByRoom {
  /** Per room, in the order given. */
  rooms: RoomPipeHeat[];
  /** Per zone: what its leader gives off outside the zone's own room, W. */
  leaderElsewhereW: number[];
}

/**
 * Where the heat of each zone's tube is given off. The tube gives off the same per metre all
 * along (the output model has no temperature drop along the loop), so a zone's output is split
 * by length, as `tubeSharesByRoom` lays it out.
 */
export function pipeHeatByRoom(input: {
  zones: Zone[];
  manifolds: Manifold[];
  rooms: ReadonlyArray<{ polygon: readonly Point[] }>;
  /** The room each zone lies in, as an index into `rooms`, or null. */
  roomOfZone: ReadonlyArray<number | null>;
  /** Each zone's output, W. */
  heatW: readonly number[];
}): PipeHeatByRoom {
  const rooms: RoomPipeHeat[] = input.rooms.map(() => ({ ownZonesW: 0, passingLeadersW: 0 }));
  const shares = tubeSharesByRoom(input);
  const leaderElsewhereW = shares.map(({ byRoom, leaderShare, leaderInOwnRoomShare }, index) => {
    const heat = input.heatW[index];
    const own = input.roomOfZone[index];
    byRoom.forEach((share, room) => {
      if (room === own) rooms[room].ownZonesW += heat * share;
      else rooms[room].passingLeadersW += heat * share;
    });
    return Math.max(0, heat * (leaderShare - leaderInOwnRoomShare));
  });
  return { rooms, leaderElsewhereW };
}

/**
 * The output each zone has to give so that every room gets its need, leaders included. A room's
 * zones make up what the leaders running through it don't already give — split between them by
 * area — and each gives that through the part of its tube in its own room, the rest of its
 * output going where its leader runs. That in turn changes what the other rooms get from
 * passing leaders, so it is worked out again until it settles. A room already covered by passing
 * leaders asks nothing of its zones. Zones outside every room are given nothing to do.
 * A zone is held to the most it can give (`maxOutputW`), so the rooms its leader crosses don't
 * count on heat it can't deliver; such a zone is `limited`.
 */
export function requiredZoneOutputsW(input: {
  zones: readonly Zone[];
  shares: readonly ZoneTubeShares[];
  /** Each room's need, W. */
  roomNeedW: readonly number[];
  roomOfZone: ReadonlyArray<number | null>;
  /** The most each zone can give, W; left out, no limit. */
  maxOutputW?: readonly number[];
}): { outputW: number[]; limited: boolean[] } {
  const { zones, shares, roomNeedW, roomOfZone, maxOutputW } = input;
  // Each zone's part of its room's own-zone heat, by area.
  const roomAreaMm2 = roomNeedW.map(() => 0);
  zones.forEach((zone, index) => {
    const own = roomOfZone[index];
    if (own !== null) roomAreaMm2[own] += Math.max(0, zone.areaMm2);
  });
  const areaShare = zones.map((zone, index) => {
    const own = roomOfZone[index];
    if (own === null) return 0;
    const siblings = zones.filter((_, other) => roomOfZone[other] === own).length;
    return roomAreaMm2[own] > 0 ? Math.max(0, zone.areaMm2) / roomAreaMm2[own] : 1 / siblings;
  });
  const ownShare = zones.map((_, index) => {
    const own = roomOfZone[index];
    return own === null ? 0 : (shares[index]?.byRoom.get(own) ?? 0);
  });

  let outputW = zones.map(() => 0);
  let limited = zones.map(() => false);
  for (let round = 0; round < 100; round++) {
    const passingW = roomNeedW.map(() => 0);
    outputW.forEach((watts, index) => {
      shares[index]?.byRoom.forEach((share, room) => {
        if (room !== roomOfZone[index]) passingW[room] += watts * share;
      });
    });
    const wanted = zones.map((_, index) => {
      const own = roomOfZone[index];
      if (own === null || ownShare[index] <= 0) return 0;
      return (Math.max(0, roomNeedW[own] - passingW[own]) * areaShare[index]) / ownShare[index];
    });
    const max = (index: number) => maxOutputW?.[index] ?? Infinity;
    const next = wanted.map((watts, index) => Math.min(watts, max(index)));
    limited = wanted.map((watts, index) => watts > max(index) + 0.01);
    const change = Math.max(0, ...next.map((watts, index) => Math.abs(watts - outputW[index])));
    outputW = next;
    if (change < 0.01) break;
  }
  return { outputW, limited };
}
