import { z } from 'zod';
import { generateSampleProject } from '../../state/sampleProject';
import { ToolError } from '../session';
import { defineTool, round } from './framework';
import { buildingHeatLoss, isFloorHeated } from '../../state/floors';
import { heatingTotals } from '../../geometry/quantities';

const levelName = (level: number): string => (level < 0 ? (level === -1 ? 'Basement' : `Basement ${-level}`) : level === 0 ? 'Ground floor' : `Floor ${level}`);

export const projectTools = [
  defineTool({
    name: 'project_overview',
    title: 'Project overview',
    description:
      'Start here. Describes the project: floors, what is drawn on each, key totals, the file it is saved to, and the coordinate conventions. ' +
      'Everything is in millimetres on a plan with +x to the right and +y DOWN; the origin is arbitrary, so pick one (say the building\'s top-left outer corner at 0,0) and stay with it on every floor.',
    input: {},
    mutates: false,
    perFloor: false,
    run: (_args, { session, hosted }) => {
      const s = session.state;
      const counts = (state: Record<string, unknown>) => ({
        walls: (state.walls as unknown[])?.length ?? 0,
        openings: (state.openings as unknown[])?.length ?? 0,
        heatingZones: (state.zones as unknown[])?.length ?? 0,
        manifolds: (state.manifolds as unknown[])?.length ?? 0,
        ventZones: (state.ventZones as unknown[])?.length ?? 0,
        distributionBoxes: (state.distributionBoxes as unknown[])?.length ?? 0,
        deflectors: (state.deflectors as unknown[])?.length ?? 0,
        waterSources: (state.waterSources as unknown[])?.length ?? 0,
        sewerConnections: (state.sewerConnections as unknown[])?.length ?? 0,
        fixtures: (state.fixtures as unknown[])?.length ?? 0,
        electricalDevices: (state.electricalDevices as unknown[])?.length ?? 0,
        electricalCircuits: (state.electricalCircuits as unknown[])?.length ?? 0,
        tileZones: (state.tileZones as unknown[])?.length ?? 0,
        ceilingZones: (state.ceilingZones as unknown[])?.length ?? 0,
        furniture: (state.furniture as unknown[])?.length ?? 0,
      });
      const floors = s.floors.map((floor) => ({
        id: floor.id,
        level: floor.level,
        name: floor.name ?? levelName(floor.level),
        heated: isFloorHeated(floor),
        active: floor.id === s.activeFloorId,
        contents: counts(floor.id === s.activeFloorId ? (s as unknown as Record<string, unknown>) : (s.otherFloorData[floor.id] ?? {})),
      }));
      const heat = buildingHeatLoss(s, s.construction, s.designIndoorTempC, s.outdoorDesignTempC);
      return {
        // A hosted server's files are its own business: the link is how a project is named.
        file: hosted ? null : session.path,
        units: 'millimetres; +x right, +y down; angles in degrees clockwise',
        floors,
        designConditions: { indoorC: s.designIndoorTempC, outdoorC: s.outdoorDesignTempC },
        buildingHeatLossW: Math.round(heat.totalW),
        heating: {
          ...Object.fromEntries(
            Object.entries(heatingTotals(s.zones, s, s.pipeOuterDiameterMm)).map(([key, value]) => [key, Math.round(value * 10) / 10]),
          ),
          supplyTempC: s.supplyTempC,
          returnTempC: s.returnTempC,
        },
        floorAreaM2: round(heat.floorAreaM2, 1),
      };
    },
  }),

  defineTool({
    name: 'project_new',
    title: 'New project',
    description: 'Discard the current project and start an empty one (one ground floor, default building settings). The attached file is detached and left untouched, so it is never overwritten by accident: call project_save with a path to attach a file for the new project.',
    input: { generate_sample: z.boolean().optional().describe('Fill it with the built-in sample house (12 × 9 m, every system) instead of leaving it empty.') },
    mutates: false,
    perFloor: false,
    run: ({ generate_sample }, { session }) => {
      session.newProject();
      if (generate_sample) generateSampleProject(session.store);
      return { ok: true, sample: Boolean(generate_sample), file: null };
    },
  }),

  defineTool({
    name: 'project_open',
    title: 'Open project file',
    description: 'Load a project saved by the app ("Save project") or by this server, replacing the current one. The file stays attached: every later change is written back to it.',
    input: { path: z.string().describe('Absolute path of the project JSON file.') },
    mutates: false,
    perFloor: false,
    run: ({ path }, { session }) => {
      session.openFile(path);
      session.path = path;
      return { ok: true, file: session.path };
    },
  }),

  defineTool({
    name: 'project_save',
    title: 'Save project file',
    description:
      'Write the project to a JSON file the app can open with "Load project", and attach that file so later changes are saved to it automatically. ' +
      'Without a path, saves to the already attached file.',
    input: { path: z.string().optional().describe('Absolute path to write. Parent folders are created.') },
    mutates: false,
    perFloor: false,
    run: ({ path }, { session }) => ({ ok: true, file: session.saveFile(path) }),
  }),

  defineTool({
    name: 'project_undo',
    title: 'Undo last change',
    description: 'Undo the most recent change made through this server (up to 30 steps).',
    input: {},
    mutates: false,
    perFloor: false,
    run: (_args, { session }) => {
      if (!session.undo()) throw new ToolError('Nothing to undo.');
      return { ok: true };
    },
  }),

  defineTool({
    name: 'project_export_json',
    title: 'Export project JSON',
    description: 'The whole project as the app saves it (large). Prefer list_elements and the summary tools; use this to inspect fields the other tools do not expose.',
    input: {},
    mutates: false,
    perFloor: false,
    run: (_args, { session }) => session.serialize(),
  }),

  defineTool({
    name: 'project_import_json',
    title: 'Import project JSON',
    description: 'Replace the project with one given inline, in the app\'s save format. For bulk authoring; older formats are migrated as the app does on load.',
    input: { project: z.record(z.string(), z.unknown()).describe('The project object (must have a "zones" array).') },
    mutates: false,
    perFloor: false,
    run: ({ project }, { session }) => {
      session.load(project);
      if (session.path) session.saveFile();
      return { ok: true };
    },
  }),

  defineTool({
    name: 'floor_list',
    title: 'List floors',
    description: 'The building\'s floors, bottom to top, with which one is active.',
    input: {},
    mutates: false,
    perFloor: false,
    run: (_args, { session }) =>
      session.state.floors.map((floor) => ({
        id: floor.id,
        level: floor.level,
        name: floor.name ?? levelName(floor.level),
        heated: isFloorHeated(floor),
        active: floor.id === session.state.activeFloorId,
      })),
  }),

  defineTool({
    name: 'floor_add',
    title: 'Add a floor',
    description:
      'Add a floor above the top one or a basement below the lowest, and make it the active floor. Every drawing tool then works on it (or pass `floor` to any tool to pick one). ' +
      'Use the same coordinate origin on every floor so the walls line up.',
    input: {
      where: z.enum(['above', 'below']),
      name: z.string().optional(),
      heated: z.boolean().optional().describe('Default: floors from the ground up are heated, basements are not.'),
    },
    mutates: true,
    perFloor: false,
    run: ({ where, name, heated }, { session }) => {
      session.state.addFloor(where);
      const id = session.state.activeFloorId;
      if (name) session.state.renameFloor(id, name);
      if (heated !== undefined) session.state.setFloorHeated(id, heated);
      const floor = session.state.floors.find((candidate) => candidate.id === id)!;
      return { id, level: floor.level, name: floor.name ?? levelName(floor.level) };
    },
  }),

  defineTool({
    name: 'floor_update',
    title: 'Rename a floor or change whether it is heated',
    description: 'Set a floor\'s name and/or whether it is heated (an unheated floor such as a cellar takes part of the temperature difference, see heat loss).',
    input: {
      target: z.union([z.string(), z.number()]).describe('Floor id, name or level.'),
      name: z.string().optional(),
      heated: z.boolean().optional(),
    },
    mutates: true,
    perFloor: false,
    run: ({ target, name, heated }, { session }) => {
      const floor = session.state.floors.find((candidate) => candidate.id === target || candidate.name === target || candidate.level === target);
      if (!floor) throw new ToolError(`No floor "${target}".`);
      if (name !== undefined) session.state.renameFloor(floor.id, name);
      if (heated !== undefined) session.state.setFloorHeated(floor.id, heated);
      return { ok: true, id: floor.id };
    },
  }),

  defineTool({
    name: 'floor_delete',
    title: 'Delete a floor',
    description: 'Delete a floor and everything drawn on it. The floors above (or below, for a basement) move one level to close the gap.',
    input: { target: z.union([z.string(), z.number()]).describe('Floor id, name or level.') },
    mutates: true,
    perFloor: false,
    run: ({ target }, { session }) => {
      const floor = session.state.floors.find((candidate) => candidate.id === target || candidate.name === target || candidate.level === target);
      if (!floor) throw new ToolError(`No floor "${target}".`);
      if (session.state.floors.length <= 1) throw new ToolError('The last floor cannot be deleted.');
      session.state.deleteFloor(floor.id);
      return { ok: true };
    },
  }),
];
