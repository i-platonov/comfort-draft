import { describe, expect, it } from 'vitest';
import type { Point, RoomDefinition, Wall, Zone } from '../types';
import { definitionFor, detectRooms, resolveRoom, roomAt } from './rooms';

const wall = (id: string, ax: number, ay: number, bx: number, by: number, thicknessMm = 200): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thicknessMm });
const house = [wall('n', 0, 0, 8000, 0), wall('e', 8000, 0, 8000, 6000), wall('s', 8000, 6000, 0, 6000), wall('w', 0, 6000, 0, 0), wall('p', 4000, 0, 4000, 6000, 100)];
const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const zone = (name: string, points: Point[], targetRoomTempC: number) => ({ id: name, name, polygon: { points }, targetRoomTempC }) as unknown as Zone;
const definition = (anchor: Point, name: string, temperatureC: number | null): RoomDefinition => ({ id: name || 'unnamed', name, temperatureC, anchor });

describe('rooms', () => {
  const rooms = detectRooms(house);
  const west = roomAt(rooms, { x: 1000, y: 1000 })!;
  const east = roomAt(rooms, { x: 7000, y: 1000 })!;

  it('are the spaces the walls enclose, numbered, each with a label point inside it', () => {
    expect(rooms).toHaveLength(2);
    expect(rooms.map((room) => room.number).sort()).toEqual([1, 2]);
    expect(west.areaM2).toBeCloseTo(3.85 * 5.8, 6);
    expect(roomAt(rooms, west.labelPoint)).toBe(west);
    expect(roomAt(rooms, { x: 4000, y: 3000 })).toBeUndefined();
    expect(detectRooms([])).toEqual([]);
  });

  it('take their own name and temperature first, then the heating zone\'s, then the defaults', () => {
    const zones = [zone('Living', rect(100, 100, 3900, 5900), 21), zone('Bath', rect(4100, 100, 7900, 5900), 24)];
    expect(resolveRoom(west, [], zones, [], 20)).toMatchObject({ name: 'Living', temperatureC: 21, source: 'zone', named: true });
    expect(resolveRoom(west, [definition({ x: 500, y: 500 }, 'Lounge', 22)], zones, [], 20)).toMatchObject({ name: 'Lounge', temperatureC: 22, source: 'room' });
    // An empty name or temperature falls through to the zone's.
    expect(resolveRoom(west, [definition({ x: 500, y: 500 }, '  ', 23)], zones, [], 20)).toMatchObject({ name: 'Living', temperatureC: 23, source: 'room' });
    expect(resolveRoom(west, [definition({ x: 500, y: 500 }, 'Lounge', null)], zones, [], 20)).toMatchObject({ name: 'Lounge', temperatureC: 21 });
    expect(resolveRoom(east, [], [], [], 20)).toMatchObject({ name: `${east.number}`, named: false, temperatureC: 20, source: 'default' });
  });

  it('find their setting by the point pinned inside them, so it follows the room through a wall edit', () => {
    const lounge = definition({ x: 500, y: 500 }, 'Lounge', 22);
    expect(definitionFor(west, [lounge])).toBe(lounge);
    expect(definitionFor(east, [lounge])).toBeUndefined();
    // Move the partition: the west room grows, and the pinned point is still inside it.
    const moved = detectRooms([...house.slice(0, 4), wall('p', 5000, 0, 5000, 6000, 100)]);
    expect(definitionFor(roomAt(moved, { x: 1000, y: 1000 })!, [lounge])).toBe(lounge);
  });
});
