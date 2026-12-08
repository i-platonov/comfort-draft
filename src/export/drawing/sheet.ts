import type { DrawContext } from './context';
import { rect } from './primitives';
import type { TableSpec } from './table';
import { renderTable, tableHeightMm } from './table';
import type { Box, PaperSize, Point, TitleBlockFields } from './types';

/** Landscape paper sizes, mm. */
export const PAPER_MM: Record<PaperSize, { w: number; h: number }> = {
  A4: { w: 297, h: 210 },
  A3: { w: 420, h: 297 },
};

/** Frame margins, mm: a wider left edge for binding/filing (ČSN EN ISO 5457). */
export const FRAME_MARGIN_MM = { left: 20, top: 10, right: 10, bottom: 10 };
/** The thin outer line of the double border sits this far outside the thick frame. */
const OUTER_BORDER_GAP_MM = 2;

/** ISO 7200 title block width. */
export const TITLE_BLOCK_WIDTH_MM = 180;

/** The drawing frame, paper mm. */
export function frameBoxMm(paper: PaperSize): Box {
  const size = PAPER_MM[paper];
  return {
    x: FRAME_MARGIN_MM.left,
    y: FRAME_MARGIN_MM.top,
    w: size.w - FRAME_MARGIN_MM.left - FRAME_MARGIN_MM.right,
    h: size.h - FRAME_MARGIN_MM.top - FRAME_MARGIN_MM.bottom,
  };
}

/** Double border: a thin outer line and the thick frame inside it. `origin` is the sheet's top-left corner, user units. */
export function renderFrame(ctx: DrawContext, paper: PaperSize, origin: Point): string {
  const frame = frameBoxMm(paper);
  const gap = OUTER_BORDER_GAP_MM;
  const toUser = (box: Box): Box => ({ x: origin.x + ctx.p(box.x), y: origin.y + ctx.p(box.y), w: ctx.p(box.w), h: ctx.p(box.h) });
  return (
    rect(toUser({ x: frame.x - gap, y: frame.y - gap, w: frame.w + 2 * gap, h: frame.h + 2 * gap }), { role: 'thin' }) +
    rect(toUser(frame), { role: 'frame' })
  );
}

export interface TitleBlockMeta {
  title: string;
  subtitle: string;
  scaleText: string;
  date: string;
}

/** The title block is two stacked tables sharing their edge: the named fields, then the meta row and disclaimer. */
export function titleBlockSpecs(ctx: DrawContext, fields: TitleBlockFields, meta: TitleBlockMeta): [TableSpec, TableSpec] {
  const t = ctx.t;
  const label = (key: string) => ({ lines: [{ text: t(`drawing.titleBlock.${key}`), size: 'small' as const, kind: 'label' as const, bold: true }] });
  const value = (content: string, span = 1) => ({ span, lines: [{ text: content, size: 'label' as const, kind: 'value' as const }] });

  const fieldsTable: TableSpec = {
    columnsMm: [28, 62, 28, 62],
    rows: [
      { heightMm: 7, cells: [label('drawnBy'), value(fields.drawnBy), label('checkedBy'), value(fields.checkedBy)] },
      { heightMm: 7, cells: [label('investor'), value(fields.investor, 3)] },
      { heightMm: 9, cells: [label('project'), value(fields.project, 3)] },
      {
        heightMm: 16,
        cells: [
          label('drawing'),
          {
            span: 3,
            align: 'middle',
            lines: [
              { text: meta.title, size: 'heading', kind: 'label', bold: true },
              { text: meta.subtitle, size: 'label', kind: 'label', letterSpacingMm: 1.4 },
            ],
          },
        ],
      },
    ],
  };

  const metaCell = (key: string, content: string) => ({
    caption: t(`drawing.titleBlock.${key}`),
    align: 'middle' as const,
    lines: [{ text: content, size: 'label' as const, kind: 'value' as const, bold: true }],
  });
  const metaTable: TableSpec = {
    columnsMm: [36, 36, 36, 36, 36],
    rows: [
      {
        heightMm: 10,
        cells: [
          metaCell('jobNumber', fields.jobNumber),
          metaCell('scale', meta.scaleText),
          metaCell('date', meta.date),
          metaCell('drawingNumber', fields.drawingNumber),
          metaCell('copyNumber', fields.copyNumber),
        ],
      },
      { heightMm: 6, cells: [{ span: 5, lines: [{ text: t('drawing.titleBlock.disclaimer'), size: 'tiny', kind: 'value' }] }] },
    ],
  };
  return [fieldsTable, metaTable];
}

export function titleBlockHeightMm(specs: [TableSpec, TableSpec]): number {
  return tableHeightMm(specs[0]) + tableHeightMm(specs[1]);
}

/** Draw the title block with its bottom-right corner on `bottomRight` (user units). */
export function renderTitleBlock(ctx: DrawContext, specs: [TableSpec, TableSpec], bottomRight: Point): { svg: string; box: Box } {
  const width = ctx.p(TITLE_BLOCK_WIDTH_MM);
  const height = ctx.p(titleBlockHeightMm(specs));
  const origin = { x: bottomRight.x - width, y: bottomRight.y - height };
  const top = renderTable(ctx, origin, specs[0], 'title-block-a');
  const bottom = renderTable(ctx, { x: origin.x, y: origin.y + top.box.h }, specs[1], 'title-block-b');
  return { svg: top.svg + bottom.svg, box: { x: origin.x, y: origin.y, w: width, h: height } };
}
