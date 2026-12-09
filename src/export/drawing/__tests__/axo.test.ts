import { describe, expect, it } from 'vitest';
import { snapshotSvg } from './snapshotSvg';
import type { Opening, Wall } from '../../../types';
import { cutaway, dropBelow, floorInsulationBox, floorSlab, insulationBoxes, isoPoint, isometric, plinthInsulationBoxes, renderAxoSvg, sortBoxes, splitAtHeight, wallBoxes } from '../axo';
import type { AxoBox } from '../axo';
import { loadSampleProject } from '../fixtures/sampleProject';
import { perspectiveCamera } from '../perspective';
import { createTheme, shadeHex } from '../theme';

const box = (id: string, x: number, y: number, z: number, w: number, d: number, h: number): AxoBox => ({ id, x, y, z, w, d, h, material: 'masonry' });
const ids = (boxes: AxoBox[]) => boxes.map((b) => b.id);

describe('isometric projection', () => {
  it('maps the axes to P(X,Y,Z) = ((X−Y)/√2, (X+Y−2Z)/√6)', () => {
    const k = Math.SQRT1_2;
    const third = 1 / Math.sqrt(6);
    const east = isoPoint({ x: 1, y: 0, z: 0 });
    const south = isoPoint({ x: 0, y: 1, z: 0 });
    expect([east.x, east.y]).toEqual([expect.closeTo(k, 12), expect.closeTo(third, 12)]);
    expect([south.x, south.y]).toEqual([expect.closeTo(-k, 12), expect.closeTo(third, 12)]);
    const up = isoPoint({ x: 0, y: 0, z: 1 });
    expect(up.x).toBeCloseTo(0, 12);
    expect(up.y).toBeCloseTo(-2 * third, 12);
  });

  it('draws all three axes the same length, 120° apart', () => {
    const axes = [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }].map(isoPoint);
    const lengths = axes.map((p) => Math.hypot(p.x, p.y));
    for (const length of lengths) expect(length).toBeCloseTo(lengths[0], 12);
    const angle = (p: { x: number; y: number }) => (Math.atan2(p.y, p.x) * 180) / Math.PI;
    expect(angle(axes[0])).toBeCloseTo(30, 9);
    expect(angle(axes[1])).toBeCloseTo(150, 9);
    expect(angle(axes[2])).toBeCloseTo(-90, 9);
  });

  it('keeps a vertical edge vertical and horizontal edges at ±30° to the page', () => {
    const a = isoPoint({ x: 500, y: 700, z: 0 });
    const b = isoPoint({ x: 500, y: 700, z: 2600 });
    expect(a.x).toBeCloseTo(b.x, 9);
    expect(a.y - b.y).toBeGreaterThan(0);
  });
});

describe('painter\'s order', () => {
  it('draws the box nearer the viewer later, whatever the input order', () => {
    const far = box('far', 0, 0, 0, 1000, 1000, 1000);
    const near = box('near', 1000, 0, 0, 1000, 1000, 1000);
    expect(ids(sortBoxes([near, far], isometric))).toEqual(['far', 'near']);
    expect(ids(sortBoxes([far, near], isometric))).toEqual(['far', 'near']);
  });

  it('puts a big box behind a small one that stands on its near side, which a sort on centres gets wrong', () => {
    // The long wall's centre is nearer than the post's, yet the post stands in front of it.
    const wall = box('wall', 0, 0, 0, 6000, 200, 2600);
    const post = box('post', 0, 200, 0, 200, 200, 2600);
    expect(ids(sortBoxes([post, wall], isometric))).toEqual(['wall', 'post']);
  });

  it('draws a stack bottom to top', () => {
    const lower = box('lower', 0, 0, 0, 1000, 1000, 1000);
    const upper = box('upper', 0, 0, 1000, 1000, 1000, 1000);
    expect(ids(sortBoxes([upper, lower], isometric))).toEqual(['lower', 'upper']);
  });

  it('gives the same order for every permutation of a room of walls', () => {
    const walls = [
      box('n', 0, 0, 0, 4000, 200, 2600),
      box('s', 0, 3800, 0, 4000, 200, 2600),
      box('w', 0, 200, 0, 200, 3600, 2600),
      box('e', 3800, 200, 0, 200, 3600, 2600),
      box('slab', 0, 0, -200, 4000, 4000, 200),
    ];
    const reference = ids(sortBoxes(walls, isometric));
    expect(reference[0]).toBe('slab');
    for (let shift = 1; shift < walls.length; shift += 1) {
      const rotated = [...walls.slice(shift), ...walls.slice(0, shift)];
      expect(ids(sortBoxes(rotated, isometric))).toEqual(reference);
    }
    expect(ids(sortBoxes([...walls].reverse(), isometric))).toEqual(reference);
    // Every wall that is nearer the viewer comes after the one behind it.
    expect(reference.indexOf('n')).toBeLessThan(reference.indexOf('e'));
    expect(reference.indexOf('w')).toBeLessThan(reference.indexOf('s'));
  });

  it('survives a cycle of three boxes without dropping any', () => {
    const boxes = [box('a', 0, 0, 0, 1000, 1000, 1000), box('b', 1000, 0, 1000, 1000, 1000, 1000), box('c', 0, 1000, 1000, 1000, 1000, 1000)];
    expect(sortBoxes(boxes, isometric)).toHaveLength(3);
  });
});

