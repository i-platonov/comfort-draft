import { buildingQuantities } from '../../../geometry/buildingQuantities';
import { calculateHeatLoss } from '../../../geometry/heatLoss';
import { exteriorWallIds, isExteriorOpening } from '../../../geometry/exteriorWalls';
import { openingHeightMm, openingSillMm } from '../../../geometry/openingDimensions';
import { summarizeOpenings } from '../../../geometry/openingQuantities';
import { plinthInsulatedWalls } from '../../../geometry/plinthInsulation';
import { wallQuantities } from '../../../geometry/wallQuantities';
import type { DrawContext } from '../context';
import type { PlanSheet } from '../layout';
import type { TableCell, TableRow, TableSpec } from '../table';
import type { DrawingSource } from '../types';

/**
 * The tables on the construction (3D) sheet: every window, outside door and roof window with
 * its size, raise from the floor, area and Uw, and the building's own parameters and quantities.
 */

const ROW_MM = 4.6;

const title = (ctx: DrawContext, key: string, span: number): TableRow => ({
  heightMm: 7,
  cells: [{ span, lines: [{ text: ctx.t(key), size: 'heading', kind: 'label', bold: true }] }],
});

const value = (text: string, align: TableCell['align'] = 'end'): TableCell => ({ align, lines: [{ text, size: 'small', kind: 'value' }] });
const label = (text: string, align: TableCell['align'] = 'start'): TableCell => ({ align, lines: [{ text, size: 'small', kind: 'label' }] });

interface OpeningRow {
  ref: string;
  type: string;
  widthMm: number;
  heightMm: number;
  sillMm: number | null;
  uw?: number;
}

/** The schedule of windows, outside doors and roof windows, or null when there are none. */
export function openingsSchedule(ctx: DrawContext, source: DrawingSource, widthMm: number): TableSpec | null {
  const t = ctx.t;
  const exterior = exteriorWallIds(source.walls);
  const windows = source.openings.filter((opening) => opening.kind === 'window');
  const doors = source.openings.filter((opening) => opening.kind === 'door' && isExteriorOpening(opening, exterior));
  const skylights = source.skylights;
  if (windows.length + doors.length + skylights.length === 0) return null;

  const rows: OpeningRow[] = [
    ...windows.map((opening, i) => ({ ref: `${t('drawing.openings.refWindow')}${i + 1}`, type: t('drawing.openings.window'), widthMm: opening.widthMm, heightMm: openingHeightMm(opening), sillMm: openingSillMm(opening), uw: opening.uw })),
    ...doors.map((opening, i) => ({ ref: `${t('drawing.openings.refDoor')}${i + 1}`, type: t('drawing.openings.outsideDoor'), widthMm: opening.widthMm, heightMm: openingHeightMm(opening), sillMm: openingSillMm(opening), uw: opening.uw })),
    ...skylights.map((skylight, i) => ({ ref: `${t('drawing.openings.refRoofWindow')}${i + 1}`, type: skylight.name || t('drawing.openings.roofWindow'), widthMm: skylight.widthMm, heightMm: skylight.heightMm, sillMm: null, uw: skylight.uw })),
  ];

  const base = [10, 30, 22, 12, 12, 14];
  const sum = base.reduce((a, b) => a + b, 0);
  const columnsMm = base.map((w) => (w * widthMm) / sum);
  const header = (key: string, unit?: string): TableCell => ({
    align: 'middle',
    lines: [
      { text: t(`drawing.openings.${key}`), size: 'small', kind: 'label', bold: true },
      ...(unit ? [{ text: unit, size: 'small' as const, kind: 'value' as const }] : []),
    ],
  });
  const uwText = (uw: number | undefined) => (uw === undefined ? '–' : ctx.fmt(uw, 2));

  const groupRow = (key: 'windows' | 'outsideDoors' | 'roofWindows', items: Array<{ widthMm: number; heightMm: number; uw?: number }>): TableRow | null => {
    if (items.length === 0) return null;
    const summary = summarizeOpenings(items);
    return {
      heightMm: ROW_MM + 0.4,
      cells: [
        { span: 3, lines: [{ text: `${t(`drawing.openings.total.${key}`)} (${summary.count})`, size: 'small', kind: 'label', bold: true }] },
        value(''),
        value(ctx.fmt(summary.areaM2, 2), 'end'),
        { align: 'end', lines: [{ text: summary.meanUw === null ? '–' : `Ø ${ctx.fmt(summary.meanUw, 2)}`, size: 'small', kind: 'value', bold: true }] },
      ],
    };
  };
  const groups = [
    groupRow('windows', windows.map((o) => ({ widthMm: o.widthMm, heightMm: openingHeightMm(o), uw: o.uw }))),
    groupRow('outsideDoors', doors.map((o) => ({ widthMm: o.widthMm, heightMm: openingHeightMm(o), uw: o.uw }))),
    groupRow('roofWindows', skylights),
  ].filter((row): row is TableRow => row !== null);

  return {
    columnsMm,
    rows: [
      title(ctx, 'drawing.openings.title', 6),
      { heightMm: 8, cells: [header('ref'), header('type'), header('size', 'mm'), header('sill', 'mm'), header('area', 'm²'), header('uw', 'W/m²K')] },
      ...rows.map((row) => ({
        heightMm: ROW_MM,
        cells: [
          value(row.ref, 'middle'),
          label(row.type),
          value(`${ctx.fmt(row.widthMm, 0)} × ${ctx.fmt(row.heightMm, 0)}`),
          value(row.sillMm === null ? '–' : ctx.fmt(row.sillMm, 0)),
          value(ctx.fmt((row.widthMm * row.heightMm) / 1e6, 2)),
          value(uwText(row.uw)),
        ],
      })),
      ...groups,
    ],
  };
}

