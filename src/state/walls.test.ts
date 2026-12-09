import { beforeEach, describe, expect, it } from 'vitest';
import { createUfhStore } from './store';

function storeWithWalls() {
  const store = createUfhStore();
  const { addWall } = store.getState();
  addWall({ x: 0, y: 0 }, { x: 4000, y: 0 });
  addWall({ x: 4000, y: 0 }, { x: 4000, y: 3000 });
  addWall({ x: 4000, y: 3000 }, { x: 0, y: 3000 });
  return store;
}

describe('wall selection', () => {
  beforeEach(() => window.localStorage.clear());

  it('replaces the selection on a plain click and extends it on an additive one', () => {
    const store = storeWithWalls();
    const [a, b, c] = store.getState().walls.map((wall) => wall.id);
    store.getState().selectWall(a);
    expect(store.getState().selectedWallIds).toEqual([a]);
    store.getState().selectWall(b, true);
    store.getState().selectWall(c, true);
    expect(store.getState().selectedWallIds).toEqual([a, b, c]);
    store.getState().selectWall(b, true);
    expect(store.getState().selectedWallIds).toEqual([a, c]);
    store.getState().selectWall(b);
    expect(store.getState().selectedWallIds).toEqual([b]);
    store.getState().selectWall(null);
    expect(store.getState().selectedWallIds).toEqual([]);
  });

  it('selects every wall at once', () => {
    const store = storeWithWalls();
    store.getState().selectAllWalls();
    expect(store.getState().selectedWallIds).toHaveLength(3);
  });

  it('applies a thickness change to every wall asked for and no other', () => {
    const store = storeWithWalls();
    const [a, b, c] = store.getState().walls.map((wall) => wall.id);
    store.getState().updateWallsThickness([a, c], 300);
    expect(store.getState().walls.map((wall) => wall.thicknessMm)).toEqual([300, 150, 300]);
    store.getState().updateWallsThickness([b], -5);
    expect(store.getState().walls[1].thicknessMm).toBe(150);
  });

  it('deletes several walls with their openings and drops them from the selection', () => {
    const store = storeWithWalls();
    const [a, b, c] = store.getState().walls.map((wall) => wall.id);
    store.getState().addOpening(a, 'door');
    store.getState().selectAllWalls();
    store.getState().deleteWalls([a, b]);
    expect(store.getState().walls.map((wall) => wall.id)).toEqual([c]);
    expect(store.getState().openings).toEqual([]);
    expect(store.getState().selectedWallIds).toEqual([c]);
  });
});

describe('drawing walls', () => {
  beforeEach(() => window.localStorage.clear());

  it('chains each wall onto the last point until Enter ends the run, and the tool stays armed', () => {
    const store = createUfhStore();
    store.getState().setToolMode('drawWall');
    store.getState().startDrawWall({ x: 0, y: 0 });
    store.getState().finishDrawWall({ x: 3000, y: 0 });
    expect(store.getState().drawWallStart).toEqual({ x: 3000, y: 0 });
    store.getState().endDrawWall();
    expect(store.getState().drawWallStart).toBeNull();
    expect(store.getState().toolMode).toBe('drawWall');
    expect(store.getState().walls).toHaveLength(1);
  });

  it('Escape leaves the tool and forgets an unfinished wall', () => {
    const store = createUfhStore();
    store.getState().setToolMode('drawWall');
    store.getState().startDrawWall({ x: 0, y: 0 });
    store.getState().cancelDrawing();
    expect(store.getState().drawWallStart).toBeNull();
    expect(store.getState().toolMode).toBe('select');
  });
});

