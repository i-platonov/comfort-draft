import { BoardType, CeilingZone, CwProfileSize, Point, ProfileStockChoice } from '../types';

/**
 * Knauf drywall ceiling layout: substructure grid, direct hangers, plasterboard layout and
 * the shopping list they add up to.
 *
 * Everything here is derived from a `CeilingZone`'s parameters — nothing is stored — so the
 * plan, the zone card and the shopping list can never disagree.
 *
 * The rules applied (Knauf D112 two-level CD grid, Knauf D131-style self-supporting CW ceiling):
 * - Boards are mounted transversely: their long edges cross the battens, and every short
 *   (end) edge lands on a batten. That only works when the board length is a multiple of
 *   the batten spacing — otherwise a warning is raised.
 * - End joints of neighbouring board rows are staggered by at least 400 mm (and by a whole
 *   number of batten spacings, so the shifted joints still land on a batten).
 * - Offcuts are reused: a row's cut-off end can start another row — the board count packs
 *   every cut piece back into whole boards rather than counting one board per piece.
 * - Screws every ≤ 170 mm along each batten under a board; perimeter tracks fixed every
 *   ≤ 625 mm.
 *
 * Spacing/span limits below are the usual published Knauf values for a single layer of
 * board and a load class up to 0.15 kN/m². They're guidance for warnings, not a structural
 * calculation — always check the current Knauf technical sheet for the actual build-up.
 */

// ---------------------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------------------

export type ProfileKey = 'CD60' | 'UD28' | 'CW50' | 'CW75' | 'CW100' | 'UW50' | 'UW75' | 'UW100';

export interface ProfileCatalogEntry {
  label: string;
  /** Stock lengths this profile is commonly sold in, mm. */
  stockLengthsMm: number[];
}

export const PROFILE_CATALOG: Record<ProfileKey, ProfileCatalogEntry> = {
  CD60: { label: 'CD 60/27', stockLengthsMm: [2600, 3000, 4000] },
  UD28: { label: 'UD 28/27', stockLengthsMm: [3000, 4000] },
  CW50: { label: 'CW 50', stockLengthsMm: [2600, 2750, 3000, 3500, 4000] },
  CW75: { label: 'CW 75', stockLengthsMm: [2600, 2750, 3000, 3500, 4000] },
  CW100: { label: 'CW 100', stockLengthsMm: [2600, 2750, 3000, 3500, 4000] },
  UW50: { label: 'UW 50', stockLengthsMm: [3000, 4000] },
  UW75: { label: 'UW 75', stockLengthsMm: [3000, 4000] },
  UW100: { label: 'UW 100', stockLengthsMm: [3000, 4000] },
};

/** Display order of the shopping list. */
export const PROFILE_ORDER: ProfileKey[] = ['CD60', 'UD28', 'CW50', 'CW75', 'CW100', 'UW50', 'UW75', 'UW100'];

export const COMMON_BOARD_LENGTHS_MM = [2000, 2500, 3000];
export const COMMON_BOARD_WIDTHS_MM = [1250, 1200, 900, 600];
export const COMMON_BOARD_THICKNESSES_MM = [12.5, 15, 18];
export const COMMON_BATTEN_SPACINGS_MM = [400, 500, 625];
export const COMMON_MAIN_PROFILE_SPACINGS_MM = [800, 900, 1000, 1200];
export const COMMON_HANGER_SPACINGS_MM = [750, 900, 1000, 1200];

/** Knauf: end joints of neighbouring rows must be offset by at least this much. */
export const MIN_JOINT_STAGGER_MM = 400;
/**
 * Centre-line distance of an edge profile from the wall it runs along: a 60 mm CD (or CW
 * flange) laid tight against the wall, inside the perimeter track.
 */
export const EDGE_PROFILE_OFFSET_MM = 30;
/** Regular battens closer than this to an edge profile are merged into it. */
const MIN_PROFILE_GAP_MM = 50;
/**
 * A wall gets an edge profile unless the battens cross it at more than 60° — i.e. unless
 * the sine of its angle to the battens is at least this. Steeper crossings already put a
 * batten under the board edge every ≤ b / sin 60° ≈ 1.15 b along the wall.
 */
const EDGE_PROFILE_MAX_SINE = Math.sin((60 * Math.PI) / 180);
/** Wall stubs shorter than this don't get their own edge profile. */
const MIN_EDGE_WALL_MM = 100;
/** Knauf: maximum screw spacing along a ceiling batten. */
export const SCREW_SPACING_MM = 170;
/** Maximum fixing spacing of a UD/UW perimeter track. */
export const PERIMETER_FIXING_SPACING_MM = 625;

