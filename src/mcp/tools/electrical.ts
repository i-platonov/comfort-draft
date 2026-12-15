import { z } from 'zod';
import type { StoreState } from '../../state/store';
import { buildCircuitTableRows } from '../../export/electricalCircuitsTable';
import { ToolError } from '../session';
import { added, defineTool, idSet, point, round } from './framework';

export function electricalSummary(s: StoreState) {
  const rows = buildCircuitTableRows(s.electricalCircuits, s.electricalDevices, 'Unassigned');
  return {
    circuits: rows.map((row) => ({ circuit: row.circuit, rooms: row.rooms, lights: row.lights, switches: row.switches, sockets: row.sockets, wireLengthM: round(row.wireLengthM, 1), devices: row.devices })),
    devices: s.electricalDevices.map((device) => ({
      id: device.id, name: device.name, kind: device.kind, position: device.position, circuitId: device.circuitId, room: device.roomName ?? null, heightFromFloorMm: device.heightFromFloorMm,
      controlledBySwitchId: device.kind === 'light' ? device.controlledBySwitchId : undefined, sockets: device.kind === 'socket' ? (device.socketCount ?? 1) : undefined,
    })),
    unassignedDevices: s.electricalDevices.filter((device) => !device.circuitId && device.kind !== 'mainUnit').length,
  };
}

export const electricalTools = [
  defineTool({
    name: 'electrical_circuits_add',
    title: 'Add circuits',
    description: 'Create named electrical circuits (e.g. "Lighting", "Sockets – kitchen"). Devices are assigned to circuits when placed with electrical_devices_add.',
    input: { circuits: z.array(z.object({ name: z.string(), color: z.string().optional().describe('CSS colour, e.g. #d33.') })).min(1) },
    mutates: true,
    run: ({ circuits }, { session }) => {
      const s = () => session.store.getState();
      s().setDesignMode('electrical');
      const before = idSet(s().electricalCircuits);
      for (const spec of circuits) {
        s().addElectricalCircuit();
        const circuit = s().electricalCircuits[s().electricalCircuits.length - 1];
        s().updateElectricalCircuitName(circuit.id, spec.name);
        if (spec.color) s().updateElectricalCircuitColor(circuit.id, spec.color);
      }
      s().selectElectricalCircuit(null);
      return { created: added(before, s().electricalCircuits).map((circuit) => ({ id: circuit.id, name: circuit.name, color: circuit.color })) };
    },
  }),

  defineTool({
    name: 'electrical_devices_add',
    title: 'Place electrical devices',
    description:
      'Place lights, switches, sockets and the distribution board (`mainUnit`). Wall switches and sockets sit on the wall face, rotated to face into the room (0° faces +y/down, 90° faces left, 180° up, 270° right); ' +
      'lights go in the middle of the ceiling. Assign each to a circuit, name its room, and link lights to the switch that controls them (`controlledBy` = index of a switch earlier in this same list, or a switch id). ' +
      'Default heights: switch 1200, socket 300, light = ceiling. Call electrical_autowire afterwards to draw the wires.',
    input: {
      devices: z
        .array(
          z.object({
            kind: z.enum(['light', 'switch', 'socket', 'mainUnit']),
            position: point,
            name: z.string().optional(),
            room: z.string().optional(),
            circuitId: z.string().optional(),
            rotationDeg: z.number().optional(),
            heightFromFloorMm: z.number().optional(),
            socketCount: z.number().int().min(1).max(6).optional().describe('Sockets: 2 = a double socket.'),
            switchType: z.enum(['master', 'slave']).optional(),
            masterSwitch: z.union([z.string(), z.number().int()]).optional().describe('Slave switch: its master, as a switch id or the index of an earlier device in this list.'),
            controlledBy: z.union([z.string(), z.number().int()]).optional().describe('Light: the switch controlling it, as a switch id or the index of an earlier switch in this list.'),
          }),
        )
        .min(1)
        .max(500),
    },
    mutates: true,
    run: ({ devices }, { session }) => {
      const s = () => session.store.getState();
      s().setDesignMode('electrical');
      const before = idSet(s().electricalDevices);
      const placedIds: string[] = [];
      const resolve = (ref: string | number): string => {
        if (typeof ref === 'number') {
          const id = placedIds[ref];
          if (!id) throw new ToolError(`Device index ${ref} does not refer to an earlier device in this call.`);
          return id;
        }
        if (!s().electricalDevices.some((device) => device.id === ref)) throw new ToolError(`No such device: ${ref}`);
        return ref;
      };
      for (const spec of devices) {
        if (spec.circuitId && !s().electricalCircuits.some((circuit) => circuit.id === spec.circuitId)) throw new ToolError(`No such circuit: ${spec.circuitId}`);
        s().placeElectricalDeviceAt(spec.position, spec.kind);
        const device = s().electricalDevices[s().electricalDevices.length - 1];
        placedIds.push(device.id);
        if (spec.name) s().updateElectricalDeviceName(device.id, spec.name);
        if (spec.room) s().updateElectricalDeviceRoom(device.id, spec.room);
        if (spec.circuitId) s().assignDeviceToCircuit(device.id, spec.circuitId);
        if (spec.rotationDeg) s().updateElectricalDeviceRotation(device.id, spec.rotationDeg);
        if (spec.heightFromFloorMm !== undefined) s().updateElectricalDeviceHeight(device.id, spec.heightFromFloorMm);
        if (spec.socketCount && spec.kind === 'socket') s().updateSocketCount(device.id, spec.socketCount);
        if (spec.switchType && spec.kind === 'switch') s().updateSwitchType(device.id, spec.switchType);
        if (spec.masterSwitch !== undefined) s().setMasterSwitch(device.id, resolve(spec.masterSwitch));
        if (spec.controlledBy !== undefined && spec.kind === 'light') s().setLightControllingSwitch(device.id, resolve(spec.controlledBy));
      }
      s().selectElectricalDevice(null);
      return { created: added(before, s().electricalDevices).map((device) => ({ id: device.id, kind: device.kind, name: device.name, circuitId: device.circuitId })) };
    },
  }),

  defineTool({
    name: 'electrical_assign',
    title: 'Assign devices to a circuit',
    description: 'Put existing devices on a circuit (or pass circuitId null to unassign them).',
    input: { deviceIds: z.array(z.string()).min(1), circuitId: z.string().nullable() },
    mutates: true,
    run: ({ deviceIds, circuitId }, { session }) => {
      const s = () => session.store.getState();
      for (const id of deviceIds) {
        if (!s().electricalDevices.some((device) => device.id === id)) throw new ToolError(`No such device: ${id}`);
        s().assignDeviceToCircuit(id, circuitId);
      }
      return electricalSummary(s());
    },
  }),

  defineTool({
    name: 'electrical_autowire',
    title: 'Auto-wire circuits',
    description: 'Draw the wires: switches to the lights they control, master switches to their slaves, and sockets on the same circuit to each other. Replaces existing wires.',
    input: {},
    mutates: true,
    run: (_args, { session }) => {
      session.store.getState().autoWireElectricalCircuits();
      return electricalSummary(session.store.getState());
    },
  }),

  defineTool({
    name: 'electrical_summary',
    title: 'Electrical summary',
    description: 'Circuits (rooms, device counts, wire length) and every device, for the active floor.',
    input: {},
    mutates: false,
    run: (_args, { session }) => electricalSummary(session.store.getState()),
  }),
];
