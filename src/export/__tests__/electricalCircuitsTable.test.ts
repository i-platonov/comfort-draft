import { describe, expect, it } from 'vitest';
import type { ElectricalCircuit, ElectricalDevice } from '../../types';
import { buildCircuitTableCsv, buildCircuitTableRows } from '../electricalCircuitsTable';

const circuit = (id: string, name: string): ElectricalCircuit => ({ id, name, color: '#000', wires: [] });
const device = (
    id: string,
    kind: ElectricalDevice['kind'],
    circuitId: string | null,
    socketCount?: number,
    roomName?: string,
): ElectricalDevice => ({
    id,
    name: id,
    kind,
    position: { x: 0, y: 0 },
    circuitId,
    controlledBySwitchId: null,
    socketCount,
    roomName,
    heightFromFloorMm: 300,
});

const headers = { circuit: 'Circuit', rooms: 'Rooms', devices: 'Devices', sockets: 'Sockets', unassigned: 'Unassigned' };

describe('buildCircuitTableRows', () => {
    it('lists device names per circuit and sums socket units', () => {
        const rows = buildCircuitTableRows(
            [circuit('c1', 'Kitchen'), circuit('c2', 'Empty')],
            [device('S1', 'socket', 'c1', 2), device('S2', 'socket', 'c1'), device('L1', 'light', 'c1')],
            'Unassigned',
        );
        expect(rows).toEqual([
            { circuit: 'Kitchen', rooms: [], devices: ['S1', 'S2', 'L1'], sockets: 3 },
            { circuit: 'Empty', rooms: [], devices: [], sockets: 0 },
        ]);
    });

    it('adds an unassigned row for devices without a (valid) circuit', () => {
        const rows = buildCircuitTableRows(
            [circuit('c1', 'Kitchen')],
            [device('S1', 'socket', null), device('S2', 'socket', 'gone', 4)],
            'Unassigned',
        );
        expect(rows[rows.length - 1]).toEqual({ circuit: 'Unassigned', rooms: [], devices: ['S1', 'S2'], sockets: 5 });
    });

    it('lists distinct, non-blank room names in first-seen order', () => {
        const rows = buildCircuitTableRows(
            [circuit('c1', 'Ground floor')],
            [
                device('S1', 'socket', 'c1', 1, 'Kitchen'),
                device('L1', 'light', 'c1', undefined, 'Hall'),
                device('S2', 'socket', 'c1', 1, ' Kitchen '),
                device('S3', 'socket', 'c1', 1, '  '),
            ],
            'Unassigned',
        );
        expect(rows[0].rooms).toEqual(['Kitchen', 'Hall']);
    });
});

describe('buildCircuitTableCsv', () => {
    it('quotes cells containing the delimiter or quotes', () => {
        const csv = buildCircuitTableCsv(
            [circuit('c1', 'Living "A"')],
            [device('S1', 'socket', 'c1'), device('S2', 'socket', 'c1')],
            headers,
        );
        expect(csv).toBe('Circuit,Rooms,Devices,Sockets\r\n"Living ""A""",,"S1, S2",2');
    });

    it('supports a semicolon delimiter', () => {
        const csv = buildCircuitTableCsv(
            [circuit('c1', 'K')],
            [device('S1', 'socket', 'c1', 1, 'Kitchen')],
            headers,
            ';',
        );
        expect(csv).toBe('Circuit;Rooms;Devices;Sockets\r\nK;Kitchen;S1;1');
    });
});
