import type { DrawContext } from './context';
import type { TextSize } from './theme';
import { line, text } from './primitives';

/**
 * Dimension chains ("kótovací řetězce"): a dimension line with 45° ticks at each station
 * and the distance between neighbouring stations written over each segment. Values are
 * always computed from the model's coordinates, never typed in.
 */

export interface ChainSegment {
  from: number;
  to: number;
  /** Whole millimetres. */
  value: number;
}

/** Stations closer together than this merge into one — they're the same face drawn twice. */
const STATION_MERGE_TOLERANCE_MM = 1;

/** Sorted, de-duplicated stations. */
export function normalizeStations(stations: number[]): number[] {
  const sorted = [...stations].filter(Number.isFinite).sort((a, b) => a - b);
  const result: number[] = [];
  for (const station of sorted) {
    if (result.length === 0 || station - result[result.length - 1] > STATION_MERGE_TOLERANCE_MM) result.push(station);
  }
  return result;
}

export function chainSegments(stations: number[]): ChainSegment[] {
  const normalized = normalizeStations(stations);
  const segments: ChainSegment[] = [];
  for (let i = 1; i < normalized.length; i++) {
    const from = normalized[i - 1];
    const to = normalized[i];
    segments.push({ from, to, value: Math.round(to - from) });
  }
  return segments;
}

export type ChainSide = 'top' | 'bottom' | 'left' | 'right';

export interface ChainLabelPlacement {
  segment: ChainSegment;
  size: TextSize;
  /** 0 = on the line, inside its segment; 1+ = lifted that many text lines, for segments too short to hold their figure. */
  level: number;
}

/** Paper-mm layout constants. */
const FIRST_TIER_OFFSET_MM = 7;
const TIER_GAP_MM = 3.5;
const TEXT_GAP_MM = 0.9;
const TICK_HALF_MM = 1;
const LINE_OVERSHOOT_MM = 1.5;
const EXTENSION_GAP_MM = 2;
const LABEL_PAD_MM = 0.6;
/** On the line plus two lifted rows; a tier needing more is too dense for the scale. */
const MAX_LEVELS = 3;

/**
 * Pick a size and a level for every figure on a chain. A figure that fits its segment at
 * the normal size sits on the line; one that only fits at the small size uses that; one
 * that fits neither is lifted to the lowest level where it clears every other figure.
 */
export function placeChainLabels(ctx: DrawContext, segments: ChainSegment[]): ChainLabelPlacement[] {
  const pad = ctx.p(LABEL_PAD_MM);
  const occupied: Array<Array<[number, number]>> = [];
  const isFree = (level: number, a: number, b: number) =>
    (occupied[level] ?? []).every(([c, d]) => b <= c || a >= d);
  const take = (level: number, a: number, b: number) => {
    (occupied[level] ??= []).push([a, b]);
  };

  return segments.map((segment) => {
    const label = String(segment.value);
    const length = segment.to - segment.from;
    const centre = (segment.from + segment.to) / 2;
    const available = length - 2 * pad;
    const size: TextSize = ctx.textWidth(label, 'dim', false) <= available ? 'dim' : 'dimSmall';
    const width = ctx.textWidth(label, size, false);
    const a = centre - width / 2 - pad;
    const b = centre + width / 2 + pad;
    let level = width <= available && isFree(0, a, b) ? 0 : 1;
    while (level > 0 && !isFree(level, a, b)) level += 1;
    take(level, a, b);
    return { segment, size, level };
  });
}

export interface DimensionBand {
  svg: string;
  /** How far the band reaches out from the geometry edge, user units. */
  depth: number;
}

/**
 * Draw one or more tiers of chains along one side of the drawing, innermost first.
 *
 * `edge` is the geometry's outer coordinate on that side (y for top/bottom, x for
 * left/right); chains are stacked outward from it so they never sit on the geometry.
 */
