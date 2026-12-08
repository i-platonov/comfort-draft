import type { Point } from './types';

export type AttrValue = string | number | undefined | null | false;
export type Attrs = Record<string, AttrValue>;

/** Coordinates go out at 0.01 user units (0.01 mm) — exact enough, and stable for snapshots. */
export function num(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** One SVG element. Attribute order is kept as given; numeric values are rounded by `num`. */
export function el(tag: string, attrs: Attrs, children?: string | string[]): string {
  let out = `<${tag}`;
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    out += ` ${key}="${typeof value === 'number' ? num(value) : escapeXml(value)}"`;
  }
  const body = Array.isArray(children) ? children.join('') : children;
  return body === undefined || body === '' ? `${out}/>` : `${out}>${body}</${tag}>`;
}

export function pointsAttr(points: Point[]): string {
  return points.map((point) => `${num(point.x)},${num(point.y)}`).join(' ');
}

/** An SVG path `d` for one or more closed rings — with `fill-rule="evenodd"` inner rings become holes. */
export function ringsToPathData(rings: Point[][]): string {
  return rings
    .filter((ring) => ring.length >= 3)
    .map((ring) => `M${ring.map((point) => `${num(point.x)} ${num(point.y)}`).join('L')}Z`)
    .join('');
}

export function polylinePathData(points: Point[]): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'}${num(point.x)} ${num(point.y)}`).join('');
}
