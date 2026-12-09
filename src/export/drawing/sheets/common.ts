import { INSULATION_HATCH, insulationStrips } from '../../../geometry/wallInsulation';
import type { InsulationStrip } from '../../../geometry/wallInsulation';
import type { Point, Polygon } from '../../../types';
import { isPointInPolygon } from '../../../geometry/ventZones';
import { levelMarker } from '../annotations';
import type { DrawContext } from '../context';
import type { TextKind } from '../primitives';
import { polygon as drawPolygon, rect, text } from '../primitives';
import type { TextSize } from '../theme';
import { boundsOf, cutWallRegions, isInsideCutWall } from '../walls';
import { hatchRegion, materialBackground } from '../hatches';
import type { Material } from '../hatches';
import { hatchSwatch } from '../legend';
import type { LegendItem } from '../legend';
import type { CalloutRequest } from '../layout';
import { el } from '../svg';
import type { Box, DrawingSource } from '../types';

function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function distanceToEdges(point: Point, points: Point[]): number {
  let best = Infinity;
  for (let i = 0; i < points.length; i++) best = Math.min(best, distanceToSegment(point, points[i], points[(i + 1) % points.length]));
  return best;
}

/**
 * Points inside a polygon, roomiest first: the best ("pole of inaccessibility", found by a
 * grid search refined twice) and then the rest of the grid by distance from the edges.
 * A room label tries them in order until one is clear of everything else.
 */
export function labelCandidates(polygon: Polygon, limit = 700): Point[] {
  const bounds = boundsOf(polygon.points);
  if (!bounds || polygon.points.length < 3) return [];
  const scored: Array<{ point: Point; distance: number }> = [];
  let best: { point: Point; distance: number } | null = null;
  let window = bounds;
  for (let pass = 0; pass < 3; pass++) {
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps; j++) {
        const point = { x: window.x + (window.w * i) / steps, y: window.y + (window.h * j) / steps };
        if (!isPointInPolygon(point, polygon)) continue;
        const entry = { point, distance: distanceToEdges(point, polygon.points) };
        if (pass === 0) scored.push(entry);
        if (!best || entry.distance > best.distance) best = entry;
      }
    }
    if (!best) return [];
    const span = { w: window.w / 6, h: window.h / 6 };
    window = { x: best.point.x - span.w, y: best.point.y - span.h, w: span.w * 2, h: span.h * 2 };
  }
  const rest = scored.sort((x, y) => y.distance - x.distance).map((entry) => entry.point);
  return [...(best ? [best.point] : []), ...rest].slice(0, limit);
}

export interface Segment {
  a: Point;
  b: Point;
}

function segmentHitsBox(segment: Segment, box: Box): boolean {
  const { a, b } = segment;
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const checks: Array<[number, number]> = [
    [-dx, a.x - box.x],
    [dx, box.x + box.w - a.x],
    [-dy, a.y - box.y],
    [dy, box.y + box.h - a.y],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return false;
    }
  }
  return true;
}

function boxInsidePolygon(box: Box, polygon: Polygon): boolean {
  const corners = [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x + box.w, y: box.y + box.h },
    { x: box.x, y: box.y + box.h },
  ];
  return corners.every((corner) => isPointInPolygon(corner, polygon));
}

export interface TagLine {
  text: string;
  kind: TextKind;
  bold?: boolean;
}

const TAG_PAD_MM = 0.8;

/**
 * A room tag: a few centred lines and a level marker on a paper-white patch, at the
 * roomiest point of the room. Shrinks, then drops lines, until it fits inside the room.
 */
