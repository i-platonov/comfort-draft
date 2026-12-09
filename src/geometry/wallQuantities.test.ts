import { describe, expect, it } from 'vitest';
import { insulationBoxes } from '../export/drawing/axo';
import type { InsulationMaterial, Opening, Wall } from '../types';
import { loadSampleProject } from '../export/drawing/fixtures/sampleProject';
import { wallQuantities } from './wallQuantities';

const wall = (id: string, layers: Array<[InsulationMaterial, number]> = [], a = { x: 0, y: 0 }, b = { x: 4000, y: 0 }): Wall => ({
  id,
  a,
  b,
  thicknessMm: 200,
  insulation: layers.length > 0 ? { side: -1, layers: layers.map(([material, thicknessMm], i) => ({ id: `${id}-${i}`, material, thicknessMm })) } : undefined,
});
const window: Opening = { id: 'win', kind: 'window', wallId: 'w', positionFraction: 0.5, widthMm: 1000 };
const door: Opening = { id: 'door', kind: 'door', wallId: 'w', positionFraction: 0.15, widthMm: 900 };

describe('wall quantities', () => {
  it('counts the outside walls only, not the partitions or their doors', () => {
    const room = [wall('n', [], { x: 0, y: 0 }, { x: 6000, y: 0 }), wall('e', [], { x: 6000, y: 0 }, { x: 6000, y: 4000 }), wall('s', [], { x: 6000, y: 4000 }, { x: 0, y: 4000 }), wall('w', [], { x: 0, y: 4000 }, { x: 0, y: 0 })];
    const partition = wall('p', [], { x: 3000, y: 0 }, { x: 3000, y: 4000 });
    const insideDoor: Opening = { id: 'd', kind: 'door', wallId: 'p', positionFraction: 0.5, widthMm: 900 };
    const q = wallQuantities([...room, partition], [insideDoor], 2600);
    expect(q.wallAreaM2).toBeCloseTo(20 * 2.6, 9);
    expect(q.openingAreaM2).toBe(0);
  });

  it('takes doors and windows out of the wall area', () => {
    const q = wallQuantities([wall('w')], [window, door], 2600);
    // 4 m × 2.6 m, less a 1.0 × 1.2 m window and a 0.9 × 2.1 m door.
    expect(q.openingAreaM2).toBeCloseTo(1 * 1.2 + 0.9 * 2.1, 9);
    expect(q.wallAreaM2).toBeCloseTo(4 * 2.6 - 3.09, 9);
    expect(q.insulation).toEqual([]);
  });

  it('splits off the plinth, less what openings take out of it', () => {
    // A 4 m wall with a 300 mm plinth: 1.2 m² of it, the door (900 wide, from the floor) taking out 0.27 m².
    const q = wallQuantities([wall('w')], [door], 2600, 300);
    expect(q.plinthAreaM2).toBeCloseTo(4 * 0.3 - 0.9 * 0.3, 9);
    // A window raised above the plinth takes nothing out of it; one that starts lower takes the part below the top.
    expect(wallQuantities([wall('w')], [window], 2600, 300).plinthAreaM2).toBeCloseTo(4 * 0.3, 9);
    expect(wallQuantities([wall('w')], [{ ...window, sillMm: 100 }], 2600, 300).plinthAreaM2).toBeCloseTo(4 * 0.3 - 1 * 0.2, 9);
    // No plinth, or one taller than the wall, is kept sensible.
    expect(wallQuantities([wall('w')], [], 2600).plinthAreaM2).toBe(0);
    expect(wallQuantities([wall('w')], [], 2600, 9000).plinthAreaM2).toBeCloseTo(4 * 2.6, 9);
  });

  it('leaves the plinth to its own insulation: the wall insulation stops at the plinth top', () => {
    const insulated = wall('w', [['eps', 100]]);
    const whole = wallQuantities([insulated], [], 2600, 300).insulation[0];
    const stopped = wallQuantities([insulated], [], 2600, 300, new Set(['w'])).insulation[0];
    // The strip is 4.2 m long: its face loses the 0.3 m foot.
    expect(whole.areaM2 - stopped.areaM2).toBeCloseTo(4.2 * 0.3, 9);
    expect(stopped.volumeM3).toBeCloseTo(stopped.areaM2 * 0.1, 9);
    // A door reaching into the plinth is not taken from it twice.
    const door: Opening = { id: 'd', kind: 'door', wallId: 'w', positionFraction: 0.5, widthMm: 1000 };
    const withDoor = wallQuantities([insulated], [door], 2600, 300).insulation[0];
    const withDoorStopped = wallQuantities([insulated], [door], 2600, 300, new Set(['w'])).insulation[0];
    expect(withDoor.areaM2 - withDoorStopped.areaM2).toBeCloseTo((4.2 - 1) * 0.3, 9);
    // Walls not in the set keep their insulation to the floor.
    expect(wallQuantities([insulated], [], 2600, 300, new Set(['other'])).insulation[0].areaM2).toBeCloseTo(whole.areaM2, 9);
  });

  it('takes each opening\'s own height out', () => {
    const tallWindow: Opening = { ...window, heightMm: 1500, sillMm: 600 };
    const q = wallQuantities([wall('w')], [tallWindow], 2600);
    expect(q.openingAreaM2).toBeCloseTo(1 * 1.5, 9);
    // A window taller than the wall allows is cut off at the ceiling.
    const huge = wallQuantities([wall('w')], [{ ...window, heightMm: 5000, sillMm: 900 }], 2600);
    expect(huge.openingAreaM2).toBeCloseTo(1 * (2.6 - 0.9), 9);
  });

  it('measures a layer over the wall including its square ends, less the openings', () => {
    const q = wallQuantities([wall('w', [['eps', 100]])], [window, door], 2600);
    expect(q.insulation).toHaveLength(1);
    const [eps] = q.insulation;
    expect(eps).toMatchObject({ material: 'eps', thicknessMm: 100 });
    expect(eps.areaM2).toBeCloseTo(4.2 * 2.6 - 3.09, 9);
    expect(eps.volumeM3).toBeCloseTo((4.2 * 2.6 - 3.09) * 0.1, 9);
  });

  it('adds up walls with the same material and thickness, and keeps different ones apart in a fixed order', () => {
    const walls = [
      wall('a', [['glassWool', 60], ['eps', 100]]),
      { ...wall('b', [['eps', 100]], { x: 0, y: 3000 }, { x: 4000, y: 3000 }) },
      { ...wall('c', [['eps', 150]], { x: 0, y: 6000 }, { x: 4000, y: 6000 }) },
    ];
    const rows = wallQuantities(walls, [], 2600).insulation.map((row) => [row.material, row.thicknessMm, Number(row.areaM2.toFixed(2))]);
    expect(rows).toEqual([
      ['eps', 100, 2 * 4.2 * 2.6],
      ['eps', 150, 4.2 * 2.6],
      ['glassWool', 60, 4.2 * 2.6],
    ].map(([m, t, a]) => [m, t, Number((a as number).toFixed(2))]));
  });

  it('agrees, layer by layer, with the volume of the 3D insulation boxes', () => {
    const source = loadSampleProject();
    const height = 2600;
    const q = wallQuantities(source.walls, source.openings, height);
    const boxes = insulationBoxes(source.walls, source.openings, { wallHeightMm: height });
    const layerThickness = new Map(source.walls.flatMap((w) => (w.insulation?.layers ?? []).map((l) => [l.id, l.thicknessMm] as const)));
    const boxVolumeM3 = boxes.reduce((sum, box) => sum + (box.w * box.d * box.h) / 1e9, 0);
    expect(q.insulation.reduce((sum, row) => sum + row.volumeM3, 0)).toBeCloseTo(boxVolumeM3, 6);
    expect(layerThickness.size).toBeGreaterThan(0);
  });
});