/**
 * Maximum batten (CD montážní / CW) axis spacing for boards of a given thickness (Knauf D11,
 * single layer, boards across the battens: 12.5 → 500, 15 → 550, 18/20 → 625, 25 → 800).
 */
export function maxBattenSpacingMm(boardThicknessMm: number): number {
  if (boardThicknessMm < 15) return 500;
  if (boardThicknessMm < 18) return 550;
  if (boardThicknessMm < 25) return 625;
  return 800;
}

/** Knauf D112 upper bound on the main (bearing) CD profile spacing. */
export const MAX_MAIN_PROFILE_SPACING_MM = 1200;

/**
 * Approximate maximum hanger spacing along a main CD profile for a given main-profile
 * spacing (Knauf D112, load class ≤ 0.15 kN/m²): 1200 mm at c = 500, falling ~50 mm per
 * 100 mm of extra spacing, to 850 mm at c = 1200.
 */
export function maxHangerSpacingMm(mainProfileSpacingMm: number): number {
  const c = Math.max(500, Math.min(MAX_MAIN_PROFILE_SPACING_MM, mainProfileSpacingMm));
  return Math.round(1200 - (c - 500) / 2);
}

/**
 * Approximate maximum hanger spacing along the CD profiles of a single-level grid (boards
 * screwed straight to the hung profiles), single board layer, load class ≤ 0.15 kN/m².
 */
export const MAX_SINGLE_GRID_HANGER_SPACING_MM = 900;

/** Approximate maximum free span of a self-supporting CW ceiling (single board layer). */
export function maxCwSpanMm(size: CwProfileSize, doubled: boolean): number {
  const single: Record<CwProfileSize, number> = { 50: 1750, 75: 2400, 100: 2950 };
  const double: Record<CwProfileSize, number> = { 50: 2300, 75: 3100, 100: 3800 };
  return (doubled ? double : single)[size];
}

/** Which profile types a zone's battens/mains and perimeter are cut from. */
export function zoneProfileKeys(zone: CeilingZone): { batten: ProfileKey; main: ProfileKey | null; perimeter: ProfileKey } {
  if (zone.system === 'cw-uw') {
    return { batten: `CW${zone.cwSize}` as ProfileKey, main: null, perimeter: `UW${zone.cwSize}` as ProfileKey };
  }
  return { batten: 'CD60', main: 'CD60', perimeter: 'UD28' };
}

/** Pick sensible defaults for a new zone: battens span the room's shorter side. */
export function defaultGridRotationDeg(points: Point[]): number {
  if (points.length === 0) return 0;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const width = Math.max(...xs) - Math.min(...xs);
  const height = Math.max(...ys) - Math.min(...ys);
  // Battens run along local y; at 0° that's drawing y, so they span the height.
  return height <= width ? 0 : 90;
}

/**
 * Batten spacing that fits a board length: the length split into the fewest equal bays
 * within the Knauf limit, so every board end lands on a batten (Knauf: 2000 → 500,
 * 2600 → 433.3, 1250 → 416.7).
 */
export function fittedBattenSpacingMm(boardLengthMm: number, boardThicknessMm: number): number {
  const max = maxBattenSpacingMm(boardThicknessMm);
  const bays = Math.max(1, Math.ceil(boardLengthMm / max - 1e-9));
  return Math.round((boardLengthMm / bays) * 10) / 10;
}

/** The smallest multiple of `battenSpacingMm` that satisfies Knauf's minimum joint stagger. */
export function defaultJointStaggerMm(battenSpacingMm: number): number {
  const spacing = Math.max(1, battenSpacingMm);
  return Math.ceil(MIN_JOINT_STAGGER_MM / spacing) * spacing;
}

// ---------------------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------------------

export interface Segment {
  a: Point;
  b: Point;
  lengthMm: number;
}

export interface BoardPiece {
  /** Outline in drawing coordinates. */
  points: Point[];
  /** Extent along the board's length / width — the rectangle it has to be cut from. */
  lengthMm: number;
  widthMm: number;
  areaMm2: number;
  /** A whole, uncut board. */
  full: boolean;
  row: number;
}

export type CeilingWarning =
  | { key: 'battenSpacingTooWide'; max: number }
  | { key: 'boardLengthNotMultiple' }
  | { key: 'staggerTooSmall'; min: number }
  | { key: 'staggerNotMultiple' }
  | { key: 'mainSpacingTooWide'; max: number }
  | { key: 'hangerSpacingTooWide'; max: number }
  | { key: 'singleHangerSpacingTooWide'; max: number }
  | { key: 'cwSpanTooLong'; span: number; max: number };

