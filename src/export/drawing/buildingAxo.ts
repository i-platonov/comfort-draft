import type { ConstructionSettings, Floor, Opening, Wall } from '../../types';
import { exteriorWallIds } from '../../geometry/exteriorWalls';
import { plinthInsulatedWalls } from '../../geometry/plinthInsulation';
import { INSULATION_HATCH } from '../../geometry/wallInsulation';
import type { AxoBox, Projection, Vec3 } from './axo';
import { axonometric, cutaway, dropBelow, floorInsulationBox, floorSlab, insulationBoxes, isometric, ISOMETRIC_AZIMUTH_DEG, ISOMETRIC_ELEVATION_DEG, plinthInsulationBoxes, ringBeamAbove, ringBeamBoardBoxes, splitAtHeight, subtractAllInPlan, wallBoxes } from './axo';
import type { Box } from './types';
import { perspectiveCamera } from './perspective';

/**
 * The building as solids, every floor stacked on the one below it — for the axonometric
 * view of the whole building. One floor's solids are the ones the axonometric drawing
 * sheet shows; this puts them at their height.
 */

/** A concrete slab: under the building on the ground, and between one floor and the next. */
export const SLAB_THICKNESS_MM = 200;

export interface FloorSolids {
  /** The walls' boxes, the plinth (ids ending `:plinth`) and the ring beam (ids ending `:ring`) among them. */
  walls: AxoBox[];
  /** Wall insulation, the plinth's and the ring beam's (ids holding `:ins:`, `:plint:` and `:ringins:`). */
  insulation: AxoBox[];
  /** The slab the floor stands on, its top under the floor insulation. */
  slab: AxoBox | null;
  floorInsulation: AxoBox | null;
  /** All of the above, slab first. */
  all: AxoBox[];
  /** Walls that aren't parallel to an axis, which boxes can't stand for: left out. */
  skipped: string[];
}

/**
 * One floor's solids, its floor at z = 0. A floor on the ground gets the plinth, the plinth's
 * insulation and the floor insulation, all from the construction settings; a floor over
 * another stands on a bare slab, its walls masonry from the floor up. Every floor's outside
 * walls end in the concrete ring beam, when one is set, with its insulation in their outer side.
 */
export function floorSolids(walls: readonly Wall[], openings: readonly Opening[], construction: ConstructionSettings, onGround = true): FloorSolids {
  const { wallHeightMm, soklHeightMm, floorInsulation, plinthInsulation: plinthBoard } = construction;
  const { boxes: wholeWalls, skipped } = wallBoxes(walls, openings, { wallHeightMm });
  const plinth = onGround && soklHeightMm > 0;
  // The foot of the walls is the plinth, in its own material.
  const footed = plinth ? splitAtHeight(wholeWalls, soklHeightMm, 'concrete') : wholeWalls;
  // The ring beam: the top of the outside walls in concrete, less its insulation set into their outer side.
  const { ringBeam } = construction;
  const ringIds = ringBeam && ringBeam.heightMm > 0 ? exteriorWallIds([...walls]) : new Set<string>();
  const ringFromZ = Math.max(0, wallHeightMm - (ringBeam?.heightMm ?? 0));
  const ringBoard = ringBeam?.insulation;
  const ringInsulation = ringBoard && ringIds.size > 0
    ? ringBeamBoardBoxes(walls, openings, { fromZ: ringFromZ, wallHeightMm, thicknessMm: ringBoard.thicknessMm, hatch: ringBoard.material, wallIds: ringIds })
    : [];
  const ringed = ringIds.size > 0 ? ringBeamAbove(footed, ringFromZ, ringIds) : footed;
  const wallSolids = ringInsulation.length > 0
    ? ringed.flatMap((box) => (box.id.endsWith(':ring') ? subtractAllInPlan([box], ringInsulation) : [box]))
    : ringed;
  // Insulation on the plinth of the outside walls replaces the wall insulation up to the plinth top.
  const plinthIds = new Set(onGround ? plinthInsulatedWalls([...walls], construction).map((wall) => wall.id) : []);
  const plinthInsulation = plinthBoard && plinthIds.size > 0
    ? plinthInsulationBoxes(walls, openings, { soklMm: soklHeightMm, thicknessMm: plinthBoard.thicknessMm, hatch: plinthBoard.material, wallIds: plinthIds })
    : [];
  const insulation = [...dropBelow(insulationBoxes(walls, openings, { wallHeightMm }), soklHeightMm, plinthIds), ...plinthInsulation, ...ringInsulation];
  // The floor insulation and the slab run under the cladding too, as it stands on them.
  const footprintBoxes = [...wallSolids, ...insulation];
  const board = onGround ? floorInsulation : null;
  const floorInsulationSolid = board ? floorInsulationBox(footprintBoxes, board.thicknessMm, INSULATION_HATCH[board.material]) : null;
  const slab = floorSlab(footprintBoxes, SLAB_THICKNESS_MM, 'concrete', board?.thicknessMm ?? 0);
  return {
    walls: wallSolids,
    insulation,
    slab,
    floorInsulation: floorInsulationSolid,
    all: [...(slab ? [slab] : []), ...(floorInsulationSolid ? [floorInsulationSolid] : []), ...wallSolids, ...insulation],
    skipped,
  };
}

