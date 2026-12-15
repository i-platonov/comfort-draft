import { z } from 'zod';
import type { StoreState } from '../../state/store';
import type { PlumbingFixture, PlumbingLineType, Point } from '../../types';
import { ToolError } from '../session';
import { added, defineTool, idSet, mmToM, point, round } from './framework';

const lineType = z.enum(['cold', 'hot', 'hotReturn', 'drain']);

const targetSchema = z
  .object({ kind: z.enum(['waterSource', 'sewerConnection', 'fixture']), id: z.string() })
  .describe('What the line ends on: a water source (cold/hot/hotReturn), the sewer connection (drain), or another fixture to share its branch.');

type Target = z.infer<typeof targetSchema>;

const lineKey = { cold: 'cold', hot: 'hot', hotReturn: 'hotReturn', drain: 'drain' } as const;

function describeFixture(fixture: PlumbingFixture) {
  const line = (type: PlumbingLineType) => {
    const key = lineKey[type];
    const waypoints = fixture[`${key}Waypoints` as keyof PlumbingFixture] as Point[] | null;
    const target = fixture[`${key}Target` as keyof PlumbingFixture] as { kind: string; id?: string } | null;
    return waypoints ? { lengthM: mmToM(fixture[`${key}LengthMm` as keyof PlumbingFixture] as number), diameterMm: fixture[`${key}DiameterMm` as keyof PlumbingFixture] as number, connectedTo: target ? `${target.kind}${target.id ? `:${target.id}` : ''}` : null } : null;
  };
  return { id: fixture.id, name: fixture.name, position: fixture.position, cold: line('cold'), hot: line('hot'), hotReturn: line('hotReturn'), drain: line('drain') };
}

export function plumbingSummary(s: StoreState) {
  const totals = { cold: 0, hot: 0, hotReturn: 0, drain: 0 };
  for (const fixture of s.fixtures) {
    totals.cold += fixture.coldLengthMm;
    totals.hot += fixture.hotLengthMm;
    totals.hotReturn += fixture.hotReturnLengthMm;
    totals.drain += fixture.drainLengthMm;
  }
  return {
    waterSources: s.waterSources.map((source) => ({ id: source.id, name: source.name, position: source.position })),
    sewerConnections: s.sewerConnections.map((sewer) => ({ id: sewer.id, name: sewer.name, position: sewer.position })),
    fixtures: s.fixtures.map(describeFixture),
    totalLengthM: { cold: mmToM(totals.cold), hot: mmToM(totals.hot), hotReturn: mmToM(totals.hotReturn), drain: mmToM(totals.drain) },
  };
}

function routeLine(get: () => StoreState, fixtureId: string, type: PlumbingLineType, via: Point[], to: Target | undefined) {
  const s = get;
  const fixture = s().fixtures.find((candidate) => candidate.id === fixtureId);
  if (!fixture) throw new ToolError(`No such fixture: ${fixtureId}`);
  let end: Point | null = null;
  if (to) {
    const found =
      to.kind === 'waterSource' ? s().waterSources.find((item) => item.id === to.id) : to.kind === 'sewerConnection' ? s().sewerConnections.find((item) => item.id === to.id) : s().fixtures.find((item) => item.id === to.id);
    if (!found) throw new ToolError(`No such ${to.kind}: ${to.id}`);
    end = found.position;
  }
  s().startRoutePlumbingPipe(fixtureId, type);
  for (const elbow of via) s().addPlumbingRoutePoint(elbow);
  if (end) s().addPlumbingRoutePoint(end);
  // Not ended on a target: leave the line open-ended at its last point.
  if (s().plumbingRouting) {
    if (s().plumbingRouting!.points.length === 0) {
      s().cancelPlumbingRouting();
      throw new ToolError(`The ${type} line of "${fixture.name}" has no points: give \`via\` points or a \`to\` target.`);
    }
    if (to) {
      s().cancelPlumbingRouting();
      throw new ToolError(`The ${type} line of "${fixture.name}" did not connect to ${to.kind} ${to.id}.`);
    }
    s().finishPlumbingRoutingAtPoint();
  }
}

