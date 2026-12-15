import { z } from 'zod';
import { INSULATION_MATERIALS, MASONRY_MATERIALS, DOOR_TYPES, FLOOR_INSULATION_MATERIALS, PLINTH_INSULATION_MATERIALS, RING_BEAM_INSULATION_MATERIALS } from '../../types';
import type { Opening, Point, Wall } from '../../types';
import { placeOpeningOnWall } from '../../geometry/openingPlacement';
import { definitionFor, detectRooms, resolveRoom } from '../../geometry/rooms';
import { ToolError } from '../session';
import { added, defineTool, idSet, point, round } from './framework';

const insulationLayer = z.object({
  material: z.enum(INSULATION_MATERIALS),
  thicknessMm: z.number().positive(),
  lambda: z.number().positive().optional().describe('W/(m·K) from the data sheet; default is the material\'s typical value.'),
});

const wallSpec = z.object({
  from: point,
  to: point,
  thicknessMm: z.number().positive().optional().describe('Default 150.'),
  material: z.enum(MASONRY_MATERIALS).optional(),
  lambda: z.number().positive().optional(),
  insulation: z.array(insulationLayer).optional().describe('Layers from the masonry outward. They go on the outside of the building automatically.'),
});

type WallSpec = z.infer<typeof wallSpec>;

function describeWall(wall: Wall) {
  return {
    id: wall.id,
    from: wall.a,
    to: wall.b,
    lengthMm: Math.round(Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y)),
    thicknessMm: wall.thicknessMm,
    material: wall.material ?? null,
    insulation: wall.insulation?.layers.map((layer) => ({ material: layer.material, thicknessMm: layer.thicknessMm })) ?? [],
  };
}

