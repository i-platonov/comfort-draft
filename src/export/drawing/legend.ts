import type { DrawContext } from './context';
import type { Material } from './hatches';
import { hatchRegion, materialBackground } from './hatches';
import { line, rect, rings } from './primitives';
import type { LineRole } from './theme';
import type { TableRow, TableSpec } from './table';
import type { Box } from './types';

/**
 * The legend: one row per kind of thing drawn on the sheet — a swatch, its position
 * number (the one its callout circle shows) and a description. Sheets build the item list
 * from what they actually drew, so the legend never lists a layer that isn't there.
 */
export interface LegendItem {
  position: string;
  description: string;
  swatch: (inner: Box, scale: number) => string;
}

/** A material sample: its background, its hatch over it, and the cut outline. */
export function hatchSwatch(material: Material, role: LineRole = 'cut'): (inner: Box, scale: number) => string {
  return (inner, scale) => {
    const ring = [
      [
        { x: inner.x, y: inner.y },
        { x: inner.x + inner.w, y: inner.y },
        { x: inner.x + inner.w, y: inner.y + inner.h },
        { x: inner.x, y: inner.y + inner.h },
      ],
    ];
    return rings(ring, { fill: materialBackground(material) }) + hatchRegion(ring, material, scale) + rect(inner, { role });
  };
}

/** A line sample across the middle of the cell; `offsets` draws parallel lines (e.g. a pipe pair). */
export function lineSwatch(role: LineRole, style?: string, offsets: number[] = [0], extraClass?: string): (inner: Box) => string {
  return (inner) =>
    offsets
      .map((offset) => {
        const y = inner.y + inner.h / 2 + offset;
        return line({ x: inner.x, y }, { x: inner.x + inner.w, y }, { role, style, extraClass });
      })
      .join('');
}

export const LEGEND_COLUMNS_MM = { swatch: 20, position: 10 };

export function legendSpec(ctx: DrawContext, items: LegendItem[], widthMm: number): TableSpec {
  const t = ctx.t;
  const header = (key: string) => ({ align: 'middle' as const, lines: [{ text: t(`drawing.legend.${key}`), size: 'small' as const, kind: 'label' as const, bold: true }] });
  const rows: TableRow[] = [
    { heightMm: 7, cells: [{ span: 3, lines: [{ text: t('drawing.legend.title'), size: 'heading', kind: 'label', bold: true }] }] },
    { heightMm: 5, cells: [header('symbol'), header('position'), header('description')] },
    ...items.map((item) => ({
      heightMm: 7,
      cells: [
        { swatch: item.swatch },
        { align: 'middle' as const, lines: [{ text: item.position, size: 'label' as const, kind: 'value' as const }] },
        { lines: [{ text: item.description, size: 'small' as const, kind: 'label' as const }] },
      ],
    })),
  ];
  return {
    columnsMm: [LEGEND_COLUMNS_MM.swatch, LEGEND_COLUMNS_MM.position, widthMm - LEGEND_COLUMNS_MM.swatch - LEGEND_COLUMNS_MM.position],
    rows,
  };
}