export interface CeilingLayout {
  /** CD battens (montážní profily) or CW profiles — what the boards are screwed to. */
  battens: Segment[];
  /** Main (bearing, nosné) CD profiles. Empty for a single CD grid or a CW/UW ceiling. */
  mains: Segment[];
  /** UD/UW perimeter track, one segment per wall edge. */
  perimeter: Segment[];
  /** Direct hangers (přímé závěsy) — along the main profiles, or along the CD profiles of a single grid. Empty for CW/UW. */
  hangers: Point[];
  /** Batten-to-main cross connectors. Two-level CD grid only. */
  crossConnectors: Point[];
  boards: BoardPiece[];
  screws: number;
  perimeterFixings: number;
  areaMm2: number;
  /** Longest batten/CW run, mm — the free span of a self-supporting ceiling. */
  maxBattenSpanMm: number;
  warnings: CeilingWarning[];
}

const EPS = 0.5;

function rotate(p: Point, cos: number, sin: number): Point {
  return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos };
}

/** cos/sin with exact values at multiples of 90°, so axis-aligned rooms stay exactly axis-aligned. */
function trig(deg: number): { cos: number; sin: number } {
  const rad = (deg * Math.PI) / 180;
  const clean = (v: number) => (Math.abs(v) < 1e-12 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-12 ? Math.sign(v) : v);
  return { cos: clean(Math.cos(rad)), sin: clean(Math.sin(rad)) };
}

export function polygonArea(points: Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    sum += p.x * q.y - q.x * p.y;
  }
  return Math.abs(sum) / 2;
}

/**
 * Where the line `axis = value` crosses inside the polygon, as [from, to] intervals along
 * the other axis. Half-open crossing rule, so a line through a vertex isn't double-counted.
 */
export function scanIntervals(points: Point[], axis: 'x' | 'y', value: number): Array<[number, number]> {
  const other = axis === 'x' ? 'y' : 'x';
  const hits: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    if ((p[axis] <= value) === (q[axis] <= value)) continue;
    const t = (value - p[axis]) / (q[axis] - p[axis]);
    hits.push(p[other] + t * (q[other] - p[other]));
  }
  hits.sort((m, n) => m - n);
  const intervals: Array<[number, number]> = [];
  for (let i = 0; i + 1 < hits.length; i += 2) {
    if (hits[i + 1] - hits[i] > EPS) intervals.push([hits[i], hits[i + 1]]);
  }
  return intervals;
}

/** Sutherland–Hodgman: clip `subject` to an axis-aligned rectangle (always convex). */
export function clipToRect(subject: Point[], minX: number, minY: number, maxX: number, maxY: number): Point[] {
  const edges: Array<{ inside: (p: Point) => boolean; cut: (p: Point, q: Point) => Point }> = [
    { inside: (p) => p.x >= minX, cut: (p, q) => lerpAt(p, q, 'x', minX) },
    { inside: (p) => p.x <= maxX, cut: (p, q) => lerpAt(p, q, 'x', maxX) },
    { inside: (p) => p.y >= minY, cut: (p, q) => lerpAt(p, q, 'y', minY) },
    { inside: (p) => p.y <= maxY, cut: (p, q) => lerpAt(p, q, 'y', maxY) },
  ];
  let output = subject;
  for (const edge of edges) {
    const input = output;
    output = [];
    if (input.length === 0) break;
    for (let i = 0; i < input.length; i++) {
      const current = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      const curIn = edge.inside(current);
      const prevIn = edge.inside(prev);
      if (curIn) {
        if (!prevIn) output.push(edge.cut(prev, current));
        output.push(current);
      } else if (prevIn) {
        output.push(edge.cut(prev, current));
      }
    }
  }
  return output;
}

function lerpAt(p: Point, q: Point, axis: 'x' | 'y', value: number): Point {
  const t = (value - p[axis]) / (q[axis] - p[axis]);
  return { x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) };
}

function positiveMod(value: number, modulus: number): number {
  return ((value % modulus) + modulus) % modulus;
}

/** Evenly centred stations along a run: `count = ceil(length / spacing)`, equal margins at both ends. */
function centredStations(length: number, spacing: number): number[] {
  const count = Math.max(1, Math.ceil(length / spacing - 1e-9));
  const margin = (length - (count - 1) * spacing) / 2;
  if (margin < 0) return [length / 2];
  return Array.from({ length: count }, (_, i) => margin + i * spacing);
}

