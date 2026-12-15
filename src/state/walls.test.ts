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

  it('sets how a door opens, back to hinged as the default', () => {
    const door = storeWithOpening('door');
    door.store.getState().updateOpeningDoorType(door.id, 'pocket');
    expect(door.store.getState().openings[0].doorType).toBe('pocket');
    door.store.getState().updateOpeningDoorType(door.id, 'nonsense' as never);
    expect(door.store.getState().openings[0].doorType).toBe('pocket');
    door.store.getState().updateOpeningDoorType(door.id, 'swing');
    expect(door.store.getState().openings[0].doorType).toBeUndefined();
  });

  it('gives a window no door type', () => {
    const window = storeWithOpening('window');
    window.store.getState().updateOpeningDoorType(window.id, 'opening');
    expect(window.store.getState().openings[0].doorType).toBeUndefined();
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

describe('Uw, outside doors and roof windows', () => {
  beforeEach(() => window.localStorage.clear());

  function storeWithOpenings() {
    const store = storeWithWalls();
    const wallId = store.getState().walls[0].id;
    store.getState().addOpening(wallId, 'window');
    store.getState().addOpening(wallId, 'window');
    store.getState().addOpening(wallId, 'door');
    return { store, ids: store.getState().openings.map((opening) => opening.id) };
  }

  it('sets the Uw of several openings at once and no others', () => {
    const { store, ids } = storeWithOpenings();
    store.getState().updateOpeningsUw([ids[0], ids[2]], 0.9);
    expect(store.getState().openings.map((opening) => opening.uw)).toEqual([0.9, undefined, 0.9]);
    store.getState().updateOpeningsUw([ids[0]], undefined);
    expect(store.getState().openings[0].uw).toBeUndefined();
  });

  it('refuses a Uw that makes no sense', () => {
    const { store, ids } = storeWithOpenings();
    store.getState().updateOpeningsUw(ids, 1.1);
    for (const bad of [0, -1, Number.NaN, 11, Number.POSITIVE_INFINITY]) store.getState().updateOpeningsUw(ids, bad);
    expect(store.getState().openings.map((opening) => opening.uw)).toEqual([1.1, 1.1, 1.1]);
  });

  it('marks a door outside or inside, and ignores a window', () => {
    const { store, ids } = storeWithOpenings();
    store.getState().updateOpeningExterior(ids[2], false);
    store.getState().updateOpeningExterior(ids[0], true);
    expect(store.getState().openings.map((opening) => opening.exterior)).toEqual([undefined, undefined, false]);
    store.getState().updateOpeningExterior(ids[2], undefined);
    expect(store.getState().openings[2].exterior).toBeUndefined();
  });

  it('adds roof windows with a standard size and a name each, edits and deletes them', () => {
    const store = createUfhStore();
    store.getState().addSkylight();
    store.getState().addSkylight();
    const [a, b] = store.getState().skylights;
    expect([a.widthMm, a.heightMm]).toEqual([780, 1180]);
    expect(a.name).not.toBe(b.name);
    store.getState().updateSkylight(a.id, { widthMm: 1140, heightMm: 1400, name: 'Loft' });
    store.getState().updateSkylight(a.id, { widthMm: 0 });
    store.getState().updateSkylight(a.id, { heightMm: -3 });
    expect(store.getState().skylights[0]).toMatchObject({ widthMm: 1140, heightMm: 1400, name: 'Loft' });
    store.getState().deleteSkylights([a.id]);
    expect(store.getState().skylights.map((s) => s.id)).toEqual([b.id]);
  });

  it('sets the Uw of several roof windows at once', () => {
    const store = createUfhStore();
    store.getState().addSkylight();
    store.getState().addSkylight();
    store.getState().addSkylight();
    const ids = store.getState().skylights.map((s) => s.id);
    store.getState().updateSkylightsUw([ids[0], ids[2]], 1.2);
    expect(store.getState().skylights.map((s) => s.uw)).toEqual([1.2, undefined, 1.2]);
    store.getState().updateSkylightsUw(ids, 99);
    expect(store.getState().skylights.map((s) => s.uw)).toEqual([1.2, undefined, 1.2]);
  });

  it('are saved with the project, and a bad saved roof window is dropped on load', async () => {
    const { store, ids } = storeWithOpenings();
    store.getState().updateOpeningsUw([ids[0]], 0.95);
    store.getState().addSkylight();
    store.getState().updateSkylightsUw([store.getState().skylights[0].id], 1.3);
    const reloaded = createUfhStore();
    await reloaded.persist.rehydrate();
    expect(reloaded.getState().openings[0].uw).toBe(0.95);
    expect(reloaded.getState().skylights[0]).toMatchObject({ widthMm: 780, uw: 1.3 });
    window.localStorage.setItem(
      'ufh-designer-store',
      JSON.stringify({ state: { skylights: [{ id: 'ok', name: 'A', widthMm: 800, heightMm: 900, uw: -1 }, { id: 'bad', widthMm: 0, heightMm: 5 }, 'junk'] }, version: 0 }),
    );
    const damaged = createUfhStore();
    await damaged.persist.rehydrate();
    expect(damaged.getState().skylights).toEqual([{ id: 'ok', name: 'A', widthMm: 800, heightMm: 900 }]);
  });
});

describe('ticked openings', () => {
  beforeEach(() => window.localStorage.clear());

  it('are kept in the store so the plan can outline them, and are not saved with the project', async () => {
    const store = createUfhStore();
    expect(store.getState().checkedOpeningIds).toEqual([]);
    store.getState().setCheckedOpeningIds(['a', 'b']);
    expect(store.getState().checkedOpeningIds).toEqual(['a', 'b']);
    const reloaded = createUfhStore();
    await reloaded.persist.rehydrate();
    expect(reloaded.getState().checkedOpeningIds).toEqual([]);
  });
});

describe('placing openings and roof windows', () => {
  beforeEach(() => window.localStorage.clear());

  it('puts an opening where it was placed along the wall, and a door opens toward the side it was placed from', () => {
    const store = storeWithWalls();
    const wallId = store.getState().walls[0].id;
    store.getState().addOpening(wallId, 'door', 0.25, -1);
    store.getState().addOpening(wallId, 'window', 0.75, -1);
    const [door, window] = store.getState().openings;
    expect(door).toMatchObject({ kind: 'door', positionFraction: 0.25, swingSide: -1, widthMm: 900 });
    expect(window).toMatchObject({ kind: 'window', positionFraction: 0.75, widthMm: 1200 });
    // A window has no swing, however it was placed.
    expect(window.swingSide).toBeUndefined();
  });

  it('keeps the position in range, and defaults to the middle with no position', () => {
    const store = storeWithWalls();
    const wallId = store.getState().walls[0].id;
    store.getState().addOpening(wallId, 'window');
    store.getState().addOpening(wallId, 'window', 3);
    store.getState().addOpening(wallId, 'window', -1);
    store.getState().addOpening(wallId, 'window', Number.NaN);
    expect(store.getState().openings.map((opening) => opening.positionFraction)).toEqual([0.5, 1, 0, 0.5]);
  });

  it('places a roof window at a point on the plan, saves its position and lets it be moved', async () => {
    const store = createUfhStore();
    store.getState().addSkylight({ x: 1200, y: 3400 });
    const [placed] = store.getState().skylights;
    expect(placed.position).toEqual({ x: 1200, y: 3400 });
    store.getState().updateSkylight(placed.id, { position: { x: 2000, y: 100 } });
    store.getState().updateSkylight(placed.id, { position: { x: Number.NaN, y: 0 } });
    expect(store.getState().skylights[0].position).toEqual({ x: 2000, y: 100 });
    const reloaded = createUfhStore();
    await reloaded.persist.rehydrate();
    expect(reloaded.getState().skylights[0].position).toEqual({ x: 2000, y: 100 });
  });

  it('still adds a roof window with no position, as before', () => {
    const store = createUfhStore();
    store.getState().addSkylight();
    expect(store.getState().skylights[0].position).toBeUndefined();
  });

  it('stays in the placing tool after each placement, until Esc', () => {
    const store = storeWithWalls();
    store.getState().setToolMode('placeDoor');
    store.getState().addOpening(store.getState().walls[0].id, 'door', 0.5, 1);
    expect(store.getState().toolMode).toBe('placeDoor');
    store.getState().cancelDrawing();
    expect(store.getState().toolMode).toBe('select');
  });
});

describe('insulation λ', () => {
  beforeEach(() => window.localStorage.clear());

  it('keeps a layer\'s own λ, refuses nonsense, and goes back to the typical one with another material', () => {
    const store = storeWithWalls();
    const id = store.getState().walls[0].id;
    store.getState().addWallInsulationLayer([id], 'eps', 100, 0.032);
    store.getState().addWallInsulationLayer([id], 'eps', 100, -1);
    const [layer] = store.getState().walls[0].insulation!.layers;
    expect(store.getState().walls[0].insulation!.layers).toHaveLength(1);
    expect(layer.lambda).toBe(0.032);
    store.getState().updateWallInsulationLayer(id, layer.id, { lambda: 0.03 });
    store.getState().updateWallInsulationLayer(id, layer.id, { lambda: 0 });
    expect(store.getState().walls[0].insulation!.layers[0].lambda).toBe(0.03);
    store.getState().updateWallInsulationLayer(id, layer.id, { material: 'stoneWool' });
    expect(store.getState().walls[0].insulation!.layers[0]).toMatchObject({ material: 'stoneWool', lambda: undefined });
    store.getState().updateWallInsulationLayer(id, layer.id, { material: 'glassWool', lambda: 0.032 });
    expect(store.getState().walls[0].insulation!.layers[0]).toMatchObject({ material: 'glassWool', lambda: 0.032 });
  });
});

describe('wall material', () => {
  beforeEach(() => window.localStorage.clear());

  it('sets the material of the walls asked for, and the thickness of a block sold by width', () => {
    const store = storeWithWalls();
    const [a, b, c] = store.getState().walls.map((wall) => wall.id);
    store.getState().updateWallsMaterial([a, b], 'heluzFamily38');
    expect(store.getState().walls.map((wall) => [wall.material, wall.thicknessMm])).toEqual([
      ['heluzFamily38', 380],
      ['heluzFamily38', 380],
      [undefined, 150],
    ]);
    // Concrete has no fixed width, so the thickness stays.
    store.getState().updateWallsMaterial([c], 'concrete');
    expect(store.getState().walls[2]).toMatchObject({ material: 'concrete', thicknessMm: 150 });
    store.getState().updateWallsMaterial([a], null);
    expect(store.getState().walls[0].material).toBeUndefined();
  });

  it('takes a λ from the data sheet, refuses nonsense, and drops it when the material changes', () => {
    const store = storeWithWalls();
    const [a] = store.getState().walls.map((wall) => wall.id);
    store.getState().updateWallsMaterial([a], 'porotherm30');
    store.getState().updateWallsLambda([a], 0.125);
    store.getState().updateWallsLambda([a], 9);
    expect(store.getState().walls[0].lambda).toBe(0.125);
    store.getState().updateWallsMaterial([a], 'porotherm38');
    expect(store.getState().walls[0].lambda).toBeUndefined();
  });
});

describe('room settings', () => {
  beforeEach(() => window.localStorage.clear());

  it('are created at a point, then edited by id, refusing a nonsense temperature', () => {
    const store = createUfhStore();
    store.getState().updateRoomDefinition({ x: 500, y: 500 }, { name: 'Lounge' });
    const [created] = store.getState().roomDefinitions;
    expect(created).toMatchObject({ name: 'Lounge', temperatureC: null, anchor: { x: 500, y: 500 } });
    store.getState().updateRoomDefinition({ x: 0, y: 0 }, { temperatureC: 22 }, created.id);
    store.getState().updateRoomDefinition({ x: 0, y: 0 }, { temperatureC: 90 }, created.id);
    expect(store.getState().roomDefinitions).toEqual([{ ...created, temperatureC: 22 }]);
    store.getState().updateRoomDefinition({ x: 0, y: 0 }, { temperatureC: null }, created.id);
    expect(store.getState().roomDefinitions[0].temperatureC).toBeNull();
    store.getState().deleteRoomDefinition(created.id);
    expect(store.getState().roomDefinitions).toEqual([]);
  });

  it('are saved with the project, a malformed one dropped on load; the selection is not saved', async () => {
    const store = createUfhStore();
    store.getState().updateRoomDefinition({ x: 500, y: 500 }, { name: 'Lounge', temperatureC: 21.5 });
    store.getState().selectRoomAt({ x: 1, y: 2 });
    const reloaded = createUfhStore();
    await reloaded.persist.rehydrate();
    expect(reloaded.getState().roomDefinitions[0]).toMatchObject({ name: 'Lounge', temperatureC: 21.5 });
    expect(reloaded.getState().selectedRoomPoint).toBeNull();
    window.localStorage.setItem('ufh-designer-store', JSON.stringify({ state: { roomDefinitions: [{ id: 'a', name: 'A', temperatureC: 70, anchor: { x: 1, y: 1 } }, { id: 'b' }] }, version: 0 }));
    const damaged = createUfhStore();
    await damaged.persist.rehydrate();
    expect(damaged.getState().roomDefinitions).toEqual([{ id: 'a', name: 'A', temperatureC: null, anchor: { x: 1, y: 1 } }]);
  });

  it('keep a room type and airflows, refusing an unknown type or a nonsense airflow, and save them', async () => {
    const store = createUfhStore();
    store.getState().updateRoomDefinition({ x: 500, y: 500 }, { kind: 'kitchen', requiredExtractM3h: 60 });
    const [created] = store.getState().roomDefinitions;
    expect(created).toMatchObject({ name: '', temperatureC: null, kind: 'kitchen', requiredExtractM3h: 60 });
    store.getState().updateRoomDefinition(created.anchor, { kind: 'garage' as never }, created.id);
    store.getState().updateRoomDefinition(created.anchor, { requiredSupplyM3h: -5 }, created.id);
    store.getState().updateRoomDefinition(created.anchor, { requiredSupplyM3h: 1e6 }, created.id);
    expect(store.getState().roomDefinitions).toEqual([created]);
    const reloaded = createUfhStore();
    await reloaded.persist.rehydrate();
    expect(reloaded.getState().roomDefinitions[0]).toMatchObject({ kind: 'kitchen', requiredExtractM3h: 60 });
    window.localStorage.setItem(
      'ufh-designer-store',
      JSON.stringify({ state: { roomDefinitions: [{ id: 'a', name: 'A', temperatureC: null, kind: 'garage', requiredSupplyM3h: -1, requiredExtractM3h: 40, anchor: { x: 1, y: 1 } }] }, version: 0 }),
    );
    const damaged = createUfhStore();
    await damaged.persist.rehydrate();
    expect(damaged.getState().roomDefinitions).toEqual([{ id: 'a', name: 'A', temperatureC: null, requiredExtractM3h: 40, anchor: { x: 1, y: 1 } }]);
  });
});
