import { z } from 'zod';
import { ProjectSession, ToolError } from '../session';
import type { Point } from '../../types';

/**
 * What a hosted server adds to a session: the project lives on the server under an unguessable
 * id, and a link to it opens it in the web app. Absent when the server works on a local file.
 */
export interface HostedContext {
  /** The id of the project this session works on. */
  readonly projectId: string;
  /** Saves the project and returns the link that opens it in the web app. */
  link(): string;
  /** Switches the session to an existing project, named by its link or id. */
  resume(ref: string): void;
  /** Starts an empty project under a new id, leaving the one before as it was. */
  startNew(): void;
}

export interface ToolContext {
  session: ProjectSession;
  hosted?: HostedContext;
}

export interface ToolDef<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  input: Shape;
  /** Changes the project (so it is snapshotted for undo and saved to the attached file). */
  mutates: boolean;
  /** Takes an optional `floor` argument that picks the floor to work on first. Default true. */
  perFloor?: boolean;
  run: (args: z.infer<z.ZodObject<Shape>>, ctx: ToolContext) => unknown;
}

export const point = z.object({ x: z.number().describe('mm, +x to the right'), y: z.number().describe('mm, +y DOWN the plan') });

export const floorArg = z
  .union([z.string(), z.number()])
  .optional()
  .describe('Floor to work on: its id, its name, or its level number (0 = ground floor, -1 = first basement). Default: the active floor.');

/**
 * A closed area to draw: either an axis-aligned rectangle by two opposite corners, or a polygon
 * by its corners in order (3 or more, not repeating the first).
 */
export const areaFields = {
  rect: z
    .object({ x0: z.number(), y0: z.number(), x1: z.number(), y1: z.number() })
    .optional()
    .describe('Rectangle by two opposite corners, mm.'),
  polygon: z.array(point).min(3).optional().describe('Polygon corners in order, mm (use this for L-shapes and other non-rectangles).'),
};

export function defineTool<Shape extends z.ZodRawShape>(def: ToolDef<Shape>): ToolDef<Shape> {
  return def.perFloor === false ? def : { ...def, input: { ...def.input, floor: floorArg } };
}

export interface AreaInput {
  rect?: { x0: number; y0: number; x1: number; y1: number };
  polygon?: Point[];
}

export function requireArea(area: AreaInput, what: string): { rect: NonNullable<AreaInput['rect']> } | { polygon: Point[] } {
  if (area.rect && area.polygon) throw new ToolError(`${what}: give either rect or polygon, not both.`);
  if (area.rect) return { rect: area.rect };
  if (area.polygon) return { polygon: area.polygon };
  throw new ToolError(`${what}: give a rect or a polygon.`);
}

/** The elements of `after` whose ids were not in `before`. */
export function added<T extends { id: string }>(before: ReadonlySet<string>, after: readonly T[]): T[] {
  return after.filter((item) => !before.has(item.id));
}

export const idSet = (items: ReadonlyArray<{ id: string }>): Set<string> => new Set(items.map((item) => item.id));

export const round = (value: number, digits = 2): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export const mm2ToM2 = (mm2: number): number => round(mm2 / 1e6, 2);
export const mmToM = (mm: number): number => round(mm / 1e3, 2);

/** Resolves a floor by id, name or level. */
export function resolveFloor(session: ProjectSession, ref: string | number) {
  const { floors } = session.state;
  const byId = floors.find((floor) => floor.id === ref);
  if (byId) return byId;
  if (typeof ref === 'number') {
    const byLevel = floors.find((floor) => floor.level === ref);
    if (byLevel) return byLevel;
  } else {
    const byName = floors.find((floor) => floor.name?.toLowerCase() === ref.toLowerCase());
    if (byName) return byName;
    if (/^-?\d+$/.test(ref)) {
      const byLevel = floors.find((floor) => floor.level === Number(ref));
      if (byLevel) return byLevel;
    }
  }
  const known = floors.map((floor) => `${floor.id} (level ${floor.level}${floor.name ? `, "${floor.name}"` : ''})`).join('; ');
  throw new ToolError(`No floor "${ref}". Floors: ${known}`);
}

export interface ToolResult {
  [key: string]: unknown;
  isError?: boolean;
  content: Array<{ type: 'text'; text: string }>;
}

const text = (value: unknown): ToolResult => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});

/** Runs a tool against a session, the way the server does: floor switch, undo snapshot, autosave, error reporting. */
export function invoke(def: ToolDef, rawArgs: unknown, ctx: ToolContext): ToolResult {
  try {
    const args = z.object(def.input).parse(rawArgs ?? {}) as Record<string, unknown>;
    const execute = () => {
      if (def.perFloor !== false && args.floor !== undefined && args.floor !== null) {
        const floor = resolveFloor(ctx.session, args.floor as string | number);
        if (floor.id !== ctx.session.state.activeFloorId) ctx.session.state.switchFloor(floor.id);
      }
      return def.run(args as never, ctx);
    };
    return text(def.mutates ? ctx.session.mutate(execute) : execute());
  } catch (error) {
    if (error instanceof z.ZodError) {
      const issues = error.issues.map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`).join('; ');
      return { isError: true, ...text(`Invalid arguments: ${issues}`) };
    }
    if (error instanceof ToolError) return { isError: true, ...text(error.message) };
    return { isError: true, ...text(`Unexpected error: ${(error as Error).stack ?? String(error)}`) };
  }
}