interface LocalSegment {
  a: Point;
  b: Point;
}

/**
 * Where the line `origin + t·dir` (dir a unit vector) runs inside the polygon, as [t0, t1]
 * intervals — the general-direction counterpart of `scanIntervals`.
 */
export function lineIntervals(points: Point[], origin: Point, dir: Point): Array<[number, number]> {
  const side = (p: Point) => dir.x * (p.y - origin.y) - dir.y * (p.x - origin.x);
  const hits: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    const sp = side(p);
    const sq = side(q);
    if ((sp <= 0) === (sq <= 0)) continue;
    const k = sp / (sp - sq);
    const hit = { x: p.x + k * (q.x - p.x), y: p.y + k * (q.y - p.y) };
    hits.push((hit.x - origin.x) * dir.x + (hit.y - origin.y) * dir.y);
  }
  hits.sort((m, n) => m - n);
  const intervals: Array<[number, number]> = [];
  for (let i = 0; i + 1 < hits.length; i += 2) {
    if (hits[i + 1] - hits[i] > EPS) intervals.push([hits[i], hits[i + 1]]);
  }
  return intervals;
}

/** Length of the part of segment `s` inside an axis-aligned rectangle (Liang–Barsky). */
function segmentLengthInRect(s: LocalSegment, minX: number, minY: number, maxX: number, maxY: number): number {
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  let t0 = 0;
  let t1 = 1;
  const checks: Array<[number, number]> = [
    [-dx, s.a.x - minX],
    [dx, maxX - s.a.x],
    [-dy, s.a.y - minY],
    [dy, maxY - s.a.y],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return 0;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return 0;
  }
  return (t1 - t0) * Math.hypot(dx, dy);
}

