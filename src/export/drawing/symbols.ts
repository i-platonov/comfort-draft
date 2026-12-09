import { circle, line, openPath, polygon } from './primitives';
import type { Point } from './types';

/**
 * Plan symbols for the building services sheets. Their size is a radius in user units,
 * which callers set from paper mm (`ctx.p`), so a symbol reads the same at every scale,
 * the way CAD symbol blocks do; the legend draws the same functions at swatch size.
 */

/** `color` is the model colour to draw in, or undefined for black (the monochrome sheet). */
const strokeOf = (color?: string) => (color ? `stroke:${color}` : undefined);
const fillOf = (color?: string) => (color ? `fill:${color}` : undefined);

const rotate = (centre: Point, deg: number) => {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  return (dx: number, dy: number): Point => ({ x: centre.x + dx * cos - dy * sin, y: centre.y + dx * sin + dy * cos });
};

/** Supply-air valve: a circle with a filled centre dot. */
export function supplyValveSymbol(centre: Point, r: number, color?: string): string {
  return circle(centre, r, { role: 'outline', fill: 'paper', style: strokeOf(color) }) + circle(centre, r * 0.32, { fill: 'ink', style: fillOf(color) });
}

/** Extract-air valve: a circle with a cross. */
export function extractValveSymbol(centre: Point, r: number, color?: string): string {
  const d = r * Math.SQRT1_2;
  return (
    circle(centre, r, { role: 'outline', fill: 'paper', style: strokeOf(color) }) +
    line({ x: centre.x - d, y: centre.y - d }, { x: centre.x + d, y: centre.y + d }, { role: 'thin', style: strokeOf(color) }) +
    line({ x: centre.x - d, y: centre.y + d }, { x: centre.x + d, y: centre.y - d }, { role: 'thin', style: strokeOf(color) })
  );
}

/** Ceiling light: a circle with a cross (ČSN EN 60617). */
export function lightSymbol(centre: Point, r: number, color?: string): string {
  return extractValveSymbol(centre, r, color);
}

/** Wall switch: a small circle with a slanted lever. */
export function switchSymbol(centre: Point, r: number, rotationDeg = 0, color?: string): string {
  const at = rotate(centre, rotationDeg - 45);
  return circle(centre, r * 0.45, { role: 'outline', fill: 'paper', style: strokeOf(color) }) + line(at(r * 0.45, 0), at(r * 1.5, 0), { role: 'outline', style: strokeOf(color) });
}

/** Socket outlet: a half circle on a stem; a stroke across the stem per extra socket. */
export function socketSymbol(centre: Point, r: number, count = 1, rotationDeg = 0, color?: string): string {
  const at = rotate(centre, rotationDeg);
  const arc: Point[] = [];
  for (let step = 0; step <= 12; step++) {
    const angle = Math.PI + (step / 12) * Math.PI;
    arc.push(at(r * 0.75 * Math.cos(angle), r * 0.75 * Math.sin(angle) + r * 0.35));
  }
  const parts = [openPath(arc, { role: 'outline', style: strokeOf(color) }), line(at(0, r * 0.35 - r * 0.75), at(0, -r * 1.25), { role: 'outline', style: strokeOf(color) })];
  for (let extra = 1; extra < Math.min(count, 3); extra++) {
    const y = -r * 0.95 - (extra - 1) * r * 0.25;
    parts.push(line(at(-r * 0.3, y), at(r * 0.3, y), { role: 'outline', style: strokeOf(color) }));
  }
  return parts.join('');
}

/** Distribution board: a rectangle, the half below its diagonal filled. */
export function panelSymbol(corners: Point[], color?: string): string {
  if (corners.length !== 4) return '';
  return polygon(corners, { role: 'cut', fill: 'paper', style: strokeOf(color) }) + polygon([corners[0], corners[2], corners[3]], { fill: 'ink', style: fillOf(color) });
}

/** Corners of a w × h rectangle centred on `centre`, turned by `rotationDeg`. */
export function rotatedRect(centre: Point, w: number, h: number, rotationDeg = 0): Point[] {
  const at = rotate(centre, rotationDeg);
  return [at(-w / 2, -h / 2), at(w / 2, -h / 2), at(w / 2, h / 2), at(-w / 2, h / 2)];
}

