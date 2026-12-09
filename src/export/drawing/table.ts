import type { DrawContext } from './context';
import type { TextAnchor, TextKind } from './primitives';
import { baselineForMiddle, line, rect, text, truncateToWidth } from './primitives';
import type { TextSize } from './theme';
import { TEXT_SIZES_MM } from './theme';
import type { Box, Point } from './types';

/**
 * A bordered table — the one layout the title block, legend and schedules share.
 * Widths and heights are given in paper mm; output is in user units.
 */

export interface CellLine {
  text: string;
  size?: TextSize;
  kind?: TextKind;
  bold?: boolean;
  /** Extra letter spacing, paper mm. */
  letterSpacingMm?: number;
}

export interface TableCell {
  lines?: CellLine[];
  /** Small caption in the cell's top-left corner, the field name over a value. */
  caption?: string;
  span?: number;
  align?: TextAnchor;
  /** Draws a swatch into the cell's inner box instead of text. */
  swatch?: (inner: Box, scale: number) => string;
}

export interface TableRow {
  heightMm: number;
  cells: TableCell[];
}

export interface TableSpec {
  columnsMm: number[];
  rows: TableRow[];
}

const CELL_PAD_MM = 1;
const SHRINK_ORDER: TextSize[] = ['title', 'heading', 'label', 'small', 'tiny'];

export function tableWidthMm(spec: TableSpec): number {
  return spec.columnsMm.reduce((sum, width) => sum + width, 0);
}

export function tableHeightMm(spec: TableSpec): number {
  return spec.rows.reduce((sum, row) => sum + row.heightMm, 0);
}

/** Largest size, from the requested one down, at which the line fits; truncates if none does. */
function fitLine(ctx: DrawContext, cellLine: CellLine, maxWidth: number, maxHeight: number): { content: string; size: TextSize } {
  const kind = cellLine.kind ?? 'value';
  const requested = cellLine.size ?? 'label';
  const candidates = SHRINK_ORDER.slice(SHRINK_ORDER.indexOf(requested)).filter((size) => ctx.p(TEXT_SIZES_MM[size]) <= maxHeight || size === 'tiny');
  const spacing = ctx.p(cellLine.letterSpacingMm ?? 0);
  for (const size of candidates) {
    if (ctx.textWidth(cellLine.text, size, kind === 'label', spacing) <= maxWidth) return { content: cellLine.text, size };
  }
  const size = candidates[candidates.length - 1] ?? 'tiny';
  ctx.issues.push(`Table cell "${cellLine.text}" was shortened to fit`);
  return { content: truncateToWidth(ctx, cellLine.text, maxWidth, size, kind), size };
}

export function renderTable(ctx: DrawContext, origin: Point, spec: TableSpec, group: string): { svg: string; box: Box } {
  const width = ctx.p(tableWidthMm(spec));
  const height = ctx.p(tableHeightMm(spec));
  const pad = ctx.p(CELL_PAD_MM);
  const parts: string[] = [rect({ x: origin.x, y: origin.y, w: width, h: height }, { role: 'outline', fill: 'paper' })];
  const columnX = [origin.x];
  for (const columnWidth of spec.columnsMm) columnX.push(columnX[columnX.length - 1] + ctx.p(columnWidth));

  let y = origin.y;
  spec.rows.forEach((row, rowIndex) => {
    const rowHeight = ctx.p(row.heightMm);
    if (rowIndex > 0) parts.push(line({ x: origin.x, y }, { x: origin.x + width, y }, { role: 'thin' }));
    let column = 0;
    row.cells.forEach((cell, cellIndex) => {
      const span = cell.span ?? 1;
      const x0 = columnX[column];
      const x1 = columnX[Math.min(column + span, spec.columnsMm.length)];
      if (column > 0) parts.push(line({ x: x0, y }, { x: x0, y: y + rowHeight }, { role: 'thin' }));
      const cellGroup = `${group}-r${rowIndex}c${cellIndex}`;
      const inner: Box = { x: x0 + pad, y: y + pad, w: x1 - x0 - 2 * pad, h: rowHeight - 2 * pad };

      let contentTop = inner.y;
      if (cell.caption) {
        const captionSize: TextSize = 'tiny';
        const caption = truncateToWidth(ctx, cell.caption, inner.w, captionSize, 'label');
        parts.push(text(ctx, caption, { x: inner.x, y: inner.y + ctx.fontSize(captionSize) * 0.8 }, { size: captionSize, kind: 'label', group: cellGroup }));
        contentTop = inner.y + ctx.fontSize(captionSize) * 1.15;
      }
      if (cell.swatch) parts.push(cell.swatch(inner, ctx.scale));

      const lines = cell.lines ?? [];
      if (lines.length > 0) {
        const available = { h: inner.y + inner.h - contentTop };
        const fitted = lines.map((cellLine) => ({ cellLine, ...fitLine(ctx, cellLine, inner.w, available.h / lines.length * 1.1) }));
        const lineHeights = fitted.map((entry) => ctx.fontSize(entry.size) * 1.25);
        const block = lineHeights.reduce((sum, h) => sum + h, 0);
        let cursor = contentTop + (available.h - block) / 2;
        const align = cell.align ?? 'start';
        const anchorX = align === 'start' ? inner.x : align === 'middle' ? (inner.x + inner.x + inner.w) / 2 : inner.x + inner.w;
        fitted.forEach((entry, index) => {
          const middle = cursor + lineHeights[index] / 2;
          parts.push(
            text(ctx, entry.content, { x: anchorX, y: baselineForMiddle(ctx, entry.size, middle) }, {
              size: entry.size,
              kind: entry.cellLine.kind ?? 'value',
              anchor: align,
              bold: entry.cellLine.bold,
              letterSpacing: entry.cellLine.letterSpacingMm ? ctx.p(entry.cellLine.letterSpacingMm) : undefined,
              group: cellGroup,
            }),
          );
          cursor += lineHeights[index];
        });
      }
      column += span;
    });
    y += rowHeight;
  });

  return { svg: parts.join(''), box: { x: origin.x, y: origin.y, w: width, h: height } };
}