describe('cutaway', () => {
  const options = { origin: { x: 0, y: 0 }, toward: { x: 1, y: 1 }, heightMm: 1200, stepMm: 300, runMm: 1000, minHeightMm: 300 };

  it('leaves boxes behind the line alone', () => {
    const behind = box('behind', -3000, -3000, 0, 200, 200, 2600);
    expect(cutaway([behind], options)).toEqual([behind]);
  });

  it('cuts boxes in front down in steps that deepen toward the viewer', () => {
    // Nearest corners at (x+y)/√2 along the viewing diagonal: 0.7, 2.8 and 5.7 m → steps 0, 2, 5.
    const boxes = [box('a', 500, 500, 0, 200, 200, 2600), box('b', 2000, 2000, 0, 200, 200, 2600), box('c', 4000, 4000, 0, 200, 200, 2600)];
    const out = cutaway(boxes, options);
    expect(out.map((b) => b.h)).toEqual([1200, 600, 300]);
    expect(out.every((b) => b.cut)).toBe(true);
  });

  it('never cuts below the minimum height, drops boxes that start above the cut, and keeps low boxes uncut', () => {
    const boxes = [box('far-front', 20000, 20000, 0, 200, 200, 2600), box('lintel', 2000, 2000, 2000, 200, 200, 600), box('low', 2000, 4000, 0, 200, 200, 100)];
    const out = cutaway(boxes, options);
    expect(out.find((b) => b.id === 'far-front')?.h).toBe(300);
    expect(out.find((b) => b.id === 'lintel')).toBeUndefined();
    expect(out.find((b) => b.id === 'low')).toEqual(boxes[2]);
  });

  it('leaves a wall that straddles the line whole', () => {
    const straddling = box('s', -2000, -100, 0, 6000, 200, 2600);
    expect(cutaway([straddling], options)).toEqual([straddling]);
  });
});

