import { beforeEach, describe, expect, it } from 'vitest';
import { createUfhStore } from './store';
import { buildingHeatLoss, floorContextFor, floorDrawings } from './floors';
import { calculateHeatLoss } from '../geometry/heatLoss';
import { calculateRoomHeatLoss } from '../geometry/roomHeatLoss';

type Store = ReturnType<typeof createUfhStore>;

/** A closed box of outside walls, `w` × `h` mm, from the origin. */
function box(store: Store, w: number, h: number, x0 = 0) {
  const s = store.getState();
  s.addWall({ x: x0, y: 0 }, { x: x0 + w, y: 0 });
  s.addWall({ x: x0 + w, y: 0 }, { x: x0 + w, y: h });
  s.addWall({ x: x0 + w, y: h }, { x: x0, y: h });
  s.addWall({ x: x0, y: h }, { x: x0, y: 0 });
}

function building(store: Store) {
  const s = store.getState();
  return buildingHeatLoss(s, s.construction, s.designIndoorTempC, s.outdoorDesignTempC);
}

function floorResult(store: Store, level: number) {
  return building(store).floors.find((entry) => entry.floor.level === level)!.result;
}

const keys = (result: ReturnType<typeof calculateHeatLoss>) => result.elements.map((element) => element.key);

describe('heat loss over several floors', () => {
  beforeEach(() => localStorage.clear());

  it('leaves a single storey as it was', () => {
    const store = createUfhStore();
    box(store, 8000, 6000);
    const s = store.getState();
    const plain = calculateHeatLoss({ ...s, indoorC: s.designIndoorTempC, outdoorC: s.outdoorDesignTempC });
    expect(building(store).totalW).toBeCloseTo(plain.totalW, 6);
    expect(keys(plain)).toContain('floor');
    expect(keys(plain)).toContain('ceiling');
  });

  it('loses nothing between two heated floors', () => {
    const store = createUfhStore();
    box(store, 8000, 6000);
    const s0 = store.getState();
    const single = calculateHeatLoss({ ...s0, indoorC: s0.designIndoorTempC, outdoorC: s0.outdoorDesignTempC }).totalW;
    store.getState().addFloor('above');
    box(store, 8000, 6000);
    const ground = floorResult(store, 0);
    const upper = floorResult(store, 1);
    expect(keys(ground)).toContain('floor');
    expect(keys(ground)).not.toContain('ceiling');
    expect(keys(upper)).not.toContain('floor');
    expect(keys(upper)).not.toContain('floorOverOutside');
    expect(keys(upper)).toContain('ceiling');
    const total = building(store).totalW;
    // Two storeys lose less than two bungalows: no roof over the ground floor, no ground under the upper one.
    expect(total).toBeGreaterThan(single);
    expect(total).toBeLessThan(2 * single);
  });

  it('counts the overhang of a larger upper floor as floor over outside air, and the roof over the part of a floor nothing covers', () => {
    const store = createUfhStore();
    box(store, 6000, 6000);
    store.getState().addFloor('above');
    box(store, 9000, 6000);
    const upper = floorResult(store, 1);
    const overhang = upper.elements.find((element) => element.key === 'floorOverOutside')!;
    // The upper floor's clear area past the ground floor's outline: from x = 6075 (the ground floor's wall face) to 8925.
    expect(overhang.areaM2).toBeCloseTo((8925 - 6075) * 5850 / 1e6, 1);

    // Swapped: a larger ground floor keeps the roof space over the part the upper floor doesn't cover.
    localStorage.clear();
    const other = createUfhStore();
    box(other, 9000, 6000);
    other.getState().addFloor('above');
    box(other, 6000, 6000);
    const ground = floorResult(other, 0);
    const ceiling = ground.elements.find((element) => element.key === 'ceiling')!;
    expect(ceiling.areaM2).toBeCloseTo((8925 - 6075) * 5850 / 1e6, 1);
  });

  it('makes an unheated basement a reduced loss for the floor over it', () => {
    const store = createUfhStore();
    box(store, 8000, 6000);
    store.getState().addFloor('below');
    box(store, 8000, 6000);
    expect(store.getState().floors.find((floor) => floor.level === -1)!.heated).toBeUndefined();
    const basement = floorResult(store, -1);
    expect(basement.unheated).toBe(true);
    expect(basement.totalW).toBe(0);
    const ground = floorResult(store, 0);
    expect(keys(ground)).toContain('floorOverUnheated');
    expect(keys(ground)).not.toContain('floor');
    expect(building(store).totalW).toBeCloseTo(ground.totalW, 6);
  });

  it('puts a heated basement on the ground, its walls against it', () => {
    const store = createUfhStore();
    box(store, 8000, 6000);
    store.getState().addFloor('below');
    box(store, 8000, 6000);
    const basementId = store.getState().activeFloorId;
    store.getState().setFloorHeated(basementId, true);
    const basement = floorResult(store, -1);
    expect(keys(basement)).toContain('groundWalls');
    expect(keys(basement)).toContain('floor');
    expect(keys(basement)).not.toContain('ceiling');
    expect(keys(floorResult(store, 0))).not.toContain('floorOverUnheated');
  });

  it('passes heat between rooms on different floors at different temperatures, and the rooms add up to the floor', () => {
    const store = createUfhStore();
    box(store, 8000, 6000);
    const groundId = store.getState().activeFloorId;
    store.getState().addFloor('above');
    box(store, 8000, 6000);
    const s = store.getState();
    // The upper room kept warmer than the default indoor temperature.
    const [room] = calculateRoomHeatLoss({ ...s, indoorC: s.designIndoorTempC, outdoorC: s.outdoorDesignTempC });
    store.getState().updateRoomDefinition(room.labelPoint, { temperatureC: s.designIndoorTempC + 4 });
    const after = store.getState();
    const drawings = floorDrawings(after);
    const upperRooms = calculateRoomHeatLoss({
      ...after,
      indoorC: after.designIndoorTempC,
      outdoorC: after.outdoorDesignTempC,
      floorContext: floorContextFor(drawings, after.activeFloorId, after.designIndoorTempC),
    });
    store.getState().switchFloor(groundId);
    const back = store.getState();
    const groundRooms = calculateRoomHeatLoss({
      ...back,
      indoorC: back.designIndoorTempC,
      outdoorC: back.outdoorDesignTempC,
      floorContext: floorContextFor(floorDrawings(back), back.activeFloorId, back.designIndoorTempC),
    });
    expect(upperRooms[0].temperatureC).toBe(back.designIndoorTempC + 4);
    expect(upperRooms[0].internalW).toBeGreaterThan(0);
    expect(groundRooms[0].internalW).toBeCloseTo(-upperRooms[0].internalW, 6);
    // Apart from what passes between the floors, the room's loss and its floor's agree.
    expect(groundRooms[0].totalW - groundRooms[0].internalW).toBeCloseTo(floorResult(store, 0).totalW, 0);
  });
});

