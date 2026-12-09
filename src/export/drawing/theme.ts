import { canvas, palette } from '../../theme';
import type { Material } from './hatches';
import { MATERIALS } from './hatches';
import { num } from './svg';

/**
 * Every visual decision for drawing sheets lives here: line weights, dash patterns, text
 * sizes, fonts and colours. The drawing code only names a role (`cut`, `thin`, `label`, …)
 * as a CSS class, and this module turns those classes into a `<style>` block — so a
 * monochrome print and a colour presentation are the same SVG with a different stylesheet.
 */

/** ISO 128 line weights, in paper mm. */
export const LINE_WEIGHTS_MM = {
  /** Cut elements: walls sliced by the plan's section plane. */
  cut: 0.5,
  /** Visible outlines: equipment bodies, pipe pairs, table borders. */
  outline: 0.35,
  /** Thin lines: dimensions, leaders, hatching, pipe loops. */
  thin: 0.18,
  /** Hidden edges, drawn dashed. */
  hidden: 0.18,
  /** Axes and section lines, drawn dash-dot. */
  axis: 0.18,
  /** The sheet's thick inner frame line. */
  frame: 0.7,
} as const;

export type LineRole = keyof typeof LINE_WEIGHTS_MM;

/** Text heights, in paper mm (ISO 3098 series, plus two smaller sizes for tight spots). */
export const TEXT_SIZES_MM = {
  title: 5,
  heading: 3.5,
  label: 2.5,
  dim: 2.2,
  dimSmall: 1.6,
  small: 1.8,
  tiny: 1.4,
} as const;

export type TextSize = keyof typeof TEXT_SIZES_MM;

/** Dash patterns, in paper mm. */
const DASH_MM = {
  hidden: [2, 1],
  axis: [8, 1.5, 1, 1.5],
  /** Modifier for any line weight: an extract duct, a wire run in a ceiling. */
  dashed: [3, 1.2],
} as const;

export const FONT_FAMILY = '"Arial Narrow", "Liberation Sans Narrow", "Roboto Condensed", sans-serif';

export interface DrawingTheme {
  color: boolean;
  ink: string;
  paper: string;
  /** Hatch strokes — masonry is drawn in grey so a cut wall reads lighter than its outline. */
  hatchInk: Record<Material, string>;
  /** Background under each material's hatch: its colour, or plain paper in monochrome. */
  materialFill: Record<Material, string>;
}

const MATERIAL_COLORS: Record<Material, string> = {
  masonry: '#e8c4a0',
  mineralWool: '#fbe7a1',
  stoneWool: '#e2cf9f',
  greyEps: '#c3c8ce',
  eps: palette.slate100,
  xps: '#c7e3f4',
  concrete: palette.slate300,
  timber: '#e3c08f',
};

/** Multiply a `#rrggbb` colour's channels by `factor` (< 1 darkens) — for the shaded faces of a solid. */
export function shadeHex(hex: string, factor: number): string {
  const channel = (offset: number) => {
    const value = Math.round(Number.parseInt(hex.slice(offset, offset + 2), 16) * factor);
    return Math.min(255, Math.max(0, value)).toString(16).padStart(2, '0');
  };
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

/** How much darker a solid's two visible side faces are than its top (which keeps the material colour). */
export const FACE_SHADE = { left: 0.86, right: 0.72 } as const;

export function createTheme(color: boolean): DrawingTheme {
  const hatchInk = Object.fromEntries(
    MATERIALS.map((material) => [material, material === 'masonry' ? palette.slate500 : '#000000']),
  ) as Record<Material, string>;
  const materialFill = Object.fromEntries(
    MATERIALS.map((material) => [material, color ? MATERIAL_COLORS[material] : '#ffffff']),
  ) as Record<Material, string>;
  return { color, ink: '#000000', paper: '#ffffff', hatchInk, materialFill };
}

/**
 * Inline style for something drawn in a model colour (a zone's loop, a circuit's wire):
 * the colour itself on a colour sheet, nothing — so the role's black applies — in monochrome.
 */
export function modelStroke(theme: DrawingTheme, color: string | undefined): string | undefined {
  return theme.color && color ? `stroke:${color}` : undefined;
}

/** Colours the colour sheet gives to whole systems, reused from the canvas tokens. */
export const SYSTEM_COLORS = {
  supplyAir: canvas.ventSupply,
  extractAir: canvas.ventExtract,
  manifold: canvas.manifoldStroke,
} as const;

export function systemStroke(theme: DrawingTheme, system: keyof typeof SYSTEM_COLORS): string | undefined {
  return modelStroke(theme, SYSTEM_COLORS[system]);
}

/** The sheet's stylesheet, with every paper size multiplied out into user units (building mm). */
export function styleSheet(theme: DrawingTheme, scale: number): string {
  const u = (mm: number) => `${num(mm * scale)}px`;
  const dash = (pattern: readonly number[]) => pattern.map((mm) => num(mm * scale)).join(' ');
  const rules: string[] = [];

  for (const [role, weight] of Object.entries(LINE_WEIGHTS_MM)) {
    rules.push(`.ln-${role}{stroke:${theme.ink};stroke-width:${u(weight)};stroke-linejoin:round;stroke-linecap:butt}`);
  }
  rules.push(`.ln-hidden{stroke-dasharray:${dash(DASH_MM.hidden)}}`);
  rules.push(`.ln-axis{stroke-dasharray:${dash(DASH_MM.axis)}}`);
  rules.push(`.dashed{stroke-dasharray:${dash(DASH_MM.dashed)}}`);

  rules.push('.f-none{fill:none}');
  rules.push(`.f-paper{fill:${theme.paper}}`);
  rules.push(`.f-ink{fill:${theme.ink}}`);
  for (const [material, fill] of Object.entries(theme.materialFill)) {
    rules.push(`.fb-${material}{fill:${fill}}`);
    rules.push(`.fh-${material}{fill:url(#hatch-${material})}`);
    rules.push(`.fb-${material}-l{fill:${shadeHex(fill, FACE_SHADE.left)}}`);
    rules.push(`.fb-${material}-r{fill:${shadeHex(fill, FACE_SHADE.right)}}`);
  }
  for (const [material, ink] of Object.entries(theme.hatchInk)) {
    rules.push(`.hl-${material}{stroke:${ink};fill:none;stroke-width:${u(LINE_WEIGHTS_MM.thin * 0.7)}}`);
    rules.push(`.hd-${material}{fill:${ink};stroke:none}`);
  }

  rules.push(`.tx{font-family:${FONT_FAMILY};fill:${theme.ink};stroke:none}`);
  rules.push('.tx-label{text-transform:uppercase}');
  rules.push('.tx-value{text-transform:none}');
  rules.push('.tx-bold{font-weight:bold}');
  for (const [size, mm] of Object.entries(TEXT_SIZES_MM)) {
    rules.push(`.fs-${size}{font-size:${u(mm)}}`);
  }
  return rules.join('');
}
