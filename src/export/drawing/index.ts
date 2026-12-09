import { DrawContext } from './context';
import { composePlanSheet } from './layout';
import { buildAxonometricPlan } from './sheets/axonometric';
import { buildSchedulePlan } from './sheets/construction';
import { buildElectricalPlan } from './sheets/electrical';
import { buildHeatingPlan } from './sheets/heating';
import { buildVentilationPlan } from './sheets/ventilation';
import { createTheme } from './theme';
import type { DrawingSource, RenderedSheet, SheetOptions, Translate } from './types';

export type { DrawingSource, RenderedSheet, SheetKind, SolidView, SheetOptions, TitleBlockFields, PaperSize } from './types';
export { EMPTY_TITLE_BLOCK, SHEET_KINDS, STANDARD_SCALES } from './types';
export { buildPrintDocument } from './print';

/**
 * Render one drawing sheet of the current design as a standalone SVG document.
 * Pure: the same source, options and translations always give the same string.
 */
export function renderDrawingSheet(source: DrawingSource, options: SheetOptions, t: Translate): RenderedSheet {
  const ctx = new DrawContext(1, createTheme(options.color), t, options.locale);
  const build = {
    heating: buildHeatingPlan,
    ventilation: buildVentilationPlan,
    electrical: buildElectricalPlan,
    axonometric: buildAxonometricPlan,
    schedule: buildSchedulePlan,
  }[options.kind];
  const plan = build(ctx, source, options);
  return composePlanSheet(plan, options, t);
}