describe('wall boxes', () => {
  const wall: Wall = { id: 'w', a: { x: 0, y: 1000 }, b: { x: 6000, y: 1000 }, thicknessMm: 200 };
  const door: Opening = { id: 'o1', kind: 'door', wallId: 'w', positionFraction: 0.25, widthMm: 900 };
  const window: Opening = { id: 'o2', kind: 'window', wallId: 'w', positionFraction: 0.75, widthMm: 1500 };

  it('turns a plain wall into one box covering its footprint, ends squared off', () => {
    const { boxes } = wallBoxes([wall], [], { wallHeightMm: 2600 });
    expect(boxes).toHaveLength(1);
    expect(boxes[0]).toMatchObject({ x: -100, y: 900, z: 0, w: 6200, d: 200, h: 2600 });
  });

  it('cuts openings out: runs, lintels over doors and windows, a sill under windows', () => {
    const { boxes } = wallBoxes([wall], [door, window], { wallHeightMm: 2600 });
    const by = (id: string) => boxes.find((b) => b.id === `w:${id}`);
    expect(by('o1-lintel')).toMatchObject({ x: 1050, w: 900, z: 2100, h: 500 });
    expect(by('o1-sill')).toBeUndefined();
    expect(by('o2-sill')).toMatchObject({ x: 3750, w: 1500, z: 0, h: 900 });
    expect(by('o2-lintel')).toMatchObject({ z: 2100, h: 500 });
    const runs = boxes.filter((b) => b.id.includes(':run'));
    expect(runs.map((b) => [b.x, b.w])).toEqual([[-100, 1150], [1950, 1800], [5250, 850]]);
    // Nothing overlaps: the pieces tile the wall.
    const volume = boxes.reduce((sum, b) => sum + b.w * b.d * b.h, 0);
    expect(volume).toBe(6200 * 200 * 2600 - 900 * 200 * 2100 - 1500 * 200 * 1200);
  });

  it('handles walls drawn backwards and along y, and reports slanted walls instead of guessing', () => {
    const back: Wall = { id: 'b', a: { x: 500, y: 4000 }, b: { x: 500, y: 0 }, thicknessMm: 100 };
    const slanted: Wall = { id: 's', a: { x: 0, y: 0 }, b: { x: 1000, y: 700 }, thicknessMm: 100 };
    const result = wallBoxes([back, slanted], [], { wallHeightMm: 2600 });
    expect(result.boxes).toHaveLength(1);
    expect(result.boxes[0]).toMatchObject({ x: 450, y: -50, w: 100, d: 4100 });
    expect(result.skipped).toEqual(['s']);
  });

  it('cuts a window to its own height and raise, and a door to its own height', () => {
    const tall: Opening = { ...window, sillMm: 600, heightMm: 1500 };
    const high: Opening = { ...door, heightMm: 2300 };
    const { boxes } = wallBoxes([wall], [high, tall], { wallHeightMm: 2600 });
    const by = (id: string) => boxes.find((b) => b.id === `w:${id}`);
    expect(by('o2-sill')).toMatchObject({ z: 0, h: 600 });
    expect(by('o2-lintel')).toMatchObject({ z: 2100, h: 500 });
    expect(by('o1-lintel')).toMatchObject({ z: 2300, h: 300 });
    // A window raised to the ceiling leaves no lintel, and one that starts at the floor no sill.
    const full = wallBoxes([wall], [{ ...window, sillMm: 0, heightMm: 2600 }], { wallHeightMm: 2600 }).boxes;
    expect(full.some((b) => b.id.endsWith('-sill') || b.id.endsWith('-lintel'))).toBe(false);
  });

  it('puts a slab under the building', () => {
    const { boxes } = wallBoxes([wall], [], { wallHeightMm: 2600 });
    expect(floorSlab(boxes, 200)).toMatchObject({ x: -100, y: 900, z: -200, w: 6200, d: 200, h: 200, material: 'concrete' });
    expect(floorSlab([], 200)).toBeNull();
  });
});

describe('insulation boxes', () => {
  const wall: Wall = { id: 'w', a: { x: 0, y: 1000 }, b: { x: 6000, y: 1000 }, thicknessMm: 200, insulation: { side: -1, layers: [{ id: 'l0', material: 'glassWool', thicknessMm: 100 }, { id: 'l1', material: 'eps', thicknessMm: 50 }] } };
  const window: Opening = { id: 'o2', kind: 'window', wallId: 'w', positionFraction: 0.75, widthMm: 1500 };
  const door: Opening = { id: 'o1', kind: 'door', wallId: 'w', positionFraction: 0.25, widthMm: 900 };

  it('stacks layers outward from the wall face, as tall as the wall', () => {
    const boxes = insulationBoxes([wall], [], { wallHeightMm: 2600 });
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toMatchObject({ id: 'w:ins:l0:run0', y: 800, d: 100, z: 0, h: 2600, material: 'mineralWool' });
    expect(boxes[1]).toMatchObject({ y: 750, d: 50, material: 'eps' });
    expect(boxes[0].x).toBe(-100);
    expect(boxes[0].w).toBe(6200);
  });

  it('follows the wall at its openings: lintel over a door, lintel and sill at a window', () => {
    const boxes = insulationBoxes([wall], [door, window], { wallHeightMm: 2600 }).filter((box) => box.id.includes(':l0:'));
    const by = (tag: string) => boxes.find((box) => box.id.endsWith(tag));
    expect(by('o1-lintel')).toMatchObject({ x: 1050, w: 900, z: 2100, h: 500 });
    expect(by('o1-sill')).toBeUndefined();
    expect(by('o2-sill')).toMatchObject({ x: 3750, w: 1500, z: 0, h: 900 });
    expect(by('o2-lintel')).toMatchObject({ z: 2100, h: 500 });
    // The insulation has exactly the same cuts as the wall itself.
    const wallPieces = wallBoxes([wall], [door, window], { wallHeightMm: 2600 }).boxes;
    const signature = (list: AxoBox[]) => list.map((box) => [box.x, box.w, box.z, box.h].join()).sort();
    expect(signature(boxes)).toEqual(signature(wallPieces));
  });

  it('skips walls with none and slanted walls', () => {
    const bare: Wall = { ...wall, id: 'bare', insulation: undefined };
    const slanted: Wall = { ...wall, id: 's', a: { x: 0, y: 0 }, b: { x: 1000, y: 700 } };
    expect(insulationBoxes([bare, slanted], [], { wallHeightMm: 2600 })).toEqual([]);
  });
});

