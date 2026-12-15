import { beforeEach, describe, expect, it } from 'vitest';
import { createUfhStore, mergePersistedStoreState, partializeStoreState } from './store';
import { DEFAULT_FURNITURE_SIZE_MM, MAX_FURNITURE_SIZE_MM, MIN_FURNITURE_SIZE_MM, hydrateFurniture } from '../geometry/furniture';

describe('furniture', () => {
  beforeEach(() => window.localStorage.clear());

  it('places the piece picked in the catalog at its default size and selects it', () => {
    const store = createUfhStore();
    store.getState().startPlacingFurniture('bed');
    expect(store.getState().toolMode).toBe('placeFurniture');
    store.getState().placeFurnitureAt({ x: 1000, y: 2000 });
    const [bed] = store.getState().furniture;
    expect(bed).toMatchObject({ kind: 'bed', position: { x: 1000, y: 2000 }, rotationDeg: 0, ...DEFAULT_FURNITURE_SIZE_MM.bed });
    expect(store.getState().selectedFurnitureId).toBe(bed.id);
    // The tool stays armed, so a row of chairs is quick to place.
    expect(store.getState().toolMode).toBe('placeFurniture');
  });

  it('clamps sizes, wraps rotation and ignores non-finite values', () => {
    const store = createUfhStore();
    store.getState().placeFurnitureAt({ x: 0, y: 0 });
    const { id } = store.getState().furniture[0];
    store.getState().updateFurniture(id, { widthMm: 5, depthMm: 999999, rotationDeg: -90 });
    expect(store.getState().furniture[0]).toMatchObject({ widthMm: MIN_FURNITURE_SIZE_MM, depthMm: MAX_FURNITURE_SIZE_MM, rotationDeg: 270 });
    store.getState().updateFurniture(id, { widthMm: Number.NaN });
    expect(store.getState().furniture[0].widthMm).toBe(MIN_FURNITURE_SIZE_MM);
  });

  it('duplicates beside the original and deletes, clearing the selection', () => {
    const store = createUfhStore();
    store.getState().placeFurnitureAt({ x: 0, y: 0 });
    const original = store.getState().furniture[0];
    store.getState().duplicateFurniture(original.id);
    const copy = store.getState().furniture[1];
    expect(copy.id).not.toBe(original.id);
    expect(copy.position.x).toBeGreaterThan(original.position.x);
    expect(store.getState().selectedFurnitureId).toBe(copy.id);
    store.getState().deleteFurniture(copy.id);
    expect(store.getState().furniture).toHaveLength(1);
    expect(store.getState().selectedFurnitureId).toBeNull();
  });

  it('is saved with the project and restored, dropping malformed entries', () => {
    const store = createUfhStore();
    store.getState().startPlacingFurniture('tv');
    store.getState().placeFurnitureAt({ x: 10, y: 20 });
    store.getState().startPlacingFurniture('cornerSofa');
    store.getState().placeFurnitureAt({ x: 500, y: 500 });
    store.getState().updateFurniture(store.getState().furniture[1].id, { mirrored: true });
    store.getState().setShowFurniture(false);
    const persisted = partializeStoreState(store.getState());
    const restored = mergePersistedStoreState(
      { ...persisted, furniture: [...(persisted.furniture ?? []), { id: 'bad', kind: 'spaceship', position: { x: 0, y: 0 }, widthMm: 1, depthMm: 1 }] },
      createUfhStore().getState(),
    );
    expect(restored.furniture).toEqual(store.getState().furniture);
    expect(restored.furniture[1].mirrored).toBe(true);
    expect(restored.showFurniture).toBe(false);
  });

  it('loads projects saved before furniture existed', () => {
    expect(hydrateFurniture(undefined)).toEqual([]);
    const restored = mergePersistedStoreState({ zones: [] }, createUfhStore().getState());
    expect(restored.furniture).toEqual([]);
    expect(restored.showFurniture).toBe(true);
  });
});

describe('sofa bed', () => {
  it('reaches forward to its opened depth, and other pieces do not', async () => {
    const { unfoldedExtraDepthMm, SOFA_BED_OPEN_DEPTH_MM } = await import('../geometry/furniture');
    expect(unfoldedExtraDepthMm({ kind: 'sofaBed', depthMm: 950 })).toBe(SOFA_BED_OPEN_DEPTH_MM - 950);
    expect(unfoldedExtraDepthMm({ kind: 'sofaBed', depthMm: 3000 })).toBe(0);
    expect(unfoldedExtraDepthMm({ kind: 'sofa', depthMm: 950 })).toBe(0);
  });
});

describe('label collisions', () => {
  it('hides the label underneath when two collide, and keeps labels that do not', async () => {
    const { hiddenFurnitureLabelIds } = await import('../geometry/furniture');
    const box = (id: string, x: number, y: number, rotationDeg = 0) => ({ id, center: { x, y }, widthMm: 400, heightMm: 100, rotationDeg });
    // A stand with a TV on top: the stand (drawn first) gives way.
    expect([...hiddenFurnitureLabelIds([box('stand', 0, 0), box('tv', 50, 20)])]).toEqual(['stand']);
    // Far apart: both stay.
    expect(hiddenFurnitureLabelIds([box('a', 0, 0), box('b', 1000, 0)]).size).toBe(0);
    // Side by side, but one is turned 90° so its label runs up and down and no longer reaches the other.
    expect(hiddenFurnitureLabelIds([box('a', 0, 0), box('b', 300, 0, 90)]).size).toBe(0);
    expect([...hiddenFurnitureLabelIds([box('a', 0, 0), box('b', 300, 0)])]).toEqual(['a']);
  });
});
