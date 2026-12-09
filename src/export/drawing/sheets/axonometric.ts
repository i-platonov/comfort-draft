import type { DrawContext } from '../context';
import type { AxoBox, Projection, Vec3 } from '../axo';
import { cutaway, dropBelow, floorInsulationBox, floorSlab, insulationBoxes, isometric, plinthInsulationBoxes, projectedBounds, renderBoxes, splitAtHeight, wallBoxes } from '../axo';
import type { Material } from '../hatches';
import type { PlanSheet } from '../layout';
import { hatchSwatch } from '../legend';
import { perspectiveCamera } from '../perspective';
import { rect } from '../primitives';
import type { InsulationMaterial } from '../../../types';
import type { Box, DrawingSource, Point, SheetOptions } from '../types';
import { boundsOf, wallFootprint } from '../walls';
import { plinthInsulatedWalls } from '../../../geometry/plinthInsulation';
import { INSULATION_HATCH } from '../../../geometry/wallInsulation';
import { LegendBuilder } from './common';

const SLAB_THICKNESS_MM = 200;
/** Where a perspective camera stands relative to the building, in building diagonals, and its lens. */
const CAMERA_DIRECTION: Vec3 = { x: 1, y: 0.95, z: 0.55 };
const CAMERA_DISTANCE_DIAGONALS = 1.9;
const CAMERA_FOCAL_LENGTH_MM = 40;
/** The cutaway keeps this much wall just past the line, loses a step every run, and never goes lower than the minimum. */
const CUT = { heightMm: 1200, stepMm: 400, runMm: 1500, minHeightMm: 300 } as const;
const CALLOUT_CANDIDATES = 60;

/** Where the face-centre `point` of a box lands on the page, if it can be seen. */
function seen(view: Projection, point: Vec3): Point | null {
  return view.visible(point) ? view.project(point) : null;
}

function topCentre(box: AxoBox): Vec3 {
  return { x: box.x + box.w / 2, y: box.y + box.d / 2, z: box.z + box.h };
}

/** Candidate leader targets on a set of boxes, rightmost first so leaders run short. */
function targets(boxes: AxoBox[], view: Projection, at: (box: AxoBox) => Vec3[]): Point[] {
  return boxes
    .flatMap((box) => at(box).map((point) => seen(view, point)))
    .filter((point): point is Point => point !== null)
    .sort((a, b) => b.x - a.x)
    .slice(0, CALLOUT_CANDIDATES);
}

