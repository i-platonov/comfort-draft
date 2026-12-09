import type { CalloutTarget } from './annotations';
import { CALLOUT_RADIUS_MM, NORTH_ARROW_SIZE_MM, layoutCallouts, northArrow, renderCallouts } from './annotations';
import { DrawContext } from './context';
import { measureDimensionBand, renderDimensionChains } from './dimensions';
import type { Material } from './hatches';
import type { LegendItem } from './legend';
import { legendSpec } from './legend';
import { line, rect, text } from './primitives';
import { TITLE_BLOCK_WIDTH_MM, PAPER_MM, frameBoxMm, renderFrame, renderTitleBlock, titleBlockHeightMm, titleBlockSpecs } from './sheet';
import { el, escapeXml, num } from './svg';
import type { TableSpec } from './table';
import { renderTable, tableHeightMm, tableWidthMm } from './table';
import { createTheme, styleSheet } from './theme';
import type { Box, Point, RenderedSheet, SheetOptions, Translate } from './types';
import { STANDARD_SCALES } from './types';

/**
 * Turns one plan view into a finished sheet: picks the scale and where the tables go,
 * places the drawing, its dimension chains, callouts and view title, then the legend,
 * schedules and title block — and checks the result for overlaps.
 *
 * The sheet is a window laid over the model: the model's geometry is drawn at its own
 * coordinates and the viewBox is positioned around it, so nothing is transformed and
 * 1 user unit stays 1 building mm everywhere.
 */

export interface CalloutRequest {
  label: string;
  /** Points on the item, best first; the first whose leader doesn't run into a label is used. */
  candidates: Point[];
}

export interface PlanSheet {
  /** Extent of everything drawn, model mm. */
  bounds: Box;
  /** Station lists for the chains above and left of the drawing, innermost tier first. */
  chains: { top: number[][]; left: number[][] };
  materials: Material[];
  drawGeometry: (ctx: DrawContext) => string;
  /** Labels inside the drawing (room tags), placed clear of the callout leaders given. */
  drawLabels: (ctx: DrawContext, avoid: Array<{ a: Point; b: Point }>) => string;
  callouts: CalloutRequest[];
  /**
   * Symbols drawn at paper size (valves, sockets, boards): callout leaders route around
   * them and no text may cover them. A leader may still start on the symbol it names.
   */
  obstacles?: (ctx: DrawContext) => Array<{ box: Box; label: string }>;
  legend: LegendItem[];
  /** Schedules for the sheet, built for a given table width in paper mm. */
  schedules: (ctx: DrawContext, widthMm: number) => TableSpec[];
  /** Natural width of the schedules when they sit in the bottom band, paper mm. */
  scheduleWidthMm: number;
  /** Draw the north arrow beside the view title; true unless the view has no single north (default true). */
  northArrow?: boolean;
  /** False for a sheet of tables with no drawing: its title block shows no scale. Default true. */
  scaled?: boolean;
  /** How far the north arrow is turned clockwise from pointing up the sheet, degrees. */
  northOffsetDeg?: number;
  viewTitle: string;
  title: string;
  subtitle: string;
}

/**
 * Where the schedules and legend go:
 * - `side`: a column above the title block, as wide as it, drawing to the left;
 * - `bottom`: a band left of the title block, drawing above;
 * - `left`: a column down the frame's left edge, drawing between it and the title block's column;
 * - `columns`: for a sheet of tables with no drawing — the tables flow down columns across the
 *   sheet, left to right, each column stopping above the title block where it would meet it.
 */
type Mode = 'side' | 'bottom' | 'left' | 'columns';

const GAP_MM = 4;
const AREA_INSET_MM = 5;
const VIEW_TITLE_GAP_MM = 7;
const VIEW_TITLE_ROW_MM = NORTH_ARROW_SIZE_MM + 2;
const CALLOUT_ELBOW_MM = 4;
const CALLOUT_COLUMN_MM = 10;
const LEGEND_BOTTOM_WIDTH_MM = 110;
/** Narrower than this, a stacked schedule can't hold its columns. */
const MIN_STACKED_TABLE_WIDTH_MM = 75;

