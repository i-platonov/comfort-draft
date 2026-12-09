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