export function buildAxonometricPlan(ctx: DrawContext, source: DrawingSource, options: SheetOptions): PlanSheet {
  const t = ctx.t;
  const perspective = options.view === 'perspective';
  const cut = options.cutaway === true;
  const wallHeight = source.construction.wallHeightMm;
  const { soklHeightMm, floorInsulation } = source.construction;
  const { boxes: wholeWalls } = wallBoxes(source.walls, source.openings, { wallHeightMm: wallHeight });
  // The foot of the walls is the plinth, in its own material.
  const walls = soklHeightMm > 0 ? splitAtHeight(wholeWalls, soklHeightMm, 'concrete') : wholeWalls;
  // Insulation on the plinth of the outside walls replaces the wall insulation up to the plinth top.
  const plinthWalls = plinthInsulatedWalls(source.walls, source.construction);
  const plinthIds = new Set(plinthWalls.map((wall) => wall.id));
  const plinthBoard = source.construction.plinthInsulation;
  const plinthInsulation = plinthBoard && plinthIds.size > 0
    ? plinthInsulationBoxes(source.walls, source.openings, { soklMm: soklHeightMm, thicknessMm: plinthBoard.thicknessMm, hatch: plinthBoard.material, wallIds: plinthIds })
    : [];
  const insulation = [
    ...dropBelow(insulationBoxes(source.walls, source.openings, { wallHeightMm: wallHeight }), soklHeightMm, plinthIds),
    ...plinthInsulation,
  ];
  // The floor insulation and the slab run under the cladding too, as it stands on them.
  const floorBoxes = [...walls, ...insulation];
  const floorInsulationSolid = floorInsulation ? floorInsulationBox(floorBoxes, floorInsulation.thicknessMm, INSULATION_HATCH[floorInsulation.material]) : null;
  const slab = floorSlab(floorBoxes, SLAB_THICKNESS_MM, 'concrete', floorInsulation?.thicknessMm ?? 0);
  const solids: AxoBox[] = [...(slab ? [slab] : []), ...(floorInsulationSolid ? [floorInsulationSolid] : []), ...walls, ...insulation];

  const footprint: Box = boundsOf(source.walls.flatMap(wallFootprint)) ?? { x: 0, y: 0, w: 1000, h: 1000 };
  const middle: Point = { x: footprint.x + footprint.w / 2, y: footprint.y + footprint.h / 2 };
  const target: Vec3 = { x: middle.x, y: middle.y, z: wallHeight * 0.4 };
  const reach = Math.hypot(footprint.w, footprint.h, wallHeight) * CAMERA_DISTANCE_DIAGONALS;
  const direction = Math.hypot(CAMERA_DIRECTION.x, CAMERA_DIRECTION.y, CAMERA_DIRECTION.z);
  const position: Vec3 = {
    x: target.x + (CAMERA_DIRECTION.x / direction) * reach,
    y: target.y + (CAMERA_DIRECTION.y / direction) * reach,
    z: target.z + (CAMERA_DIRECTION.z / direction) * reach,
  };
  const view: Projection = perspective
    ? perspectiveCamera({ position, target, focalLengthMm: CAMERA_FOCAL_LENGTH_MM })
    : isometric;

  // The cut line runs through the middle of the building, square to the way the viewer looks.
  const shown = cut
    ? cutaway(solids, {
        origin: middle,
        toward: perspective ? { x: position.x - middle.x, y: position.y - middle.y } : { x: 1, y: 1 },
        ...CUT,
      })
    : solids;
  const bounds: Box = projectedBounds(shown, view) ?? { x: 0, y: 0, w: 1000, h: 1000 };

  const legend = new LegendBuilder();
  const isInsulation = (box: AxoBox) => box.id.includes(':ins:');
  const isPlinth = (box: AxoBox) => box.id.endsWith(':plinth');
  const plinthShown = shown.filter(isPlinth);
  const isPlinthInsulation = (box: AxoBox) => box.id.includes(':plint:');
  const wallsShown = shown.filter((box) => box.id !== 'slab' && box.id !== 'floor-insulation' && !isInsulation(box) && !isPlinth(box) && !isPlinthInsulation(box));
  const sections = wallsShown.filter((box) => box.cut);
  const sectionTops = (boxes: AxoBox[]) => targets(boxes, view, (box) => [topCentre(box)]);
  if (wallsShown.length > 0) {
    legend.add(
      { description: t('drawing.axonometric.legend.wall'), swatch: (inner) => rect(inner, { role: 'outline', fill: 'b-masonry' }) },
      [sectionTops(wallsShown.filter((box) => !box.cut))],
    );
  }
  if (sections.length > 0) {
    legend.add({ description: t('drawing.axonometric.legend.cut'), swatch: hatchSwatch('masonry') }, [sectionTops(sections)]);
  }
  if (plinthShown.length > 0) {
    legend.add(
      { description: t('drawing.axonometric.legend.plinth', { height: ctx.fmt(soklHeightMm, 0) }), swatch: hatchSwatch('concrete', 'outline') },
      [sectionTops(plinthShown.filter((box) => !box.cut))],
    );
  }
  const plinthInsulationShown = shown.filter(isPlinthInsulation);
  if (plinthInsulationShown.length > 0 && plinthBoard) {
    legend.add(
      {
        description: t('drawing.axonometric.legend.plinthInsulation', { material: t(`insulationMaterial.${plinthBoard.material}`), thickness: ctx.fmt(plinthBoard.thicknessMm, 0) }),
        swatch: hatchSwatch(plinthBoard.material, 'outline'),
      },
      [sectionTops(plinthInsulationShown)],
    );
  }
  // One row per insulation material and thickness in use, found through the layer id in each box's id.
  const layers = new Map(source.walls.flatMap((wall) => (wall.insulation?.layers ?? []).map((layer) => [layer.id, layer] as const)));
  const groups = new Map<string, { material: InsulationMaterial; thicknessMm: number; boxes: AxoBox[] }>();
  for (const box of shown.filter(isInsulation)) {
    const layer = layers.get(box.id.split(':')[2]);
    if (!layer) continue;
    const key = `${layer.material}|${layer.thicknessMm}`;
    const group = groups.get(key) ?? { material: layer.material, thicknessMm: layer.thicknessMm, boxes: [] };
    group.boxes.push(box);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    legend.add(
      {
        description: `${t(`insulationMaterial.${group.material}`)} ${ctx.fmt(group.thicknessMm, 0)} mm`,
        swatch: hatchSwatch(INSULATION_HATCH[group.material], 'outline'),
      },
      [sectionTops(group.boxes)],
    );
  }
  // The slab's and the floor insulation's two sides that face the viewer.
  const alongSides = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
  const sides = (box: AxoBox): Vec3[] => [
    ...alongSides.map((f) => ({ x: box.x + box.w, y: box.y + box.d * f, z: box.z + box.h / 2 })),
    ...alongSides.map((f) => ({ x: box.x + box.w * f, y: box.y + box.d, z: box.z + box.h / 2 })),
  ];
  if (floorInsulationSolid && floorInsulation) {
    legend.add(
      {
        description: t('drawing.axonometric.legend.floorInsulation', { material: t(`insulationMaterial.${floorInsulation.material}`), thickness: ctx.fmt(floorInsulation.thicknessMm, 0) }),
        swatch: hatchSwatch(INSULATION_HATCH[floorInsulation.material], 'outline'),
      },
      [targets([floorInsulationSolid], view, sides)],
    );
  }
  if (slab) {
    legend.add(
      { description: t('drawing.axonometric.legend.slab', { thickness: ctx.fmt(SLAB_THICKNESS_MM, 0) }), swatch: (inner) => rect(inner, { role: 'outline', fill: 'b-concrete' }) },
      [targets([slab], view, sides)],
    );
  }

  const materials: Material[] = shown.length > 0 ? ['masonry', 'concrete', ...new Set([...groups.values()].map((group) => INSULATION_HATCH[group.material]))] : [];
  const style = `${perspective ? 'perspective' : 'isometric'}${cut ? 'Cutaway' : ''}`;

  return {
    bounds,
    chains: { top: [], left: [] },
    materials,
    drawGeometry: (drawCtx) => renderBoxes(shown, view, drawCtx.scale),
    drawLabels: () => '',
    callouts: legend.callouts,
    legend: legend.items,
    schedules: () => [],
    scheduleWidthMm: 100,
    // Plan north has no single direction in a solid view.
    northArrow: false,
    viewTitle: t(`drawing.axonometric.viewTitle.${style}`),
    title: t('drawing.axonometric.title'),
    subtitle: t('drawing.axonometric.subtitle'),
  };
}