/** The building's own parameters and what they come to: heights, areas, insulation, north. */
export function buildingSchedule(ctx: DrawContext, source: DrawingSource, widthMm: number): TableSpec {
  const t = ctx.t;
  const { construction } = source;
  const plinthIds = new Set(plinthInsulatedWalls(source.walls, construction).map((wall) => wall.id));
  const walls = wallQuantities(source.walls, source.openings, construction.wallHeightMm, construction.soklHeightMm, plinthIds);
  const building = buildingQuantities(source.walls, construction, source.openings);
  const board = (surface: ReturnType<typeof buildingQuantities>['floorInsulation']) =>
    surface
      ? `${t(`insulationMaterial.${surface.board.material}`)} ${ctx.fmt(surface.board.thicknessMm, 0)} mm · ${ctx.fmt(surface.volumeM3, 2)} m³`
      : '–';
  const entries: Array<[string, string]> = [
    ['wallHeight', `${ctx.fmt(construction.wallHeightMm, 0)} mm`],
    ['plinth', `${ctx.fmt(construction.soklHeightMm, 0)} mm`],
    ['plinthInsulation', board(building.plinthInsulation)],
    ...(construction.ringBeam
      ? [
          [
            'ringBeam',
            `${ctx.fmt(construction.ringBeam.heightMm, 0)} mm${
              construction.ringBeam.insulation
                ? ` · ${t(`insulationMaterial.${construction.ringBeam.insulation.material}`)} ${ctx.fmt(construction.ringBeam.insulation.thicknessMm, 0)} mm`
                : ''
            }`,
          ] as [string, string],
        ]
      : []),
    ['wallArea', `${ctx.fmt(walls.wallAreaM2, 2)} m²`],
    ['floorArea', `${ctx.fmt(building.floorAreaM2, 2)} m²`],
    ['floorInsulation', board(building.floorInsulation)],
    ['ceilingArea', `${ctx.fmt(building.ceilingAreaM2, 2)} m²`],
    ['ceilingInsulation', board(building.ceilingInsulation)],
    ['northOffset', `${ctx.fmt(construction.northOffsetDeg, 0)}°`],
  ];
  const labelWidth = widthMm * 0.42;
  return {
    columnsMm: [labelWidth, widthMm - labelWidth],
    rows: [
      title(ctx, 'drawing.building.title', 2),
      ...entries.map(([key, text]): TableRow => ({ heightMm: ROW_MM, cells: [label(t(`drawing.building.${key}`)), value(text, 'start')] })),
    ],
  };
}

