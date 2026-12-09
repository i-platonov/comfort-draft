import type { DrawContext } from './context';
import { baselineForMiddle, circle, line, polygon, polyline, text } from './primitives';
import type { Point } from './types';

/**
 * A floor level as drawings print it: metres to three decimals, always signed, with the
 * zero level written ±0,000. Czech convention is a decimal comma.
 */
export function formatLevel(levelMm: number, decimalSeparator = ','): string {
  const metres = Math.round(levelMm) / 1000;
  const magnitude = Math.abs(metres).toFixed(3).replace('.', decimalSeparator);
  if (metres === 0) return `±${magnitude}`;
  return `${metres > 0 ? '+' : '-'}${magnitude}`;
}

export function decimalSeparatorFor(locale: string): string {
  return new Intl.NumberFormat(locale).format(1.5).includes(',') ? ',' : '.';
}

const LEVEL_TRIANGLE_W_MM = 2.2;
const LEVEL_TRIANGLE_H_MM = 1.5;

/**
 * A level marker: ▼ with its tip on `at`, a short reference line over it and the level
 * written above that line. Returns the drawing and its width so a caller can lay it out.
 */
export function levelMarker(ctx: DrawContext, at: Point, levelMm: number, group?: string): { svg: string; width: number; height: number } {
  const w = ctx.p(LEVEL_TRIANGLE_W_MM);
  const h = ctx.p(LEVEL_TRIANGLE_H_MM);
  const label = formatLevel(levelMm, decimalSeparatorFor(ctx.locale));
  const textWidth = ctx.textWidth(label, 'small', false);
  const left = at.x - w / 2;
  const lineY = at.y - h;
  const width = Math.max(w, textWidth) + ctx.p(0.4);
  const svg =
    polygon(
      [
        { x: left, y: lineY },
        { x: left + w, y: lineY },
        { x: at.x, y: at.y },
      ],
      { role: 'thin', fill: 'ink' },
    ) +
    line({ x: left, y: lineY }, { x: left + width, y: lineY }, { role: 'thin' }) +
    text(ctx, label, { x: left, y: lineY - ctx.p(0.5) }, { size: 'small', kind: 'value', group });
  return { svg, width, height: h + ctx.p(0.5) + ctx.fontSize('small') };
}

/* ----------------------------------------------------------------------------------------
 * Leader callouts: a numbered circle in a column beside the drawing, a leader back to a
 * dot on the thing it names.
 * ------------------------------------------------------------------------------------- */

export interface CalloutTarget {
  label: string;
  /** Where the leader's dot lands, user units. */
  point: Point;
}

export interface PlacedCallout extends CalloutTarget {
  /** Centre y of the callout circle in the column. */
  slotY: number;
}

export interface CalloutColumn {
  /** x of the vertical line every leader turns at — just right of the geometry. */
  elbowX: number;
  /** Centre x of the circles. */
  circleX: number;
  minY: number;
  maxY: number;
}

export const CALLOUT_RADIUS_MM = 2.6;
const CALLOUT_PITCH_MM = 6.5;
const CALLOUT_DOT_MM = 0.45;

/**
 * Give every callout a slot in the column, in the same top-to-bottom order as its target.
 *
 * Each leader runs level from its target to the elbow line, then straight to its circle.
 * The level runs are at distinct heights, and the slanted runs connect two monotone
 * sequences across the same strip, so no two leaders can cross.
 */
export function layoutCallouts(ctx: DrawContext, targets: CalloutTarget[], column: CalloutColumn): PlacedCallout[] {
  const pitch = ctx.p(CALLOUT_PITCH_MM);
  const sorted = [...targets].sort((a, b) => a.point.y - b.point.y || a.point.x - b.point.x);
  const slots = sorted.map((target) => target.point.y);
  for (let i = 0; i < slots.length; i++) {
    slots[i] = Math.max(slots[i], column.minY, i > 0 ? slots[i - 1] + pitch : -Infinity);
  }
  for (let i = slots.length - 1; i >= 0; i--) {
    slots[i] = Math.min(slots[i], column.maxY, i < slots.length - 1 ? slots[i + 1] - pitch : Infinity);
  }
  if (slots.length > 0 && slots[0] < column.minY - 1e-6) {
    ctx.issues.push(`Callouts: ${slots.length} callouts don't fit the column height`);
  }
  for (let i = 1; i < sorted.length; i++) {
    if (Math.abs(sorted[i].point.y - sorted[i - 1].point.y) < ctx.p(0.5)) {
      ctx.issues.push(`Callouts ${sorted[i - 1].label} and ${sorted[i].label}: targets at the same height, leaders would overlap`);
    }
  }
  return sorted.map((target, index) => ({ ...target, slotY: slots[index] }));
}