export function renderDimensionChains(ctx: DrawContext, side: ChainSide, tiers: number[][], edge: number): DimensionBand {
  const horizontal = side === 'top' || side === 'bottom';
  const outwardSign = side === 'top' || side === 'left' ? -1 : 1;
  // Text always sits "above" its line in reading direction: -y for horizontal chains, -x
  // for vertical ones (rotated to read upward). That's outward on top/left, inward on bottom/right.
  const textOutward = side === 'top' || side === 'left';
  const levelHeight = ctx.fontSize('dim') * 1.15;
  const textGap = ctx.p(TEXT_GAP_MM);
  const tick = ctx.p(TICK_HALF_MM);
  const overshoot = ctx.p(LINE_OVERSHOOT_MM);

  const parts: string[] = [];
  /** Station → furthest tier line it's drawn on, so each extension line is drawn once. */
  const extensionReach = new Map<number, number>();
  let cursor = ctx.p(FIRST_TIER_OFFSET_MM) - ctx.p(TIER_GAP_MM);

  tiers.forEach((tierStations, tierIndex) => {
    const segments = chainSegments(tierStations);
    if (segments.length === 0) return;
    const placements = placeChainLabels(ctx, segments);
    const levels = Math.max(...placements.map((placement) => placement.level)) + 1;
    // At small scales a detailed tier turns into a stack of tiny figures; drawings at that
    // scale leave it out. The outermost tier (the overall size) is always kept.
    if (levels > MAX_LEVELS && tierIndex < tiers.length - 1) return;
    const textExtent = textGap + levels * levelHeight;

    let lineDistance: number;
    if (textOutward) {
      lineDistance = cursor + ctx.p(TIER_GAP_MM);
      cursor = lineDistance + textExtent;
    } else {
      lineDistance = cursor + ctx.p(TIER_GAP_MM) + textExtent;
      cursor = lineDistance + tick;
    }
    const lineAt = edge + outwardSign * lineDistance;
    const at = (along: number, across: number) => (horizontal ? { x: along, y: across } : { x: across, y: along });

    const first = segments[0].from;
    const last = segments[segments.length - 1].to;
    parts.push(line(at(first - overshoot, lineAt), at(last + overshoot, lineAt), { role: 'thin' }));

    const stations = [first, ...segments.map((segment) => segment.to)];
    for (const station of stations) {
      const centre = at(station, lineAt);
      parts.push(line({ x: centre.x - tick, y: centre.y + tick }, { x: centre.x + tick, y: centre.y - tick }, { role: 'outline' }));
      extensionReach.set(station, Math.max(extensionReach.get(station) ?? 0, lineDistance + tick));
    }

    placements.forEach((placement, index) => {
      const centre = (placement.segment.from + placement.segment.to) / 2;
      const baselineOffset = textGap + placement.level * levelHeight;
      const group = `dim-${side}-${tierIndex}-${index}`;
      const label = String(placement.segment.value);
      if (horizontal) {
        parts.push(text(ctx, label, { x: centre, y: lineAt - baselineOffset }, { size: placement.size, kind: 'value', anchor: 'middle', group }));
      } else {
        parts.push(text(ctx, label, { x: lineAt - baselineOffset, y: centre }, { size: placement.size, kind: 'value', anchor: 'middle', rotate: -90, group }));
      }
    });
  });

  const extensionStart = ctx.p(EXTENSION_GAP_MM);
  const extensions = [...extensionReach.entries()]
    .sort(([a], [b]) => a - b)
    .map(([station, reach]) => {
      const from = edge + outwardSign * extensionStart;
      const to = edge + outwardSign * reach;
      return horizontal
        ? line({ x: station, y: from }, { x: station, y: to }, { role: 'thin' })
        : line({ x: from, y: station }, { x: to, y: station }, { role: 'thin' });
    });

  return { svg: [...extensions, ...parts].join(''), depth: Math.max(0, cursor) };
}

/** Depth a band would take, without drawing it — used to size the layout before placing anything. */
export function measureDimensionBand(ctx: DrawContext, side: ChainSide, tiers: number[][]): number {
  return renderDimensionChains(ctx.scratch(), side, tiers, 0).depth;
}