interface Arrangement {
  scale: number;
  mode: Mode;
  fits: boolean;
  /** Paper mm. */
  drawingArea: Box;
  content: Box;
  geometryOrigin: Point;
  topBand: number;
  leftBand: number;
  blocks: Array<{ spec: TableSpec; at: Point }>;
  titleBlockSpecs: ReturnType<typeof titleBlockSpecs>;
}

function arrange(plan: PlanSheet, options: SheetOptions, t: Translate, scale: number, mode: Mode): Arrangement {
  const ctx = new DrawContext(scale, createTheme(options.color), t, options.locale);
  const frame = frameBoxMm(options.paper);
  const tbSpecs = titleBlockSpecs(ctx, options.titleBlock, { title: plan.title, subtitle: plan.subtitle, scaleText: plan.scaled === false ? '–' : `1:${scale}`, date: options.date });
  const tbHeight = titleBlockHeightMm(tbSpecs);

  const right = frame.x + frame.w;
  const bottom = frame.y + frame.h;
  const buildSpecs = (scheduleWidth: number, legendWidth: number): TableSpec[] => [
    ...plan.schedules(ctx, scheduleWidth),
    ...(plan.legend.length > 0 ? [legendSpec(ctx, plan.legend, legendWidth)] : []),
  ];

  const blocks: Array<{ spec: TableSpec; at: Point }> = [];
  let drawingArea: Box;
  let blocksFit: boolean;
  if (mode === 'columns') {
    const columnWidth = Math.min(plan.scheduleWidthMm, (frame.w - GAP_MM) / 2);
    const titleBlockLeft = right - TITLE_BLOCK_WIDTH_MM;
    // A column that reaches over the title block has to stop above it.
    const columnBottom = (x: number) => (x + columnWidth > titleBlockLeft ? bottom - tbHeight - GAP_MM : bottom);
    let x = frame.x;
    let y = frame.y;
    blocksFit = true;
    for (const spec of buildSpecs(columnWidth, columnWidth)) {
      const height = tableHeightMm(spec);
      if (y + height > columnBottom(x) && y > frame.y) {
        x += columnWidth + GAP_MM;
        y = frame.y;
      }
      blocks.push({ spec, at: { x, y } });
      if (x + columnWidth > right + 0.01 || y + height > columnBottom(x) + 0.01) blocksFit = false;
      y += height + GAP_MM;
    }
    drawingArea = { x: frame.x, y: frame.y, w: frame.w, h: frame.h };
  } else if (mode === 'side') {
    // A column as wide as the title block, stacked down from the top of the frame.
    let y = frame.y;
    for (const spec of buildSpecs(TITLE_BLOCK_WIDTH_MM, TITLE_BLOCK_WIDTH_MM)) {
      blocks.push({ spec, at: { x: right - tableWidthMm(spec), y } });
      y += tableHeightMm(spec) + GAP_MM;
    }
    blocksFit = y <= bottom - tbHeight;
    drawingArea = { x: frame.x + AREA_INSET_MM, y: frame.y + AREA_INSET_MM, w: frame.w - TITLE_BLOCK_WIDTH_MM - 2 * AREA_INSET_MM, h: frame.h - 2 * AREA_INSET_MM };
  } else if (mode === 'left') {
    const columnWidth = Math.min(plan.scheduleWidthMm, frame.w - TITLE_BLOCK_WIDTH_MM - GAP_MM);
    let y = frame.y;
    for (const spec of buildSpecs(columnWidth, columnWidth)) {
      blocks.push({ spec, at: { x: frame.x, y } });
      y += tableHeightMm(spec) + GAP_MM;
    }
    blocksFit = y - GAP_MM <= bottom && columnWidth >= MIN_STACKED_TABLE_WIDTH_MM;
    const left = frame.x + columnWidth + GAP_MM;
    drawingArea = { x: left + AREA_INSET_MM, y: frame.y + AREA_INSET_MM, w: right - left - 2 * AREA_INSET_MM, h: frame.h - tbHeight - 2 * AREA_INSET_MM };
  } else {
    // A band along the bottom, left of the title block: side by side if they fit, else
    // stacked and narrowed to the room there is.
    const available = frame.w - TITLE_BLOCK_WIDTH_MM - GAP_MM;
    const natural = buildSpecs(plan.scheduleWidthMm, LEGEND_BOTTOM_WIDTH_MM);
    const rowWidth = natural.reduce((sum, spec) => sum + tableWidthMm(spec), 0) + GAP_MM * Math.max(0, natural.length - 1);
    let band = tbHeight;
    const blockRight = right - TITLE_BLOCK_WIDTH_MM - GAP_MM;
    if (rowWidth <= available) {
      let x = blockRight;
      for (const spec of natural) {
        x -= tableWidthMm(spec);
        blocks.push({ spec, at: { x, y: bottom - tableHeightMm(spec) } });
        x -= GAP_MM;
        band = Math.max(band, tableHeightMm(spec));
      }
      blocksFit = true;
    } else {
      const stacked = buildSpecs(Math.min(plan.scheduleWidthMm, available), Math.min(LEGEND_BOTTOM_WIDTH_MM, available));
      let y = bottom;
      for (const spec of [...stacked].reverse()) {
        y -= tableHeightMm(spec);
        blocks.unshift({ spec, at: { x: blockRight - tableWidthMm(spec), y } });
        y -= GAP_MM;
      }
      band = Math.max(band, bottom - y - GAP_MM);
      blocksFit = available >= MIN_STACKED_TABLE_WIDTH_MM;
    }
    drawingArea = { x: frame.x + AREA_INSET_MM, y: frame.y + AREA_INSET_MM, w: frame.w - 2 * AREA_INSET_MM, h: frame.h - band - 2 * AREA_INSET_MM };
  }

  const topBand = measureDimensionBand(ctx, 'top', plan.chains.top) / scale;
  const leftBand = measureDimensionBand(ctx, 'left', plan.chains.left) / scale;
  const rightBand = plan.callouts.length > 0 ? CALLOUT_ELBOW_MM + CALLOUT_COLUMN_MM + CALLOUT_RADIUS_MM + 1 : 0;
  // Wide enough for the view title and the north arrow beside it, however small the plan.
  const hasViewTitle = plan.viewTitle !== '';
  const titleRowWidth = hasViewTitle ? ctx.textWidth(plan.viewTitle, 'heading', true) / scale + GAP_MM + NORTH_ARROW_SIZE_MM : 0;
  const width = Math.max(leftBand + plan.bounds.w / scale + rightBand, leftBand + titleRowWidth);
  const height = topBand + plan.bounds.h / scale + (hasViewTitle ? VIEW_TITLE_GAP_MM + VIEW_TITLE_ROW_MM : 0);
  const content: Box = {
    x: drawingArea.x + (drawingArea.w - width) / 2,
    y: drawingArea.y + (drawingArea.h - height) / 2,
    w: width,
    h: height,
  };
  return {
    scale,
    mode,
    fits: blocksFit && width <= drawingArea.w && height <= drawingArea.h,
    drawingArea,
    content,
    geometryOrigin: { x: content.x + leftBand, y: content.y + topBand },
    topBand,
    leftBand,
    blocks,
    titleBlockSpecs: tbSpecs,
  };
}

