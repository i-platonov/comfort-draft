import { z } from 'zod';
import type { StoreState } from '../../state/store';
import { ventTotals } from '../../geometry/quantities';
import { ToolError } from '../session';
import { drawZone } from './areas';
import { added, areaFields, defineTool, idSet, mmToM, point, round } from './framework';

export function ventilationSummary(s: StoreState) {
  const totals = ventTotals(s.deflectors);
  const warnings: string[] = [];
  for (const deflector of s.deflectors) if (!deflector.distributionBoxId) warnings.push(`"${deflector.name}" is not routed to a distribution box.`);
  if (Math.abs(totals.totalSupplyM3h - totals.totalExtractM3h) > Math.max(10, 0.1 * Math.max(totals.totalSupplyM3h, totals.totalExtractM3h))) {
    warnings.push(`Supply (${totals.totalSupplyM3h} m³/h) and extract (${totals.totalExtractM3h} m³/h) are unbalanced.`);
  }
  if (s.totalVentAirflowM3h > 0 && totals.totalSupplyM3h > s.totalVentAirflowM3h) warnings.push(`Supply exceeds the unit's rated ${s.totalVentAirflowM3h} m³/h.`);
  return {
    ductDiameterMm: s.ductDiameterMm,
    unitRatedM3h: s.totalVentAirflowM3h,
    boxes: s.distributionBoxes.map((box) => ({ id: box.id, name: box.name, position: box.position })),
    zones: s.ventZones.map((zone) => ({ id: zone.id, name: zone.name })),
    deflectors: s.deflectors.map((deflector) => ({
      id: deflector.id, name: deflector.name, type: deflector.ductType, airflowM3h: deflector.airflowM3h, position: deflector.position,
      boxId: deflector.distributionBoxId, ductLengthM: mmToM(deflector.ductLengthMm),
    })),
    totals: { supplyCount: totals.supplyCount, extractCount: totals.extractCount, supplyM3h: totals.totalSupplyM3h, extractM3h: totals.totalExtractM3h, ductLengthM: round(totals.totalDuctLengthM, 1) },
    warnings,
  };
}

