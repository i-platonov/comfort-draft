import { cutWallRegions } from '../export/drawing/walls';
import { labelCandidates } from '../export/drawing/sheets/common';
import type { Point, RoomDefinition, VentZone, Wall, Zone } from '../types';
import { isPointInPolygon } from './ventZones';

/**
 * Rooms are the spaces the walls enclose; their shape always comes from the walls. A room can
 * be given a name and a temperature in the Construction workspace: that setting is kept as a
 * point inside the room, so it follows the room through wall edits as long as the point stays
 * inside it. Without one, a room takes the name and target temperature of the heating zone in
 * it (or the ventilation zone's name), and otherwise its number and the indoor design temperature.
 */

export interface DetectedRoom {
  /** The room's place in the list, 1-based: its number while it has no name. */
  number: number;
  /** The room's clear outline, mm. */
  polygon: Point[];
  /** A point well inside the room, to label it at and to pin a new setting to. */
  labelPoint: Point;
  areaM2: number;
}

function ringArea(ring: readonly Point[]): number {
  let sum = 0;
  ring.forEach((p, i) => {
    const q = ring[(i + 1) % ring.length];
    sum += p.x * q.y - q.x * p.y;
  });
  return Math.abs(sum) / 2;
}

/** The rooms the walls enclose: the holes in their merged outline, openings left out so a doorway doesn't join two rooms. */
export function detectRooms(walls: readonly Wall[]): DetectedRoom[] {
  return cutWallRegions([...walls], [])
    .flatMap(([, ...holes]) => holes)
    .map((polygon, index) => ({
      number: index + 1,
      polygon,
      labelPoint: labelCandidates({ points: polygon })[0] ?? polygon[0],
      areaM2: ringArea(polygon) / 1e6,
    }));
}

/** The room the point is in, if any. */
export function roomAt(rooms: readonly DetectedRoom[], point: Point): DetectedRoom | undefined {
  return rooms.find((room) => isPointInPolygon(point, { points: room.polygon }));
}

/** The setting pinned inside the room, if there is one. */
export function definitionFor(room: DetectedRoom, definitions: readonly RoomDefinition[]): RoomDefinition | undefined {
  return definitions.find((definition) => isPointInPolygon(definition.anchor, { points: room.polygon }));
}

export interface ResolvedRoom {
  name: string;
  /** Whether the name is a real one (the room's own or a zone's) rather than the room's number. */
  named: boolean;
  temperatureC: number;
  /** Where the name and temperature came from. */
  source: 'room' | 'zone' | 'ventZone' | 'default';
  definition?: RoomDefinition;
}

/** A room's name and temperature: its own setting first, then the heating zone in it, then the ventilation zone, then the defaults. */
export function resolveRoom(
  room: DetectedRoom,
  definitions: readonly RoomDefinition[],
  zones: readonly Zone[],
  ventZones: readonly VentZone[],
  indoorC: number,
): ResolvedRoom {
  const definition = definitionFor(room, definitions);
  const zone = zones.find((candidate) => isPointInPolygon(room.labelPoint, candidate.polygon));
  const ventZone = ventZones.find((candidate) => isPointInPolygon(room.labelPoint, candidate.polygon));
  const fallbackName = zone?.name ?? ventZone?.name;
  const name = definition?.name.trim() ? definition.name.trim() : fallbackName ?? `${room.number}`;
  const temperatureC = definition?.temperatureC ?? zone?.targetRoomTempC ?? indoorC;
  const source = definition && (definition.name.trim() || definition.temperatureC !== null) ? 'room' : zone ? 'zone' : ventZone ? 'ventZone' : 'default';
  return { name, named: Boolean(definition?.name.trim() || fallbackName), temperatureC, source, ...(definition ? { definition } : {}) };
}
