import { z } from 'zod';
import type { StoreState } from '../../state/store';
import type { Manifold, Zone } from '../../types';
import { getManifoldTangent, pointAtManifoldOffset } from '../../geometry/manifoldRouting';
import { getSpiralStubs } from '../../geometry/spiral';
import { midpoint } from '../../geometry/manualRouting';
import { heatingTotals, zoneQuantities } from '../../geometry/quantities';
import { ToolError } from '../session';
import { drawZone } from './areas';
import { areaFields, defineTool, idSet, added, mm2ToM2, mmToM, point, round } from './framework';

const corner = z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right']);

export function describeZone(zone: Zone, s: Pick<StoreState, 'supplyTempC' | 'returnTempC' | 'maxCircuitLengthM'>) {
  const q = zoneQuantities(zone, s);
  const warnings: string[] = [];
  if (!zone.spiral) warnings.push('No pipe spiral could be generated (zone too small for the pipe spacing/padding).');
  if (zone.spiral && !zone.manifoldId && !zone.mergedIntoZoneId) warnings.push('Not routed to a manifold yet (use heating_zone_route).');
  if (q.pipeLengthM > s.maxCircuitLengthM) warnings.push(`Circuit is ${round(q.pipeLengthM, 1)} m, over the ${s.maxCircuitLengthM} m limit: split the zone or merge fewer rooms.`);
  return {
    id: zone.id,
    name: zone.name,
    areaM2: mm2ToM2(zone.areaMm2),
    spacingMm: zone.spacingMm,
    paddingMm: zone.paddingMm,
    flowLpmPer100m: zone.flowLpmPer100m,
    targetRoomTempC: zone.targetRoomTempC,
    connectionCorner: zone.connectionCorner,
    startDirection: zone.startDirection,
    spiralLengthM: mmToM(zone.spiralLengthMm),
    leaderLengthM: mmToM(zone.leaderLengthMm),
    totalPipeM: round(q.pipeLengthM, 1),
    flowLpm: round(q.flowLpm, 2),
    heatOutputW: Math.round(q.heatW),
    wPerM2: Math.round(q.wPerM2),
    manifoldId: zone.manifoldId,
    mergedIntoZoneId: zone.mergedIntoZoneId,
    spiralStart: zone.spiral ? (() => { const stubs = getSpiralStubs(zone.spiral); return stubs ? midpoint(stubs.start, stubs.end) : null; })() : null,
    warnings,
  };
}

/**
 * Re-spaces the ports of every zone on a manifold at the hardware pitch, ordered along the manifold by
 * where each leader comes from, so the leaders do not cross on the way in.
 */
function spreadPorts(s: () => StoreState, manifold: Manifold) {
  const connected = s().zones.filter((zone) => zone.manifoldId === manifold.id && zone.leaderWaypoints && zone.leaderWaypoints.length > 0 && zone.spiral);
  if (connected.length < 2) return;
  const tangent = getManifoldTangent(manifold);
  const keyOf = (zone: Zone) => {
    const approach = zone.leaderWaypoints![zone.leaderWaypoints!.length - 1];
    return approach.x * tangent.x + approach.y * tangent.y;
  };
  const ordered = [...connected].sort((a, b) => keyOf(a) - keyOf(b));
  const pitch = 50;
  ordered.forEach((zone, index) => {
    const offset = (index - (ordered.length - 1) / 2) * pitch;
    const target = pointAtManifoldOffset(manifold, offset);
    s().slideZoneManifoldPort(zone.id, target);
  });
}