function chooseArrangement(plan: PlanSheet, options: SheetOptions, t: Translate): { arrangement: Arrangement; issue?: string } {
  const scales = options.scale === 'auto' ? [...STANDARD_SCALES] : [options.scale];
  for (const scale of scales) {
    const modes: Mode[] = plan.scaled === false ? ['columns'] : ['side', 'bottom', 'left'];
    const options2 = modes.map((mode) => arrange(plan, options, t, scale, mode)).filter((a) => a.fits);
    if (options2.length > 0) {
      // Prefer the arrangement leaving the most room around the drawing.
      const slack = (a: Arrangement) => Math.min(a.drawingArea.w - a.content.w, a.drawingArea.h - a.content.h);
      return { arrangement: options2.sort((a, b) => slack(b) - slack(a))[0] };
    }
  }
  const scale = scales[scales.length - 1];
  return {
    arrangement: arrange(plan, options, t, scale, plan.scaled === false ? 'columns' : 'side'),
    issue: `The drawing does not fit ${options.paper} at 1:${scale}`,
  };
}

/**
 * Pick each callout's target: the first candidate at a height no other target uses, so
 * level leader runs never overlap. Room tags are placed afterwards, clear of these runs.
 */
function pickCalloutTargets(ctx: DrawContext, requests: CalloutRequest[], elbowX: number): CalloutTarget[] {
  const chosen: CalloutTarget[] = [];
  const minDy = ctx.p(2.5);
  const clear = (point: Point) =>
    chosen.every((other) => Math.abs(other.point.y - point.y) >= minDy) &&
    // The level run to the callout column mustn't cross a symbol or label already placed.
    !ctx.texts.some((placed) => !boxContains(placed.box, point) && segmentHitsBox(point, { x: elbowX, y: point.y }, placed.box));
  // The most constrained item picks first, so a small part with few candidate points
  // isn't left with none after a long pipe has taken the clear heights.
  const ordered = [...requests].sort((a, b) => a.candidates.length - b.candidates.length);
  for (const request of ordered) {
    const point = request.candidates.find(clear);
    if (point) chosen.push({ label: request.label, point });
    else if (request.candidates.length > 0) ctx.issues.push(`Callout ${request.label}: no clear spot for its leader`);
  }
  return chosen;
}

