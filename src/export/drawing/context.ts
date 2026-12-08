import type { DrawingTheme, TextSize } from './theme';
import { TEXT_SIZES_MM } from './theme';
import type { Box, Point, Translate } from './types';

/**
 * Text has to be laid out without a DOM to measure it, so widths are estimated from
 * per-character advances of a narrow sans (Arial Narrow), rounded *up*: an estimate a
 * little too wide only costs some white space, one too narrow lets text overlap.
 */
function advanceEm(char: string, caps: boolean): number {
  const c = caps ? char.toUpperCase() : char;
  if (c === ' ') return 0.24;
  if ('MWÆŒ'.includes(c)) return 0.72;
  if ('mw'.includes(c)) return 0.66;
  if ('Iijl|!.,:;\'’'.includes(c)) return 0.22;
  if ('ftr()[]'.includes(c)) return 0.3;
  if ('²³°'.includes(c)) return 0.3;
  if (/[0-9]/.test(c)) return 0.48;
  if (/[\p{Lu}]/u.test(c)) return 0.6;
  if (/[\p{Ll}]/u.test(c)) return 0.48;
  return 0.5;
}

export function estimateTextWidth(text: string, fontSize: number, caps: boolean, letterSpacing = 0): number {
  let em = 0;
  for (const char of text) em += advanceEm(char, caps);
  return em * fontSize + Math.max(0, [...text].length - 1) * letterSpacing;
}

/** Number formatting for the sheet's locale: decimal comma for `cs`/`de`, no grouping. */
export function formatNumber(value: number, decimals: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: false,
  }).format(value);
}

/** A text box placed on the sheet, kept for the overlap and overflow checks. */
export interface PlacedText {
  box: Box;
  text: string;
  /** Texts in the same group may touch (e.g. the lines of one room tag); others must not. */
  group: string;
}

export interface PlacedSegment {
  a: Point;
  b: Point;
  group: string;
}

/** Everything a sheet builder needs: scale, theme, translations, and the collision registry. */
export class DrawContext {
  readonly texts: PlacedText[] = [];
  readonly leaders: PlacedSegment[] = [];
  readonly issues: string[] = [];

  constructor(
    /** Drawing scale 1:N — one paper mm is N user units. */
    readonly scale: number,
    readonly theme: DrawingTheme,
    readonly t: Translate,
    readonly locale: string,
  ) {}

  /** A context with the same settings and an empty registry — for measuring a layout before committing to it. */
  scratch(): DrawContext {
    return new DrawContext(this.scale, this.theme, this.t, this.locale);
  }

  /** Paper millimetres to user units (building mm). */
  p(paperMm: number): number {
    return paperMm * this.scale;
  }

  fontSize(size: TextSize): number {
    return this.p(TEXT_SIZES_MM[size]);
  }

  textWidth(text: string, size: TextSize, caps: boolean, letterSpacing = 0): number {
    return estimateTextWidth(text, this.fontSize(size), caps, letterSpacing);
  }

  fmt(value: number, decimals: number): string {
    return formatNumber(value, decimals, this.locale);
  }

  registerText(box: Box, text: string, group: string): void {
    this.texts.push({ box, text, group });
  }

  registerLeader(a: Point, b: Point, group: string): void {
    this.leaders.push({ a, b, group });
  }
}