/** What one floor contributes: its place in the building and what is drawn on it. */
export interface StackedFloorInput {
  floor: Floor;
  walls: readonly Wall[];
  openings: readonly Opening[];
}

export interface BuildingStackOptions {
  /** Leave out the floors above this one, so it shows from above with no ceiling over it. */
  upToFloorId?: string;
  /** Cut the top floor shown away toward the viewer, in steps, so its rooms show. */
  cutaway?: boolean;
  /** Plan direction toward the viewer, for the cutaway: (1, 1) for the isometric view. */
  toward?: { x: number; y: number };
}

/** How high one floor's floor is over the next one down's: its walls and the slab over them. */
export function storeyHeightMm(construction: ConstructionSettings): number {
  return construction.wallHeightMm + SLAB_THICKNESS_MM;
}

/** Where floor `level` stands: the ground floor's floor is z = 0, a basement's below it. */
export function floorElevationMm(level: number, construction: ConstructionSettings): number {
  return level * storeyHeightMm(construction);
}

function lift(boxes: readonly AxoBox[], z: number, floorId: string): AxoBox[] {
  return boxes.map((box) => ({ ...box, id: `${floorId}/${box.id}`, z: box.z + z }));
}

export interface BuildingSolids {
  boxes: AxoBox[];
  /** How many walls of the floors shown are left out, not being parallel to an axis. */
  skippedWalls: number;
}

/**
 * Every floor's solids at its height. The lowest floor with walls is the one on the ground,
 * with the plinth and the floor insulation; each floor over it stands on a slab. Floors with
 * nothing drawn on them are skipped. Ids read `floorId/boxId`.
 */
export function buildingSolids(drawings: readonly StackedFloorInput[], construction: ConstructionSettings, options: BuildingStackOptions = {}): BuildingSolids {
  const built = [...drawings].filter((drawing) => drawing.walls.length > 0).sort((a, b) => a.floor.level - b.floor.level);
  const limit = options.upToFloorId ? drawings.find((drawing) => drawing.floor.id === options.upToFloorId)?.floor.level : undefined;
  const shown = limit === undefined ? built : built.filter((drawing) => drawing.floor.level <= limit);
  const out: AxoBox[] = [];
  let skippedWalls = 0;
  shown.forEach((drawing, index) => {
    const onGround = drawing === built[0];
    const z = floorElevationMm(drawing.floor.level, construction);
    const solids = floorSolids(drawing.walls, drawing.openings, construction, onGround);
    skippedWalls += solids.skipped.length;
    let boxes = solids.all;
    if (options.cutaway && index === shown.length - 1) {
      const middle = planMiddle(boxes);
      if (middle) boxes = cutaway(boxes, { origin: middle, toward: options.toward ?? { x: 1, y: 1 }, ...CUT });
    }
    out.push(...lift(boxes, z, drawing.floor.id));
  });
  return { boxes: out, skippedWalls };
}

/** The cutaway keeps this much wall just past the line, loses a step every run, and never goes lower than the minimum — as on the drawing sheet. */
const CUT = { heightMm: 1200, stepMm: 400, runMm: 1500, minHeightMm: 300 } as const;

