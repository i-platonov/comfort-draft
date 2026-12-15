import { beforeEach, describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { createUfhStore, mergePersistedStoreState, partializeStoreState } from './store';
import { generateSampleProject } from './sampleProject';
import { defaultFloorName } from './floors';

describe('floors', () => {
  beforeEach(() => localStorage.clear());

  it('starts with a single floor and no basement', () => {
    const { floors, activeFloorId } = createUfhStore().getState();
    expect(floors).toEqual([{ id: activeFloorId, level: 0 }]);
  });

  it('keeps each floor its own drawing', () => {
    const store = createUfhStore();
    generateSampleProject(store);
    const ground = store.getState();
    const groundFloorId = ground.activeFloorId;
    const before = { walls: ground.walls.length, zones: ground.zones.map((z) => [z.id, Math.round(z.leaderLengthMm), Math.round(z.spiralLengthMm)]), furniture: ground.furniture.length, devices: ground.electricalDevices.length };

    store.getState().addFloor('above');
    const upper = store.getState();
    expect(upper.floors.map((f) => f.level)).toEqual([0, 1]);
    expect(upper.activeFloorId).not.toBe(groundFloorId);
    expect(upper.walls).toHaveLength(0);
    expect(upper.zones).toHaveLength(0);
    expect(upper.furniture).toHaveLength(0);
    upper.addWall({ x: 0, y: 0 }, { x: 5000, y: 0 });

    store.getState().switchFloor(groundFloorId);
    const back = store.getState();
    expect(back.walls).toHaveLength(before.walls);
    expect(back.zones.map((z) => [z.id, Math.round(z.leaderLengthMm), Math.round(z.spiralLengthMm)])).toEqual(before.zones);
    expect(back.furniture).toHaveLength(before.furniture);
    expect(back.electricalDevices).toHaveLength(before.devices);

    const upperId = back.floors.find((f) => f.level === 1)!.id;
    store.getState().switchFloor(upperId);
    expect(store.getState().walls).toHaveLength(1);
  });

  it('keeps the workspace when switching floors', () => {
    const store = createUfhStore();
    store.getState().setDesignMode('electrical');
    store.getState().addFloor('below');
    expect(store.getState().designMode).toBe('electrical');
    expect(store.getState().floors.map((f) => f.level)).toEqual([-1, 0]);
  });

  it('saves and loads every floor', () => {
    const store = createUfhStore();
    store.getState().addWall({ x: 0, y: 0 }, { x: 4000, y: 0 });
    store.getState().addFloor('above');
    store.getState().addWall({ x: 0, y: 0 }, { x: 3000, y: 0 });
    store.getState().addWall({ x: 3000, y: 0 }, { x: 3000, y: 3000 });
    const saved = JSON.parse(JSON.stringify(partializeStoreState(store.getState())));
    const loaded = mergePersistedStoreState(saved, createUfhStore().getState());
    expect(loaded.floors).toHaveLength(2);
    expect(loaded.walls).toHaveLength(2);
    const groundId = loaded.floors.find((f) => f.level === 0)!.id;
    expect((loaded.otherFloorData[groundId].walls as unknown[]).length).toBe(1);
  });

  it('opens a project saved before floors as a single floor', () => {
    const loaded = mergePersistedStoreState({ zones: [], walls: [{ id: 'w', a: { x: 0, y: 0 }, b: { x: 1000, y: 0 }, thicknessMm: 150 }] }, createUfhStore().getState());
    expect(loaded.floors).toEqual([{ id: loaded.activeFloorId, level: 0 }]);
    expect(loaded.walls).toHaveLength(1);
  });

  it('deletes a floor, closing the gap, but never the last one', () => {
    const store = createUfhStore();
    store.getState().addFloor('above');
    store.getState().addFloor('above');
    const middle = store.getState().floors.find((f) => f.level === 1)!;
    store.getState().deleteFloor(middle.id);
    expect(store.getState().floors.map((f) => f.level)).toEqual([0, 1]);
    // Deleting the floor being worked on steps onto another.
    const top = store.getState().floors.find((f) => f.level === 1)!;
    expect(store.getState().activeFloorId).toBe(top.id);
    store.getState().deleteFloor(top.id);
    expect(store.getState().floors).toHaveLength(1);
    store.getState().deleteFloor(store.getState().floors[0].id);
    expect(store.getState().floors).toHaveLength(1);
  });

  it('names floors by level unless renamed', () => {
    const t = ((key: string, options?: Record<string, unknown>) => `${key}${options ? JSON.stringify(options) : ''}`) as unknown as TFunction;
    expect(defaultFloorName(0, t)).toBe('floors.ground');
    expect(defaultFloorName(1, t)).toContain('"ordinal":"2nd"');
    expect(defaultFloorName(2, t)).toContain('"ordinal":"3rd"');
    expect(defaultFloorName(-1, t)).toBe('floors.basement');
    const store = createUfhStore();
    const id = store.getState().activeFloorId;
    store.getState().renameFloor(id, 'Attic');
    expect(store.getState().floors[0].name).toBe('Attic');
    store.getState().renameFloor(id, '  ');
    expect(store.getState().floors[0].name).toBeUndefined();
  });
});
