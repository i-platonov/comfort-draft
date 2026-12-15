import { zoneRoomTempsC } from '../../../geometry/floorEmission';
import type { Point, Zone } from '../../../types';
import { PIPE_WALL_MM } from '../../../geometry/heat';
import { getManifoldLayout } from '../../../geometry/manifoldRouting';
import { buildLeaderRenderLines, buildManualLeaderPaths, buildOpenLeaderPaths, buildOpenLeaderRenderLines } from '../../../geometry/manualRouting';
import { heatingTotals, zoneQuantities } from '../../../geometry/quantities';
import type { DrawContext } from '../context';
import type { Material } from '../hatches';
import type { PlanSheet } from '../layout';
import { lineSwatch } from '../legend';
import { openPath, polygon, rect } from '../primitives';
import type { TableCell, TableSpec } from '../table';
import { modelStroke, systemStroke } from '../theme';
import type { Box, DrawingSource } from '../types';
import { boundsOf, renderCutWalls, renderOpeningSymbols, wallFootprint } from '../walls';
import type { Segment } from './common';
import { LegendBuilder, byRightmost, planWalls, roomTag, samplePath, planInsulation, planUnderlay } from './common';

interface LeaderLines {
  zone: Zone;
  lines: Point[][];
}

function leaderLines(source: DrawingSource): LeaderLines[] {
  const zonesById = new Map(source.zones.map((zone) => [zone.id, zone]));
  const result: LeaderLines[] = [];
  for (const routed of buildManualLeaderPaths(source.zones, source.manifolds)) {
    const zone = zonesById.get(routed.zoneId);
    if (!zone || !routed.leaderPath) continue;
    const { lineA, lineB } = buildLeaderRenderLines(routed.leaderPath, routed.ports, zone.spacingMm);
    result.push({ zone, lines: [lineA, lineB] });
  }
  for (const open of buildOpenLeaderPaths(source.zones)) {
    const zone = zonesById.get(open.zoneId);
    if (!zone) continue;
    const { lineA, lineB } = buildOpenLeaderRenderLines(open.leaderPath, zone.spacingMm);
    result.push({ zone, lines: [lineA, lineB] });
  }
  return result;
}

function manifoldOutline(source: DrawingSource, manifoldId: string): Point[] {
  const manifold = source.manifolds.find((candidate) => candidate.id === manifoldId);
  if (!manifold) return [];
  const layout = getManifoldLayout(
    manifold,
    source.zones.filter((zone) => zone.manifoldId === manifold.id),
  );
  const { tangent: u, normal: n } = layout;
  const hl = layout.lengthMm / 2;
  const ht = layout.thicknessMm / 2;
  const c = manifold.position;
  return [
    { x: c.x - u.x * hl - n.x * ht, y: c.y - u.y * hl - n.y * ht },
    { x: c.x + u.x * hl - n.x * ht, y: c.y + u.y * hl - n.y * ht },
    { x: c.x + u.x * hl + n.x * ht, y: c.y + u.y * hl + n.y * ht },
    { x: c.x - u.x * hl + n.x * ht, y: c.y - u.y * hl + n.y * ht },
  ];
}