describe('plinth and floor insulation', () => {
  const tall = box('wall', 0, 0, 0, 4000, 200, 2600);

  it('splits a box at the plinth height into a hatched lower part and the wall above it', () => {
    const [lower, upper] = splitAtHeight([tall], 300, 'concrete');
    expect(lower).toMatchObject({ id: 'wall:plinth', z: 0, h: 300, material: 'concrete', hatched: true });
    expect(upper).toMatchObject({ id: 'wall', z: 300, h: 2300, material: 'masonry' });
    expect(lower.w).toBe(4000);
    // Together they fill the original box.
    expect(lower.h + upper.h).toBe(tall.h);
  });

  it('recolours a box that is entirely in the plinth and leaves one entirely above it alone', () => {
    const sill = box('sill', 0, 0, 0, 900, 200, 200);
    const lintel = box('lintel', 0, 0, 2100, 900, 200, 500);
    expect(splitAtHeight([sill], 300, 'concrete')).toEqual([{ ...sill, id: 'sill:plinth', material: 'concrete', hatched: true }]);
    expect(splitAtHeight([lintel], 300, 'concrete')).toEqual([lintel]);
  });

  it('keeps a box that straddles nothing whole when the plinth is exactly its height', () => {
    expect(splitAtHeight([tall], 2600, 'concrete')).toHaveLength(1);
    expect(splitAtHeight([tall], 0, 'concrete')).toEqual([tall]);
  });

  it('puts the floor insulation between the slab and the floor, over the same footprint', () => {
    const slab = floorSlab([tall], 200, 'concrete', 100);
    const insulation = floorInsulationBox([tall], 100, 'greyEps');
    expect(slab).toMatchObject({ z: -300, h: 200, w: 4000, d: 200 });
    expect(insulation).toMatchObject({ id: 'floor-insulation', z: -100, h: 100, w: 4000, d: 200, material: 'greyEps', hatched: 'sides' });
    // The slab's top meets the insulation's underside, which meets the floor.
    expect(slab!.z + slab!.h).toBe(insulation!.z);
    expect(insulation!.z + insulation!.h).toBe(0);
    expect(floorInsulationBox([], 100, 'eps')).toBeNull();
  });
});