function boxContains(box: Box, point: Point): boolean {
  return point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y && point.y <= box.y + box.h;
}

function boxesOverlap(a: Box, b: Box, tolerance: number): boolean {
  return a.x + tolerance < b.x + b.w && b.x + tolerance < a.x + a.w && a.y + tolerance < b.y + b.h && b.y + tolerance < a.y + a.h;
}

function segmentHitsBox(a: Point, b: Point, box: Box): boolean {
  // Liang–Barsky clip against the box.
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const checks: Array<[number, number]> = [
    [-dx, a.x - box.x],
    [dx, box.x + box.w - a.x],
    [-dy, a.y - box.y],
    [dy, box.y + box.h - a.y],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
      if (t0 > t1) return false;
    }
  }
  return true;
}

/** Every text must stay inside the frame and clear of every other text and leader. */
export function findLayoutIssues(ctx: DrawContext, frame: Box): string[] {
  const issues: string[] = [];
  const tolerance = ctx.p(0.15);
  for (const placed of ctx.texts) {
    const { box } = placed;
    if (box.x < frame.x || box.y < frame.y || box.x + box.w > frame.x + frame.w || box.y + box.h > frame.y + frame.h) {
      issues.push(`Text "${placed.text}" runs outside the frame`);
    }
  }
  for (let i = 0; i < ctx.texts.length; i++) {
    for (let j = i + 1; j < ctx.texts.length; j++) {
      const a = ctx.texts[i];
      const b = ctx.texts[j];
      if (a.group !== b.group && boxesOverlap(a.box, b.box, tolerance)) issues.push(`Text "${a.text}" overlaps "${b.text}"`);
    }
  }
  for (const leader of ctx.leaders) {
    for (const placed of ctx.texts) {
      // A leader starts on the thing it names, which may be a symbol registered as an obstacle.
      if (placed.group === leader.group || boxContains(placed.box, leader.a)) continue;
      const shrunk = { x: placed.box.x + tolerance, y: placed.box.y + tolerance, w: placed.box.w - 2 * tolerance, h: placed.box.h - 2 * tolerance };
      if (segmentHitsBox(leader.a, leader.b, shrunk)) issues.push(`A leader crosses text "${placed.text}"`);
    }
  }
  return issues;
}

