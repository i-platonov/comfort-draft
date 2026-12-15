import { z } from 'zod';
import { FURNITURE_KINDS } from '../../types';
import type { CeilingZone, TileZone } from '../../types';
import { computeCeilingLayout } from '../../geometry/drywallCeiling';
import { ToolError } from '../session';
import { drawZone } from './areas';
import { areaFields, defineTool, idSet, added, mm2ToM2, point, round } from './framework';

export const tileGrid = {
  tileWidthMm: z.number().positive().optional(),
  tileLengthMm: z.number().positive().optional(),
  groutMm: z.number().min(0).optional(),
  layout: z.enum(['grid', 'brick']).optional(),
  brickOffsetPercent: z.number().min(0).max(100).optional(),
  gridRotationDeg: z.number().optional(),
  gridOffset: point.optional().describe('Where the grid\'s corner sits, mm: slide it to choose where the cuts fall.'),
};

const ceilingFields = {
  system: z.enum(['cd-ud', 'cd-single', 'cw-uw']).optional().describe('cd-ud: two-level CD grid on direct hangers (Knauf D112). cd-single: one CD layer. cw-uw: self-supporting CW/UW for short spans.'),
  battenSpacingMm: z.number().positive().optional(),
  mainProfileSpacingMm: z.number().positive().optional(),
  hangerSpacingMm: z.number().positive().optional(),
  cwSize: z.union([z.literal(50), z.literal(75), z.literal(100)]).optional(),
  cwDoubled: z.boolean().optional(),
  boardLengthMm: z.number().positive().optional(),
  boardWidthMm: z.number().positive().optional(),
  boardThicknessMm: z.number().positive().optional(),
  boardType: z.enum(['GKB', 'GKBI']).optional().describe('GKBI = impregnated, for wet rooms.'),
  jointStaggerMm: z.number().min(0).optional(),
  gridRotationDeg: z.number().optional(),
};

function describeTile(zone: TileZone) {
  return { id: zone.id, name: zone.name, tileMm: `${zone.tileWidthMm}×${zone.tileLengthMm}`, groutMm: zone.groutMm, layout: zone.layout };
}

function describeCeiling(zone: CeilingZone) {
  const layout = computeCeilingLayout(zone);
  return {
    id: zone.id, name: zone.name, system: zone.system, areaM2: mm2ToM2(layout.areaMm2), boardType: zone.boardType, boards: layout.boards.length,
    hangers: layout.hangers.length, maxBattenSpanMm: Math.round(layout.maxBattenSpanMm), warnings: layout.warnings,
  };
}

