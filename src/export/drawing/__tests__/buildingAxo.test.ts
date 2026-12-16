import { describe, expect, it } from 'vitest';
import type { Floor, Wall } from '../../../types';
import { DEFAULT_CONSTRUCTION } from '../../../state/construction';
import { loadSampleProject } from '../fixtures/sampleProject';
import { axonometric, hullsOverlap, imageHull, isometric, isoPoint, ISOMETRIC_ELEVATION_DEG, sortBoxes } from '../axo';
import type { AxoBox } from '../axo';
import { buildingSolids, buildingView, floorElevationMm, floorSolids, SLAB_THICKNESS_MM, storeyHeightMm } from '../buildingAxo';

const construction = { ...DEFAULT_CONSTRUCTION, wallHeightMm: 2600, soklHeightMm: 300 };
const wall = (id: string, ax: number, ay: number, bx: number, by: number): Wall => ({ id, a: { x: ax, y: ay }, b: { x: bx, y: by }, thicknessMm: 300 });
/** A 6 × 4 m box of walls. */
const square = (prefix: string): Wall[] => [
  wall(`${prefix}n`, 0, 0, 6000, 0),
  wall(`${prefix}e`, 6000, 0, 6000, 4000),
  wall(`${prefix}s`, 6000, 4000, 0, 4000),
  wall(`${prefix}w`, 0, 4000, 0, 0),
];
const floor = (id: string, level: number): Floor => ({ id, level });
const ofFloor = (boxes: AxoBox[], floorId: string) => boxes.filter((box) => box.id.startsWith(`${floorId}/`));
const top = (boxes: AxoBox[]) => Math.max(...boxes.map((box) => box.z + box.h));
const bottom = (boxes: AxoBox[]) => Math.min(...boxes.map((box) => box.z));