export function computeCeilingLayout(zone: CeilingZone): CeilingLayout {
  const empty: CeilingLayout = {
    battens: [],
    mains: [],
    perimeter: [],
    hangers: [],
    crossConnectors: [],
    boards: [],
    screws: 0,
    perimeterFixings: 0,
    areaMm2: 0,
    maxBattenSpanMm: 0,
    warnings: [],
  };
  const worldPoints = zone.polygon.points;
  if (worldPoints.length < 3) return empty;

  const { cos, sin } = trig(zone.gridRotationDeg);
  const toLocal = (p: Point) => rotate(p, cos, -sin);
  const toWorld = (p: Point) => rotate(p, cos, sin);
  const local = worldPoints.map(toLocal);
  const xs = local.map((p) => p.x);
  const ys = local.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  const b = Math.max(50, zone.battenSpacingMm);
  const c = Math.max(100, zone.mainProfileSpacingMm);
  const a = Math.max(100, zone.hangerSpacingMm);
  const boardL = Math.max(100, zone.boardLengthMm);
  const boardW = Math.max(100, zone.boardWidthMm);
  const isCd = zone.system === 'cd-ud';
  const isSingleCd = zone.system === 'cd-single';

  const segment = (p: Point, q: Point): Segment => ({
    a: toWorld(p),
    b: toWorld(q),
    lengthMm: Math.hypot(q.x - p.x, q.y - p.y),
  });

  // Perimeter track: one run per wall edge.
  const perimeter: Segment[] = worldPoints.map((p, i) => {
    const q = worldPoints[(i + 1) % worldPoints.length];
    return { a: p, b: q, lengthMm: Math.hypot(q.x - p.x, q.y - p.y) };
  });

  // Battens along local y, every `b` from the wall the board rows start at — so board end
  // joints (multiples of `b` from that wall) always land on one.
  const battenXs: number[] = [];
  for (let x = minX + b; x < maxX - EPS; x += b) battenXs.push(x);

  // Edge profiles: a profile along every wall the battens don't cross squarely, laid right
  // against it, so the board edges along that wall are screwed to a CD/CW — the UD/UW track
  // only holds the profile ends, it isn't a fixing surface for the boards. A hand-drawn wall
  // is never exactly parallel, so each edge profile follows its own wall rather than the grid.
  const edgeProfiles: LocalSegment[] = [];
  for (let i = 0; i < local.length; i++) {
    const p = local[i];
    const q = local[(i + 1) % local.length];
    const length = Math.hypot(q.x - p.x, q.y - p.y);
    if (length < MIN_EDGE_WALL_MM) continue;
    const dir = { x: (q.x - p.x) / length, y: (q.y - p.y) / length };
    // |dir.x| is the sine of the wall's angle to the battens: near 1 the battens cross it
    // squarely every `b` and already carry the board edge.
    if (Math.abs(dir.x) >= EDGE_PROFILE_MAX_SINE) continue;
    const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    for (const sign of [1, -1]) {
      const origin = {
        x: mid.x - sign * dir.y * EDGE_PROFILE_OFFSET_MM,
        y: mid.y + sign * dir.x * EDGE_PROFILE_OFFSET_MM,
      };
      const interval = lineIntervals(local, origin, dir).find(([t0, t1]) => t0 < 0 && t1 > 0);
      if (!interval) continue;
      edgeProfiles.push({
        a: { x: origin.x + dir.x * interval[0], y: origin.y + dir.y * interval[0] },
        b: { x: origin.x + dir.x * interval[1], y: origin.y + dir.y * interval[1] },
      });
      break;
    }
  }

  // Regular battens, minus any run lying practically on top of a (near-)parallel edge
  // profile — that's the same profile.
  const regular: LocalSegment[] = [];
  for (const x of battenXs) {
    for (const [y0, y1] of scanIntervals(local, 'x', x)) {
      const duplicate = edgeProfiles.some((edge) => {
        const ey0 = Math.min(edge.a.y, edge.b.y);
        const ey1 = Math.max(edge.a.y, edge.b.y);
        const overlap = Math.min(y1, ey1) - Math.max(y0, ey0);
        if (overlap <= 0.5 * Math.min(y1 - y0, ey1 - ey0)) return false;
        const midY = (Math.max(y0, ey0) + Math.min(y1, ey1)) / 2;
        const t = (midY - edge.a.y) / (edge.b.y - edge.a.y || 1);
        return Math.abs(edge.a.x + t * (edge.b.x - edge.a.x) - x) < MIN_PROFILE_GAP_MM;
      });
      if (!duplicate) regular.push({ a: { x, y: y0 }, b: { x, y: y1 } });
    }
  }
  const localBattens = [...edgeProfiles, ...regular].sort(
    (m, n) => Math.min(m.a.x, m.b.x) - Math.min(n.a.x, n.b.x),
  );
  const battens: Segment[] = localBattens.map((s) => segment(s.a, s.b));

  // Main profiles across the battens (local x), centred in the room; hangers centred along each.
  const mains: Segment[] = [];
  const hangers: Point[] = [];
  const crossConnectors: Point[] = [];
  if (isSingleCd) {
    // Single grid: the boards' own CD profiles are hung directly — hangers centred along each.
    for (const batten of localBattens) {
      const length = Math.hypot(batten.b.x - batten.a.x, batten.b.y - batten.a.y);
      for (const along of centredStations(length, a)) {
        const t = along / length;
        hangers.push(
          toWorld({ x: batten.a.x + t * (batten.b.x - batten.a.x), y: batten.a.y + t * (batten.b.y - batten.a.y) }),
        );
      }
    }
  } else if (isCd) {
    for (const offset of centredStations(maxY - minY, c)) {
      const y = minY + offset;
      for (const [x0, x1] of scanIntervals(local, 'y', y)) {
        mains.push(segment({ x: x0, y }, { x: x1, y }));
        for (const along of centredStations(x1 - x0, a)) hangers.push(toWorld({ x: x0 + along, y }));
        for (const batten of localBattens) {
          const by0 = Math.min(batten.a.y, batten.b.y);
          const by1 = Math.max(batten.a.y, batten.b.y);
          if (y <= by0 || y >= by1) continue;
          const x = batten.a.x + ((y - batten.a.y) / (batten.b.y - batten.a.y)) * (batten.b.x - batten.a.x);
          if (x > x0 && x < x1) crossConnectors.push(toWorld({ x, y }));
        }
      }
    }
  }

  // Boards (Knauf: ceilings are always boarded across the battens): rows of `boardW`
  // stacked along local y, each board `boardL` long across the battens (local x), so board
  // ends land on battens; every row's end joints shifted a further `jointStaggerMm`.
  const boards: BoardPiece[] = [];
  const stagger = positiveMod(zone.jointStaggerMm, boardL);
  let screws = 0;
  for (let row = 0; minY + row * boardW < maxY - EPS; row++) {
    const y0 = minY + row * boardW;
    const y1 = y0 + boardW;
    const shift = positiveMod(row * stagger, boardL);
    for (let x0 = minX - shift; x0 < maxX - EPS; x0 += boardL) {
      const x1 = x0 + boardL;
      if (x1 <= minX + EPS) continue;
      const clipped = clipToRect(local, x0, y0, x1, y1);
      if (clipped.length < 3) continue;
      const areaMm2 = polygonArea(clipped);
      if (areaMm2 < 1) continue;
      const pxs = clipped.map((p) => p.x);
      const pys = clipped.map((p) => p.y);
      const [px0, px1, py0, py1] = [Math.min(...pxs), Math.max(...pxs), Math.min(...pys), Math.max(...pys)];
      const lengthMm = px1 - px0;
      const widthMm = py1 - py0;
      const full = Math.abs(lengthMm - boardL) < EPS && Math.abs(widthMm - boardW) < EPS && Math.abs(areaMm2 - boardL * boardW) < 1;
      boards.push({ points: clipped.map(toWorld), lengthMm, widthMm, areaMm2, full, row });

      // Screws: a line every ≤170 mm along each batten the piece covers (shared battens
      // at end joints get two lines — one per board edge, as they're actually fixed).
      for (const batten of localBattens) {
        const overlap = segmentLengthInRect(batten, px0 - EPS, py0 - EPS, px1 + EPS, py1 + EPS);
        if (overlap > EPS) screws += Math.floor(overlap / SCREW_SPACING_MM) + 1;
      }
    }
  }

  const perimeterFixings = perimeter.reduce(
    (sum, edge) => sum + Math.ceil(edge.lengthMm / PERIMETER_FIXING_SPACING_MM - 1e-9) + 1,
    0,
  );
  const maxBattenSpanMm = battens.reduce((max, s) => Math.max(max, s.lengthMm), 0);

  const warnings: CeilingWarning[] = [];
  const maxB = maxBattenSpacingMm(zone.boardThicknessMm);
  if (zone.battenSpacingMm > maxB) warnings.push({ key: 'battenSpacingTooWide', max: maxB });
  const notMultiple = (value: number) => positiveMod(value, b) > EPS && b - positiveMod(value, b) > EPS;
  if (notMultiple(boardL)) warnings.push({ key: 'boardLengthNotMultiple' });
  const effectiveStagger = Math.min(stagger, boardL - stagger);
  if (effectiveStagger < MIN_JOINT_STAGGER_MM) warnings.push({ key: 'staggerTooSmall', min: MIN_JOINT_STAGGER_MM });
  if (notMultiple(stagger)) warnings.push({ key: 'staggerNotMultiple' });
  if (isCd) {
    if (zone.mainProfileSpacingMm > MAX_MAIN_PROFILE_SPACING_MM) {
      warnings.push({ key: 'mainSpacingTooWide', max: MAX_MAIN_PROFILE_SPACING_MM });
    }
    const maxA = maxHangerSpacingMm(zone.mainProfileSpacingMm);
    if (zone.hangerSpacingMm > maxA) warnings.push({ key: 'hangerSpacingTooWide', max: maxA });
  } else if (isSingleCd) {
    if (zone.hangerSpacingMm > MAX_SINGLE_GRID_HANGER_SPACING_MM) {
      warnings.push({ key: 'singleHangerSpacingTooWide', max: MAX_SINGLE_GRID_HANGER_SPACING_MM });
    }
  } else {
    const maxSpan = maxCwSpanMm(zone.cwSize, zone.cwDoubled);
    if (maxBattenSpanMm > maxSpan) {
      warnings.push({ key: 'cwSpanTooLong', span: Math.round(maxBattenSpanMm), max: maxSpan });
    }
  }

  return {
    battens,
    mains,
    perimeter,
    hangers,
    crossConnectors,
    boards,
    screws,
    perimeterFixings,
    areaMm2: polygonArea(worldPoints),
    maxBattenSpanMm,
    warnings,
  };
}

