import { line, rect } from './primitives';
import { el, num, ringsToPathData } from './svg';
import type { Box, Point } from './types';

/**
 * Material hatches, drawn as real vector strokes rather than SVG `<pattern>` fills. A
 * pattern is rasterized by browsers' PDF output (Chrome prints each hatched area as a
 * 72 dpi bitmap), which is what made printed hatching blurry; strokes stay sharp at any
 * zoom and in print. A hatched shape gets its tiles generated across its bounding box as
 * one stroked and one filled path, clipped to the shape. Tile geometry is designed in paper
 * mm (so a hatch prints equally dense at every scale, like an AutoCAD hatch scaled to the
 * plot), and tiles sit on a grid from the sheet's origin so neighbouring shapes' hatching is
 * continuous.
 */
export const MATERIALS = ['masonry', 'mineralWool', 'stoneWool', 'eps', 'greyEps', 'xps', 'concrete', 'timber'] as const;
export type Material = (typeof MATERIALS)[number];

/** Fill class for a material's background; its hatch is drawn separately by `hatchRegion`. */
export function materialBackground(material: Material): `b-${string}` {
  return `b-${material}`;
}

/** What one tile contributes, with its corner at (`ox`, `oy`) in user units. */
interface TileContent {
  /** Stroked path data. */
  strokes?: string;
  /** Filled dots: centre and radius. */
  dots?: Array<[number, number, number]>;
  /** Stroked ellipses: centre and radii. */
  loops?: Array<[number, number, number, number]>;
}

interface PatternSpec {
  /** Tile size, paper mm. */
  w: number;
  h: number;
  /** Builds the tile at (`ox`, `oy`); `u` converts paper mm to user units. */
  draw: (u: (mm: number) => number, ox: number, oy: number) => TileContent;
}

const PATTERNS: Record<Material, PatternSpec> = {
  // Rows of chevrons: short 45° strokes that join up along the row into a zigzag.
  masonry: {
    w: 2.4,
    h: 1.2,
    draw: (u, ox, oy) => ({ strokes: `M${num(ox)} ${num(oy + u(1.2))}L${num(ox + u(1.2))} ${num(oy)}L${num(ox + u(2.4))} ${num(oy + u(1.2))}` }),
  },
  // Interlocking loops (AutoCAD INSUL / batting): each loop is wider than its tile, so
  // neighbouring loops overlap and chain along the row.
  mineralWool: {
    w: 1.6,
    h: 4,
    draw: (u, ox, oy) => ({ loops: [[ox + u(0.8), oy + u(2), u(1.3), u(1.7)]] }),
  },
  // Staggered dots.
  eps: {
    w: 1.6,
    h: 1.6,
    draw: (u, ox, oy) => ({
      dots: [
        [ox + u(0.4), oy + u(0.4), u(0.14)],
        [ox + u(1.2), oy + u(1.2), u(0.14)],
      ],
    }),
  },
  // Graphite EPS: the same beads, larger and closer, so it reads darker than white EPS even in black and white.
  greyEps: {
    w: 1.2,
    h: 1.2,
    draw: (u, ox, oy) => ({
      dots: [
        [ox + u(0.3), oy + u(0.3), u(0.2)],
        [ox + u(0.9), oy + u(0.9), u(0.2)],
      ],
    }),
  },
  // Stone wool: a fine diagonal grid.
  stoneWool: {
    w: 1.8,
    h: 1.8,
    draw: (u, ox, oy) => ({
      strokes: `M${num(ox)} ${num(oy)}L${num(ox + u(1.8))} ${num(oy + u(1.8))}M${num(ox)} ${num(oy + u(1.8))}L${num(ox + u(1.8))} ${num(oy)}`,
    }),
  },
  // Dash-dot rows, every other row shifted half a period.
  xps: {
    w: 3,
    h: 1.6,
    draw: (u, ox, oy) => ({
      strokes: `M${num(ox)} ${num(oy + u(0.4))}H${num(ox + u(1.5))}M${num(ox + u(1.5))} ${num(oy + u(1.2))}H${num(ox + u(3))}`,
      dots: [
        [ox + u(2.25), oy + u(0.4), u(0.14)],
        [ox + u(0.75), oy + u(1.2), u(0.14)],
      ],
    }),
  },
  // Diagonals with aggregate dots between them.
  concrete: {
    w: 3,
    h: 3,
    draw: (u, ox, oy) => ({
      strokes: `M${num(ox)} ${num(oy + u(3))}L${num(ox + u(3))} ${num(oy)}`,
      dots: [
        [ox + u(0.75), oy + u(0.9), u(0.16)],
        [ox + u(2.2), oy + u(2.1), u(0.16)],
        [ox + u(2.4), oy + u(0.5), u(0.12)],
      ],
    }),
  },
  // Wood grain for areas; a timber member cut in section uses `timberSection` instead.
  timber: {
    w: 4,
    h: 1.5,
    draw: (u, ox, oy) => ({
      strokes: `M${num(ox)} ${num(oy + u(0.75))}C${num(ox + u(1))} ${num(oy + u(0.3))} ${num(ox + u(3))} ${num(oy + u(1.2))} ${num(ox + u(4))} ${num(oy + u(0.75))}`,
    }),
  },
};

