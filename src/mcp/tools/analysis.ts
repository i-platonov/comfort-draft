import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { z } from 'zod';
import { buildingQuantities } from '../../geometry/buildingQuantities';
import { PROFILE_CATALOG, PROFILE_ORDER, collectProfileRuns, computeCeilingLayout, defaultStockChoice, planProfileStock, summarizeBoards } from '../../geometry/drywallCeiling';
import { calculateRoomHeatLoss } from '../../geometry/roomHeatLoss';
import { buildCircuitTableCsv } from '../../export/electricalCircuitsTable';
import { renderDrawingSheet, SHEET_KINDS, EMPTY_TITLE_BLOCK } from '../../export/drawing';
import type { DrawingSource } from '../../export/drawing';
import { sampleTranslator } from '../../export/drawing/fixtures/sampleProject';
import { buildingHeatLoss, floorContextFor, floorDrawings, isFloorHeated } from '../../state/floors';
import { ToolError } from '../session';
import { defineTool, mm2ToM2, round } from './framework';
import { electricalSummary } from './electrical';
import { heatingSummary } from './heating';
import { plumbingSummary } from './plumbing';
import { ventilationSummary } from './ventilation';
import { listRooms } from './construction';

const heatElementLabel = (key: string) => key;

export const analysisTools = [
  defineTool({
    name: 'heat_loss_report',
    title: 'Heat loss report',
    description:
      'Design heat loss simplified after EN 12831: transmission through each kind of envelope element, ventilation loss, the total in W and W/m², per floor and for the whole building, and per room on the active floor ' +
      '(including heat passing between rooms at different temperatures). Uses the design temperatures and the building parameters (building_set). Needs closed rooms of walls. The whole-building total can be handed to the heating design with heating_settings_set houseHeatLossW.',
    input: {},
    mutates: false,
    perFloor: false,
    run: (_args, { session }) => {
      const s = session.store.getState();
      const building = buildingHeatLoss(s, s.construction, s.designIndoorTempC, s.outdoorDesignTempC);
      if (building.floors.length === 0) throw new ToolError('Nothing to calculate: draw walls first (walls_add_outline).');
      const drawings = floorDrawings(s);
      const rooms = calculateRoomHeatLoss({
        walls: s.walls, openings: s.openings, skylights: s.skylights, deflectors: s.deflectors, construction: s.construction,
        indoorC: s.designIndoorTempC, outdoorC: s.outdoorDesignTempC, zones: s.zones, ventZones: s.ventZones, roomDefinitions: s.roomDefinitions,
        floorContext: floorContextFor(drawings, s.activeFloorId, s.designIndoorTempC),
      });
      return {
        designConditions: { indoorC: s.designIndoorTempC, outdoorC: s.outdoorDesignTempC },
        buildingTotalW: Math.round(building.totalW),
        heatedFloorAreaM2: round(building.floorAreaM2, 1),
        wPerM2: building.floorAreaM2 > 0 ? Math.round(building.totalW / building.floorAreaM2) : null,
        floors: building.floors.map(({ floor, result }) => ({
          floor: floor.name ?? `level ${floor.level}`,
          heated: isFloorHeated(floor),
          totalW: Math.round(result.totalW),
          transmissionW: Math.round(result.transmissionW),
          ventilationW: Math.round(result.ventilation.heatW),
          floorAreaM2: round(result.floorAreaM2, 1),
          wPerM2: Math.round(result.perFloorAreaWm2),
          elements: result.elements.filter((element) => element.heatW !== 0 || element.areaM2 > 0).map((element) => ({
            element: heatElementLabel(element.key), areaM2: round(element.areaM2, 1), u: element.uValue === null ? null : round(element.uValue, 3), heatW: Math.round(element.heatW),
            ...(element.assumed ? { assumedUForItems: element.assumed } : {}),
          })),
        })),
        activeFloorRooms: rooms.map((room) => ({
          name: room.name, temperatureC: room.temperatureC, areaM2: round(room.areaM2, 1), transmissionW: Math.round(room.transmissionW),
          ventilationW: Math.round(room.ventilationW), internalW: Math.round(room.internalW), totalW: Math.round(room.totalW), wPerM2: Math.round(room.perAreaWm2),
        })),
      };
    },
  }),

  defineTool({
    name: 'building_quantities',
    title: 'Building quantities',
    description: 'Floor and ceiling area and the insulation boards of the floor, plinth and ceiling (area and volume), for the active floor.',
    input: {},
    mutates: false,
    run: (_args, { session }) => {
      const s = session.store.getState();
      const q = buildingQuantities(s.walls, s.construction, s.openings);
      const board = (surface: typeof q.floorInsulation) => (surface ? { material: surface.board.material, thicknessMm: surface.board.thicknessMm, areaM2: round(surface.areaM2, 1), volumeM3: round(surface.volumeM3, 2) } : null);
      return { floorAreaM2: round(q.floorAreaM2, 1), roomsEnclosed: q.enclosed, ceilingAreaM2: round(q.ceilingAreaM2, 1), floorInsulation: board(q.floorInsulation), plinthInsulation: board(q.plinthInsulation), ceilingInsulation: board(q.ceilingInsulation) };
    },
  }),

  defineTool({
    name: 'ceiling_materials',
    title: 'Ceiling shopping list',
    description: 'The drywall ceiling shopping list for the active floor: profile bars per stock length (auto-picked to minimise waste), hangers, connectors, fixings, screws, and boards with offcuts reused.',
    input: {},
    mutates: false,
    run: (_args, { session }) => {
      const s = session.store.getState();
      const layouts = s.ceilingZones.map((zone) => ({ zone, layout: computeCeilingLayout(zone) }));
      if (layouts.length === 0) throw new ToolError('No ceiling zones on this floor.');
      const runs = collectProfileRuns(layouts);
      const profiles = PROFILE_ORDER.filter((key) => (runs[key]?.length ?? 0) > 0).map((key) => {
        const plan = planProfileStock(runs[key] ?? [], s.profileStock[key] ?? defaultStockChoice(key), PROFILE_CATALOG[key].stockLengthsMm);
        return { profile: PROFILE_CATALOG[key].label, barsByLengthMm: plan.quantities, requiredM: round(plan.requiredMm / 1000, 1), purchasedM: round(plan.purchasedMm / 1000, 1), splices: plan.spliceCount };
      });
      return {
        profiles,
        boards: summarizeBoards(layouts).map((entry) => ({ type: entry.boardType, sizeMm: `${entry.lengthMm}×${entry.widthMm}×${entry.thicknessMm}`, boardsNeeded: entry.boardsNeeded, fullPieces: entry.fullPieces, cutPieces: entry.cutPieces, areaM2: mm2ToM2(entry.areaMm2) })),
        hangers: layouts.reduce((sum, { layout }) => sum + layout.hangers.length, 0),
        crossConnectors: layouts.reduce((sum, { layout }) => sum + layout.crossConnectors.length, 0),
        perimeterFixings: layouts.reduce((sum, { layout }) => sum + layout.perimeterFixings, 0),
        screws: layouts.reduce((sum, { layout }) => sum + layout.screws, 0),
        warnings: layouts.flatMap(({ zone, layout }) => layout.warnings.map((warning) => ({ zone: zone.name, ...warning }))),
      };
    },
  }),

  defineTool({
    name: 'electrical_circuits_csv',
    title: 'Circuits table as CSV',
    description: 'The circuits table (circuit, rooms, devices, sockets) as CSV text, optionally also written to a file.',
    input: { delimiter: z.enum([',', ';']).optional(), path: z.string().optional().describe('Absolute path to write the CSV to.') },
    mutates: false,
    run: ({ delimiter, path }, { session }) => {
      const s = session.store.getState();
      const csv = buildCircuitTableCsv(s.electricalCircuits, s.electricalDevices, { circuit: 'Circuit', rooms: 'Rooms', devices: 'Devices', sockets: 'Sockets', unassigned: 'Unassigned' }, delimiter ?? ',');
      if (path) {
        mkdirSync(dirname(resolve(path)), { recursive: true });
        writeFileSync(resolve(path), csv);
        return { file: resolve(path), rows: csv.split('\r\n').length - 1 };
      }
      return csv;
    },
  }),

  defineTool({
    name: 'drawing_render',
    title: 'Render a drawing sheet',
    description:
      'Render a print-ready drawing sheet of the active floor to an SVG file: the heating, ventilation or electrical plan, an axonometric/perspective view, or the construction schedule (openings, building data, heat-loss table). ' +
      'Returns the file path, the 1:N scale used and any layout problems (overlapping or clipped text). Use it to check the design visually or to hand over drawings.',
    input: {
      kind: z.enum(SHEET_KINDS),
      paper: z.enum(['A3', 'A4']).optional(),
      scale: z.union([z.literal('auto'), z.number().positive()]).optional().describe('1:N, or "auto" for the largest standard scale that fits.'),
      color: z.boolean().optional(),
      view: z.enum(['isometric', 'perspective']).optional().describe('Axonometric sheets only.'),
      cutaway: z.boolean().optional().describe('Axonometric sheets only: lower the near walls to show the inside.'),
      language: z.enum(['en', 'de', 'cs']).optional(),
      path: z.string().optional().describe('Absolute path of the SVG to write. Default: a file in the system temp folder.'),
    },
    mutates: false,
    run: ({ kind, paper, scale, color, view, cutaway, language, path }, { session }) => {
      const s = session.store.getState();
      const lang = language ?? 'en';
      const source: DrawingSource = { ...(s as unknown as DrawingSource), floorContext: floorContextFor(floorDrawings(s), s.activeFloorId, s.designIndoorTempC) };
      const sheet = renderDrawingSheet(
        source,
        {
          kind, paper: paper ?? s.drawingSheet.paper, scale: scale ?? s.drawingSheet.scale, color: color ?? s.drawingSheet.color,
          ...(view ? { view } : {}), ...(cutaway !== undefined ? { cutaway } : {}),
          locale: lang, date: new Date().toISOString().slice(0, 7), titleBlock: { ...EMPTY_TITLE_BLOCK, ...s.drawingSheet.titleBlock },
        },
        sampleTranslator(lang),
      );
      const file = resolve(path ?? join(tmpdir(), 'comfort-draft-mcp', `${kind}-${Date.now()}.svg`));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, sheet.svg);
      return { file, scale: `1:${sheet.scale}`, paperMm: `${sheet.paperWidthMm} × ${sheet.paperHeightMm}`, issues: sheet.issues };
    },
  }),

  defineTool({
    name: 'drawing_titleblock_set',
    title: 'Set the drawing title block',
    description: 'Fill in the title block printed on exported drawing sheets (drawn by, checked by, investor, project, job number, drawing number, copy number) and the default paper, scale and colour.',
    input: {
      drawnBy: z.string().optional(), checkedBy: z.string().optional(), investor: z.string().optional(), project: z.string().optional(),
      jobNumber: z.string().optional(), drawingNumber: z.string().optional(), copyNumber: z.string().optional(),
      paper: z.enum(['A3', 'A4']).optional(), scale: z.union([z.literal('auto'), z.number().positive()]).optional(), color: z.boolean().optional(),
    },
    mutates: true,
    perFloor: false,
    run: ({ paper, scale, color, ...titleBlock }, { session }) => {
      const clean = Object.fromEntries(Object.entries(titleBlock).filter(([, value]) => value !== undefined));
      session.store.getState().updateDrawingSheet({ ...(paper ? { paper } : {}), ...(scale !== undefined ? { scale } : {}), ...(color !== undefined ? { color } : {}), titleBlock: clean as never });
      return session.store.getState().drawingSheet;
    },
  }),

  defineTool({
    name: 'design_check',
    title: 'Design check',
    description: 'One call that checks the active floor and lists what is missing or wrong: unnamed rooms, unrouted heating zones, circuits over the length limit, unbalanced ventilation, unrouted ducts, unassigned electrical devices, rooms without a heating zone. Run it before finishing.',
    input: {},
    mutates: false,
    run: (_args, { session }) => {
      const s = session.store.getState();
      const issues: string[] = [];
      const rooms = listRooms(session);
      if (s.walls.length === 0) issues.push('No walls drawn.');
      else if (rooms.length === 0) issues.push('The walls enclose no room: outlines must be closed, and interior walls must end on the centre line of the wall they meet.');
      for (const room of rooms) if (!room.named) issues.push(`Room ${room.number} (${room.areaM2} m²) has no name: use rooms_set.`);
      if (s.openings.length === 0 && s.walls.length > 0) issues.push('No doors or windows.');
      const heating = heatingSummary(s);
      for (const zone of heating.zones) issues.push(...zone.warnings.map((warning) => `Heating zone "${zone.name}": ${warning}`));
      if (heating.zones.length > 0 && s.manifolds.length === 0) issues.push('Heating zones but no manifold.');
      issues.push(...ventilationSummary(s).warnings.map((warning) => `Ventilation: ${warning}`));
      const electrical = electricalSummary(s);
      if (electrical.unassignedDevices > 0) issues.push(`${electrical.unassignedDevices} electrical device(s) are not on a circuit.`);
      const plumbing = plumbingSummary(s);
      for (const fixture of plumbing.fixtures) if (!fixture.drain && !fixture.cold) issues.push(`Fixture "${fixture.name}" has no pipes routed.`);
      return issues.length === 0 ? { ok: true, issues: [] } : { ok: false, issues };
    },
  }),
];