// ---------------------------------------------------------------------------------------
// Profile stock planning
// ---------------------------------------------------------------------------------------

/** Every profile run the given zones need, grouped by profile type, mm. */
export function collectProfileRuns(
  zones: Array<{ zone: CeilingZone; layout: CeilingLayout }>,
): Partial<Record<ProfileKey, number[]>> {
  const runs: Partial<Record<ProfileKey, number[]>> = {};
  const add = (key: ProfileKey, lengths: number[]) => {
    if (lengths.length === 0) return;
    (runs[key] ??= []).push(...lengths);
  };
  for (const { zone, layout } of zones) {
    const keys = zoneProfileKeys(zone);
    const battenRuns = layout.battens.map((s) => s.lengthMm);
    add(keys.batten, zone.system === 'cw-uw' && zone.cwDoubled ? [...battenRuns, ...battenRuns] : battenRuns);
    if (keys.main) add(keys.main, layout.mains.map((s) => s.lengthMm));
    add(keys.perimeter, layout.perimeter.map((s) => s.lengthMm));
  }
  return runs;
}

export interface StockPlan {
  mode: 'auto' | 'manual';
  /** Bars to buy, keyed by stock length (mm). */
  quantities: Record<number, number>;
  /** Total length of all runs, mm. */
  requiredMm: number;
  /** Total length of the bars bought, mm. */
  purchasedMm: number;
  /** Offcut left over once every cut that fits is made, mm. */
  wasteMm: number;
  /** Runs longer than the longest bar, joined from several pieces — each join is one splice. */
  spliceCount: number;
  /** Cuts that don't fit into the bars bought (manual mode only), mm. */
  shortageCuts: number[];
}