const ellipsePath = (cx: number, cy: number, rx: number, ry: number): string =>
  `M${num(cx - rx)} ${num(cy)}A${num(rx)} ${num(ry)} 0 1 0 ${num(cx + rx)} ${num(cy)}A${num(rx)} ${num(ry)} 0 1 0 ${num(cx - rx)} ${num(cy)}Z`;

/** A short deterministic id for a clip path, from the shape it clips to. */
function shapeId(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/** The leftmost and rightmost x of the rings' edges within the horizontal band `[y0, y1]`, or null if they don't reach it. */
function xExtentInBand(shapeRings: Point[][], y0: number, y1: number): [number, number] | null {
  let min = Infinity;
  let max = -Infinity;
  const take = (x: number) => {
    min = Math.min(min, x);
    max = Math.max(max, x);
  };
  for (const ring of shapeRings) {
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      const lowY = Math.min(p.y, q.y);
      const highY = Math.max(p.y, q.y);
      if (highY < y0 || lowY > y1) return;
      if (p.y === q.y) {
        take(p.x);
        take(q.x);
        return;
      }
      // The part of the edge inside the band.
      for (const y of [Math.max(lowY, y0), Math.min(highY, y1)]) take(p.x + ((q.x - p.x) * (y - p.y)) / (q.y - p.y));
    });
  }
  return min <= max ? [min, max] : null;
}

/**
 * Hatch the area inside `shapeRings` (an outer ring, then any holes) with a material: its
 * tiles across the shape's bounding box, as plain strokes and dots, clipped to the shape.
 * The caller supplies the background fill and the outline.
 */
export function hatchRegion(shapeRings: Point[][], material: Material, scale: number): string {
  const points = shapeRings.flat();
  if (points.length < 3) return '';
  const spec = PATTERNS[material];
  const u = (mm: number) => mm * scale;
  const tileWidth = u(spec.w);
  const tileHeight = u(spec.h);
  const top = Math.min(...points.map((p) => p.y));
  const bottom = Math.max(...points.map((p) => p.y));
  // One tile of margin all round, for loops and dots that overhang their tile.
  const firstRow = Math.floor(top / tileHeight) - 1;
  const lastRow = Math.floor(bottom / tileHeight) + 1;

  let strokes = '';
  let dots = '';
  for (let row = firstRow; row <= lastRow; row += 1) {
    // Only the columns the shape reaches in this row (and the margin), so a slanted face isn't hatched across its whole bounding box.
    const extent = xExtentInBand(shapeRings, row * tileHeight - tileHeight, (row + 1) * tileHeight + tileHeight);
    if (!extent) continue;
    const firstColumn = Math.floor(extent[0] / tileWidth) - 1;
    const lastColumn = Math.floor(extent[1] / tileWidth) + 1;
    for (let column = firstColumn; column <= lastColumn; column += 1) {
      const content = spec.draw(u, column * tileWidth, row * tileHeight);
      strokes += content.strokes ?? '';
      for (const [cx, cy, rx, ry] of content.loops ?? []) strokes += ellipsePath(cx, cy, rx, ry);
      for (const [cx, cy, r] of content.dots ?? []) dots += ellipsePath(cx, cy, r, r);
    }
  }

  const d = ringsToPathData(shapeRings);
  const id = `hatch-clip-${shapeId(`${material}${d}`)}`;
  return (
    el('clipPath', { id }, el('path', { d, 'clip-rule': 'evenodd' })) +
    el('g', { 'clip-path': `url(#${id})` }, [
      strokes ? el('path', { d: strokes, class: `hl-${material}` }) : '',
      dots ? el('path', { d: dots, class: `hd-${material}` }) : '',
    ])
  );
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
