import type { Point, Polygon } from '../../../types';
import { isPointInPolygon } from '../../../geometry/ventZones';
import { levelMarker } from '../annotations';
import type { DrawContext } from '../context';
import type { TextKind } from '../primitives';
import { rect, text } from '../primitives';
import type { TextSize } from '../theme';
import { boundsOf } from '../walls';
import type { Box } from '../types';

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
export function labelCandidates(polygon: Polygon, limit = 80): Point[] {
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
        return boxInsidePolygon(candidate, polygon) && !avoid.some((segment) => segmentHitsBox(segment, padded));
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