export const surfaceTools = [
  defineTool({
    name: 'tile_zones_add',
    title: 'Add tiled floor zones',
    description: 'Add floor areas to be tiled, each with its tile size, grout, layout (grid or brick) and where the grid starts. Defaults: 600×600 tiles, 3 mm grout, grid layout.',
    input: { zones: z.array(z.object({ name: z.string().optional(), ...areaFields, ...tileGrid })).min(1) },
    mutates: true,
    run: ({ zones }, { session }) => {
      const s = () => session.store.getState();
      s().setDesignMode('tiles');
      const ids = zones.map((spec) => {
        const id = drawZone(() => session.store.getState(), 'tile', spec);
        if (spec.name) s().updateTileZoneName(id, spec.name);
        const grid = { tileWidthMm: spec.tileWidthMm, tileLengthMm: spec.tileLengthMm, groutMm: spec.groutMm, brickOffsetPercent: spec.brickOffsetPercent };
        const clean = Object.fromEntries(Object.entries(grid).filter(([, value]) => value !== undefined));
        if (Object.keys(clean).length) s().updateTileGrid(id, clean);
        if (spec.layout) s().updateTileLayout(id, spec.layout);
        if (spec.gridRotationDeg !== undefined) s().setTileGridRotation(id, spec.gridRotationDeg);
        if (spec.gridOffset) s().setTileGridOffset(id, spec.gridOffset);
        return id;
      });
      return { created: ids.map((id) => describeTile(s().tileZones.find((zone) => zone.id === id)!)) };
    },
  }),

  defineTool({
    name: 'ceiling_zones_add',
    title: 'Add drywall ceiling zones',
    description:
      'Add suspended plasterboard ceilings after Knauf systems. Each zone gets its substructure (CD/UD on direct hangers, single CD grid, or self-supporting CW/UW) and board layout; the result reports boards, hangers and warnings past the manufacturer\'s limits ' +
      '(batten spacing too wide for the board thickness, joint stagger under 400 mm, CW free span too long). Use GKBI boards in wet rooms. Then read ceiling_materials for the shopping list.',
    input: { zones: z.array(z.object({ name: z.string().optional(), ...areaFields, ...ceilingFields })).min(1) },
    mutates: true,
    run: ({ zones }, { session }) => {
      const s = () => session.store.getState();
      s().setDesignMode('ceiling');
      const ids = zones.map((spec) => {
        const id = drawZone(() => session.store.getState(), 'ceiling', spec);
        const patch = Object.fromEntries(Object.entries({ name: spec.name, ...pickCeiling(spec) }).filter(([, value]) => value !== undefined));
        if (Object.keys(patch).length) s().updateCeilingZone(id, patch);
        return id;
      });
      return { created: ids.map((id) => describeCeiling(s().ceilingZones.find((zone) => zone.id === id)!)) };
    },
  }),

  defineTool({
    name: 'ceiling_zone_update',
    title: 'Change a ceiling zone',
    description: 'Change a ceiling zone\'s system, spacings, board type and size, or rotate its grid.',
    input: { id: z.string(), name: z.string().optional(), ...ceilingFields },
    mutates: true,
    run: ({ id, name, ...rest }, { session }) => {
      const s = () => session.store.getState();
      if (!s().ceilingZones.some((zone) => zone.id === id)) throw new ToolError(`No such ceiling zone: ${id}`);
      s().updateCeilingZone(id, Object.fromEntries(Object.entries({ name, ...pickCeiling(rest) }).filter(([, value]) => value !== undefined)));
      return describeCeiling(s().ceilingZones.find((zone) => zone.id === id)!);
    },
  }),

  defineTool({
    name: 'furniture_add',
    title: 'Place furniture',
    description:
      `Place furniture for context (drawn to scale in grey under every system) so pipes, ducts and sockets can be planned around it. Kinds: ${FURNITURE_KINDS.join(', ')}. ` +
      '`position` is the piece\'s centre. Every piece\'s back is its top edge before rotation: 0° backs onto a top wall, 90° onto the right wall, 180° the bottom wall, 270° the left wall. Width/depth default to a realistic size for the kind.',
    input: {
      items: z
        .array(
          z.object({
            kind: z.enum(FURNITURE_KINDS),
            position: point,
            name: z.string().optional(),
            rotationDeg: z.number().optional(),
            widthMm: z.number().positive().optional(),
            depthMm: z.number().positive().optional(),
            mirrored: z.boolean().optional(),
          }),
        )
        .min(1)
        .max(500),
    },
    mutates: true,
    run: ({ items }, { session }) => {
      const s = () => session.store.getState();
      s().setDesignMode('furniture');
      const before = idSet(s().furniture);
      for (const spec of items) {
        s().startPlacingFurniture(spec.kind);
        s().placeFurnitureAt(spec.position);
        const piece = s().furniture[s().furniture.length - 1];
        s().updateFurniture(piece.id, {
          ...(spec.name ? { name: spec.name } : {}),
          ...(spec.rotationDeg ? { rotationDeg: spec.rotationDeg } : {}),
          ...(spec.widthMm ? { widthMm: spec.widthMm } : {}),
          ...(spec.depthMm ? { depthMm: spec.depthMm } : {}),
          ...(spec.mirrored ? { mirrored: true } : {}),
        });
      }
      s().setToolMode('select');
      s().selectFurniture(null);
      return { created: added(before, s().furniture).map((piece) => ({ id: piece.id, kind: piece.kind, position: piece.position, widthMm: piece.widthMm, depthMm: piece.depthMm, rotationDeg: piece.rotationDeg })) };
    },
  }),
];

function pickCeiling(spec: Record<string, unknown>) {
  const keys = ['system', 'battenSpacingMm', 'mainProfileSpacingMm', 'hangerSpacingMm', 'cwSize', 'cwDoubled', 'boardLengthMm', 'boardWidthMm', 'boardThicknessMm', 'boardType', 'jointStaggerMm', 'gridRotationDeg'];
  return Object.fromEntries(keys.filter((key) => spec[key] !== undefined).map((key) => [key, spec[key]]));
}

void round;
