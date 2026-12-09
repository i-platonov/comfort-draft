import type { Point, VentDeflector } from '../../../types';
import { buildDeflectorDuctPaths, getDistributionBoxCorners } from '../../../geometry/ductRouting';
import { mmToMeters } from '../../../geometry/length';
import { ventTotals } from '../../../geometry/quantities';
import { computeVentZoneAirflow, isPointInPolygon } from '../../../geometry/ventZones';
import type { DrawContext } from '../context';
import type { Material } from '../hatches';
import type { PlanSheet } from '../layout';
import { lineSwatch } from '../legend';
import { openPath, polygon } from '../primitives';
import { extractValveSymbol, supplyValveSymbol } from '../symbols';
import type { TableCell, TableSpec } from '../table';
import { SYSTEM_COLORS, systemStroke } from '../theme';
import type { Box, DrawingSource } from '../types';
import { boundsOf, renderCutWalls, renderOpeningSymbols, wallFootprint } from '../walls';
import type { Segment, TagLine } from './common';
import { LegendBuilder, boxOnWall, byRightmost, offsetsAround, placeNote, planWalls, pointsAlong, roomTag, planInsulation, planUnderlay } from './common';

/** Valve symbol radius, paper mm. */
const VALVE_R_MM = 1.6;

export function buildVentilationPlan(ctx: DrawContext, source: DrawingSource): PlanSheet {
  const t = ctx.t;
  const theme = ctx.theme;
  const { deflectors, distributionBoxes, ventZones } = source;
  const ducts = buildDeflectorDuctPaths(deflectors, distributionBoxes);
  const boxes = distributionBoxes.map((box) => ({ box, corners: getDistributionBoxCorners(box) }));
  const colorOf = (deflector: Pick<VentDeflector, 'ductType'>) =>
    theme.color ? (deflector.ductType === 'supply' ? SYSTEM_COLORS.supplyAir : SYSTEM_COLORS.extractAir) : undefined;
  // Vent zones are room outlines; heated zones are the fallback.
  const rooms = ventZones.length > 0 ? ventZones : source.zones;

  const walls = planWalls(source, rooms.flatMap((room) => room.polygon.points));
  const underlay = planUnderlay(source, ctx.theme.color);
  const insulation = planInsulation(source);
  const allPoints: Point[] = [
    ...(underlay?.corners ?? []),
    ...insulation.corners,
    ...source.walls.flatMap(wallFootprint),
    ...rooms.flatMap((room) => room.polygon.points),
    ...deflectors.map((deflector) => deflector.position),
    ...boxes.flatMap((entry) => entry.corners),
    ...ducts.flatMap((duct) => duct.path),
  ];
  const bounds: Box = boundsOf(allPoints) ?? { x: 0, y: 0, w: 1000, h: 1000 };
  const visible = (points: Point[]) => points.filter((point) => !walls.inWall(point));

  const ductLabel = `Ø ${ctx.fmt(source.ductDiameterMm, 0)}`;
  const legend = new LegendBuilder();
  legend.addWalls(t('drawing.ventilation.legend.wall'), walls);
  legend.addInsulation(ctx, insulation);
  for (const type of ['supply', 'extract'] as const) {
    const ofType = deflectors.filter((deflector) => deflector.ductType === type);
    if (ofType.length === 0) continue;
    const symbol = type === 'supply' ? supplyValveSymbol : extractValveSymbol;
    legend.add(
      {
        description: t(`drawing.ventilation.legend.${type}Valve`),
        swatch: (inner) => symbol({ x: inner.x + inner.w / 2, y: inner.y + inner.h / 2 }, inner.h * 0.32, colorOf({ ductType: type })),
      },
      [byRightmost(ofType.map((deflector) => deflector.position))],
    );
    const typeDucts = ducts.filter((duct) => duct.ductType === type);
    if (typeDucts.length > 0) {
      legend.add(
        {
          description: t(`drawing.ventilation.legend.${type}Duct`, { duct: ductLabel }),
          swatch: lineSwatch('cut', systemStroke(theme, type === 'supply' ? 'supplyAir' : 'extractAir'), [0], type === 'extract' ? 'dashed' : undefined),
        },
        // Mid-run, clear of the valve symbols at the ends.
        [visible(byRightmost(typeDucts.flatMap((duct) => pointsAlong(duct.path, 400).slice(2, -2))))],
      );
    }
  }
  if (boxes.length > 0) {
    legend.add(
      {
        description: t('drawing.ventilation.legend.box', { names: distributionBoxes.map((box) => box.name).join(', ') }),
        swatch: (inner) =>
          polygon(
            [
              { x: inner.x + inner.w * 0.25, y: inner.y + inner.h * 0.25 },
              { x: inner.x + inner.w * 0.75, y: inner.y + inner.h * 0.25 },
              { x: inner.x + inner.w * 0.75, y: inner.y + inner.h * 0.75 },
              { x: inner.x + inner.w * 0.25, y: inner.y + inner.h * 0.75 },
            ],
            { role: 'cut', fill: 'paper' },
          ),
      },
      boxes.map(({ corners }) => byRightmost(corners)),
    );
  }
  if (rooms.length > 0) legend.add({ description: t('drawing.ventilation.legend.roomBoundary'), swatch: lineSwatch('hidden') });

  const drawGeometry = (drawCtx: DrawContext): string => {
    const parts: string[] = [];
    if (underlay) parts.push(underlay.svg);
    parts.push(insulation.draw(drawCtx.scale));
    for (const room of rooms) parts.push(polygon(room.polygon.points, { role: 'hidden' }));
    parts.push(renderCutWalls(walls.regions, drawCtx.scale));
    parts.push(renderOpeningSymbols(source.walls, source.openings));
    for (const duct of ducts) {
      parts.push(
        openPath(duct.path, {
          role: 'cut',
          extraClass: duct.ductType === 'extract' ? 'dashed' : undefined,
          style: systemStroke(theme, duct.ductType === 'supply' ? 'supplyAir' : 'extractAir'),
        }),
      );
    }
    for (const { corners } of boxes) parts.push(polygon(corners, { role: 'cut', fill: 'paper' }));
    for (const deflector of deflectors) {
      const symbol = deflector.ductType === 'supply' ? supplyValveSymbol : extractValveSymbol;
      parts.push(symbol(deflector.position, drawCtx.p(VALVE_R_MM), colorOf(deflector)));
    }
    return parts.join('');
  };

  const obstacles = (obstacleCtx: DrawContext) => {
    const r = obstacleCtx.p(VALVE_R_MM);
    return [
      ...deflectors.map((deflector) => ({ box: { x: deflector.position.x - r, y: deflector.position.y - r, w: 2 * r, h: 2 * r }, label: deflector.name })),
      ...boxes.flatMap(({ box, corners }) => {
        const extent = boundsOf(corners);
        return extent ? [{ box: extent, label: box.name }] : [];
      }),
    ];
  };

  const drawLabels = (labelCtx: DrawContext, avoid: Segment[]): string => {
    const parts: string[] = [];
    // Valve notes before room tags: they must sit by their symbol, a tag can move.
    deflectors.forEach((deflector, index) => {
      const lines = [deflector.name, `${labelCtx.fmt(deflector.airflowM3h, 0)} m³/h`];
      parts.push(placeNote(labelCtx, deflector.position, lines, {
        size: 'small',
        kind: 'value',
        group: `valve-note-${index}`,
        offsetsMm: offsetsAround(VALVE_R_MM, deflector.airflowLabelPosition, 12, 5),
        avoid,
        blocked: (box) => boxOnWall(box, walls.inWall),
      }));
    });
    rooms.forEach((room, index) => {
      const airflow = computeVentZoneAirflow(room, deflectors);
      const flows = [
        airflow.supplyAirflowM3h > 0 ? `${t('drawing.ventilation.supplyShort')} ${labelCtx.fmt(airflow.supplyAirflowM3h, 0)}` : '',
        airflow.extractAirflowM3h > 0 ? `${t('drawing.ventilation.extractShort')} ${labelCtx.fmt(airflow.extractAirflowM3h, 0)}` : '',
      ].filter(Boolean);
      const lines: TagLine[] = [{ text: room.name, kind: 'label', bold: true }];
      if (flows.length > 0) lines.push({ text: `${flows.join(' · ')} m³/h`, kind: 'value' });
      parts.push(roomTag(labelCtx, room.polygon, lines, room.floorElevationMm, `room-${index}`, undefined, avoid));
    });
    return parts.join('');
  };

  const schedules = (tableCtx: DrawContext, widthMm: number): TableSpec[] => {
    if (deflectors.length === 0) return [];
    const base = [14, 40, 20, 20, 20];
    const total = base.reduce((sum, w) => sum + w, 0);
    const columnsMm = base.map((w) => (w * widthMm) / total);
    const header = (key: string, unit?: string): TableCell => ({
      align: 'middle',
      lines: [
        { text: t(`drawing.ventilation.schedule.${key}`), size: 'small', kind: 'label', bold: true },
        ...(unit ? [{ text: unit, size: 'small' as const, kind: 'value' as const }] : []),
      ],
    });
    const cell = (content: string, align: TableCell['align'] = 'end'): TableCell => ({ align, lines: [{ text: content, size: 'small', kind: 'value' }] });
    const roomOf = (deflector: VentDeflector) => rooms.find((room) => isPointInPolygon(deflector.position, room.polygon))?.name ?? '';
    const totals = ventTotals(deflectors);
    const sorted = [...deflectors].sort((a, b) => (a.ductType === b.ductType ? 0 : a.ductType === 'supply' ? -1 : 1));
    const totalRow = (key: 'supplyTotal' | 'extractTotal', count: number, flow: number): TableSpec['rows'][number] => ({
      heightMm: 5.5,
      cells: [
        { span: 3, lines: [{ text: t(`drawing.ventilation.schedule.${key}`, { count }), size: 'small', kind: 'label', bold: true }] },
        cell(tableCtx.fmt(flow, 0)),
        cell(''),
      ],
    });
    return [
      {
        columnsMm,
        rows: [
          { heightMm: 7, cells: [{ span: 5, lines: [{ text: t('drawing.ventilation.schedule.title'), size: 'heading', kind: 'label', bold: true }] }] },
          { heightMm: 8, cells: [header('valve'), header('room'), header('type'), header('airflow', 'm³/h'), header('ductLength', 'm')] },
          ...sorted.map((deflector) => ({
            heightMm: 5,
            cells: [
              cell(deflector.name, 'middle'),
              { align: 'start' as const, lines: [{ text: roomOf(deflector), size: 'small' as const, kind: 'label' as const }] },
              { align: 'middle' as const, lines: [{ text: t(`drawing.ventilation.schedule.${deflector.ductType}`), size: 'small' as const, kind: 'label' as const }] },
              cell(tableCtx.fmt(deflector.airflowM3h, 0)),
              cell(deflector.ductLengthMm > 0 ? tableCtx.fmt(mmToMeters(deflector.ductLengthMm), 1) : '–'),
            ],
          })),
          totalRow('supplyTotal', totals.supplyCount, totals.totalSupplyM3h),
          totalRow('extractTotal', totals.extractCount, totals.totalExtractM3h),
          {
            heightMm: 5.5,
            cells: [
              {
                span: 5,
                lines: [
                  {
                    text: t('drawing.ventilation.schedule.notes', { duct: ductLabel, length: tableCtx.fmt(totals.totalDuctLengthM, 1) }),
                    size: 'tiny',
                    kind: 'value',
                  },
                ],
              },
            ],
          },
        ],
      },
    ];
  };

  const materials: Material[] = [...(walls.regions.length > 0 ? (['masonry'] as const) : []), ...insulation.materials];

  return {
    bounds,
    chains: walls.chains,
    materials,
    drawGeometry,
    drawLabels,
    callouts: legend.callouts,
    obstacles,
    legend: legend.items,
    schedules,
    scheduleWidthMm: 130,
    northOffsetDeg: source.construction.northOffsetDeg,
    viewTitle: t('drawing.ventilation.viewTitle'),
    title: t('drawing.ventilation.title'),
    subtitle: t('drawing.ventilation.subtitle'),
  };
}