function planMiddle(boxes: readonly AxoBox[]): { x: number; y: number } | null {
  if (boxes.length === 0) return null;
  const x0 = Math.min(...boxes.map((box) => box.x));
  const y0 = Math.min(...boxes.map((box) => box.y));
  const x1 = Math.max(...boxes.map((box) => box.x + box.w));
  const y1 = Math.max(...boxes.map((box) => box.y + box.d));
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
}

/** How far back a perspective camera stands, in building diagonals, and its lens — as on the drawing sheet. */
const CAMERA_DISTANCE_DIAGONALS = 1.9;
const CAMERA_FOCAL_LENGTH_MM = 40;

/** The 3D bounds of some boxes, or null for none. */
function bounds3(boxes: readonly AxoBox[]): { lo: Vec3; hi: Vec3 } | null {
  if (boxes.length === 0) return null;
  const lo = { x: Infinity, y: Infinity, z: Infinity };
  const hi = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const box of boxes) {
    lo.x = Math.min(lo.x, box.x);
    lo.y = Math.min(lo.y, box.y);
    lo.z = Math.min(lo.z, box.z);
    hi.x = Math.max(hi.x, box.x + box.w);
    hi.y = Math.max(hi.y, box.y + box.d);
    hi.z = Math.max(hi.z, box.z + box.h);
  }
  return { lo, hi };
}

export interface BuildingViewOptions {
  perspective: boolean;
  /** Where the viewer stands in plan, degrees from +x toward +y; 45 is the isometric view's corner. */
  azimuthDeg?: number;
  /** How high the viewer looks from, degrees over the horizon. */
  elevationDeg?: number;
}

export interface BuildingViewResult {
  view: Projection;
  /** Plan direction toward the viewer, for the cutaway. */
  toward: { x: number; y: number };
  /** The part of the image to show: the same however the building is turned, so it doesn't jump in size as it rotates. */
  frame: Box | null;
}

/**
 * The view of a building, from the corner at `azimuthDeg` and `elevationDeg` up: a parallel
 * (axonometric) view, or a camera standing off that way, looking at the middle of the
 * building, far enough back that all of it is in the picture.
 */
export function buildingView(boxes: readonly AxoBox[], options: BuildingViewOptions): BuildingViewResult {
  const azimuthDeg = options.azimuthDeg ?? ISOMETRIC_AZIMUTH_DEG;
  const elevationDeg = options.elevationDeg ?? ISOMETRIC_ELEVATION_DEG;
  const az = (azimuthDeg * Math.PI) / 180;
  const toward = { x: Math.cos(az), y: Math.sin(az) };
  const isIso = azimuthDeg === ISOMETRIC_AZIMUTH_DEG && elevationDeg === ISOMETRIC_ELEVATION_DEG;
  const extent = bounds3(boxes);
  if (!options.perspective) {
    const view = isIso ? isometric : axonometric(azimuthDeg, elevationDeg);
    if (!extent) return { view, toward, frame: null };
    // The building's plan circle and its height, seen from this elevation: the same at every azimuth.
    const { lo, hi } = extent;
    const centre = view.project({ x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2, z: (lo.z + hi.z) / 2 });
    const plan = Math.hypot(hi.x - lo.x, hi.y - lo.y);
    const el = (elevationDeg * Math.PI) / 180;
    const w = plan;
    const h = plan * Math.sin(el) + (hi.z - lo.z) * Math.cos(el);
    return { view, toward, frame: { x: centre.x - w / 2, y: centre.y - h / 2, w, h } };
  }
  if (!extent) return { view: isometric, toward, frame: null };
  const { lo, hi } = extent;
  const target: Vec3 = { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2, z: lo.z + (hi.z - lo.z) * 0.4 };
  const reach = Math.hypot(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z) * CAMERA_DISTANCE_DIAGONALS;
  // The sheet's camera direction, turned about the vertical to the azimuth and tilted to the elevation.
  const el = (elevationDeg * Math.PI) / 180;
  const direction: Vec3 = { x: Math.cos(el) * Math.cos(az), y: Math.cos(el) * Math.sin(az), z: Math.sin(el) };
  const position: Vec3 = {
    x: target.x + direction.x * reach,
    y: target.y + direction.y * reach,
    z: target.z + direction.z * reach,
  };
  const camera = perspectiveCamera({ position, target, focalLengthMm: CAMERA_FOCAL_LENGTH_MM });
  return { view: camera, toward: { x: position.x - target.x, y: position.y - target.y }, frame: camera.frame };
}
