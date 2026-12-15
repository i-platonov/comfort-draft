// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createServer } from './server';
import { ProjectSession } from './session';
import { createUfhStore, mergePersistedStoreState } from '../state/store';

let session: ProjectSession;
let client: Client;
let dir: string;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call<T = any>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
  const text = result.content[0].text;
  if (result.isError) throw new Error(text);
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
}

async function callError(name: string, args: Record<string, unknown> = {}): Promise<string> {
  const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
  expect(result.isError).toBe(true);
  return result.content[0].text;
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cd-mcp-'));
  session = new ProjectSession();
  const server = createServer(session);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
});

afterEach(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A 8 × 6 m ground floor: living room left, bedroom right, split by an interior wall at x = 5000. */
async function buildShell() {
  await call('walls_add_outline', {
    corners: [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }],
    thicknessMm: 300,
    material: 'porotherm30',
    insulation: [{ material: 'greyEps', thicknessMm: 200 }],
  });
  await call('walls_add', { walls: [{ from: { x: 5000, y: 0 }, to: { x: 5000, y: 6000 }, thicknessMm: 150 }] });
  await call('openings_add', {
    openings: [
      { kind: 'door', at: { x: 5000, y: 4500 }, opensToward: { x: 4800, y: 4500 } },
      { kind: 'door', at: { x: 0, y: 4500 }, opensToward: { x: 200, y: 4500 }, exterior: true },
      { kind: 'window', at: { x: 2500, y: 0 }, uw: 0.9 },
      { kind: 'window', at: { x: 6500, y: 6000 }, widthMm: 1500, uw: 0.9 },
    ],
  });
}