/** The design heat loss: each envelope element's area, U and loss, the ventilation loss and the total. Null with no walls. */
export function heatLossSchedule(ctx: DrawContext, source: DrawingSource, widthMm: number): TableSpec | null {
  if (source.walls.length === 0) return null;
  const t = ctx.t;
  const result = calculateHeatLoss({
    walls: source.walls,
    openings: source.openings,
    skylights: source.skylights,
    deflectors: source.deflectors,
    construction: source.construction,
    indoorC: source.designIndoorTempC,
    outdoorC: source.outdoorDesignTempC,
    floorContext: source.floorContext,
  });
  const base = [44, 16, 18, 22];
  const sum = base.reduce((a, b) => a + b, 0);
  const columnsMm = base.map((w) => (w * widthMm) / sum);
  const header = (text: string, unit?: string): TableCell => ({
    align: 'middle',
    lines: [{ text, size: 'small', kind: 'label', bold: true }, ...(unit ? [{ text: unit, size: 'small' as const, kind: 'value' as const }] : [])],
  });
  const bold = (text: string, span: number): TableCell => ({ span, lines: [{ text, size: 'small', kind: 'label', bold: true }] });
  const strong = (text: string): TableCell => ({ align: 'end', lines: [{ text, size: 'small', kind: 'value', bold: true }] });
  const assumed = result.elements.some((element) => element.assumed > 0);
  return {
    columnsMm,
    rows: [
      title(ctx, 'drawing.heatLoss.title', 4),
      { heightMm: 8, cells: [header(t('drawing.heatLoss.element')), header(t('drawing.heatLoss.area'), 'm²'), header('U', 'W/m²K'), header(t('drawing.heatLoss.loss'), 'W')] },
      ...result.elements.map(
        (element): TableRow => ({
          heightMm: ROW_MM,
          cells: [
            label(`${t(`heatLoss.element.${element.key}`)}${element.assumed > 0 ? ' *' : ''}`),
            value(ctx.fmt(element.areaM2, 1)),
            value(element.uValue === null ? `+${ctx.fmt(source.construction.thermal.thermalBridgeU, 2)}` : ctx.fmt(element.uValue, 2)),
            value(ctx.fmt(element.heatW, 0)),
          ],
        }),
      ),
      { heightMm: ROW_MM + 0.4, cells: [bold(t('heatLoss.transmission'), 3), strong(ctx.fmt(result.transmissionW, 0))] },
      { heightMm: ROW_MM, cells: [{ span: 3, lines: [{ text: t('heatLoss.ventilationLoss', { airflow: ctx.fmt(result.ventilation.effectiveM3h, 0) }), size: 'small', kind: 'value' }] }, value(ctx.fmt(result.ventilation.heatW, 0))] },
      { heightMm: ROW_MM + 0.6, cells: [bold(t('heatLoss.total'), 3), strong(ctx.fmt(result.totalW, 0))] },
      {
        heightMm: ROW_MM,
        cells: [
          {
            span: 4,
            lines: [
              {
                text: t('drawing.heatLoss.note', {
                  indoor: ctx.fmt(result.indoorC, 0),
                  outdoor: ctx.fmt(result.outdoorC, 0),
                  perArea: ctx.fmt(result.perFloorAreaWm2, 1),
                }) + (assumed ? ` · ${t('drawing.heatLoss.assumed')}` : ''),
                size: 'tiny',
                kind: 'value',
              },
            ],
          },
        ],
      },
    ],
  };
}

/**
 * The schedule sheet: no drawing, only the openings schedule and the building table, laid out
 * on the same sheet furniture as the plans (title block, frame).
 */
export function buildSchedulePlan(ctx: DrawContext, source: DrawingSource): PlanSheet {
  const t = ctx.t;
  return {
    bounds: { x: 0, y: 0, w: 1, h: 1 },
    chains: { top: [], left: [] },
    materials: [],
    drawGeometry: () => '',
    drawLabels: () => '',
    callouts: [],
    legend: [],
    schedules: (tableCtx, widthMm) => {
      const openings = openingsSchedule(tableCtx, source, widthMm);
      const heatLoss = heatLossSchedule(tableCtx, source, widthMm);
      return [...(openings ? [openings] : []), buildingSchedule(tableCtx, source, widthMm), ...(heatLoss ? [heatLoss] : [])];
    },
    scheduleWidthMm: 150,
    northArrow: false,
    scaled: false,
    // No view of its own: the tables carry their titles.
    viewTitle: '',
    title: t('drawing.schedule.title'),
    subtitle: t('drawing.schedule.subtitle'),
  };
}