/** Split runs longer than `maxBarMm` into bar-length pieces plus a remainder. */
export function splitRuns(runs: number[], maxBarMm: number): { cuts: number[]; spliceCount: number } {
  const cuts: number[] = [];
  let spliceCount = 0;
  for (const run of runs) {
    let remaining = run;
    while (remaining > maxBarMm + EPS) {
      cuts.push(maxBarMm);
      remaining -= maxBarMm;
      spliceCount++;
    }
    if (remaining > EPS) cuts.push(remaining);
  }
  return { cuts, spliceCount };
}

/**
 * Best-fit-decreasing: cut each piece (longest first) from the open bar with the least
 * room that still fits it. Returns each bar's used length and the cuts that didn't fit.
 */
function packIntoBars(cuts: number[], bars: number[]): { used: number[]; unplaced: number[] } {
  const remaining = [...bars];
  const used = bars.map(() => 0);
  const unplaced: number[] = [];
  for (const cut of [...cuts].sort((m, n) => n - m)) {
    let best = -1;
    for (let i = 0; i < remaining.length; i++) {
      if (remaining[i] + EPS >= cut && (best === -1 || remaining[i] < remaining[best])) best = i;
    }
    if (best === -1) {
      unplaced.push(cut);
      continue;
    }
    remaining[best] -= cut;
    used[best] += cut;
  }
  return { used, unplaced };
}

/**
 * Cheapest mix of the enabled stock lengths: for each candidate "base" length, pack every
 * cut first-fit-decreasing into bars of that length, then swap each bar for the shortest
 * enabled length its cuts still fit in. Keeps whichever base buys the least metal.
 */
function autoQuantities(cuts: number[], enabledLengths: number[]): Record<number, number> {
  const lengths = [...enabledLengths].sort((m, n) => m - n);
  let best: { total: number; quantities: Record<number, number> } | null = null;
  const sortedCuts = [...cuts].sort((m, n) => n - m);
  for (const base of lengths) {
    if (sortedCuts.length > 0 && sortedCuts[0] > base + EPS) continue;
    const bins: number[] = [];
    for (const cut of sortedCuts) {
      const index = bins.findIndex((used) => used + cut <= base + EPS);
      if (index === -1) bins.push(cut);
      else bins[index] += cut;
    }
    const quantities: Record<number, number> = {};
    let total = 0;
    for (const used of bins) {
      const length = lengths.find((l) => l + EPS >= used) ?? base;
      quantities[length] = (quantities[length] ?? 0) + 1;
      total += length;
    }
    if (!best || total < best.total) best = { total, quantities };
  }
  return best?.quantities ?? {};
}