describe('comfort-draft MCP server', () => {
  it('lists every tool with a description and annotations', async () => {
    const { tools } = await client.listTools();
    expect(tools.length).toBeGreaterThan(50);
    for (const tool of tools) {
      expect(tool.description?.length ?? 0).toBeGreaterThan(20);
      expect(tool.annotations?.readOnlyHint).toBeDefined();
    }
    const walls = tools.find((tool) => tool.name === 'walls_add')!;
    expect(Object.keys(walls.inputSchema.properties!)).toContain('floor');
    expect(tools.find((tool) => tool.name === 'project_save')!.inputSchema.properties).not.toHaveProperty('floor');
  });

  it('builds a shell, finds the rooms and computes the heat loss', async () => {
    await buildShell();
    const rooms = await call<Array<{ name: string; areaM2: number; point: { x: number; y: number } }>>('rooms_list');
    expect(rooms).toHaveLength(2);
    await call('rooms_set', { rooms: [{ point: rooms[0].point, name: 'Living', temperatureC: 21 }, { point: rooms[1].point, name: 'Bedroom', temperatureC: 19 }] });
    const named = await call<Array<{ name: string; temperatureC: number }>>('rooms_list');
    expect(named.map((room) => room.name).sort()).toEqual(['Bedroom', 'Living']);
    expect(named.find((room) => room.name === 'Living')!.temperatureC).toBe(21);

    const report = await call('heat_loss_report');
    expect(report.buildingTotalW).toBeGreaterThan(1000);
    expect(report.activeFloorRooms).toHaveLength(2);
  });

  it('draws heating zones, routes them to a manifold and reports lengths', async () => {
    await buildShell();
    await call('heating_manifolds_add', { manifolds: [{ position: { x: 5000, y: 5700 }, name: 'M1' }] });
    const manifoldId = (await call<Array<{ id: string }>>('list_elements', { kind: 'manifolds' }))[0].id;
    const { created } = await call('heating_zones_add', {
      zones: [
        { name: 'Living', rect: { x0: 200, y0: 200, x1: 4850, y1: 5800 }, connectionCorner: 'bottom-right', targetRoomTempC: 21 },
        { name: 'Bedroom', rect: { x0: 5150, y0: 200, x1: 7800, y1: 5800 }, connectionCorner: 'bottom-left', targetRoomTempC: 19 },
      ],
    });
    expect(created).toHaveLength(2);
    expect(created[0].spiralLengthM).toBeGreaterThan(50);
    expect(created[0].warnings.some((warning: string) => warning.includes('Not routed'))).toBe(true);

    for (const zone of created) await call('heating_zone_route', { zoneId: zone.id, manifoldId });
    const summary = await call('heating_summary');
    expect(summary.zones.every((zone: { manifoldId: string }) => zone.manifoldId === manifoldId)).toBe(true);
    expect(summary.zones.every((zone: { leaderLengthM: number }) => zone.leaderLengthM > 0)).toBe(true);
    expect(summary.totals.pipeM).toBeGreaterThan(100);
  });

  it('routes ventilation ducts, plumbing pipes and wires', async () => {
    await buildShell();
    const { created: boxes } = await call('vent_boxes_add', { boxes: [{ position: { x: 4000, y: 5500 }, name: 'MVHR box' }] });
    const { created: deflectors } = await call('vent_deflectors_add', {
      deflectors: [
        { position: { x: 2000, y: 2000 }, type: 'supply', name: 'Living', airflowM3h: 60, boxId: boxes[0].id, via: [{ x: 2000, y: 5500 }] },
        { position: { x: 6500, y: 2000 }, type: 'extract', name: 'Bedroom', airflowM3h: 55, boxId: boxes[0].id },
      ],
    });
    expect(deflectors.every((deflector: { boxId: string }) => deflector.boxId === boxes[0].id)).toBe(true);
    expect((await call('vent_summary')).totals.ductLengthM).toBeGreaterThan(5);

    const { waterSources, sewerConnections } = await call('plumbing_hardware_add', { waterSources: [{ position: { x: 7500, y: 5500 } }], sewerConnections: [{ position: { x: 7500, y: 5000 } }] });
    const { created: fixtures } = await call('plumbing_fixtures_add', {
      fixtures: [
        {
          name: 'Sink',
          position: { x: 6000, y: 5500 },
          lines: [
            { type: 'cold', to: { kind: 'waterSource', id: waterSources[0].id } },
            { type: 'drain', via: [{ x: 6200, y: 5200 }], to: { kind: 'sewerConnection', id: sewerConnections[0].id } },
          ],
        },
      ],
    });
    expect(fixtures[0].cold.connectedTo).toContain('waterSource');
    expect(fixtures[0].drain.lengthM).toBeGreaterThan(1);

    const { created: circuits } = await call('electrical_circuits_add', { circuits: [{ name: 'Lighting' }] });
    await call('electrical_devices_add', {
      devices: [
        { kind: 'switch', position: { x: 4900, y: 4000 }, circuitId: circuits[0].id, room: 'Living', rotationDeg: 270 },
        { kind: 'light', position: { x: 2500, y: 3000 }, circuitId: circuits[0].id, room: 'Living', controlledBy: 0 },
      ],
    });
    await call('electrical_autowire');
    const electrical = await call('electrical_summary');
    expect(electrical.circuits[0].lights).toBe(1);
    expect(electrical.circuits[0].wireLengthM).toBeGreaterThan(0);
  });

  it('adds tiles, a ceiling with a shopping list, and furniture', async () => {
    await buildShell();
    const tiles = await call('tile_zones_add', { zones: [{ name: 'Hall', rect: { x0: 200, y0: 200, x1: 2000, y1: 2000 }, tileWidthMm: 300, tileLengthMm: 600, layout: 'brick' }] });
    expect(tiles.created[0].tileMm).toBe('300×600');
    const ceilings = await call('ceiling_zones_add', { zones: [{ name: 'Living', polygon: [{ x: 200, y: 200 }, { x: 4850, y: 200 }, { x: 4850, y: 5800 }, { x: 200, y: 5800 }], boardType: 'GKBI' }] });
    expect(ceilings.created[0].boards).toBeGreaterThan(5);
    const materials = await call('ceiling_materials');
    expect(materials.boards[0].boardsNeeded).toBeGreaterThan(0);
    expect(materials.profiles.length).toBeGreaterThan(0);
    const furniture = await call('furniture_add', { items: [{ kind: 'bed', position: { x: 6500, y: 1000 } }, { kind: 'sofa', position: { x: 2000, y: 5000 }, rotationDeg: 180 }] });
    expect(furniture.created).toHaveLength(2);
  });

  it('works across floors', async () => {
    await buildShell();
    const floor = await call('floor_add', { where: 'above', name: 'Upstairs' });
    expect(floor.level).toBe(1);
    await call('walls_add_outline', { corners: [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }], thicknessMm: 300 });
    expect((await call('list_elements', { kind: 'walls' }))).toHaveLength(4);
    // `floor` picks the floor without switching by hand.
    expect((await call('list_elements', { kind: 'walls', floor: 0 }))).toHaveLength(5);
    const overview = await call('project_overview');
    expect(overview.floors).toHaveLength(2);
    const report = await call('heat_loss_report');
    expect(report.floors).toHaveLength(2);
    expect(await callError('list_elements', { kind: 'walls', floor: 'Attic' })).toMatch(/No floor/);
  });

  it('saves a file the app can load, keeps it up to date, and can reopen it', async () => {
    const file = join(dir, 'house.json');
    await call('project_save', { path: file });
    await buildShell();
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    expect(saved.walls).toHaveLength(5);
    expect(saved.openings).toHaveLength(4);

    // Exactly what the app's "Load project" does with the file.
    const store = createUfhStore();
    const loaded = mergePersistedStoreState(saved, store.getState());
    expect(loaded.walls).toHaveLength(5);

    await call('project_new');
    expect((await call('list_elements', { kind: 'walls' }))).toHaveLength(0);
    await call('project_open', { path: file });
    expect((await call('list_elements', { kind: 'walls' }))).toHaveLength(5);
  });

  it('undoes changes and rolls back a failed call completely', async () => {
    await buildShell();
    await call('project_undo');
    expect((await call('list_elements', { kind: 'openings' }))).toHaveLength(0);
    // The second wall is too short: nothing of this call may remain.
    const message = await callError('walls_add', { walls: [{ from: { x: 0, y: 0 }, to: { x: 0, y: 3000 } }, { from: { x: 10, y: 10 }, to: { x: 11, y: 10 } }] });
    expect(message).toMatch(/too short/);
    expect((await call('list_elements', { kind: 'walls' }))).toHaveLength(5);
  });

  it('reports unusable input as an error that says what to fix', async () => {
    expect(await callError('heating_zone_route', { zoneId: 'nope', manifoldId: 'nope' })).toMatch(/No such heating zone/);
    expect(await callError('heating_zones_add', { zones: [{ name: 'x' }] })).toMatch(/rect or a polygon/);
    expect(await callError('rooms_set', { rooms: [{ point: { x: 1, y: 1 }, name: 'x' }] })).toMatch(/No enclosed room/);
    expect(await callError('openings_add', { openings: [{ kind: 'window', at: { x: 0, y: 0 } }] })).toMatch(/No wall/);
    expect(await callError('walls_add', { walls: [] })).toMatch(/Invalid arguments/);
  });

  it('deletes and moves elements', async () => {
    await buildShell();
    const walls = await call<Array<{ id: string }>>('list_elements', { kind: 'walls' });
    await call('delete_elements', { kind: 'walls', ids: [walls[4].id] });
    expect((await call('list_elements', { kind: 'walls' }))).toHaveLength(4);
    // The doors and windows in the deleted wall go with it.
    expect((await call('list_elements', { kind: 'openings' })).length).toBeLessThan(4);
    const { created } = await call('furniture_add', { items: [{ kind: 'bed', position: { x: 1000, y: 1000 } }] });
    await call('move_element', { kind: 'furniture', id: created[0].id, to: { x: 2000, y: 2500 }, rotationDeg: 90 });
    const [bed] = await call('list_elements', { kind: 'furniture' });
    expect(bed.position).toEqual({ x: 2000, y: 2500 });
  });

  it('renders drawing sheets', async () => {
    await buildShell();
    await call('heating_manifolds_add', { manifolds: [{ position: { x: 5000, y: 5700 } }] });
    const file = join(dir, 'heating.svg');
    const sheet = await call('drawing_render', { kind: 'heating', paper: 'A3', path: file });
    expect(sheet.scale).toMatch(/^1:\d+/);
    expect(readFileSync(file, 'utf8')).toContain('<svg');
    const schedule = await call('drawing_render', { kind: 'schedule', path: join(dir, 'schedule.svg') });
    expect(schedule.file).toContain('schedule.svg');
  });

  it('generates the sample house and checks it', async () => {
    await call('project_new', { generate_sample: true });
    const overview = await call('project_overview');
    expect(overview.floors[0].contents.heatingZones).toBe(9);
    const check = await call('design_check');
    expect(check.issues.filter((issue: string) => issue.includes('Heating zone'))).toEqual([]);
  });
});