export const heatingTools = [
  defineTool({
    name: 'heating_manifolds_add',
    title: 'Place manifolds',
    description:
      'Place underfloor-heating manifolds (distribution manifolds) on the active floor. A manifold is drawn as a bar; pipes connect along one long side (the side the rotation points to). ' +
      'Put it against a wall in a hall or technical room. Rotation 0 = bar runs left–right with its connection side facing down the plan (+y); 90 = bar runs up–down, connection side facing left.',
    input: { manifolds: z.array(z.object({ position: point, name: z.string().optional(), rotationDeg: z.number().optional() })).min(1) },
    mutates: true,
    run: ({ manifolds }, { session }) => {
      const before = idSet(session.state.manifolds);
      session.state.setDesignMode('heating');
      for (const spec of manifolds) {
        session.state.placeManifoldAt(spec.position);
        const manifold = session.state.manifolds[session.state.manifolds.length - 1];
        if (spec.name) session.state.updateManifoldName(manifold.id, spec.name);
        if (spec.rotationDeg) session.state.setManifoldRotation(manifold.id, spec.rotationDeg);
      }
      return { created: added(before, session.state.manifolds) };
    },
  }),

  defineTool({
    name: 'heating_zones_add',
    title: 'Add heating zones (loops)',
    description:
      'Add underfloor heating zones: one pipe loop per zone, laid as a counter-flow spiral inside the outline. Draw each zone inside a room\'s clear floor, ' +
      'leaving the room\'s door side a little wider so the leader (pipe to the manifold) can leave. Large rooms are split into several zones to stay under the max circuit length (default 100 m). ' +
      'The spiral\'s two pipe ends leave at `connectionCorner`; choose the corner nearest the door/manifold. Then route each zone with heating_zone_route. Returns each zone with its pipe length, area and output.',
    input: {
      zones: z
        .array(
          z.object({
            name: z.string().optional(),
            ...areaFields,
            spacingMm: z.number().positive().optional().describe('Pipe spacing, mm. Default from heating_settings_set (150).'),
            paddingMm: z.number().min(0).optional().describe('Gap between the pipe and the outline, mm. Default 0.'),
            flowLpmPer100m: z.number().positive().optional(),
            targetRoomTempC: z.number().optional(),
            heatLossWeight: z.number().min(0).optional().describe('Heat loss per m² relative to the average house (1). Bathrooms and glazed rooms >1.'),
            connectionCorner: corner.optional(),
            startDirection: z.enum(['horizontal', 'vertical']).optional().describe('Axis of the first pipe leg out of the zone.'),
            floorElevationMm: z.number().optional(),
            ceilingHeightMm: z.number().optional(),
          }),
        )
        .min(1)
        .max(200),
    },
    mutates: true,
    run: ({ zones }, { session }) => {
      const s = () => session.store.getState();
      s().setDesignMode('heating');
      const ids: string[] = [];
      for (const spec of zones) {
        const id = drawZone(() => session.store.getState(), 'heating', spec);
        ids.push(id);
        if (spec.name) s().updateZoneName(id, spec.name);
        if (spec.spacingMm) s().updateZoneSpacing(id, spec.spacingMm);
        if (spec.paddingMm !== undefined) s().updateZonePadding(id, spec.paddingMm);
        if (spec.flowLpmPer100m) s().updateZoneFlowLpmPer100m(id, spec.flowLpmPer100m);
        if (spec.targetRoomTempC !== undefined || spec.heatLossWeight !== undefined) {
          s().updateZoneHeatDemand(id, { ...(spec.targetRoomTempC !== undefined ? { targetRoomTempC: spec.targetRoomTempC } : {}), ...(spec.heatLossWeight !== undefined ? { heatLossWeight: spec.heatLossWeight } : {}) });
        }
        if (spec.connectionCorner) s().updateZoneConnectionCorner(id, spec.connectionCorner);
        if (spec.startDirection) s().updateZoneStartDirection(id, spec.startDirection);
        if (spec.floorElevationMm !== undefined || spec.ceilingHeightMm !== undefined) {
          s().updateZoneElevation(id, { ...(spec.floorElevationMm !== undefined ? { floorElevationMm: spec.floorElevationMm } : {}), ...(spec.ceilingHeightMm !== undefined ? { ceilingHeightMm: spec.ceilingHeightMm } : {}) });
        }
      }
      s().selectZone(null);
      return { created: ids.map((id) => describeZone(s().zones.find((zone) => zone.id === id)!, s())) };
    },
  }),

  defineTool({
    name: 'heating_zone_update',
    title: 'Change a heating zone',
    description: 'Change a zone\'s name, pipe spacing, padding, flow rate, target temperature, heat-loss weight, connection corner or start direction. The spiral and lengths are recomputed.',
    input: {
      id: z.string(),
      name: z.string().optional(),
      spacingMm: z.number().positive().optional(),
      paddingMm: z.number().min(0).optional(),
      flowLpmPer100m: z.number().positive().optional(),
      targetRoomTempC: z.number().optional(),
      heatLossWeight: z.number().min(0).optional(),
      connectionCorner: corner.optional(),
      startDirection: z.enum(['horizontal', 'vertical']).optional(),
    },
    mutates: true,
    run: ({ id, ...patch }, { session }) => {
      const s = () => session.store.getState();
      if (!s().zones.some((zone) => zone.id === id)) throw new ToolError(`No such heating zone: ${id}`);
      if (patch.name !== undefined) s().updateZoneName(id, patch.name);
      if (patch.spacingMm) s().updateZoneSpacing(id, patch.spacingMm);
      if (patch.paddingMm !== undefined) s().updateZonePadding(id, patch.paddingMm);
      if (patch.flowLpmPer100m) s().updateZoneFlowLpmPer100m(id, patch.flowLpmPer100m);
      if (patch.targetRoomTempC !== undefined || patch.heatLossWeight !== undefined) {
        s().updateZoneHeatDemand(id, { ...(patch.targetRoomTempC !== undefined ? { targetRoomTempC: patch.targetRoomTempC } : {}), ...(patch.heatLossWeight !== undefined ? { heatLossWeight: patch.heatLossWeight } : {}) });
      }
      if (patch.connectionCorner) s().updateZoneConnectionCorner(id, patch.connectionCorner);
      if (patch.startDirection) s().updateZoneStartDirection(id, patch.startDirection);
      return describeZone(s().zones.find((zone) => zone.id === id)!, s());
    },
  }),

  defineTool({
    name: 'heating_zone_route',
    title: 'Route a zone\'s leader to a manifold',
    description:
      'Connect a heating zone\'s pipe ends to a manifold with a leader (the supply+return pair, drawn as one trunk). With no `via` points the leader finds its own way round walls (through door openings, never windows) and keeps clear of other leaders. ' +
      'Give `via` elbow points (mm) to force the route, e.g. down a corridor; each elbow is snapped to horizontal/vertical like a hand-drawn leader. ' +
      'Alternatively set `mergeInto` to another zone\'s id to join that zone\'s circuit (one loop, one manifold port) instead. Ports on a manifold are spaced out automatically.',
    input: {
      zoneId: z.string(),
      manifoldId: z.string().optional().describe('Required unless mergeInto is given.'),
      via: z.array(point).optional(),
      mergeInto: z.string().optional().describe('Id of another zone: end the leader on that zone\'s leader.'),
    },
    mutates: true,
    run: ({ zoneId, manifoldId, via, mergeInto }, { session }) => {
      const s = () => session.store.getState();
      const zone = s().zones.find((candidate) => candidate.id === zoneId);
      if (!zone) throw new ToolError(`No such heating zone: ${zoneId}`);
      if (!zone.spiral) throw new ToolError('This zone has no pipe spiral to connect (too small for its spacing and padding).');
      s().setDesignMode('heating');
      s().startRouteZone(zoneId);
      for (const elbow of via ?? []) s().addRoutePoint(elbow);
      if (mergeInto) {
        const target = s().zones.find((candidate) => candidate.id === mergeInto);
        if (!target) throw new ToolError(`No such heating zone: ${mergeInto}`);
        if (!target.leaderWaypoints) throw new ToolError(`Zone "${target.name}" must be routed to a manifold first.`);
        // Click on the target leader's first waypoint, which lies on its centre line.
        s().addRoutePoint(target.leaderWaypoints[0]);
      } else {
        if (!manifoldId) throw new ToolError('Give a manifoldId (or mergeInto).');
        const manifold = s().manifolds.find((candidate) => candidate.id === manifoldId);
        if (!manifold) throw new ToolError(`No such manifold: ${manifoldId}`);
        // Clicking anywhere on the manifold ends the route; the exact port is spread out below.
        s().addRoutePoint(pointAtManifoldOffset(manifold, 0));
      }
      if (s().routing) {
        s().cancelRouting();
        throw new ToolError('The leader could not be completed: an elbow in `via` was too close to the previous one or the end could not be reached. Try fewer or different `via` points.');
      }
      const routed = s().zones.find((candidate) => candidate.id === zoneId)!;
      if (mergeInto ? routed.mergedIntoZoneId !== mergeInto : routed.manifoldId !== manifoldId) {
        throw new ToolError('The leader was not connected (the final click did not land on the target). Add a `via` point closer to it.');
      }
      if (routed.manifoldId) {
        const manifold = s().manifolds.find((candidate) => candidate.id === routed.manifoldId)!;
        spreadPorts(s, manifold);
      }
      return describeZone(s().zones.find((candidate) => candidate.id === zoneId)!, s());
    },
  }),

  defineTool({
    name: 'heating_settings_set',
    title: 'Heating design settings',
    description: 'Project-wide heating settings: flow/return water temperatures, outdoor design temperature, the whole-house heat loss to cover, share covered by the floor, maximum circuit length, default pipe spacing and flow, pipe outer diameter.',
    input: {
      supplyTempC: z.number().optional(),
      returnTempC: z.number().optional(),
      maxCircuitLengthM: z.number().positive().optional(),
      defaultSpacingMm: z.number().positive().optional(),
      defaultFlowLpmPer100m: z.number().positive().optional(),
      pipeOuterDiameterMm: z.union([z.literal(16), z.literal(17), z.literal(18), z.literal(20)]).optional(),
      houseHeatLossW: z.number().min(0).optional().describe('Whole-house heat loss in W; 0 = not entered. heat_loss_report gives the calculated figure.'),
      floorHeatingSharePct: z.number().min(0).max(100).optional(),
      outdoorDesignTempC: z.number().optional(),
      designIndoorTempC: z.number().optional(),
    },
    mutates: true,
    perFloor: false,
    run: (args, { session }) => {
      const s = () => session.store.getState();
      if (args.supplyTempC !== undefined) s().setSupplyTempC(args.supplyTempC);
      if (args.returnTempC !== undefined) s().setReturnTempC(args.returnTempC);
      if (args.maxCircuitLengthM !== undefined) s().setMaxCircuitLength(args.maxCircuitLengthM);
      if (args.defaultSpacingMm !== undefined) s().setDefaultSpacing(args.defaultSpacingMm);
      if (args.defaultFlowLpmPer100m !== undefined) s().setDefaultFlowLpmPer100m(args.defaultFlowLpmPer100m);
      if (args.pipeOuterDiameterMm !== undefined) s().setPipeOuterDiameter(args.pipeOuterDiameterMm);
      if (args.houseHeatLossW !== undefined) s().setHouseHeatLossW(args.houseHeatLossW);
      if (args.floorHeatingSharePct !== undefined) s().setFloorHeatingSharePct(args.floorHeatingSharePct);
      if (args.outdoorDesignTempC !== undefined) s().setOutdoorDesignTempC(args.outdoorDesignTempC);
      if (args.designIndoorTempC !== undefined) s().setDesignIndoorTempC(args.designIndoorTempC);
      const v = s();
      return {
        supplyTempC: v.supplyTempC, returnTempC: v.returnTempC, maxCircuitLengthM: v.maxCircuitLengthM, defaultSpacingMm: v.defaultSpacingMm,
        defaultFlowLpmPer100m: v.defaultFlowLpmPer100m, pipeOuterDiameterMm: v.pipeOuterDiameterMm, houseHeatLossW: v.houseHeatLossW,
        floorHeatingSharePct: v.floorHeatingSharePct, outdoorDesignTempC: v.outdoorDesignTempC, designIndoorTempC: v.designIndoorTempC,
      };
    },
  }),

  defineTool({
    name: 'heating_apply_required_flow',
    title: 'Set loop flow from the heat demand',
    description: 'Write the flow rate each zone needs to meet its room\'s heat demand (from the room heat loss, or the whole-house figure spread over the zones) into the zones. All zones, or the given ids.',
    input: { zoneIds: z.array(z.string()).optional() },
    mutates: true,
    run: ({ zoneIds }, { session }) => {
      session.store.getState().applyRequiredFlow(zoneIds ?? null);
      return heatingSummary(session.store.getState());
    },
  }),

  defineTool({
    name: 'heating_summary',
    title: 'Heating summary',
    description: 'Every heating zone on the active floor with pipe length, flow and heat output, plus totals and warnings (unrouted zones, circuits over the length limit).',
    input: {},
    mutates: false,
    run: (_args, { session }) => heatingSummary(session.store.getState()),
  }),
];

export function heatingSummary(s: StoreState) {
  const totals = heatingTotals(s.zones, s, s.pipeOuterDiameterMm);
  return {
    supplyTempC: s.supplyTempC,
    returnTempC: s.returnTempC,
    maxCircuitLengthM: s.maxCircuitLengthM,
    manifolds: s.manifolds.map((manifold) => ({ id: manifold.id, name: manifold.name, position: manifold.position, zones: s.zones.filter((zone) => zone.manifoldId === manifold.id).length })),
    zones: s.zones.map((zone) => describeZone(zone, s)),
    totals: { pipeM: round(totals.totalPipeM, 1), flowLpm: round(totals.totalFlowLpm, 2), heatOutputW: Math.round(totals.totalHeatW), areaM2: round(totals.totalAreaM2, 1), waterVolumeL: round(totals.totalVolumeL, 1) },
  };
}