export function roomTag(
  ctx: DrawContext,
  polygon: Polygon,
  lines: TagLine[],
  levelMm: number | null,
  group: string,
  /** Shown alone, small, when not even the first line fits — e.g. just the circuit number. */
  fallback?: TagLine,
  /** Lines the tag must stay clear of — callout leaders. */
  avoid: Segment[] = [],
): string {
  const candidates = labelCandidates(polygon);
  if (candidates.length === 0) return '';
  const sizeSets: TextSize[][] = [
    ['label', 'small'],
    ['small', 'tiny'],
    ['tiny', 'tiny'],
  ];
  for (let keep = lines.length; keep >= 1; keep--) {
    for (const sizes of sizeSets) {
      const shown = lines.slice(0, keep);
      const lineSizes = shown.map((_, index) => (index === 0 ? sizes[0] : sizes[1]));
      const lineHeights = lineSizes.map((size) => ctx.fontSize(size) * 1.3);
      const level = levelMm !== null && keep === lines.length ? levelMarker(ctx.scratch(), { x: 0, y: 0 }, levelMm) : null;
      const pad = ctx.p(TAG_PAD_MM);
      const width =
        Math.max(...shown.map((tagLine, index) => ctx.textWidth(tagLine.text, lineSizes[index], tagLine.kind === 'label')), level?.width ?? 0) + 2 * pad;
      const height = lineHeights.reduce((sum, h) => sum + h, 0) + (level ? level.height + ctx.p(0.6) : 0) + 2 * pad;
      const clearance = ctx.p(0.5);
      const centre = candidates.find((point) => {
        const candidate = { x: point.x - width / 2, y: point.y - height / 2, w: width, h: height };
        const padded = { x: candidate.x - clearance, y: candidate.y - clearance, w: candidate.w + 2 * clearance, h: candidate.h + 2 * clearance };
        return (
          boxInsidePolygon(candidate, polygon) &&
          !avoid.some((segment) => segmentHitsBox(segment, padded)) &&
          // Clear of symbols and notes already placed (another group's text).
          !ctx.texts.some((placed) => placed.group !== group && boxesOverlap(placed.box, padded))
        );
      });
      if (!centre) continue;
      const box = { x: centre.x - width / 2, y: centre.y - height / 2, w: width, h: height };

      const parts = [rect(box, { fill: 'paper' })];
      let cursor = box.y + pad;
      shown.forEach((tagLine, index) => {
        cursor += lineHeights[index];
        parts.push(
          text(ctx, tagLine.text, { x: centre.x, y: cursor - ctx.fontSize(lineSizes[index]) * 0.3 }, { size: lineSizes[index], kind: tagLine.kind, bold: tagLine.bold, anchor: 'middle', group }),
        );
      });
      if (level) {
        const tip = { x: centre.x - level.width / 2 + ctx.p(1.1), y: box.y + box.h - pad };
        parts.push(levelMarker(ctx, tip, levelMm ?? 0, group).svg);
      }
      ctx.registerText(box, lines[0]?.text ?? '', group);
      return parts.join('');
    }
  }
  if (fallback && lines[0] !== fallback) return roomTag(ctx, polygon, [fallback], null, group, undefined, avoid);
  ctx.issues.push(`Room tag "${lines[0]?.text ?? ''}" doesn't fit inside its room`);
  return '';
}

/**
 * Chain stations along one axis from the cut-wall outline: the outer wall's own faces
 * and openings (tier 1), every wall face (tier 2), and the overall size (tier 3). A tier
 * identical to the one inside it is dropped.
 */
export function chainTiersFromOutline(points: Point[], axis: 'x' | 'y', outerBandMm: number, side: 'min' | 'max'): number[][] {
  if (points.length === 0) return [];
  const across = axis === 'x' ? 'y' : 'x';
  const values = points.map((point) => point[across]);
  const edge = side === 'min' ? Math.min(...values) : Math.max(...values);
  const near = points.filter((point) => Math.abs(point[across] - edge) <= outerBandMm + 1).map((point) => point[axis]);
  const all = points.map((point) => point[axis]);
  const overall = [Math.min(...all), Math.max(...all)];
  const tiers: number[][] = [];
  const key = (stations: number[]) => [...new Set(stations.map((value) => Math.round(value)))].sort((a, b) => a - b).join(',');
  for (const tier of [near, all, overall]) {
    if (tiers.length === 0 || key(tiers[tiers.length - 1]) !== key(tier)) tiers.push(tier);
  }
  return tiers;
}

/** Every n-th point of a path, so callout candidates spread along it rather than cluster. */
export function samplePath(points: Point[], count: number): Point[] {
  if (points.length === 0) return [];
  const step = Math.max(1, Math.floor(points.length / count));
  return points.filter((_, index) => index % step === 0);
}

/** Points along a polyline every `stepMm`, vertices included. */
export function pointsAlong(points: Point[], stepMm: number): Point[] {
  const result: Point[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.floor(length / stepMm));
    for (let k = 0; k < steps; k++) result.push({ x: a.x + ((b.x - a.x) * k) / steps, y: a.y + ((b.y - a.y) * k) / steps });
  }
  if (points.length > 0) result.push(points[points.length - 1]);
  return result;
}

/** Callouts read best when the dot is near the right-hand callout column. */
export const byRightmost = (points: Point[]) => [...points].sort((a, b) => b.x - a.x);

function boxesOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export interface NoteOptions {
  size: TextSize;
  kind: TextKind;
  bold?: boolean;
  group: string;
  /** Places to try, as offsets of the note's centre from the anchor in paper mm, best first. */
  offsetsMm: Point[];
  /** Lines the note must stay clear of: callout leaders and the like. */
  avoid?: Segment[];
  /** Further places the note must not cover, e.g. cut walls or symbols. */
  blocked?: (box: Box) => boolean;
}

/**
 * A short note beside a symbol (an airflow, a circuit name): one or two lines on a paper
 * patch, at the first offered spot clear of every text already placed, the leaders and
 * anything `blocked` reports. Returns '' and records an issue when no spot is clear.
 */
