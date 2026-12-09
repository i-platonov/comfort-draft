import { line, rect } from './primitives';
import { el, num } from './svg';
import type { Box } from './types';

/**
 * Material hatches as SVG `<pattern>`s. Pattern geometry is designed in paper mm (so a
 * hatch prints equally dense at every scale, like an AutoCAD hatch scaled to the plot)
 * and multiplied out to user units; `patternUnits="userSpaceOnUse"` keeps neighbouring
 * walls' hatching continuous across their shared edge.
 */
export const MATERIALS = ['masonry', 'mineralWool', 'stoneWool', 'eps', 'greyEps', 'xps', 'concrete', 'timber'] as const;
export type Material = (typeof MATERIALS)[number];

export function hatchId(material: Material): string {
  return `hatch-${material}`;
}

/** Fill class pair for a material: its background, then its hatch drawn over it. */
export function materialFillClasses(material: Material): { background: `b-${string}`; hatch: `h-${string}` } {
  return { background: `b-${material}`, hatch: `h-${material}` };
}

interface PatternSpec {
  /** Tile size, paper mm. */
  w: number;
  h: number;
  /** Builds the tile's content; `u` converts paper mm to user units. */
  draw: (u: (mm: number) => number, material: Material) => string;
}

function strokes(material: Material, d: string): string {
  return el('path', { d, class: `hl-${material}` });
}

function dot(material: Material, cx: number, cy: number, r: number): string {
  return el('circle', { cx, cy, r, class: `hd-${material}` });
}

const PATTERNS: Record<Material, PatternSpec> = {
  // Rows of chevrons: short 45° strokes alternating direction column by column.
  masonry: {
    w: 2.4,
    h: 1.2,
    draw: (u, m) =>
      strokes(m, `M0 ${num(u(1.2))}L${num(u(1.2))} 0L${num(u(2.4))} ${num(u(1.2))}`),
  },
  // Interlocking loops (AutoCAD INSUL / batting): each tile holds its own loop plus the
  // halves of its neighbours that reach into it, so the loops chain without seams.
  mineralWool: {
    w: 1.6,
    h: 4,
    draw: (u, m) =>
      [-1.6, 0, 1.6, 3.2]
        .map((cx) => el('ellipse', { cx: u(cx + 0.8), cy: u(2), rx: u(1.3), ry: u(1.7), class: `hl-${m}` }))
        .join(''),
  },
  // Staggered dots.
  eps: {
    w: 1.6,
    h: 1.6,
    draw: (u, m) => dot(m, u(0.4), u(0.4), u(0.14)) + dot(m, u(1.2), u(1.2), u(0.14)),
  },
  // Graphite EPS: the same beads, larger and closer, so it reads darker than white EPS even in black and white.
  greyEps: {
    w: 1.2,
    h: 1.2,
    draw: (u, m) => dot(m, u(0.3), u(0.3), u(0.2)) + dot(m, u(0.9), u(0.9), u(0.2)),
  },
  // Stone wool: a fine diagonal grid.
  stoneWool: {
    w: 1.8,
    h: 1.8,
    draw: (u, m) => strokes(m, `M0 0L${num(u(1.8))} ${num(u(1.8))}M0 ${num(u(1.8))}L${num(u(1.8))} 0`),
  },
  // Dash-dot rows, every other row shifted half a period.
  xps: {
    w: 3,
    h: 1.6,
    draw: (u, m) =>
      strokes(m, `M0 ${num(u(0.4))}H${num(u(1.5))}M${num(u(1.5))} ${num(u(1.2))}H${num(u(3))}`) +
      dot(m, u(2.25), u(0.4), u(0.14)) +
      dot(m, u(0.75), u(1.2), u(0.14)),
  },
  // Diagonals with aggregate dots between them.
  concrete: {
    w: 3,
    h: 3,
    draw: (u, m) =>
      strokes(m, `M0 ${num(u(3))}L${num(u(3))} 0`) +
      dot(m, u(0.75), u(0.9), u(0.16)) +
      dot(m, u(2.2), u(2.1), u(0.16)) +
      dot(m, u(2.4), u(0.5), u(0.12)),
  },
  // Wood grain for areas; a timber member cut in section uses `timberSection` instead.
  timber: {
    w: 4,
    h: 1.5,
    draw: (u, m) =>
      strokes(m, `M0 ${num(u(0.75))}C${num(u(1))} ${num(u(0.3))} ${num(u(3))} ${num(u(1.2))} ${num(u(4))} ${num(u(0.75))}`),
  },
};

export function hatchPattern(material: Material, scale: number): string {
  const spec = PATTERNS[material];
  const u = (mm: number) => mm * scale;
  return el(
    'pattern',
    { id: hatchId(material), patternUnits: 'userSpaceOnUse', width: u(spec.w), height: u(spec.h) },
    spec.draw(u, material),
  );
}

/** `<defs>` content with a pattern for every material the sheet uses. */
export function hatchDefs(materials: Iterable<Material>, scale: number): string {
  return [...new Set(materials)].map((material) => hatchPattern(material, scale)).join('');
}

/** A timber member cut across: its outline crossed by both diagonals, drawn as real lines. */
export function timberSection(box: Box): string {
  return (
    rect(box, { role: 'cut', fill: 'b-timber' }) +
    line({ x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h }, { role: 'thin' }) +
    line({ x: box.x + box.w, y: box.y }, { x: box.x, y: box.y + box.h }, { role: 'thin' })
  );
}

/** A long timber member cut lengthwise: outline only. */
export function timberLengthwise(box: Box): string {
  return rect(box, { role: 'cut', fill: 'b-timber' });
}