export const plumbingTools = [
  defineTool({
    name: 'plumbing_hardware_add',
    title: 'Place water sources and the sewer connection',
    description: 'Place the main water connection(s) (where cold water enters and hot water is taken to originate) and the sewer/septic connection that every drain ends on.',
    input: {
      waterSources: z.array(z.object({ position: point, name: z.string().optional(), rotationDeg: z.number().optional() })).optional(),
      sewerConnections: z.array(z.object({ position: point, name: z.string().optional(), rotationDeg: z.number().optional() })).optional(),
    },
    mutates: true,
    run: ({ waterSources, sewerConnections }, { session }) => {
      const s = () => session.store.getState();
      s().setDesignMode('plumbing');
      const sourcesBefore = idSet(s().waterSources);
      const sewersBefore = idSet(s().sewerConnections);
      for (const spec of waterSources ?? []) {
        s().placeWaterSourceAt(spec.position);
        const item = s().waterSources[s().waterSources.length - 1];
        if (spec.name) s().updateWaterSourceName(item.id, spec.name);
        if (spec.rotationDeg) s().setWaterSourceRotation(item.id, spec.rotationDeg);
      }
      for (const spec of sewerConnections ?? []) {
        s().placeSewerConnectionAt(spec.position);
        const item = s().sewerConnections[s().sewerConnections.length - 1];
        if (spec.name) s().updateSewerConnectionName(item.id, spec.name);
        if (spec.rotationDeg) s().setSewerConnectionRotation(item.id, spec.rotationDeg);
      }
      return { waterSources: added(sourcesBefore, s().waterSources), sewerConnections: added(sewersBefore, s().sewerConnections) };
    },
  }),

  defineTool({
    name: 'plumbing_fixtures_add',
    title: 'Place fixtures and route their pipes',
    description:
      'Place water outlets (sink, shower, toilet, washing machine…) and route each one\'s cold, hot, hot-return (circulation) and drain lines in the same call. ' +
      'A line is a list of elbow points (`via`, free angle, mm) ending on a `to` target: the water source for cold/hot/hotReturn, the sewer connection for drain, or another fixture to share its branch. ' +
      'A toilet has cold and drain only; a sink or shower has cold, hot and drain. Omitted lines are left unrouted. Diameters default to the project defaults (plumbing_settings_set).',
    input: {
      fixtures: z
        .array(
          z.object({
            name: z.string().optional(),
            position: point,
            diameters: z.object({ cold: z.number().positive().optional(), hot: z.number().positive().optional(), hotReturn: z.number().positive().optional(), drain: z.number().positive().optional() }).optional().describe('Nominal diameters, mm.'),
            lines: z
              .array(z.object({ type: lineType, via: z.array(point).optional(), to: targetSchema.optional() }))
              .optional(),
          }),
        )
        .min(1)
        .max(200),
    },
    mutates: true,
    run: ({ fixtures }, { session }) => {
      const s = () => session.store.getState();
      s().setDesignMode('plumbing');
      const before = idSet(s().fixtures);
      for (const spec of fixtures) {
        s().placeFixtureAt(spec.position);
        const fixture = s().fixtures[s().fixtures.length - 1];
        if (spec.name) s().updateFixtureName(fixture.id, spec.name);
        for (const type of ['cold', 'hot', 'hotReturn', 'drain'] as const) {
          const mm = spec.diameters?.[type];
          if (mm) s().updateFixtureDiameter(fixture.id, type, mm);
        }
        for (const line of spec.lines ?? []) routeLine(session.store.getState, fixture.id, line.type, line.via ?? [], line.to);
      }
      return { created: added(before, s().fixtures).map(describeFixture) };
    },
  }),

  defineTool({
    name: 'plumbing_route',
    title: 'Route one fixture pipe',
    description: 'Draw (or redraw) one pipe line of an existing fixture through elbow points and onto a target.',
    input: { fixtureId: z.string(), type: lineType, via: z.array(point).optional(), to: targetSchema.optional() },
    mutates: true,
    run: ({ fixtureId, type, via, to }, { session }) => {
      routeLine(session.store.getState, fixtureId, type, via ?? [], to);
      return describeFixture(session.store.getState().fixtures.find((fixture) => fixture.id === fixtureId)!);
    },
  }),

  defineTool({
    name: 'plumbing_settings_set',
    title: 'Default pipe diameters',
    description: 'Default nominal diameters (mm) for newly drawn cold, hot, hot-return and drain pipes. They apply to fixtures placed afterwards.',
    input: { cold: z.number().positive().optional(), hot: z.number().positive().optional(), hotReturn: z.number().positive().optional(), drain: z.number().positive().optional() },
    mutates: true,
    perFloor: false,
    run: ({ cold, hot, hotReturn, drain }, { session }) => {
      const s = () => session.store.getState();
      if (cold) s().setDefaultColdDiameterMm(cold);
      if (hot) s().setDefaultHotDiameterMm(hot);
      if (hotReturn) s().setDefaultHotReturnDiameterMm(hotReturn);
      if (drain) s().setDefaultDrainDiameterMm(drain);
      return { cold: s().defaultColdDiameterMm, hot: s().defaultHotDiameterMm, hotReturn: s().defaultHotReturnDiameterMm, drain: s().defaultDrainDiameterMm };
    },
  }),

  defineTool({
    name: 'plumbing_summary',
    title: 'Plumbing summary',
    description: 'Water sources, sewer connections, fixtures with each line\'s length, diameter and connection, and total pipe length per kind, for the active floor.',
    input: {},
    mutates: false,
    run: (_args, { session }) => plumbingSummary(session.store.getState()),
  }),
];

void round;