export function placeNote(ctx: DrawContext, anchor: Point, lines: string[], options: NoteOptions): string {
  const pad = ctx.p(0.4);
  const lineHeight = ctx.fontSize(options.size) * 1.2;
  const width = Math.max(...lines.map((line) => ctx.textWidth(line, options.size, options.kind === 'label'))) + 2 * pad;
  const height = lines.length * lineHeight + 2 * pad;
  for (const offset of options.offsetsMm) {
    const centre = { x: anchor.x + ctx.p(offset.x), y: anchor.y + ctx.p(offset.y) };
    const box = { x: centre.x - width / 2, y: centre.y - height / 2, w: width, h: height };
    if (ctx.texts.some((placed) => boxesOverlap(placed.box, box))) continue;
    if (options.avoid?.some((segment) => segmentHitsBox(segment, box))) continue;
    if (options.blocked?.(box)) continue;
    const parts = [rect(box, { fill: 'paper' })];
    lines.forEach((line, index) => {
      const baseline = box.y + pad + (index + 1) * lineHeight - ctx.fontSize(options.size) * 0.28;
      parts.push(text(ctx, line, { x: centre.x, y: baseline }, { size: options.size, kind: options.kind, bold: options.bold, anchor: 'middle' }));
    });
    ctx.registerText(box, lines.join(' '), options.group);
    return parts.join('');
  }
  ctx.issues.push(`Note "${lines.join(' ')}" has no clear spot`);
  return '';
}

/** The eight spots around a symbol of radius `rMm`, starting on the preferred side. */
export function offsetsAround(rMm: number, preferred: 'top' | 'bottom' | 'left' | 'right' = 'right', noteWidthMm = 10, noteHeightMm = 4): Point[] {
  const dx = rMm + noteWidthMm / 2 + 0.8;
  const dy = rMm + noteHeightMm / 2 + 0.8;
  const sides: Record<string, Point> = {
    right: { x: dx, y: 0 },
    left: { x: -dx, y: 0 },
    top: { x: 0, y: -dy },
    bottom: { x: 0, y: dy },
  };
  const order = [preferred, ...(['right', 'bottom', 'left', 'top'] as const).filter((side) => side !== preferred)];
  return [
    ...order.map((side) => sides[side]),
    { x: dx, y: -dy },
    { x: dx, y: dy },
    { x: -dx, y: dy },
    { x: -dx, y: -dy },
  ];
}

/** The walls every plan sheet shares: the cut regions, dimension chains and a callout test. */
export function planWalls(source: DrawingSource, fallbackOutline: Point[]) {
  const regions = cutWallRegions(source.walls, source.openings);
  const outlinePoints = regions.length > 0 ? regions.flat(2) : fallbackOutline;
  const maxWallMm = Math.max(0, ...source.walls.map((wall) => wall.thicknessMm));
  const chains = {
    top: chainTiersFromOutline(outlinePoints, 'x', maxWallMm, 'min'),
    left: chainTiersFromOutline(outlinePoints, 'y', maxWallMm, 'min'),
  };
  const inWall = (point: Point) => isInsideCutWall(point, regions);
  /** Points on solid wall (not in an opening), for the wall's callout dot. */
  const wallCandidates = byRightmost(
    source.walls.flatMap((wall) => [0.3, 0.5, 0.7].map((f) => ({ x: wall.a.x + (wall.b.x - wall.a.x) * f, y: wall.a.y + (wall.b.y - wall.a.y) * f }))),
  ).filter(inWall);
  return { regions, chains, inWall, wallCandidates };
}

/**
 * Collects legend rows and their callouts together, numbering them in order, so a
 * callout circle always shows its legend row's position.
 */
export class LegendBuilder {
  readonly items: LegendItem[] = [];
  readonly callouts: CalloutRequest[] = [];

  add(item: Omit<LegendItem, 'position'>, candidates: Point[][] | null = null): void {
    const position = String(this.items.length + 1);
    this.items.push({ ...item, position });
    for (const list of candidates ?? []) if (list.length > 0) this.callouts.push({ label: position, candidates: list });
  }

  addWalls(description: string, walls: ReturnType<typeof planWalls>): void {
    if (walls.regions.length > 0) this.add({ description, swatch: hatchSwatch('masonry') }, [walls.wallCandidates]);
  }