export function renderCallouts(ctx: DrawContext, placed: PlacedCallout[], column: CalloutColumn): string {
  const r = ctx.p(CALLOUT_RADIUS_MM);
  const parts: string[] = [];
  placed.forEach((callout, index) => {
    const group = `callout-${index}`;
    const elbow = { x: column.elbowX, y: callout.point.y };
    const centre = { x: column.circleX, y: callout.slotY };
    const dx = centre.x - elbow.x;
    const dy = centre.y - elbow.y;
    const length = Math.hypot(dx, dy) || 1;
    const end = { x: centre.x - (dx / length) * r, y: centre.y - (dy / length) * r };
    parts.push(polyline([callout.point, elbow, end], { role: 'thin' }));
    parts.push(circle(callout.point, ctx.p(CALLOUT_DOT_MM), { fill: 'ink' }));
    parts.push(circle(centre, r, { role: 'outline', fill: 'paper' }));
    parts.push(text(ctx, callout.label, { x: centre.x, y: baselineForMiddle(ctx, 'label', centre.y) }, { size: 'label', kind: 'value', anchor: 'middle', group }));
    ctx.registerLeader(callout.point, elbow, group);
    ctx.registerLeader(elbow, end, group);
  });
  return parts.join('');
}

/* ----------------------------------------------------------------------------------------
 * Section marks, break lines, north arrow.
 * ------------------------------------------------------------------------------------- */

/**
 * A section mark (A–A): a thin dash-dot line between heavy end strokes, arrows at the ends
 * showing the viewing direction, and the section letter by each arrow.
 * `lookSide` picks which side of a→b the section looks toward: +1 left, -1 right.
 */
export function sectionMark(ctx: DrawContext, a: Point, b: Point, letter: string, lookSide: 1 | -1 = 1): string {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const n = { x: -u.y * lookSide, y: u.x * lookSide };
  const endStroke = ctx.p(6);
  const arrow = ctx.p(4);
  const head = ctx.p(1.2);
  const parts = [line(a, b, { role: 'axis' })];
  for (const [end, dir] of [
    [a, 1],
    [b, -1],
  ] as const) {
    const inner = { x: end.x + u.x * dir * endStroke, y: end.y + u.y * dir * endStroke };
    parts.push(line(end, inner, { role: 'cut' }));
    const tip = { x: end.x + n.x * arrow, y: end.y + n.y * arrow };
    parts.push(line(end, tip, { role: 'outline' }));
    parts.push(
      polygon(
        [
          tip,
          { x: tip.x - n.x * head * 2 + u.x * head, y: tip.y - n.y * head * 2 + u.y * head },
          { x: tip.x - n.x * head * 2 - u.x * head, y: tip.y - n.y * head * 2 - u.y * head },
        ],
        { fill: 'ink' },
      ),
    );
    const labelAt = { x: end.x - u.x * dir * ctx.p(2.5) + n.x * arrow * 0.5, y: end.y - u.y * dir * ctx.p(2.5) + n.y * arrow * 0.5 };
    parts.push(text(ctx, letter, { x: labelAt.x, y: baselineForMiddle(ctx, 'heading', labelAt.y) }, { size: 'heading', kind: 'label', anchor: 'middle', bold: true, group: `section-${letter}-${dir}` }));
  }
  return parts.join('');
}

/** A break line: straight from a to b with one sharp zigzag in the middle. */
export function breakLine(ctx: DrawContext, a: Point, b: Point): string {
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
  const n = { x: -u.y, y: u.x };
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const step = ctx.p(1.2);
  const amp = ctx.p(2.4);
  const at = (along: number, across: number) => ({ x: mid.x + u.x * along + n.x * across, y: mid.y + u.y * along + n.y * across });
  return polyline([a, at(-step, 0), at(-step / 2, amp), at(step / 2, -amp), at(step, 0), b], { role: 'thin' });
}

export const NORTH_ARROW_SIZE_MM = 12;

/**
 * North arrow: a circle with a half-filled arrow and the north letter beyond its tip. With no
 * rotation it points up the sheet; `rotationDeg` turns it clockwise, for a plan whose north is
 * not at the top of the drawing. The letter stays upright.
 */
export function northArrow(ctx: DrawContext, centre: Point, rotationDeg = 0): string {
  const r = ctx.p(NORTH_ARROW_SIZE_MM / 2 - 1.5);
  const angle = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // A point `across` to the right of and `along` above the centre in the arrow's own frame, turned into the sheet's.
  const at = (across: number, along: number): Point => ({
    x: centre.x + across * cos + along * sin,
    y: centre.y + across * sin - along * cos,
  });
  const halfWidth = r * 0.38;
  const tip = at(0, r);
  const waist = at(0, -r * 0.45);
  const tailRight = at(halfWidth, -r);
  const tailLeft = at(-halfWidth, -r);
  const letter = ctx.t('drawing.northLetter');
  // The letter's middle sits just beyond the tip, along the arrow.
  const beyond = at(0, r + ctx.p(0.8) + ctx.p(0.9));
  return (
    circle(centre, r, { role: 'thin' }) +
    polygon([tip, tailRight, waist], { role: 'thin', fill: 'paper' }) +
    polygon([tip, waist, tailLeft], { role: 'thin', fill: 'ink' }) +
    text(ctx, letter, { x: beyond.x, y: baselineForMiddle(ctx, 'label', beyond.y) }, { size: 'label', kind: 'label', anchor: 'middle', bold: true, group: 'north' })
  );
}