export const constructionTools = [
  defineTool({
    name: 'walls_add',
    title: 'Add walls',
    description:
      'Draw walls on the active floor, each as a centre line from one point to another (mm). Interior walls should start and end on the centre line of the wall they meet. ' +
      'Walls enclose rooms automatically: a closed loop of walls is a room. Give outside walls a masonry material and insulation so the heat loss is meaningful. ' +
      'Prefer walls_add_outline for a closed shape. Returns the new wall ids.',
    input: { walls: z.array(wallSpec).min(1).max(500) },
    mutates: true,
    run: ({ walls }, { session }) => {
      const created = addWalls(session, walls);
      return { created: created.map(describeWall) };
    },
  }),

  defineTool({
    name: 'walls_add_outline',
    title: 'Add a closed outline of walls',
    description:
      'Draw a closed ring of walls through the given corner points (centre lines, mm), such as the building\'s outside walls. The last corner joins back to the first. ' +
      'Every wall in the ring gets the same thickness, material and insulation. Interior walls go in separately with walls_add.',
    input: {
      corners: z.array(point).min(3),
      thicknessMm: z.number().positive().optional().describe('Default 150; outside walls are typically 300–440 with the masonry alone.'),
      material: z.enum(MASONRY_MATERIALS).optional(),
      lambda: z.number().positive().optional(),
      insulation: z.array(insulationLayer).optional(),
    },
    mutates: true,
    run: ({ corners, ...shared }, { session }) => {
      const specs: WallSpec[] = corners.map((from, index) => ({ from, to: corners[(index + 1) % corners.length], ...shared }));
      return { created: addWalls(session, specs).map(describeWall) };
    },
  }),

  defineTool({
    name: 'walls_update',
    title: 'Change walls',
    description: 'Change thickness, material, λ or insulation of existing walls. Setting `insulation` replaces all the walls\' existing insulation layers; an empty list removes them.',
    input: {
      ids: z.array(z.string()).min(1),
      thicknessMm: z.number().positive().optional(),
      material: z.enum(MASONRY_MATERIALS).nullable().optional().describe('null clears the material (the project default λ applies).'),
      lambda: z.number().positive().nullable().optional(),
      insulation: z.array(insulationLayer).optional(),
      move: z.object({ wallId: z.string(), end: z.enum(['a', 'b']), to: point }).optional().describe('Move one end of one wall.'),
    },
    mutates: true,
    run: ({ ids, thicknessMm, material, lambda, insulation, move }, { session }) => {
      const s = session.state;
      const missing = ids.filter((id) => !s.walls.some((wall) => wall.id === id));
      if (missing.length) throw new ToolError(`No such wall: ${missing.join(', ')}`);
      if (thicknessMm !== undefined) s.updateWallsThickness(ids, thicknessMm);
      if (material !== undefined) s.updateWallsMaterial(ids, material);
      if (lambda !== undefined) s.updateWallsLambda(ids, lambda ?? undefined);
      if (insulation) {
        session.state.clearWallInsulation(ids);
        for (const layer of insulation) session.state.addWallInsulationLayer(ids, layer.material, layer.thicknessMm, layer.lambda);
      }
      if (move) session.state.updateWallEndpoint(move.wallId, move.end, move.to);
      return { walls: ids.map((id) => session.state.walls.find((wall) => wall.id === id)).filter((wall): wall is Wall => Boolean(wall)).map(describeWall) };
    },
  }),

  defineTool({
    name: 'openings_add',
    title: 'Add doors and windows',
    description:
      'Cut doors and windows into walls. Place each either by `wallId` + `positionFraction` (0 = the wall\'s from-end, 1 = its to-end), or by `at`: a point on or beside a wall, in mm, which finds the nearest wall. ' +
      'For a door, `opensToward` is a point inside the room the leaf swings into. Defaults: door 900 × 2100, window 1200 × 1200 with a 900 sill. Give `uw` (W/m²K) for a real heat-loss figure. Returns the new ids.',
    input: {
      openings: z
        .array(
          z.object({
            kind: z.enum(['door', 'window']),
            wallId: z.string().optional(),
            positionFraction: z.number().min(0).max(1).optional(),
            at: point.optional(),
            opensToward: point.optional().describe('Doors with `at`: a point in the room the door opens into.'),
            widthMm: z.number().positive().optional(),
            heightMm: z.number().positive().optional(),
            sillMm: z.number().min(0).optional(),
            doorType: z.enum(DOOR_TYPES).optional(),
            hinge: z.enum(['a', 'b']).optional(),
            uw: z.number().positive().optional(),
            exterior: z.boolean().optional(),
          }),
        )
        .min(1)
        .max(500),
    },
    mutates: true,
    run: ({ openings }, { session }) => {
      const before = idSet(session.state.openings);
      for (const spec of openings) {
        const width = spec.widthMm ?? (spec.kind === 'door' ? 900 : 1200);
        let wallId = spec.wallId;
        let fraction = spec.positionFraction ?? 0.5;
        let side: 1 | -1 | undefined;
        if (!wallId) {
          if (!spec.at) throw new ToolError('Each opening needs a wallId or an `at` point.');
          const placement = placeOpeningOnWall(session.state.walls, spec.opensToward ?? spec.at, width, 400) ?? placeOpeningOnWall(session.state.walls, spec.at, width, 400);
          if (!placement) throw new ToolError(`No wall within reach of (${spec.at.x}, ${spec.at.y}).`);
          wallId = placement.wallId;
          fraction = placement.positionFraction;
          side = placement.side;
          // The pointer on the target side only fixes the swing; the position is where `at` is.
          if (spec.opensToward) {
            const onWall = placeOpeningOnWall(session.state.walls, spec.at, width, 400);
            if (onWall && onWall.wallId === wallId) fraction = onWall.positionFraction;
          }
        } else if (!session.state.walls.some((wall) => wall.id === wallId)) {
          throw new ToolError(`No such wall: ${wallId}`);
        }
        const count = session.state.openings.length;
        session.state.addOpening(wallId, spec.kind, fraction, side);
        const opening = session.state.openings[session.state.openings.length - 1];
        if (session.state.openings.length === count || !opening) throw new ToolError('The opening could not be added.');
        const s = session.state;
        s.updateOpeningWidth(opening.id, width);
        if (spec.heightMm !== undefined || spec.sillMm !== undefined) s.updateOpeningDimensions(opening.id, { heightMm: spec.heightMm, sillMm: spec.sillMm });
        if (spec.kind === 'door') {
          if (spec.doorType) s.updateOpeningDoorType(opening.id, spec.doorType);
          if (spec.hinge) s.updateOpeningSwing(opening.id, { hinge: spec.hinge });
        }
        if (spec.uw !== undefined) s.updateOpeningsUw([opening.id], spec.uw);
        if (spec.exterior !== undefined) s.updateOpeningExterior(opening.id, spec.exterior);
      }
      return { created: added(before, session.state.openings).map(describeOpening) };
    },
  }),

  defineTool({
    name: 'openings_update',
    title: 'Change a door or window',
    description: 'Change an existing opening: slide it along its wall, resize it, change its type or Uw.',
    input: {
      id: z.string(),
      positionFraction: z.number().min(0).max(1).optional(),
      widthMm: z.number().positive().optional(),
      heightMm: z.number().positive().optional(),
      sillMm: z.number().min(0).optional(),
      kind: z.enum(['door', 'window']).optional(),
      doorType: z.enum(DOOR_TYPES).optional(),
      swingSide: z.union([z.literal(1), z.literal(-1)]).optional(),
      hinge: z.enum(['a', 'b']).optional(),
      uw: z.number().positive().nullable().optional(),
      exterior: z.boolean().nullable().optional(),
    },
    mutates: true,
    run: ({ id, positionFraction, widthMm, heightMm, sillMm, kind, doorType, swingSide, hinge, uw, exterior }, { session }) => {
      if (!session.state.openings.some((opening) => opening.id === id)) throw new ToolError(`No such opening: ${id}`);
      const s = session.state;
      if (kind) s.updateOpeningKind(id, kind);
      if (positionFraction !== undefined) s.updateOpeningPosition(id, positionFraction);
      if (widthMm !== undefined) s.updateOpeningWidth(id, widthMm);
      if (heightMm !== undefined || sillMm !== undefined) s.updateOpeningDimensions(id, { heightMm, sillMm });
      if (doorType) s.updateOpeningDoorType(id, doorType);
      if (swingSide !== undefined || hinge !== undefined) s.updateOpeningSwing(id, { ...(swingSide !== undefined ? { swingSide } : {}), ...(hinge ? { hinge } : {}) });
      if (uw !== undefined) s.updateOpeningsUw([id], uw ?? undefined);
      if (exterior !== undefined) s.updateOpeningExterior(id, exterior ?? undefined);
      return describeOpening(session.state.openings.find((opening) => opening.id === id)!);
    },
  }),

  defineTool({
    name: 'rooms_list',
    title: 'List rooms',
    description:
      'The rooms the walls enclose on the active floor (found automatically), each with its name, temperature, area and a point inside it. Use the `point` to name a room with rooms_set or to place things in it.',
    input: {},
    mutates: false,
    run: (_args, { session }) => listRooms(session),
  }),

  defineTool({
    name: 'rooms_set',
    title: 'Name a room / set its temperature',
    description:
      'Give a room a name and/or design temperature. `point` is any point inside the room (use the point from rooms_list). The temperature drives the heat loss; unset, a room takes the temperature of the heating zone inside it, or the indoor design temperature.',
    input: {
      rooms: z.array(z.object({ point, name: z.string().optional(), temperatureC: z.number().nullable().optional() })).min(1),
    },
    mutates: true,
    run: ({ rooms }, { session }) => {
      for (const spec of rooms) {
        const detected = detectRooms(session.state.walls);
        const room = detected.find((candidate) => pointInRing(spec.point, candidate.polygon));
        if (!room) throw new ToolError(`No enclosed room at (${spec.point.x}, ${spec.point.y}). The walls must form a closed loop around it.`);
        const existing = definitionFor(room, session.state.roomDefinitions);
        const patch = { ...(spec.name !== undefined ? { name: spec.name } : {}), ...(spec.temperatureC !== undefined ? { temperatureC: spec.temperatureC } : {}) };
        session.state.updateRoomDefinition(room.labelPoint, patch, existing?.id);
        if (spec.temperatureC !== undefined && spec.temperatureC !== null && !Number.isFinite(spec.temperatureC)) throw new ToolError('Bad temperature.');
      }
      return { rooms: listRooms(session) };
    },
  }),

  defineTool({
    name: 'skylights_add',
    title: 'Add roof windows',
    description: 'Add roof windows (skylights) to the active floor; they only matter for the heat loss and the openings schedule.',
    input: {
      skylights: z
        .array(z.object({ name: z.string().optional(), position: point.optional(), widthMm: z.number().positive().optional(), heightMm: z.number().positive().optional(), uw: z.number().positive().optional() }))
        .min(1),
    },
    mutates: true,
    run: ({ skylights }, { session }) => {
      const before = idSet(session.state.skylights);
      for (const spec of skylights) {
        session.state.addSkylight(spec.position);
        const skylight = session.state.skylights[session.state.skylights.length - 1];
        session.state.updateSkylight(skylight.id, { ...(spec.name ? { name: spec.name } : {}), ...(spec.widthMm ? { widthMm: spec.widthMm } : {}), ...(spec.heightMm ? { heightMm: spec.heightMm } : {}) });
        if (spec.uw !== undefined) session.state.updateSkylightsUw([skylight.id], spec.uw);
      }
      return { created: added(before, session.state.skylights) };
    },
  }),

  defineTool({
    name: 'building_set',
    title: 'Set building parameters',
    description:
      'Building-wide settings for the heat-loss calculation and drawings: wall height, plinth, floor/ceiling/plinth insulation, ring beam, ceiling slope, which way north is, and the thermal settings ' +
      '(n50, ventilation kind, heat recovery, thermal-bridge allowance, mean annual temperature). Also the design temperatures. Only the fields you give change; pass null to remove an insulation or the ring beam. These are shared by all floors.',
    input: {
      wallHeightMm: z.number().optional(),
      soklHeightMm: z.number().optional().describe('Plinth height at the foot of the walls, mm.'),
      plinthInsulation: z.object({ material: z.enum(PLINTH_INSULATION_MATERIALS), thicknessMm: z.number().positive(), lambda: z.number().positive().optional() }).nullable().optional(),
      floorInsulation: z.object({ material: z.enum(FLOOR_INSULATION_MATERIALS), thicknessMm: z.number().positive(), lambda: z.number().positive().optional() }).nullable().optional(),
      ringBeam: z
        .object({
          heightMm: z.number().positive().optional(),
          insulation: z.object({ material: z.enum(RING_BEAM_INSULATION_MATERIALS), thicknessMm: z.number().positive(), lambda: z.number().positive().optional() }).nullable().optional(),
        })
        .nullable()
        .optional(),
      ceiling: z
        .object({
          areaSqM: z.number().positive().nullable().optional(),
          slopeDeg: z.number().min(0).max(75).optional(),
          insulation: z.object({ material: z.enum(INSULATION_MATERIALS), thicknessMm: z.number().positive(), lambda: z.number().positive().optional() }).nullable().optional(),
        })
        .optional(),
      northOffsetDeg: z.number().optional().describe('Degrees clockwise from the top of the drawing to plan north.'),
      thermal: z
        .object({
          masonryLambda: z.number().positive().optional(),
          thermalBridgeU: z.number().min(0).optional(),
          meanAnnualTempC: z.number().optional(),
          n50: z.number().min(0).optional(),
          ventilation: z.enum(['natural', 'mechanical']).optional(),
          airChangePerH: z.number().min(0).optional(),
          heatRecoveryPct: z.number().min(0).max(100).optional(),
          supplyAirflowM3h: z.number().min(0).nullable().optional(),
        })
        .optional(),
      designIndoorTempC: z.number().optional(),
      outdoorDesignTempC: z.number().optional(),
    },
    mutates: true,
    perFloor: false,
    run: ({ designIndoorTempC, outdoorDesignTempC, ...patch }, { session }) => {
      session.state.updateConstruction(patch as never);
      if (designIndoorTempC !== undefined) session.state.setDesignIndoorTempC(designIndoorTempC);
      if (outdoorDesignTempC !== undefined) session.state.setOutdoorDesignTempC(outdoorDesignTempC);
      return { construction: session.state.construction, designIndoorTempC: session.state.designIndoorTempC, outdoorDesignTempC: session.state.outdoorDesignTempC };
    },
  }),
];

