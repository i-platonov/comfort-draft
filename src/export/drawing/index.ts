import { DrawContext } from './context';
import { composePlanSheet } from './layout';
import { buildHeatingPlan } from './sheets/heating';
import { createTheme } from './theme';
import type { DrawingSource, RenderedSheet, SheetOptions, Translate } from './types';

export type { DrawingSource, RenderedSheet, SheetKind, SheetOptions, TitleBlockFields, PaperSize } from './types';
export { EMPTY_TITLE_BLOCK, STANDARD_SCALES } from './types';
export { buildPrintDocument } from './print';

/**
 * Render one drawing sheet of the current design as a standalone SVG document.
 * Pure: the same source, options and translations always give the same string.
 */
export function renderDrawingSheet(source: DrawingSource, options: SheetOptions, t: Translate): RenderedSheet {
  const ctx = new DrawContext(1, createTheme(options.color), t, options.locale);
  const plan = buildHeatingPlan(ctx, source);
  return composePlanSheet(plan, options, t);
}