export function planProfileStock(runs: number[], choice: ProfileStockChoice, catalogLengths: number[]): StockPlan {
  const requiredMm = runs.reduce((sum, r) => sum + r, 0);
  const enabled = choice.enabledLengthsMm.filter((l) => l > 0);
  const enabledOrCatalog = enabled.length > 0 ? enabled : catalogLengths;

  if (choice.manualQuantities) {
    const quantities: Record<number, number> = {};
    for (const [length, qty] of Object.entries(choice.manualQuantities)) {
      const l = Number(length);
      const q = Math.max(0, Math.floor(qty));
      if (l > 0 && q > 0) quantities[l] = q;
    }
    const boughtLengths = Object.keys(quantities).map(Number);
    const maxBar = boughtLengths.length > 0 ? Math.max(...boughtLengths) : Math.max(...enabledOrCatalog);
    const { cuts, spliceCount } = splitRuns(runs, maxBar);
    const bars = boughtLengths.flatMap((l) => Array.from({ length: quantities[l] }, () => l));
    const { used, unplaced } = packIntoBars(cuts, bars);
    const purchasedMm = bars.reduce((sum, l) => sum + l, 0);
    const usedMm = used.reduce((sum, u) => sum + u, 0);
    return {
      mode: 'manual',
      quantities,
      requiredMm,
      purchasedMm,
      wasteMm: purchasedMm - usedMm,
      spliceCount,
      shortageCuts: unplaced,
    };
  }

  const maxBar = Math.max(...enabledOrCatalog);
  const { cuts, spliceCount } = splitRuns(runs, maxBar);
  const quantities = autoQuantities(cuts, enabledOrCatalog);
  const purchasedMm = Object.entries(quantities).reduce((sum, [l, q]) => sum + Number(l) * q, 0);
  return {
    mode: 'auto',
    quantities,
    requiredMm,
    purchasedMm,
    wasteMm: purchasedMm - cuts.reduce((sum, c) => sum + c, 0),
    spliceCount,
    shortageCuts: [],
  };
}

export function defaultStockChoice(key: ProfileKey): ProfileStockChoice {
  return { enabledLengthsMm: [...PROFILE_CATALOG[key].stockLengthsMm], manualQuantities: null };
}

// ---------------------------------------------------------------------------------------
// Board summary
// ---------------------------------------------------------------------------------------

/**
 * How many whole boards (length × width) the given pieces can be cut from, reusing offcuts:
 * full pieces take a board each; cut pieces are shelf-packed (first-fit decreasing height)
 * — strips across the board's width, pieces laid end to end along its length.
 */
export function countBoardsNeeded(pieces: Array<{ lengthMm: number; widthMm: number; full: boolean }>, boardL: number, boardW: number): number {
  let boards = pieces.filter((p) => p.full).length;
  const cut = pieces
    .filter((p) => !p.full)
    .map((p) => ({ l: Math.min(p.lengthMm, boardL), w: Math.min(p.widthMm, boardW) }))
    .sort((m, n) => n.w - m.w || n.l - m.l);

  type Shelf = { height: number; usedL: number };
  type Board = { usedW: number; shelves: Shelf[] };
  const open: Board[] = [];
  for (const piece of cut) {
    let placed = false;
    for (const board of open) {
      const shelf = board.shelves.find((s) => s.height + EPS >= piece.w && s.usedL + piece.l <= boardL + EPS);
      if (shelf) {
        shelf.usedL += piece.l;
        placed = true;
        break;
      }
      if (board.usedW + piece.w <= boardW + EPS) {
        board.shelves.push({ height: piece.w, usedL: piece.l });
        board.usedW += piece.w;
        placed = true;
        break;
      }
    }
    if (!placed) open.push({ usedW: piece.w, shelves: [{ height: piece.w, usedL: piece.l }] });
  }
  boards += open.length;
  return boards;
}

export interface BoardSummaryEntry {
  key: string;
  boardType: BoardType;
  lengthMm: number;
  widthMm: number;
  thicknessMm: number;
  fullPieces: number;
  cutPieces: number;
  areaMm2: number;
  boardsNeeded: number;
}

/**
 * Boards grouped by type and size across every zone — offcuts may be reused between rooms
 * of the same board, but an impregnated board never stands in for a standard one or back.
 */
export function summarizeBoards(zones: Array<{ zone: CeilingZone; layout: CeilingLayout }>): BoardSummaryEntry[] {
  const groups = new Map<string, { zone: CeilingZone; pieces: BoardPiece[] }>();
  for (const { zone, layout } of zones) {
    const key = `${zone.boardType}-${zone.boardLengthMm}x${zone.boardWidthMm}x${zone.boardThicknessMm}`;
    const group = groups.get(key) ?? { zone, pieces: [] };
    group.pieces.push(...layout.boards);
    groups.set(key, group);
  }
  return [...groups.entries()].map(([key, { zone, pieces }]) => ({
    key,
    boardType: zone.boardType,
    lengthMm: zone.boardLengthMm,
    widthMm: zone.boardWidthMm,
    thicknessMm: zone.boardThicknessMm,
    fullPieces: pieces.filter((p) => p.full).length,
    cutPieces: pieces.filter((p) => !p.full).length,
    areaMm2: pieces.reduce((sum, p) => sum + p.areaMm2, 0),
    boardsNeeded: countBoardsNeeded(pieces, zone.boardLengthMm, zone.boardWidthMm),
  }));
}