describe('sloped ceiling', () => {
  beforeEach(() => localStorage.clear());

  it('enlarges the ceiling by 1 / cos(slope), in the quantities and the heat loss', () => {
    const store = createUfhStore();
    box(store, 8000, 6000);
    const flat = floorResult(store, 0).elements.find((element) => element.key === 'ceiling')!;
    store.getState().updateConstruction({ ceiling: { slopeDeg: 45 } });
    const sloped = floorResult(store, 0).elements.find((element) => element.key === 'ceiling')!;
    expect(sloped.areaM2).toBeCloseTo(flat.areaM2 * Math.SQRT2, 6);
    expect(sloped.heatW).toBeCloseTo(flat.heatW * Math.SQRT2, 6);
    const s = store.getState();
    const [room] = calculateRoomHeatLoss({ ...s, indoorC: s.designIndoorTempC, outdoorC: s.outdoorDesignTempC });
    // The one room is the whole floor, so it loses what the floor does.
    expect(room.totalW).toBeCloseTo(floorResult(store, 0).totalW, 0);
  });

  it('slopes only the part of a ceiling past the floor above', () => {
    const store = createUfhStore();
    box(store, 9000, 6000);
    store.getState().addFloor('above');
    box(store, 6000, 6000);
    const flat = floorResult(store, 0).elements.find((element) => element.key === 'ceiling')!;
    store.getState().updateConstruction({ ceiling: { slopeDeg: 30 } });
    const sloped = floorResult(store, 0).elements.find((element) => element.key === 'ceiling')!;
    expect(sloped.areaM2).toBeCloseTo(flat.areaM2 / Math.cos(Math.PI / 6), 6);
  });

  it('keeps the slope between 0 and 75 degrees and saves it', () => {
    const store = createUfhStore();
    store.getState().updateConstruction({ ceiling: { slopeDeg: 120 } });
    expect(store.getState().construction.ceiling.slopeDeg).toBe(75);
    store.getState().updateConstruction({ ceiling: { slopeDeg: -5 } });
    expect(store.getState().construction.ceiling.slopeDeg).toBe(0);
    store.getState().updateConstruction({ ceiling: { slopeDeg: 35 } });
    const reloaded = createUfhStore();
    expect(reloaded.getState().construction.ceiling.slopeDeg).toBe(35);
  });
});