function describeOpening(opening: Opening) {
  return {
    id: opening.id,
    kind: opening.kind,
    wallId: opening.wallId,
    positionFraction: round(opening.positionFraction, 3),
    widthMm: opening.widthMm,
    heightMm: opening.heightMm ?? (opening.kind === 'door' ? 2100 : 1200),
    sillMm: opening.sillMm ?? (opening.kind === 'door' ? 0 : 900),
    doorType: opening.kind === 'door' ? (opening.doorType ?? 'swing') : undefined,
    uw: opening.uw ?? null,
  };
}

function addWalls(session: { state: import('../../state/store').StoreState }, specs: WallSpec[]): Wall[] {
  const before = idSet(session.state.walls);
  const groups: Array<{ ids: string[]; spec: WallSpec }> = [];
  for (const spec of specs) {
    const count = session.state.walls.length;
    session.state.addWall(spec.from, spec.to);
    if (session.state.walls.length === count) throw new ToolError(`Wall (${spec.from.x},${spec.from.y}) → (${spec.to.x},${spec.to.y}) is too short.`);
    groups.push({ ids: [session.state.walls[session.state.walls.length - 1].id], spec });
  }
  for (const { ids, spec } of groups) {
    const s = session.state;
    if (spec.thicknessMm !== undefined) s.updateWallsThickness(ids, spec.thicknessMm);
    if (spec.material) s.updateWallsMaterial(ids, spec.material);
    if (spec.lambda !== undefined) s.updateWallsLambda(ids, spec.lambda);
    for (const layer of spec.insulation ?? []) s.addWallInsulationLayer(ids, layer.material, layer.thicknessMm, layer.lambda);
  }
  session.state.selectWall(null);
  return added(before, session.state.walls);
}

function pointInRing(p: Point, ring: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function listRooms(session: { state: import('../../state/store').StoreState }) {
  const s = session.state;
  return detectRooms(s.walls).map((room) => {
    const resolved = resolveRoom(room, s.roomDefinitions, s.zones, s.ventZones, s.designIndoorTempC);
    return {
      number: room.number,
      name: resolved.name,
      named: resolved.named,
      temperatureC: resolved.temperatureC,
      areaM2: round(room.areaM2, 2),
      point: { x: Math.round(room.labelPoint.x), y: Math.round(room.labelPoint.y) },
    };
  });
}