export function buildHeatingPlan(ctx: DrawContext, source: DrawingSource): PlanSheet {
  const t = ctx.t;
  const theme = ctx.theme;
  const zones = source.zones;
  const leaders = leaderLines(source);
  const manifoldOutlines = source.manifolds.map((manifold) => ({ manifold, outline: manifoldOutline(source, manifold.id) }));
  // Chains measure the walls when there are any, otherwise the heated zones.
  const walls = planWalls(source, zones.flatMap((zone) => zone.polygon.points));
  const regions = walls.regions;
  const temps = { supplyTempC: source.supplyTempC, returnTempC: source.returnTempC };
  // Outputs held to what each floor can pass on to its room, as on screen.
  const roomTempsC = zoneRoomTempsC(source);
  const circuitPrefix = t('drawing.heating.circuitPrefix');
  const circuitLabel = (index: number) => `${circuitPrefix}${index + 1}`;

  const underlay = planUnderlay(source, ctx.theme.color);
  const insulation = planInsulation(source);
  const allPoints: Point[] = [
    ...(underlay?.corners ?? []),
    ...insulation.corners,
    ...source.walls.flatMap(wallFootprint),
    ...zones.flatMap((zone) => zone.polygon.points),
    ...manifoldOutlines.flatMap((entry) => entry.outline),
    ...leaders.flatMap((entry) => entry.lines.flat()),
  ];
  const bounds: Box = boundsOf(allPoints) ?? { x: 0, y: 0, w: 1000, h: 1000 };

  // A callout's dot must land on what it names: walls on solid wall (not in an opening),
  // everything else where it's visible rather than hidden under a wall.
  const visible = (points: Point[]) => points.filter((point) => !walls.inWall(point));

  const pipeLabel = `${ctx.fmt(source.pipeOuterDiameterMm, 0)}×${ctx.fmt(PIPE_WALL_MM, 0)}`;
  const legend = new LegendBuilder();
  const addItem = legend.add.bind(legend);
  legend.addWalls(t('drawing.heating.legend.wall'), walls);
  legend.addInsulation(ctx, insulation);
  const loopZones = zones.filter((zone) => zone.spiral && zone.spiral.length > 1);
  if (loopZones.length > 0) {
    addItem(
      { description: t('drawing.heating.legend.loop', { pipe: pipeLabel }), swatch: lineSwatch('thin') },
      [visible(byRightmost(loopZones.flatMap((zone) => samplePath(zone.spiral ?? [], 40))))],
    );
  }
  if (leaders.length > 0) {
    addItem(
      { description: t('drawing.heating.legend.leader'), swatch: (inner) => lineSwatch('outline', undefined, [-inner.h / 6, inner.h / 6])(inner) },
      [visible(byRightmost(leaders.flatMap((entry) => samplePath(entry.lines[0], 40))))],
    );
  }
  if (manifoldOutlines.length > 0) {
    addItem(
      {
        description: t('drawing.heating.legend.manifold', { names: source.manifolds.map((manifold) => manifold.name).join(', ') }),
        swatch: (inner) => rect({ x: inner.x + inner.w * 0.2, y: inner.y + inner.h * 0.3, w: inner.w * 0.6, h: inner.h * 0.4 }, { role: 'cut', fill: 'paper' }),
      },
      manifoldOutlines.map(({ outline }) => [
        ...outline,
        ...outline.map((corner, index) => {
          const next = outline[(index + 1) % outline.length];
          return { x: (corner.x + next.x) / 2, y: (corner.y + next.y) / 2 };
        }),
      ].sort((a, b) => b.x - a.x)),
    );
  }
  if (zones.length > 0) {
    addItem({ description: t('drawing.heating.legend.zoneBoundary'), swatch: lineSwatch('hidden') });
  }

  const drawGeometry = (drawCtx: DrawContext): string => {
    const parts: string[] = [];
    if (underlay) parts.push(underlay.svg);
    parts.push(insulation.draw(drawCtx.scale));
    for (const zone of zones) parts.push(polygon(zone.polygon.points, { role: 'hidden' }));
    for (const zone of loopZones) parts.push(openPath(zone.spiral ?? [], { role: 'thin', style: modelStroke(theme, zone.color) }));
    for (const entry of leaders) {
      for (const pipe of entry.lines) parts.push(openPath(pipe, { role: 'outline', style: modelStroke(theme, entry.zone.color) }));
    }
    parts.push(renderCutWalls(regions, drawCtx.scale));
    parts.push(renderOpeningSymbols(source.walls, source.openings));
    for (const { outline } of manifoldOutlines) parts.push(polygon(outline, { role: 'cut', fill: 'paper', style: systemStroke(theme, 'manifold') }));
    return parts.join('');
  };

  const drawLabels = (labelCtx: DrawContext, avoid: Segment[]): string =>
    zones
      .map((zone, index) => {
        const q = zoneQuantities(zone, temps, roomTempsC[index]);
        return roomTag(
          labelCtx,
          zone.polygon,
          [
            { text: zone.name, kind: 'label', bold: true },
            { text: `${circuitLabel(index)} · ${labelCtx.fmt(q.areaM2, 2)} m²`, kind: 'value' },
          ],
          zone.floorElevationMm,
          `room-${index}`,
          { text: circuitLabel(index), kind: 'value', bold: true },
          avoid,
        );
      })
      .join('');

  const schedules = (tableCtx: DrawContext, widthMm: number): TableSpec[] => {
    if (zones.length === 0) return [];
    const base = [9, 37, 17, 16, 17, 20, 18];
    const total = base.reduce((sum, w) => sum + w, 0);
    const columnsMm = base.map((w) => (w * widthMm) / total);
    const header = (key: string, unit?: string): TableCell => ({
      align: 'middle',
      lines: [
        { text: t(`drawing.heating.schedule.${key}`), size: 'small', kind: 'label', bold: true },
        ...(unit ? [{ text: unit, size: 'small' as const, kind: 'value' as const }] : []),
      ],
    });
    const cell = (content: string, align: TableCell['align'] = 'end'): TableCell => ({ align, lines: [{ text: content, size: 'small', kind: 'value' }] });
    const totals = heatingTotals(zones, temps, source.pipeOuterDiameterMm, roomTempsC);
    return [
      {
        columnsMm,
        rows: [
          { heightMm: 7, cells: [{ span: 7, lines: [{ text: t('drawing.heating.schedule.title'), size: 'heading', kind: 'label', bold: true }] }] },
          {
            heightMm: 8,
            cells: [
              header('circuit'),
              header('room'),
              header('area', 'm²'),
              header('spacing', 'mm'),
              header('length', 'm'),
              header('flow', 'l/min'),
              header('output', 'W'),
            ],
          },
          ...zones.map((zone, index) => {
            const q = zoneQuantities(zone, temps, roomTempsC[index]);
            return {
              heightMm: 5,
              cells: [
                cell(circuitLabel(index), 'middle'),
                { align: 'start' as const, lines: [{ text: zone.name, size: 'small' as const, kind: 'label' as const }] },
                cell(tableCtx.fmt(q.areaM2, 2)),
                cell(tableCtx.fmt(zone.spacingMm, 0)),
                cell(tableCtx.fmt(q.pipeLengthM, 1)),
                cell(tableCtx.fmt(q.flowLpm, 2)),
                cell(tableCtx.fmt(q.heatW, 0)),
              ],
            };
          }),
          {
            heightMm: 5.5,
            cells: [
              { span: 2, lines: [{ text: t('drawing.heating.schedule.total'), size: 'small', kind: 'label', bold: true }] },
              cell(tableCtx.fmt(totals.totalAreaM2, 2)),
              cell(''),
              cell(tableCtx.fmt(totals.totalPipeM, 1)),
              cell(tableCtx.fmt(totals.totalFlowLpm, 2)),
              cell(tableCtx.fmt(totals.totalHeatW, 0)),
            ],
          },
          {
            heightMm: 5.5,
            cells: [
              {
                span: 7,
                lines: [
                  {
                    text: t('drawing.heating.schedule.notes', {
                      supply: tableCtx.fmt(source.supplyTempC, 0),
                      return: tableCtx.fmt(source.returnTempC, 0),
                      pipe: pipeLabel,
                      volume: tableCtx.fmt(totals.totalVolumeL, 1),
                    }),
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

  const materials: Material[] = [...(regions.length > 0 ? (['masonry'] as const) : []), ...insulation.materials];

  return {
    bounds,
    chains: walls.chains,
    materials,
    drawGeometry,
    drawLabels,
    callouts: legend.callouts,
    legend: legend.items,
    schedules,
    scheduleWidthMm: 140,
    northOffsetDeg: source.construction.northOffsetDeg,
    viewTitle: t('drawing.heating.viewTitle'),
    title: t('drawing.heating.title'),
    subtitle: t('drawing.heating.subtitle'),
  };
}