  /** One row per insulation material and thickness in use, with a callout on one of its strips. */
  addInsulation(ctx: DrawContext, insulation: PlanInsulation): void {
    const groups = new Map<string, InsulationStrip[]>();
    for (const strip of insulation.strips) {
      const key = `${strip.material}|${strip.thicknessMm}`;
      groups.set(key, [...(groups.get(key) ?? []), strip]);
    }
    const xs = insulation.corners.map((corner) => corner.x);
    const midX = (Math.min(...xs) + Math.max(...xs)) / 2;
    for (const group of groups.values()) {
      const { material, thicknessMm } = group[0];
      // Points along each strip's centreline, so a leader can find a clear run to at least one.
      const along = group.flatMap((strip) => {
        const [p0, p1, p2, p3] = strip.polygon;
        const from = { x: (p0.x + p3.x) / 2, y: (p0.y + p3.y) / 2 };
        const to = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
        return INSULATION_CALLOUT_FRACTIONS.map((f) => ({ x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f }));
      });
      // The callout column is on the right, so a strip on the far left would get a leader across the whole plan: it keeps its legend row and goes without.
      const centres = byRightmost(along.filter((point) => point.x >= midX));
      this.add(
        {
          description: `${ctx.t(`insulationMaterial.${material}`)} ${ctx.fmt(thicknessMm, 0)} mm`,
          swatch: hatchSwatch(INSULATION_HATCH[material], 'outline'),
        },
        [centres.slice(0, 60)],
      );
    }
  }
}

/** True when a box's corners or centre fall on cut wall — notes shouldn't cover walls. */
export function boxOnWall(box: Box, inWall: (point: Point) => boolean): boolean {
  return [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x, y: box.y + box.h },
    { x: box.x + box.w, y: box.y + box.h },
    { x: box.x + box.w / 2, y: box.y + box.h / 2 },
  ].some(inWall);
}

/**
 * A comma list broken into at most `maxLines` lines that each fit `widthMm` (paper mm) at
 * `size`; the last line keeps whatever is left, for the table to shorten and report.
 */
export function wrapList(ctx: DrawContext, items: string[], widthMm: number, size: TextSize, maxLines = 2): string[] {
  const fits = (line: string) => ctx.textWidth(line, size, false) / ctx.scale <= widthMm;
  const lines: string[] = [];
  let current = '';
  items.forEach((item, index) => {
    const candidate = current ? `${current}, ${item}` : item;
    if (!current || fits(candidate) || lines.length === maxLines - 1) {
      current = candidate;
    } else {
      lines.push(`${current},`);
      current = item;
    }
    if (index === items.length - 1) lines.push(current);
  });
  return lines;
}

/**
 * The uploaded floor-plan image, drawn at its placed position in place of walls — only
 * while no walls have been drawn, since the walls replace it. Monochrome sheets print it in grey.
 */
export function planUnderlay(source: DrawingSource, color: boolean): { box: Box; corners: Point[]; svg: string } | null {
  const background = source.background;
  if (source.walls.length > 0 || background?.kind !== 'image') return null;
  const box: Box = {
    x: background.x,
    y: background.y,
    w: background.naturalWidth * background.mmPerPixel,
    h: background.naturalHeight * background.mmPerPixel,
  };
  const svg = el('image', {
    href: background.src,
    x: box.x,
    y: box.y,
    width: box.w,
    height: box.h,
    preserveAspectRatio: 'none',
    style: color ? undefined : 'filter:grayscale(1)',
  });
  const corners = [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y + box.h },
  ];
  return { box, corners, svg };
}

/** Where along a strip's centreline a leader may land, middle first, then outward in both directions. */
const INSULATION_CALLOUT_FRACTIONS = Array.from({ length: 19 }, (_, i) => 0.05 * (i + 1)).sort((a, b) => Math.abs(a - 0.5) - Math.abs(b - 0.5));

/** A sheet's wall insulation: the strips, where they reach, and how to draw them. */
export interface PlanInsulation {
  strips: InsulationStrip[];
  /** Every strip corner, for the sheet's bounds. */
  corners: Point[];
  materials: Material[];
  /** The strips as SVG at drawing scale 1:`scale` — hatching is sized in paper mm, so it needs the scale the sheet is composed at. */
  draw: (scale: number) => string;
}

/** Insulation strips as drawn on a plan: each material's background and hatch, with a thin outline. */
export function planInsulation(source: DrawingSource): PlanInsulation {
  const strips = insulationStrips(source.walls, source.openings);
  const draw = (scale: number) =>
    strips
      .map((strip) => {
        const hatchMaterial = INSULATION_HATCH[strip.material];
        return (
          drawPolygon(strip.polygon, { role: null, fill: materialBackground(hatchMaterial) }) +
          hatchRegion([strip.polygon], hatchMaterial, scale) +
          drawPolygon(strip.polygon, { role: 'outline' })
        );
      })
      .join('');
  return {
    strips,
    corners: strips.flatMap((strip) => strip.polygon),
    materials: [...new Set(strips.map((strip) => INSULATION_HATCH[strip.material]))],
    draw,
  };
}
