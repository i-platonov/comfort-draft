import { z } from 'zod';
import type { StoreState } from '../../state/store';
import { ToolError } from '../session';
import { defineTool, point } from './framework';
import { describeZone } from './heating';

const KINDS = [
  'walls', 'openings', 'rooms', 'skylights',
  'heating_zones', 'manifolds',
  'vent_zones', 'vent_boxes', 'deflectors',
  'water_sources', 'sewer_connections', 'fixtures',
  'electrical_devices', 'electrical_circuits',
  'tile_zones', 'ceiling_zones', 'furniture',
] as const;
type Kind = (typeof KINDS)[number];
const kindSchema = z.enum(KINDS);

const read = (s: StoreState, kind: Kind): Array<{ id: string }> => {
  switch (kind) {
    case 'walls': return s.walls;
    case 'openings': return s.openings;
    case 'rooms': return s.roomDefinitions;
    case 'skylights': return s.skylights;
    case 'heating_zones': return s.zones;
    case 'manifolds': return s.manifolds;
    case 'vent_zones': return s.ventZones;
    case 'vent_boxes': return s.distributionBoxes;
    case 'deflectors': return s.deflectors;
    case 'water_sources': return s.waterSources;
    case 'sewer_connections': return s.sewerConnections;
    case 'fixtures': return s.fixtures;
    case 'electrical_devices': return s.electricalDevices;
    case 'electrical_circuits': return s.electricalCircuits;
    case 'tile_zones': return s.tileZones;
    case 'ceiling_zones': return s.ceilingZones;
    case 'furniture': return s.furniture;
  }
};

const remove = (s: StoreState, kind: Kind, id: string): void => {
  switch (kind) {
    case 'walls': return s.deleteWall(id);
    case 'openings': return s.deleteOpening(id);
    case 'rooms': return s.deleteRoomDefinition(id);
    case 'skylights': return s.deleteSkylights([id]);
    case 'heating_zones': return s.deleteZone(id);
    case 'manifolds': return s.deleteManifold(id);
    case 'vent_zones': return s.deleteVentZone(id);
    case 'vent_boxes': return s.deleteDistributionBox(id);
    case 'deflectors': return s.deleteDeflector(id);
    case 'water_sources': return s.deleteWaterSource(id);
    case 'sewer_connections': return s.deleteSewerConnection(id);
    case 'fixtures': return s.deleteFixture(id);
    case 'electrical_devices': return s.deleteElectricalDevice(id);
    case 'electrical_circuits': return s.deleteElectricalCircuit(id);
    case 'tile_zones': return s.deleteTileZone(id);
    case 'ceiling_zones': return s.deleteCeilingZone(id);
    case 'furniture': return s.deleteFurniture(id);
  }
};

const MOVABLE = ['manifolds', 'vent_boxes', 'deflectors', 'water_sources', 'sewer_connections', 'fixtures', 'electrical_devices', 'furniture', 'skylights'] as const;

export const elementTools = [
  defineTool({
    name: 'list_elements',
    title: 'List elements',
    description:
      `List what is drawn on the active floor, by kind: ${KINDS.join(', ')}. Returns each element with its id and fields (heating zones with their derived lengths and output). ` +
      'Use it to find ids and to check your work. For overviews prefer project_overview and the per-system summaries.',
    input: { kind: kindSchema },
    mutates: false,
    run: ({ kind }, { session }) => {
      const s = session.store.getState();
      if (kind === 'heating_zones') return s.zones.map((zone) => describeZone(zone, s));
      return read(s, kind).map((item) => {
        const { spiral, spiralOverride, ...rest } = item as Record<string, unknown>;
        void spiral;
        void spiralOverride;
        return rest;
      });
    },
  }),

  defineTool({
    name: 'delete_elements',
    title: 'Delete elements',
    description: 'Delete elements by id. Deleting a wall also deletes its doors and windows; deleting a manifold unroutes the zones connected to it; deleting a circuit unassigns its devices.',
    input: { kind: kindSchema, ids: z.array(z.string()).min(1) },
    mutates: true,
    run: ({ kind, ids }, { session }) => {
      const missing = ids.filter((id) => !read(session.store.getState(), kind).some((item) => item.id === id));
      if (missing.length) throw new ToolError(`No such ${kind} element: ${missing.join(', ')}`);
      for (const id of ids) remove(session.store.getState(), kind, id);
      return { deleted: ids.length, remaining: read(session.store.getState(), kind).length };
    },
  }),

  defineTool({
    name: 'move_element',
    title: 'Move a placed element',
    description: `Move a placed element to a new position (mm) and/or rotate it. Kinds: ${MOVABLE.join(', ')}. Pipes, ducts and wires that end on it follow.`,
    input: { kind: z.enum(MOVABLE), id: z.string(), to: point.optional(), rotationDeg: z.number().optional() },
    mutates: true,
    run: ({ kind, id, to, rotationDeg }, { session }) => {
      const s = () => session.store.getState();
      if (!read(s(), kind).some((item) => item.id === id)) throw new ToolError(`No such ${kind} element: ${id}`);
      if (to) {
        switch (kind) {
          case 'manifolds': s().updateManifoldPosition(id, to); break;
          case 'vent_boxes': s().updateDistributionBoxPosition(id, to); break;
          case 'deflectors': s().updateDeflectorPosition(id, to); break;
          case 'water_sources': s().updateWaterSourcePosition(id, to); break;
          case 'sewer_connections': s().updateSewerConnectionPosition(id, to); break;
          case 'fixtures': s().updateFixturePosition(id, to); break;
          case 'electrical_devices': s().updateElectricalDevicePosition(id, to); break;
          case 'furniture': s().updateFurniture(id, { position: to }); break;
          case 'skylights': s().updateSkylight(id, { position: to }); break;
        }
      }
      if (rotationDeg !== undefined) {
        switch (kind) {
          case 'manifolds': s().setManifoldRotation(id, rotationDeg); break;
          case 'vent_boxes': s().setDistributionBoxRotation(id, rotationDeg); break;
          case 'water_sources': s().setWaterSourceRotation(id, rotationDeg); break;
          case 'sewer_connections': s().setSewerConnectionRotation(id, rotationDeg); break;
          case 'electrical_devices': s().updateElectricalDeviceRotation(id, rotationDeg); break;
          case 'furniture': s().updateFurniture(id, { rotationDeg }); break;
          default: throw new ToolError(`${kind} cannot be rotated.`);
        }
      }
      return { ok: true };
    },
  }),
];
