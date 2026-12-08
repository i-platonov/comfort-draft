import { mmToMeters, pathLengthMm } from '../geometry/length';
import type { ElectricalCircuit, ElectricalDevice } from '../types';

export interface CircuitTableRow {
    circuit: string;
    /** Distinct room names of the circuit's devices, in first-seen order. */
    rooms: string[];
    devices: string[];
    sockets: number;
    lights: number;
    switches: number;
    /** Total length of the circuit's drawn wire runs, m; 0 for the unassigned row. */
    wireLengthM: number;
}

export interface CircuitTableHeaders {
    circuit: string;
    rooms: string;
    devices: string;
    sockets: string;
    /** Label for the trailing row of devices not assigned to any circuit. */
    unassigned: string;
}

/** Total socket units across a set of devices — a double socket counts as 2. */
function countSockets(devices: ElectricalDevice[]): number {
    return devices
        .filter((d) => d.kind === 'socket')
        .reduce((sum, d) => sum + (d.socketCount ?? 1), 0);
}

function countKind(devices: ElectricalDevice[], kind: ElectricalDevice['kind']): number {
    return devices.filter((d) => d.kind === kind).length;
}

function distinctRooms(devices: ElectricalDevice[]): string[] {
    return Array.from(new Set(devices.map((d) => d.roomName?.trim() ?? '').filter((r) => r !== '')));
}

/**
 * One row per circuit (in the circuits' own order) listing its device names and socket
 * total. Devices with no circuit go in a final "unassigned" row, only if there are any.
 */
export function buildCircuitTableRows(
    circuits: ElectricalCircuit[],
    devices: ElectricalDevice[],
    unassignedLabel: string,
): CircuitTableRow[] {
    const rows = circuits.map((circuit) => {
        const members = devices.filter((d) => d.circuitId === circuit.id);
        return {
            circuit: circuit.name,
            rooms: distinctRooms(members),
            devices: members.map((d) => d.name),
            sockets: countSockets(members),
            lights: countKind(members, 'light'),
            switches: countKind(members, 'switch'),
            wireLengthM: mmToMeters(circuit.wires.reduce((sum, wire) => sum + pathLengthMm(wire.points), 0)),
        };
    });
    const knownIds = new Set(circuits.map((c) => c.id));
    const unassigned = devices.filter((d) => d.circuitId === null || !knownIds.has(d.circuitId));
    if (unassigned.length > 0) {
        rows.push({
            circuit: unassignedLabel,
            rooms: distinctRooms(unassigned),
            devices: unassigned.map((d) => d.name),
            sockets: countSockets(unassigned),
            lights: countKind(unassigned, 'light'),
            switches: countKind(unassigned, 'switch'),
            wireLengthM: 0,
        });
    }
    return rows;
}

function csvCell(value: string, delimiter: string): string {
    return /["\r\n]/.test(value) || value.includes(delimiter) ? `"${value.replace(/"/g, '""')}"` : value;
}

/**
 * Renders the circuits table as CSV. `delimiter` should match the spreadsheet locale's
 * list separator — Excel in cs/de expects `;`, in en `,` — or it opens as one column.
 */
export function buildCircuitTableCsv(
    circuits: ElectricalCircuit[],
    devices: ElectricalDevice[],
    headers: CircuitTableHeaders,
    delimiter: ',' | ';' = ',',
): string {
    const rows = buildCircuitTableRows(circuits, devices, headers.unassigned);
    const lines = [
        [headers.circuit, headers.rooms, headers.devices, headers.sockets],
        ...rows.map((r) => [r.circuit, r.rooms.join(', '), r.devices.join(', '), String(r.sockets)]),
    ];
    return lines.map((cells) => cells.map((c) => csvCell(c, delimiter)).join(delimiter)).join('\r\n');
}