export const ventilationTools = [
  defineTool({
    name: 'vent_zones_add',
    title: 'Add ventilation zones',
    description: 'Outline rooms for the ventilation design; deflectors inside a zone are counted per room. Optional: deflectors work without zones.',
    input: { zones: z.array(z.object({ name: z.string().optional(), ...areaFields })).min(1) },
    mutates: true,
    run: ({ zones }, { session }) => {
      const s = () => session.store.getState();
      s().setDesignMode('ventilation');
      const ids = zones.map((spec) => {
        const id = drawZone(() => session.store.getState(), 'vent', spec);
        if (spec.name) s().updateVentZoneName(id, spec.name);
        return id;
      });
      return { created: ids.map((id) => s().ventZones.find((zone) => zone.id === id)).map((zone) => ({ id: zone!.id, name: zone!.name })) };
    },
  }),

  defineTool({
    name: 'vent_boxes_add',
    title: 'Place ventilation distribution boxes',
    description: 'Place distribution boxes (the plenum the ventilation unit\'s ducts connect to). Usually one, next to the ventilation unit in the technical room.',
    input: { boxes: z.array(z.object({ position: point, name: z.string().optional(), rotationDeg: z.number().optional() })).min(1) },
    mutates: true,
    run: ({ boxes }, { session }) => {
      const s = () => session.store.getState();
      s().setDesignMode('ventilation');
      const before = idSet(s().distributionBoxes);
      for (const spec of boxes) {
        s().placeDistributionBoxAt(spec.position);
        const box = s().distributionBoxes[s().distributionBoxes.length - 1];
        if (spec.name) s().updateDistributionBoxName(box.id, spec.name);
        if (spec.rotationDeg) s().setDistributionBoxRotation(box.id, spec.rotationDeg);
      }
      return { created: added(before, s().distributionBoxes) };
    },
  }),

  defineTool({
    name: 'vent_deflectors_add',
    title: 'Place air deflectors (valves) and route their ducts',
    description:
      'Place supply or extract air deflectors with their design airflow (m³/h), optionally routing each one\'s duct to a distribution box in the same call. ' +
      'Supply goes to living rooms and bedrooms, extract from kitchen, bathroom, WC and utility rooms. `via` are elbow points in mm (snapped horizontal/vertical); the last click lands on the box. ' +
      'IMPORTANT: unlike heating leaders, ducts do NOT steer round walls: with no `via` the duct is a straight line, which cuts through any wall in between. Route ducts through doorways and along corridors with `via` points (for example: up to the corridor, along it, then to the box). ' +
      'Typical flows: 25–40 m³/h per bedroom supply, 60–90 m³/h kitchen extract, 30–50 m³/h bathroom extract; supply and extract totals should balance.',
    input: {
      deflectors: z
        .array(
          z.object({
            position: point,
            type: z.enum(['supply', 'extract']),
            name: z.string().optional(),
            airflowM3h: z.number().positive().optional(),
            labelPosition: z.enum(['top', 'bottom', 'left', 'right']).optional(),
            boxId: z.string().optional().describe('Route the duct to this distribution box.'),
            via: z.array(point).optional().describe('Elbow points of the duct, in order from the deflector.'),
          }),
        )
        .min(1)
        .max(200),
    },
    mutates: true,
    run: ({ deflectors }, { session }) => {
      const s = () => session.store.getState();
      s().setDesignMode('ventilation');
      const before = idSet(s().deflectors);
      for (const spec of deflectors) {
        s().placeDeflectorAt(spec.position, spec.type);
        const deflector = s().deflectors[s().deflectors.length - 1];
        if (spec.name) s().updateDeflectorName(deflector.id, spec.name);
        if (spec.airflowM3h) s().updateDeflectorAirflowM3h(deflector.id, spec.airflowM3h);
        if (spec.labelPosition) s().updateDeflectorAirflowLabelPosition(deflector.id, spec.labelPosition);
        if (spec.boxId) routeDuct(session.store.getState, deflector.id, spec.boxId, spec.via ?? []);
      }
      return { created: added(before, s().deflectors).map((deflector) => ({ id: deflector.id, name: deflector.name, type: deflector.ductType, airflowM3h: deflector.airflowM3h, boxId: deflector.distributionBoxId, ductLengthM: mmToM(deflector.ductLengthMm) })) };
    },
  }),

  defineTool({
    name: 'vent_duct_route',
    title: 'Route a deflector\'s duct to a distribution box',
    description: 'Draw (or redraw) the duct from a deflector to a distribution box through optional elbow points. Ducts do not avoid walls: without `via` the duct is a straight line through whatever is in between, so route round walls with `via` points (through doorways).',
    input: { deflectorId: z.string(), boxId: z.string(), via: z.array(point).optional() },
    mutates: true,
    run: ({ deflectorId, boxId, via }, { session }) => {
      routeDuct(session.store.getState, deflectorId, boxId, via ?? []);
      return ventilationSummary(session.store.getState());
    },
  }),

  defineTool({
    name: 'vent_settings_set',
    title: 'Ventilation settings',
    description: 'Duct diameter (75 or 90 mm) and the ventilation unit\'s rated total air exchange (m³/h) for balancing.',
    input: { ductDiameterMm: z.union([z.literal(75), z.literal(90)]).optional(), totalAirflowM3h: z.number().min(0).optional() },
    mutates: true,
    perFloor: false,
    run: ({ ductDiameterMm, totalAirflowM3h }, { session }) => {
      const s = () => session.store.getState();
      if (ductDiameterMm !== undefined) s().setDuctDiameterMm(ductDiameterMm);
      if (totalAirflowM3h !== undefined) s().setTotalVentAirflowM3h(totalAirflowM3h);
      return { ductDiameterMm: s().ductDiameterMm, totalAirflowM3h: s().totalVentAirflowM3h };
    },
  }),

  defineTool({
    name: 'vent_summary',
    title: 'Ventilation summary',
    description: 'Deflectors with airflow and duct lengths, totals for supply/extract, and balance warnings, for the active floor.',
    input: {},
    mutates: false,
    run: (_args, { session }) => ventilationSummary(session.store.getState()),
  }),
];

function routeDuct(get: () => StoreState, deflectorId: string, boxId: string, via: Array<{ x: number; y: number }>) {
  const s = get;
  const deflector = s().deflectors.find((candidate) => candidate.id === deflectorId);
  if (!deflector) throw new ToolError(`No such deflector: ${deflectorId}`);
  const box = s().distributionBoxes.find((candidate) => candidate.id === boxId);
  if (!box) throw new ToolError(`No such distribution box: ${boxId}`);
  s().startRouteDuct(deflectorId);
  for (const elbow of via) s().addDuctRoutePoint(elbow);
  s().addDuctRoutePoint(box.position);
  if (s().ductRouting) {
    s().cancelDuctRouting();
    throw new ToolError(`The duct from "${deflector.name}" could not be connected to the box; an elbow may be too close to the one before it.`);
  }
  if (s().deflectors.find((candidate) => candidate.id === deflectorId)?.distributionBoxId !== boxId) {
    throw new ToolError(`The duct from "${deflector.name}" did not end on the box.`);
  }
}
