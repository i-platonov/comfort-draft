import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_DRAWING_SHEET, UFH_STORE_STORAGE_KEY, createUfhStore } from './store';

describe('drawing-sheet settings', () => {
  beforeEach(() => window.localStorage.clear());

  it('start from the defaults', () => {
    expect(createUfhStore().getState().drawingSheet).toEqual(DEFAULT_DRAWING_SHEET);
  });

  it('merge a title-block edit into the existing fields', () => {
    const store = createUfhStore();
    store.getState().updateDrawingSheet({ titleBlock: { drawnBy: 'Ing. J. Novák' } });
    store.getState().updateDrawingSheet({ titleBlock: { project: 'RD Lipová' }, paper: 'A4', scale: 100 });
    const { drawingSheet } = store.getState();
    expect(drawingSheet.titleBlock).toMatchObject({ drawnBy: 'Ing. J. Novák', project: 'RD Lipová', investor: '' });
    expect(drawingSheet).toMatchObject({ paper: 'A4', scale: 100, color: false });
  });

  it('are saved with the project and restored on reload', async () => {
    const store = createUfhStore();
    store.getState().updateDrawingSheet({ titleBlock: { investor: 'Jan Dvořák' }, color: true });

    const reloaded = createUfhStore();
    await reloaded.persist.rehydrate();
    expect(reloaded.getState().drawingSheet.titleBlock.investor).toBe('Jan Dvořák');
    expect(reloaded.getState().drawingSheet.color).toBe(true);
  });

  it('fall back to the defaults for a project saved before drawing export, or malformed data', async () => {
    window.localStorage.setItem(
      UFH_STORE_STORAGE_KEY,
      JSON.stringify({ state: { schemaVersion: 8, drawingSheet: { paper: 'B5', scale: -3, titleBlock: { drawnBy: 42, checkedBy: 'P. S.' } } }, version: 0 }),
    );
    const store = createUfhStore();
    await store.persist.rehydrate();
    const { drawingSheet } = store.getState();
    expect(drawingSheet.paper).toBe('A3');
    expect(drawingSheet.scale).toBe('auto');
    expect(drawingSheet.titleBlock.drawnBy).toBe('');
    expect(drawingSheet.titleBlock.checkedBy).toBe('P. S.');
  });
});