describe('plinth insulation boxes', () => {
  const wall: Wall = { id: 'w', a: { x: 0, y: 1000 }, b: { x: 6000, y: 1000 }, thicknessMm: 200, insulation: { side: -1, layers: [{ id: 'l0', material: 'eps', thicknessMm: 100 }] } };
  const door: Opening = { id: 'd', kind: 'door', wallId: 'w', positionFraction: 0.5, widthMm: 900 };
  const window: Opening = { id: 'n', kind: 'window', wallId: 'w', positionFraction: 0.25, widthMm: 1500 };
  const options = { soklMm: 300, thicknessMm: 120, hatch: 'xps' as const, wallIds: new Set(['w']) };

  it('puts a board against the outer face, as tall as the plinth', () => {
    const [board] = plinthInsulationBoxes([wall], [], options);
    // The wall's insulation is on its -1 side, toward smaller y: against the face at y = 900.
    expect(board).toMatchObject({ id: 'w:plint:run0', x: -100, w: 6200, y: 780, d: 120, z: 0, h: 300, material: 'xps', hatched: true });
  });

  it('goes on the face the wall has no insulation on by working out which face is outside', () => {
    const bare: Wall = { ...wall, insulation: undefined };
    const [board] = plinthInsulationBoxes([bare, { ...wall, id: 'other', a: { x: 0, y: 5000 }, b: { x: 6000, y: 5000 }, insulation: undefined }], [], { ...options, wallIds: new Set(['w']) });
    expect(board.d).toBe(120);
    // With a second wall to the south the building's middle is between them, so this wall's outside is north (smaller y).
    expect(board.y + board.d).toBeLessThanOrEqual(900);
  });

  it('is cut where a door reaches the floor, and is not cut by a window above the plinth', () => {
    const boxes = plinthInsulationBoxes([wall], [door, window], options);
    expect(boxes.some((b) => b.x < 3000 && b.x + b.w > 3000)).toBe(false);
    // The door's gap: no box between x = 2550 and 3450 at floor level.
    expect(boxes.filter((b) => b.x < 3450 && b.x + b.w > 2550)).toHaveLength(0);
    // The window (sill 900) is above the 300 mm plinth, so the board runs on under it.
    expect(boxes.some((b) => b.x <= 750 && b.x + b.w >= 2250 && b.h === 300)).toBe(true);
  });

  it('skips walls not listed', () => {
    expect(plinthInsulationBoxes([wall], [], { ...options, wallIds: new Set(['x']) })).toEqual([]);
  });

  it('lets the wall insulation stop at the plinth top on the walls listed', () => {
    const insulation = insulationBoxes([wall], [], { wallHeightMm: 2600 });
    const [stopped] = dropBelow(insulation, 300, new Set(['w']));
    expect(stopped).toMatchObject({ z: 300, h: 2300 });
    expect(dropBelow(insulation, 300, new Set(['elsewhere']))).toEqual(insulation);
    // A box wholly inside the plinth disappears.
    expect(dropBelow([{ ...insulation[0], z: 0, h: 200 }], 300, new Set(['w']))).toEqual([]);
  });
});

describe('perspective camera', () => {
  const camera = perspectiveCamera({ position: { x: -5000, y: 0, z: 1500 }, target: { x: 0, y: 0, z: 1500 }, focalLengthMm: 35 });

  it('puts the target at the centre of the image', () => {
    expect(camera.project({ x: 0, y: 0, z: 1500 })).toEqual({ x: 0, y: 0 });
  });

  it('keeps sizes across the target plane and shrinks things that are further away', () => {
    // Looking east: right on the image is south (+y), up is +z.
    const atTarget = camera.project({ x: 0, y: 1000, z: 1500 });
    expect(atTarget.x).toBeCloseTo(1000, 9);
    expect(camera.project({ x: 5000, y: 1000, z: 1500 }).x).toBeLessThan(atTarget.x);
    expect(camera.project({ x: 0, y: 0, z: 2500 }).y).toBeCloseTo(-1000, 9);
    expect(camera.project({ x: -2500, y: 1000, z: 1500 }).x).toBeGreaterThan(atTarget.x);
  });

  it('converges parallel lines toward one vanishing point', () => {
    const x = (depth: number) => camera.project({ x: depth, y: 2000, z: 1500 }).x;
    expect(x(1000)).toBeGreaterThan(x(10000));
    expect(x(10000)).toBeGreaterThan(x(1e6));
    expect(x(1e6)).toBeGreaterThan(0);
  });

  it('hides what is behind the lens', () => {
    expect(camera.visible({ x: 0, y: 0, z: 0 })).toBe(true);
    expect(camera.visible({ x: -6000, y: 0, z: 0 })).toBe(false);
  });

  it('takes its field of view from the focal length', () => {
    const wide = perspectiveCamera({ position: { x: -5000, y: 0, z: 1500 }, target: { x: 0, y: 0, z: 1500 }, focalLengthMm: 24 });
    expect(wide.fovDeg).toBeGreaterThan(camera.fovDeg);
    expect(camera.fovDeg).toBeCloseTo(2 * Math.atan(18 / 35) * (180 / Math.PI), 9);
    expect(camera.frame.w).toBeCloseTo((36 / 35) * 5000, 9);
    expect(camera.frame.x).toBeCloseTo(-camera.frame.w / 2, 9);
  });

  it('looks straight down as a plan, north up', () => {
    const top = perspectiveCamera({ position: { x: 0, y: 0, z: 10000 }, target: { x: 0, y: 0, z: 0 }, focalLengthMm: 35 });
    const east = top.project({ x: 1000, y: 0, z: 0 });
    const north = top.project({ x: 0, y: -1000, z: 0 });
    expect(east.x).toBeCloseTo(1000, 9);
    expect(north.y).toBeCloseTo(-1000, 9);
  });

  it('draws boxes in the order that suits where the camera stands', () => {
    const west = box('west', 0, 0, 0, 1000, 1000, 1000);
    const east = box('east', 1000, 0, 0, 1000, 1000, 1000);
    expect(ids(sortBoxes([west, east], camera))).toEqual(['east', 'west']);
    const fromEast = perspectiveCamera({ position: { x: 5000, y: 500, z: 1500 }, target: { x: 0, y: 500, z: 500 }, focalLengthMm: 35 });
    expect(ids(sortBoxes([west, east], fromEast))).toEqual(['west', 'east']);
  });

  it('rejects a camera that cannot look anywhere', () => {
    const spot = { x: 0, y: 0, z: 0 };
    expect(() => perspectiveCamera({ position: spot, target: spot, focalLengthMm: 35 })).toThrow();
    expect(() => perspectiveCamera({ position: spot, target: { x: 1000, y: 0, z: 0 }, focalLengthMm: 0 })).toThrow();
  });
});

