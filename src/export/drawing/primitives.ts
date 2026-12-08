import type { DrawContext } from './context';
import type { LineRole, TextSize } from './theme';
import { el, num, pointsAttr, polylinePathData, ringsToPathData } from './svg';
import type { Box, Point } from './types';

/**
 * Geometry primitives. Each takes a semantic line role (`cut`, `outline`, `thin`, `hidden`,
 * `axis`, `frame`) and an optional fill class instead of colours and widths — those come
 * from the theme's stylesheet. All coordinates are user units (building mm).
 */

export type FillClass = 'none' | 'paper' | 'ink' | `b-${string}` | `h-${string}`;

export interface ShapeStyle {
  role?: LineRole | null;
  fill?: FillClass;
  /** Inline style override — only ever a model colour from `modelStroke`. */
  style?: string;
  extraClass?: string;
}

function classes({ role, fill = 'none', extraClass }: ShapeStyle): string {
  const list: string[] = [];
  if (role) list.push(`ln-${role}`);
  list.push(fill.startsWith('b-') || fill.startsWith('h-') ? `f${fill}` : `f-${fill}`);
  if (extraClass) list.push(extraClass);
  return list.join(' ');
}

export function line(a: Point, b: Point, style: ShapeStyle): string {
  return el('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: classes(style), style: style.style });
}

export function polyline(points: Point[], style: ShapeStyle): string {
  if (points.length < 2) return '';
  return el('polyline', { points: pointsAttr(points), class: classes(style), style: style.style });
}

export function polygon(points: Point[], style: ShapeStyle): string {
  if (points.length < 3) return '';
  return el('polygon', { points: pointsAttr(points), class: classes(style), style: style.style });
}

export function rect(box: Box, style: ShapeStyle): string {
  return el('rect', { x: box.x, y: box.y, width: box.w, height: box.h, class: classes(style), style: style.style });
}

export function circle(center: Point, r: number, style: ShapeStyle): string {
  return el('circle', { cx: center.x, cy: center.y, r, class: classes(style), style: style.style });
}

export function path(d: string, style: ShapeStyle & { evenOdd?: boolean }): string {
  if (!d) return '';
  return el('path', {
    d,
    'fill-rule': style.evenOdd ? 'evenodd' : undefined,
    class: classes(style),
    style: style.style,
  });
}

export function rings(ringList: Point[][], style: ShapeStyle): string {
  return path(ringsToPathData(ringList), { ...style, evenOdd: true });
}

export function openPath(points: Point[], style: ShapeStyle): string {
  return points.length < 2 ? '' : path(polylinePathData(points), style);
}

export type TextKind = 'label' | 'value';
export type TextAnchor = 'start' | 'middle' | 'end';

export interface TextOptions {
  size: TextSize;
  /** `label` text is set in capitals by the stylesheet; `value` text (numbers, units) is left alone. */
  kind: TextKind;
  anchor?: TextAnchor;
  /** Rotation in degrees about the anchor point; only 0 and -90 (reading upward) are used. */
  rotate?: 0 | -90;
  bold?: boolean;
  /** Extra space between letters, user units — for the spaced-out drawing subtitle. */
  letterSpacing?: number;
  /** Collision group; texts sharing one may touch. Omit to skip the overlap check. */
  group?: string;
}

/** How far above and below the baseline a line of text reaches, as a fraction of its size. */
const TEXT_ASCENT = 0.92;
const TEXT_DESCENT = 0.24;

/** The box a text occupies, for layout — before rotation. */
export function textBox(ctx: DrawContext, content: string, at: Point, opts: TextOptions): Box {
  const size = ctx.fontSize(opts.size);
  const width = ctx.textWidth(content, opts.size, opts.kind === 'label', opts.letterSpacing ?? 0);
  const anchor = opts.anchor ?? 'start';
  const start = anchor === 'start' ? 0 : anchor === 'middle' ? -width / 2 : -width;
  const top = -TEXT_ASCENT * size;
  const height = (TEXT_ASCENT + TEXT_DESCENT) * size;
  if (opts.rotate === -90) {
    // Local x runs up the sheet, local y runs right.
    return { x: at.x + top, y: at.y - (start + width), w: height, h: width };
  }
  return { x: at.x + start, y: at.y + top, w: width, h: height };
}

/** Cap height of a narrow sans, as a fraction of the font size. */
const CAP_HEIGHT = 0.72;

/** Baseline that centres a line of capitals and figures vertically on `middleY`. */
export function baselineForMiddle(ctx: DrawContext, size: TextSize, middleY: number): number {
  return middleY + (CAP_HEIGHT / 2) * ctx.fontSize(size);
}

export function text(ctx: DrawContext, content: string, at: Point, opts: TextOptions): string {
  if (!content) return '';
  if (opts.group) ctx.registerText(textBox(ctx, content, at, opts), content, opts.group);
  const cls = ['tx', `tx-${opts.kind}`, `fs-${opts.size}`, opts.bold ? 'tx-bold' : ''].filter(Boolean).join(' ');
  return el(
    'text',
    {
      x: at.x,
      y: at.y,
      'text-anchor': opts.anchor && opts.anchor !== 'start' ? opts.anchor : undefined,
      transform: opts.rotate ? `rotate(${opts.rotate} ${num(at.x)} ${num(at.y)})` : undefined,
      'letter-spacing': opts.letterSpacing ? num(opts.letterSpacing) : undefined,
      class: cls,
    },
    escapeText(content),
  );
}

function escapeText(content: string): string {
  return content.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Largest of the given sizes the text fits into `maxWidth` at; the smallest if none does. */
export function fitTextSize(
  ctx: DrawContext,
  content: string,
  maxWidth: number,
  sizes: TextSize[],
  kind: TextKind,
): { size: TextSize; fits: boolean } {
  for (const size of sizes) {
    if (ctx.textWidth(content, size, kind === 'label') <= maxWidth) return { size, fits: true };
  }
  return { size: sizes[sizes.length - 1], fits: false };
}

/** Shorten text with an ellipsis until it fits — the last resort for a user-typed field. */
export function truncateToWidth(ctx: DrawContext, content: string, maxWidth: number, size: TextSize, kind: TextKind): string {
  if (ctx.textWidth(content, size, kind === 'label') <= maxWidth) return content;
  const chars = [...content];
  while (chars.length > 1 && ctx.textWidth(`${chars.join('')}…`, size, kind === 'label') > maxWidth) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}