describe('wall insulation', () => {
  beforeEach(() => window.localStorage.clear());

  it('adds layers outermost-last to every wall asked for, on the outer face', () => {
    const store = storeWithWalls();
    const [a, b, c] = store.getState().walls.map((wall) => wall.id);
    store.getState().addWallInsulationLayer([a, c], 'eps', 100);
    store.getState().addWallInsulationLayer([a], 'stoneWool', 50);
    const [wa, wb, wc] = store.getState().walls;
    expect(wa.insulation?.layers.map((layer) => [layer.material, layer.thicknessMm])).toEqual([['eps', 100], ['stoneWool', 50]]);
    expect(wb.insulation).toBeUndefined();
    expect(wc.insulation?.layers).toHaveLength(1);
    expect(b).toBe(wb.id);
    // The first wall runs along the top of the room, so its outer face is the one toward -y.
    expect(wa.insulation?.side).toBe(-1);
  });

  it('ignores a layer with no usable thickness', () => {
    const store = storeWithWalls();
    const id = store.getState().walls[0].id;
    store.getState().addWallInsulationLayer([id], 'eps', 0);
    store.getState().addWallInsulationLayer([id], 'eps', Number.NaN);
    expect(store.getState().walls[0].insulation).toBeUndefined();
  });

  it('edits, reorders and removes a layer, dropping the insulation with its last layer', () => {
    const store = storeWithWalls();
    const id = store.getState().walls[0].id;
    store.getState().addWallInsulationLayer([id], 'eps', 100);
    store.getState().addWallInsulationLayer([id], 'glassWool', 40);
    const [first, second] = store.getState().walls[0].insulation!.layers;
    store.getState().updateWallInsulationLayer(id, first.id, { material: 'greyEps', thicknessMm: 120 });
    store.getState().updateWallInsulationLayer(id, second.id, { thicknessMm: -1 });
    expect(store.getState().walls[0].insulation!.layers.map((l) => [l.material, l.thicknessMm])).toEqual([['greyEps', 120], ['glassWool', 40]]);
    store.getState().moveWallInsulationLayer(id, second.id, -1);
    expect(store.getState().walls[0].insulation!.layers.map((l) => l.id)).toEqual([second.id, first.id]);
    store.getState().moveWallInsulationLayer(id, second.id, -1);
    expect(store.getState().walls[0].insulation!.layers.map((l) => l.id)).toEqual([second.id, first.id]);
    store.getState().removeWallInsulationLayer(id, second.id);
    store.getState().removeWallInsulationLayer(id, first.id);
    expect(store.getState().walls[0].insulation).toBeUndefined();
  });

  it('flips the side and clears insulation on all the walls asked for', () => {
    const store = storeWithWalls();
    const ids = store.getState().walls.map((wall) => wall.id);
    store.getState().addWallInsulationLayer(ids, 'eps', 100);
    const before = store.getState().walls.map((wall) => wall.insulation!.side);
    store.getState().flipWallInsulationSide([ids[0], ids[1]]);
    const after = store.getState().walls.map((wall) => wall.insulation!.side);
    expect(after).toEqual([-before[0], -before[1], before[2]]);
    store.getState().clearWallInsulation([ids[0], ids[2]]);
    expect(store.getState().walls.map((wall) => wall.insulation !== undefined)).toEqual([false, true, false]);
  });

  it('is saved with the project and restored on reload', async () => {
    const store = storeWithWalls();
    const id = store.getState().walls[0].id;
    store.getState().addWallInsulationLayer([id], 'stoneWool', 80);
    const reloaded = createUfhStore();
    await reloaded.persist.rehydrate();
    expect(reloaded.getState().walls[0].insulation?.layers[0]).toMatchObject({ material: 'stoneWool', thicknessMm: 80 });
  });
});

describe('opening settings', () => {
  beforeEach(() => window.localStorage.clear());

  function storeWithOpening(kind: 'door' | 'window') {
    const store = storeWithWalls();
    const wallId = store.getState().walls[0].id;
    store.getState().addOpening(wallId, kind);
    return { store, id: store.getState().openings[0].id };
  }

  it('sets a height and a raise from the floor, refusing nonsense', () => {
    const { store, id } = storeWithOpening('window');
    store.getState().updateOpeningDimensions(id, { heightMm: 1500, sillMm: 600 });
    expect(store.getState().openings[0]).toMatchObject({ heightMm: 1500, sillMm: 600 });
    store.getState().updateOpeningDimensions(id, { heightMm: 0 });
    store.getState().updateOpeningDimensions(id, { sillMm: -10 });
    store.getState().updateOpeningDimensions(id, { heightMm: Number.NaN });
    expect(store.getState().openings[0]).toMatchObject({ heightMm: 1500, sillMm: 600 });
    // A raise of zero is a real value, not "unset".
    store.getState().updateOpeningDimensions(id, { sillMm: 0 });
    expect(store.getState().openings[0].sillMm).toBe(0);
  });

  it('sets the swing of a door', () => {
    const door = storeWithOpening('door');
    door.store.getState().updateOpeningSwing(door.id, { swingSide: -1, hinge: 'b' });
    expect(door.store.getState().openings[0]).toMatchObject({ swingSide: -1, hinge: 'b' });
  });

  it('does not give a window a swing', () => {
    const window = storeWithOpening('window');
    window.store.getState().updateOpeningSwing(window.id, { swingSide: -1 });
    expect(window.store.getState().openings[0].swingSide).toBeUndefined();
  });

  it('goes back to the standard size and swing when the kind changes', () => {
    const { store, id } = storeWithOpening('door');
    store.getState().updateOpeningDimensions(id, { heightMm: 2300, sillMm: 50 });
    store.getState().updateOpeningSwing(id, { swingSide: -1, hinge: 'b' });
    store.getState().updateOpeningKind(id, 'window');
    const opening = store.getState().openings[0];
    expect(opening.kind).toBe('window');
    expect([opening.heightMm, opening.sillMm, opening.swingSide, opening.hinge]).toEqual([undefined, undefined, undefined, undefined]);
    // Setting the same kind again changes nothing.
    store.getState().updateOpeningDimensions(id, { heightMm: 1000 });
    store.getState().updateOpeningKind(id, 'window');
    expect(store.getState().openings[0].heightMm).toBe(1000);
  });

  it('is saved with the project', async () => {
    const { store, id } = storeWithOpening('door');
    store.getState().updateOpeningSwing(id, { swingSide: -1, hinge: 'b' });
    store.getState().updateOpeningDimensions(id, { heightMm: 2200 });
    const reloaded = createUfhStore();
    await reloaded.persist.rehydrate();
    expect(reloaded.getState().openings[0]).toMatchObject({ swingSide: -1, hinge: 'b', heightMm: 2200 });
  });
});