describe('shading', () => {
  it('multiplies the channels', () => {
    expect(shadeHex('#ffffff', 0.5)).toBe('#808080');
    expect(shadeHex('#e8c4a0', 1)).toBe('#e8c4a0');
  });
});

describe('rendered solids', () => {
  const source = loadSampleProject();
  const { boxes: walls } = wallBoxes(source.walls, source.openings, { wallHeightMm: 2600 });
  const slab = floorSlab(walls, 200);
  const scene = slab ? [slab, ...walls] : walls;
  const mono = createTheme(false);

  it('draws only the faces turned toward the viewer, top lighter than the sides', () => {
    const svg = renderAxoSvg([box('one', 0, 0, 0, 1000, 1000, 1000)], isometric, { theme: mono, scale: 50 });
    expect(svg.match(/<polygon/g)).toHaveLength(3);
    const css = /<style>(.*?)<\/style>/s.exec(svg)?.[1] ?? '';
    const fill = (cls: string) => new RegExp(`\\.${cls}\\{fill:(#[0-9a-f]{6})\\}`).exec(css)?.[1] ?? '';
    const grey = (hex: string) => Number.parseInt(hex.slice(1, 3), 16);
    expect(grey(fill('fb-masonry'))).toBeGreaterThan(grey(fill('fb-masonry-l')));
    expect(grey(fill('fb-masonry-l'))).toBeGreaterThan(grey(fill('fb-masonry-r')));
  });

  it('shows a different set of faces from a camera standing on the other side', () => {
    const cam = perspectiveCamera({ position: { x: -4000, y: -4000, z: 4000 }, target: { x: 500, y: 500, z: 500 }, focalLengthMm: 35 });
    const svg = renderAxoSvg([box('one', 0, 0, 0, 1000, 1000, 1000)], cam, { theme: mono, scale: 50, view: cam.frame });
    expect(svg.match(/<polygon/g)).toHaveLength(3);
    expect(svg).toContain('class="ln-outline fb-masonry"');
  });

  it('draws the cut tops of a cutaway as hatched sections', () => {
    const cut = cutaway(scene, { origin: { x: 4500, y: 3500 }, toward: { x: 1, y: 1 }, heightMm: 1200, stepMm: 400, runMm: 1500, minHeightMm: 300 });
    const svg = renderAxoSvg(cut, isometric, { theme: mono, scale: 100 });
    expect(svg).toContain('class="hl-masonry"');
    expect(svg).toContain('ln-cut');
  });

  it('matches the snapshot (isometric cutaway)', async () => {
    const cut = cutaway(scene, { origin: { x: 4500, y: 3500 }, toward: { x: 1, y: 1 }, heightMm: 1200, stepMm: 400, runMm: 1500, minHeightMm: 300 });
    await expect(snapshotSvg(renderAxoSvg(cut, isometric, { theme: createTheme(true), scale: 100 }))).toMatchFileSnapshot('./__snapshots__/axo-iso-cutaway.svg');
  });

  it('matches the snapshot (perspective)', async () => {
    const cam = perspectiveCamera({ position: { x: 15500, y: 14500, z: 8500 }, target: { x: 4500, y: 3500, z: 1000 }, focalLengthMm: 40 });
    await expect(snapshotSvg(renderAxoSvg(scene, cam, { theme: mono, scale: 100, view: cam.frame }))).toMatchFileSnapshot('./__snapshots__/axo-perspective.svg');
  });
});