describe('the building in axonometric', () => {
  it('puts each floor one storey (walls and a slab) over the one below', () => {
    expect(storeyHeightMm(construction)).toBe(2600 + SLAB_THICKNESS_MM);
    expect(floorElevationMm(2, construction)).toBe(2 * 2800);
    expect(floorElevationMm(-1, construction)).toBe(-2800);
  });

  it('stacks every floor with walls, the upper ones standing on a slab over the walls below', () => {
    const { boxes } = buildingSolids(
      [
        { floor: floor('g', 0), walls: square('g'), openings: [] },
        { floor: floor('u', 1), walls: square('u'), openings: [] },
      ],
      construction,
    );
    const ground = ofFloor(boxes, 'g');
    const upper = ofFloor(boxes, 'u');
    expect(top(ground)).toBe(2600);
    expect(bottom(upper)).toBe(2600);
    expect(top(upper)).toBe(2800 + 2600);
    expect(upper.find((box) => box.id === 'u/slab')).toMatchObject({ z: 2600, h: SLAB_THICKNESS_MM });
  });

  it('gives the plinth only to the floor on the ground', () => {
    const { boxes } = buildingSolids(
      [
        { floor: floor('g', 0), walls: square('g'), openings: [] },
        { floor: floor('u', 1), walls: square('u'), openings: [] },
      ],
      construction,
    );
    expect(ofFloor(boxes, 'g').some((box) => box.id.endsWith(':plinth'))).toBe(true);
    expect(ofFloor(boxes, 'u').some((box) => box.id.endsWith(':plinth'))).toBe(false);
  });

  it('skips floors with nothing drawn and stands the lowest drawn one on the ground', () => {
    const { boxes } = buildingSolids(
      [
        { floor: floor('b', -1), walls: [], openings: [] },
        { floor: floor('g', 0), walls: square('g'), openings: [] },
      ],
      construction,
    );
    expect(ofFloor(boxes, 'b')).toEqual([]);
    expect(ofFloor(boxes, 'g').some((box) => box.id.endsWith(':plinth'))).toBe(true);
  });

  it('leaves out the floors above the one asked for', () => {
    const { boxes } = buildingSolids(
      [
        { floor: floor('g', 0), walls: square('g'), openings: [] },
        { floor: floor('u', 1), walls: square('u'), openings: [] },
        { floor: floor('a', 2), walls: square('a'), openings: [] },
      ],
      construction,
      { upToFloorId: 'u' },
    );
    expect(ofFloor(boxes, 'a')).toEqual([]);
    expect(ofFloor(boxes, 'u').length).toBeGreaterThan(0);
  });

  it('cuts away only the top floor shown', () => {
    const inputs = [
      { floor: floor('g', 0), walls: square('g'), openings: [] },
      { floor: floor('u', 1), walls: square('u'), openings: [] },
    ];
    const { boxes } = buildingSolids(inputs, construction, { cutaway: true });
    expect(ofFloor(boxes, 'g').some((box) => box.cut)).toBe(false);
    expect(ofFloor(boxes, 'u').some((box) => box.cut)).toBe(true);
  });

  it('counts the walls it cannot draw as boxes', () => {
    const { skippedWalls } = buildingSolids([{ floor: floor('g', 0), walls: [...square('g'), wall('diag', 0, 0, 3000, 2000)], openings: [] }], construction);
    expect(skippedWalls).toBe(1);
  });

  it('draws one floor on the ground the same as the axonometric drawing sheet does', () => {
    const solids = floorSolids(square('g'), [], construction);
    const { boxes } = buildingSolids([{ floor: floor('g', 0), walls: square('g'), openings: [] }], construction);
    expect(boxes.map((box) => ({ ...box, id: box.id.replace(/^g\//, '') }))).toEqual(solids.all);
  });

  it('looks isometrically unless asked for perspective, which looks from the viewer side', () => {
    const { boxes } = buildingSolids([{ floor: floor('g', 0), walls: square('g'), openings: [] }], construction);
    expect(buildingView(boxes, { perspective: false }).view).toBe(isometric);
    const { view, toward } = buildingView(boxes, { perspective: true });
    expect(view).not.toBe(isometric);
    expect(toward.x).toBeGreaterThan(0);
    expect(toward.y).toBeGreaterThan(0);
  });

  it('turns the building without changing the size of the picture', () => {
    const { boxes } = buildingSolids([{ floor: floor('g', 0), walls: square('g'), openings: [] }], construction);
    const sizes = [0, 45, 100, 225, 300].map((azimuthDeg) => buildingView(boxes, { perspective: false, azimuthDeg }).frame);
    for (const frame of sizes) {
      expect(frame?.w).toBeCloseTo(sizes[0]!.w, 6);
      expect(frame?.h).toBeCloseTo(sizes[0]!.h, 6);
    }
  });
});

describe('the ring beam in axonometric', () => {
  // The square of outside walls with an inside wall across it.
  const walls = [...square('g'), wall('inner', 3000, 0, 3000, 4000)];
  const withRing = (insulation: { material: 'xps'; thicknessMm: number } | null) => ({ ...construction, ringBeam: { heightMm: 250, insulation } });
  const overlapInPlan = (a: AxoBox, b: AxoBox) =>
    Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) >= 1 && Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y) >= 1;

  it('tops the outside walls with concrete, the ring beam height down from the top', () => {
    const { walls: boxes } = floorSolids(walls, [], withRing(null));
    const ring = boxes.filter((box) => box.id.endsWith(':ring'));
    expect(new Set(ring.map((box) => box.id.split(':')[0]))).toEqual(new Set(['gn', 'ge', 'gs', 'gw']));
    for (const box of ring) expect(box).toMatchObject({ z: 2350, h: 250, material: 'concrete' });
    // The masonry under it stops where it starts.
    const masonryTops = boxes.filter((box) => box.id.startsWith('gn:') && box.material === 'masonry').map((box) => box.z + box.h);
    expect(Math.max(...masonryTops)).toBe(2350);
  });

  it('leaves the inside walls masonry to the top', () => {
    const { walls: boxes } = floorSolids(walls, [], withRing(null));
    // (Their foot is the plinth, as on every wall.)
    const inner = boxes.filter((box) => box.id.startsWith('inner:'));
    expect(inner.some((box) => box.id.endsWith(':ring'))).toBe(false);
    const top = inner.filter((box) => box.z + box.h === 2600);
    expect(top.length).toBeGreaterThan(0);
    expect(top.every((box) => box.material === 'masonry')).toBe(true);
  });

  it('sets its insulation into the outer side of the wall, in the concrete\'s place', () => {
    const { walls: boxes, insulation } = floorSolids(walls, [], withRing({ material: 'xps', thicknessMm: 100 }));
    const boards = insulation.filter((box) => box.id.includes(':ringins:'));
    expect(boards.length).toBeGreaterThan(0);
    for (const board of boards) expect(board).toMatchObject({ z: 2350, h: 250, material: 'xps' });
    // The north wall runs along y = 0, the outside toward -y: its board is the outer 100 mm of its 300.
    const north = boards.find((box) => box.id.startsWith('gn:'))!;
    expect(north.y).toBe(-150);
    expect(north.d).toBe(100);
    // No concrete is left where the board is.
    const concrete = boxes.filter((box) => box.id.endsWith(':ring'));
    for (const piece of concrete) for (const board of boards) expect(overlapInPlan(piece, board)).toBe(false);
  });

  it('draws what is below before what is on it, however the building is turned', () => {
    // The sample house stacked three high (a basement of its outside walls, then the house twice,
    // windows only upstairs), as in a project where the floor below once showed through.
    const sample = loadSampleProject();
    const outside = sample.walls.filter((w) => w.thicknessMm >= 300).map((w) => ({ ...w, id: `b${w.id}`, insulation: undefined }));
    const upper = sample.walls.map((w) => ({ ...w, id: `u${w.id}` }));
    const upperOpenings = sample.openings.filter((o) => o.kind === 'window').map((o) => ({ ...o, id: `u${o.id}`, wallId: `u${o.wallId}` }));
    const ring = { ...sample.construction, ringBeam: { heightMm: 250, insulation: null } };
    const stack = [
      { floor: floor('b', -1), walls: outside, openings: [] },
      { floor: floor('g', 0), walls: sample.walls, openings: sample.openings },
      { floor: floor('u', 1), walls: upper, openings: upperOpenings },
    ];
    const { boxes } = buildingSolids(stack, ring);
    const inPlan = (a: AxoBox, b: AxoBox) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.d, b.y + b.d) - Math.max(a.y, b.y) > 1;
    for (const cutaway of [false, true]) {
      for (const elevationDeg of [20, ISOMETRIC_ELEVATION_DEG, 60]) {
        for (const azimuthDeg of [0, 45, 100, 135, 200, 225, 315]) {
          for (const perspective of [false, true]) {
            const { view, toward } = buildingView(boxes, { perspective, azimuthDeg, elevationDeg });
            const shown = cutaway ? cutawayOf(toward) : boxes;
            const order = new Map(sortBoxes(shown, view).map((box, index) => [box.id, index]));
            const hulls = new Map(shown.map((box) => [box.id, imageHull(box, view)]));
            // A box under another, whose image the other's overlaps, is drawn first.
            for (const low of shown) {
              for (const high of shown) {
                if (low.z + low.h > high.z || !inPlan(low, high)) continue;
                const a = hulls.get(low.id);
                const b = hulls.get(high.id);
                if (a && b && !hullsOverlap(a, b, 0.5)) continue;
                expect(order.get(low.id)!, `${low.id} under ${high.id}, ${azimuthDeg}°/${Math.round(elevationDeg)}°${perspective ? ' perspective' : ''}${cutaway ? ' cut' : ''}`).toBeLessThan(order.get(high.id)!);
              }
            }
          }
        }
      }
    }
    function cutawayOf(toward: { x: number; y: number }): AxoBox[] {
      return buildingSolids(stack, ring, { cutaway: true, toward }).boxes;
    }
  });

  it('runs on every floor, not only the one on the ground', () => {
    const { boxes } = buildingSolids(
      [
        { floor: floor('g', 0), walls: square('g'), openings: [] },
        { floor: floor('u', 1), walls: square('u'), openings: [] },
      ],
      withRing(null),
    );
    const ringTops = boxes.filter((box) => box.id.endsWith(':ring')).map((box) => box.z + box.h);
    expect(new Set(ringTops)).toEqual(new Set([2600, 2800 + 2600]));
  });
});

describe('the axonometric projection from any corner', () => {
  it('is the isometric one from the isometric corner', () => {
    const view = axonometric(45, ISOMETRIC_ELEVATION_DEG);
    for (const point of [{ x: 1200, y: -300, z: 0 }, { x: 0, y: 4000, z: 2600 }, { x: -700, y: 900, z: -200 }]) {
      const a = view.project(point);
      const b = isoPoint(point);
      expect(a.x).toBeCloseTo(b.x, 6);
      expect(a.y).toBeCloseTo(b.y, 6);
    }
  });

  it('sees the faces turned toward the corner it stands at', () => {
    const fromNorthWest = axonometric(225, 30);
    expect(fromNorthWest.viewerSide('x', 0)).toBe(-1);
    expect(fromNorthWest.viewerSide('y', 0)).toBe(-1);
    expect(fromNorthWest.viewerSide('z', 0)).toBe(1);
    // Straight along +x the y faces are edge-on; either side will do, but there must be one.
    expect([1, -1]).toContain(axonometric(0, 30).viewerSide('y', 0));
  });

  it('keeps up up and plan lengths across the page true to size', () => {
    const view = axonometric(120, 40);
    const base = view.project({ x: 0, y: 0, z: 0 });
    expect(view.project({ x: 0, y: 0, z: 1000 }).y).toBeLessThan(base.y);
    const az = (120 * Math.PI) / 180;
    const across = view.project({ x: Math.sin(az) * 1000, y: -Math.cos(az) * 1000, z: 0 });
    expect(Math.hypot(across.x - base.x, across.y - base.y)).toBeCloseTo(1000, 6);
  });
});