export function composePlanSheet(plan: PlanSheet, options: SheetOptions, t: Translate): RenderedSheet {
  const { arrangement, issue } = chooseArrangement(plan, options, t);
  const { scale } = arrangement;
  const theme = createTheme(options.color);
  const ctx = new DrawContext(scale, theme, t, options.locale);
  if (issue) ctx.issues.push(issue);

  const paper = PAPER_MM[options.paper];
  // Model coordinates of the sheet's top-left corner: the geometry's top-left lands on the
  // arrangement's geometry origin.
  const origin = { x: plan.bounds.x - arrangement.geometryOrigin.x * scale, y: plan.bounds.y - arrangement.geometryOrigin.y * scale };
  const at = (paperPoint: Point): Point => ({ x: origin.x + paperPoint.x * scale, y: origin.y + paperPoint.y * scale });
  const sheetBox: Box = { x: origin.x, y: origin.y, w: paper.w * scale, h: paper.h * scale };
  const frameMm = frameBoxMm(options.paper);
  const frame: Box = { ...at(frameMm), w: frameMm.w * scale, h: frameMm.h * scale };

  const geometry = plan.drawGeometry(ctx);
  const bounds = plan.bounds;
  const elbowX = bounds.x + bounds.w + ctx.p(CALLOUT_ELBOW_MM);
  (plan.obstacles?.(ctx) ?? []).forEach((obstacle, index) => ctx.registerText(obstacle.box, obstacle.label, `symbol-${index}`));
  const targets = pickCalloutTargets(ctx, plan.callouts, elbowX);
  const labels = plan.drawLabels(
    ctx,
    targets.map((target) => ({ a: target.point, b: { x: elbowX, y: target.point.y } })),
  );

  const chains =
    renderDimensionChains(ctx, 'top', plan.chains.top, bounds.y).svg + renderDimensionChains(ctx, 'left', plan.chains.left, bounds.x).svg;

  let callouts = '';
  if (targets.length > 0) {
    const column = {
      elbowX,
      circleX: elbowX + ctx.p(CALLOUT_COLUMN_MM),
      minY: at(arrangement.content).y + ctx.p(CALLOUT_RADIUS_MM),
      maxY: bounds.y + bounds.h,
    };
    callouts = renderCallouts(ctx, layoutCallouts(ctx, targets, column), column);
  }

  // View title, underlined, with the scale beside it and the north arrow at the row's right end.
  const titleY = bounds.y + bounds.h + ctx.p(VIEW_TITLE_GAP_MM) + ctx.fontSize('heading');
  const titleX = bounds.x;
  const titleWidth = ctx.textWidth(plan.viewTitle, 'heading', true);
  const scaleLabel = `${t('drawing.scaleAbbrev')} 1:${scale}`;
  const contentRight = at(arrangement.content).x + arrangement.content.w * scale;
  const arrowCentre = { x: contentRight - ctx.p(NORTH_ARROW_SIZE_MM / 2), y: bounds.y + bounds.h + ctx.p(VIEW_TITLE_GAP_MM + NORTH_ARROW_SIZE_MM / 2) };
  const viewTitle = plan.viewTitle === '' ? '' :
    text(ctx, plan.viewTitle, { x: titleX, y: titleY }, { size: 'heading', kind: 'label', bold: true, group: 'view-title' }) +
    line({ x: titleX, y: titleY + ctx.p(1.2) }, { x: titleX + titleWidth, y: titleY + ctx.p(1.2) }, { role: 'outline' }) +
    text(ctx, scaleLabel, { x: titleX, y: titleY + ctx.p(1.2) + ctx.fontSize('label') * 1.4 }, { size: 'label', kind: 'value', group: 'view-scale' }) +
    (plan.northArrow === false ? '' : northArrow(ctx, arrowCentre, plan.northOffsetDeg ?? 0));

  const tables = arrangement.blocks.map((block, index) => renderTable(ctx, at(block.at), block.spec, `table-${index}`).svg).join('');
  const titleBlock = renderTitleBlock(ctx, arrangement.titleBlockSpecs, at({ x: frameMm.x + frameMm.w, y: frameMm.y + frameMm.h })).svg;
  const frameSvg = renderFrame(ctx, options.paper, origin);

  const issues = [...ctx.issues, ...findLayoutIssues(ctx, frame)];

  const svg = el(
    'svg',
    {
      xmlns: 'http://www.w3.org/2000/svg',
      width: `${paper.w}mm`,
      height: `${paper.h}mm`,
      viewBox: `${num(sheetBox.x)} ${num(sheetBox.y)} ${num(sheetBox.w)} ${num(sheetBox.h)}`,
    },
    [
      el('title', {}, escapeXml(`${plan.title} – ${plan.subtitle}`)),
      el('style', {}, styleSheet(theme, scale)),
      rect(sheetBox, { fill: 'paper' }),
      el('g', { id: 'geometry' }, geometry),
      el('g', { id: 'dimensions' }, chains),
      el('g', { id: 'labels' }, labels),
      el('g', { id: 'callouts' }, callouts),
      el('g', { id: 'view-title' }, viewTitle),
      el('g', { id: 'tables' }, tables + titleBlock),
      el('g', { id: 'frame' }, frameSvg),
    ],
  );

  return { svg, scale, fits: !issue, paperWidthMm: paper.w, paperHeightMm: paper.h, issues };
}
