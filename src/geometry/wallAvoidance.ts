import type { Opening, Point, Wall } from '../types';

/**
 * Routing a pipe pair around the building's walls: walls are solid, except where a door is
 * cut through them. Windows don't count as a way through — they're above the floor.
 */

/** A wall as an oriented rectangle, with the stretches along it a door opens up. */
interface WallObstacle {
  a: Point;
  /** Unit vector from `a` to `b`. */
  u: Point;
  lengthMm: number;
  halfThicknessMm: number;
  /** Door spans, mm from `a`. */
  gaps: { from: number; to: number }[];
}

function toObstacles(walls: readonly Wall[], openings: readonly Opening[]): WallObstacle[] {
  const obstacles: WallObstacle[] = [];
  for (const wall of walls) {
    const dx = wall.b.x - wall.a.x;
    const dy = wall.b.y - wall.a.y;
    const lengthMm = Math.hypot(dx, dy);
    if (lengthMm === 0) continue;
    const gaps = openings
      .filter((opening) => opening.wallId === wall.id && opening.kind === 'door')
      .map((door) => {
        const centre = door.positionFraction * lengthMm;
        return { from: centre - door.widthMm / 2, to: centre + door.widthMm / 2 };
      });
    obstacles.push({ a: wall.a, u: { x: dx / lengthMm, y: dy / lengthMm }, lengthMm, halfThicknessMm: wall.thicknessMm / 2, gaps });
  }
  return obstacles;
}

/**
 * Whether `point` is inside a wall's body grown by `clearanceMm` on every side. A door's
 * gap is open, but shrunk by the clearance at both jambs so a pipe pair passes through
 * the middle of it rather than scraping the frame.
 */
function insideObstacle(obstacle: WallObstacle, point: Point, clearanceMm: number): boolean {
  const px = point.x - obstacle.a.x;
  const py = point.y - obstacle.a.y;
  const along = px * obstacle.u.x + py * obstacle.u.y;
  const across = Math.abs(-px * obstacle.u.y + py * obstacle.u.x);
  if (across > obstacle.halfThicknessMm + clearanceMm) return false;
  if (along < -clearanceMm || along > obstacle.lengthMm + clearanceMm) return false;
  return !obstacle.gaps.some((gap) => along > gap.from + clearanceMm && along < gap.to - clearanceMm);
}

/** Whether any part of `path` runs through a wall (doors excepted). Sampled every 20 mm. */
export function pathCrossesWalls(path: readonly Point[], walls: readonly Wall[], openings: readonly Opening[]): boolean {
  const obstacles = toObstacles(walls, openings);
  if (obstacles.length === 0) return false;
  // A pipe may touch a wall's face (a leader into a wall-hung manifold does); it may not pass into it.
  const tolerance = -10;
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1];
    const to = path[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 20));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const point = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
      if (obstacles.some((obstacle) => insideObstacle(obstacle, point, tolerance))) return true;
    }
  }
  return false;
}

/** Another pipe run a route should keep clear of: its centre line and how far from it to stay. */
export interface RouteKeepOut {
  path: readonly Point[];
  clearanceMm: number;
}

function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSq));
  return Math.hypot(point.x - (a.x + dx * t), point.y - (a.y + dy * t));
}

function nearKeepOut(point: Point, keepOut: RouteKeepOut): boolean {
  for (let i = 1; i < keepOut.path.length; i++) {
    if (distanceToSegment(point, keepOut.path[i - 1], keepOut.path[i]) < keepOut.clearanceMm) return true;
  }
  return false;
}

/**
 * Whether `path` runs into any of the other runs — crosses one or comes closer than its
 * clearance — anywhere further than `ignoreWithinMm` from `exempt` (the manifold, where
 * every leader has to arrive side by side). Sampled every 20 mm.
 */
export function pathHitsKeepOuts(path: readonly Point[], keepOuts: readonly RouteKeepOut[], exempt: Point, ignoreWithinMm: number): boolean {
  if (keepOuts.length === 0) return false;
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1];
    const to = path[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 20));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const point = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
      if (Math.hypot(point.x - exempt.x, point.y - exempt.y) < ignoreWithinMm) continue;
      if (keepOuts.some((keepOut) => nearKeepOut(point, keepOut))) return true;
    }
  }
  return false;
}

/** What passing through another run's keep-out costs per cell, mm: crossing one is a last resort, not a short cut. */
const KEEP_OUT_COST_PER_CELL_MM = 2500;

/** Most cells the search grid may have; past it the cells grow instead. */
const MAX_GRID_CELLS = 250_000;
const MIN_CELL_MM = 50;
/** What a bend costs, mm of straight run: enough that the route takes a few long legs over a staircase of short ones. */
const TURN_COST_MM = 600;
/** Room left around the walls' extent, so a route can go round the outside of a building if it must. */
const GRID_MARGIN_MM = 1500;

// The four directions a leg can run: right, down, left, up.
const DIRS = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
];

function axisDirectionIndex(direction: Point): number {
  if (Math.abs(direction.x) >= Math.abs(direction.y)) return direction.x >= 0 ? 0 : 2;
  return direction.y >= 0 ? 1 : 3;
}

/** A binary min-heap of state indices, ordered by a priority array. */
class MinHeap {
  private items: number[] = [];
  constructor(private readonly priority: Float64Array) {}
  get size() {
    return this.items.length;
  }
  push(item: number) {
    const items = this.items;
    items.push(item);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.priority[items[parent]] <= this.priority[items[i]]) break;
      [items[parent], items[i]] = [items[i], items[parent]];
      i = parent;
    }
  }
  pop(): number {
    const items = this.items;
    const top = items[0];
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let smallest = i;
        if (l < items.length && this.priority[items[l]] < this.priority[items[smallest]]) smallest = l;
        if (r < items.length && this.priority[items[r]] < this.priority[items[smallest]]) smallest = r;
        if (smallest === i) break;
        [items[smallest], items[i]] = [items[i], items[smallest]];
        i = smallest;
      }
    }
    return top;
  }
}

/**
 * The corners of a square (horizontal and vertical legs only) route from `start` to `goal`
 * that stays `clearanceMm` clear of every wall and passes from room to room through doors.
 * The first leg leaves `start` along `startDirection`, the way the pipe is already heading.
 *
 * Other pipe runs (`keepOuts`) are avoided too, but softly: the route goes round them or
 * alongside them where it can, and crosses one only when there's no other way — except
 * within `keepOutFreeRadiusMm` of the goal, where runs converge on the manifold.
 *
 * Returns the points after `start`, ending at `goal`; null when walls leave no way through
 * (a room with no door), so the caller can keep the route it had.
 */
export function routeAroundWalls(
  start: Point,
  startDirection: Point,
  goal: Point,
  walls: readonly Wall[],
  openings: readonly Opening[],
  clearanceMm: number,
  keepOuts: readonly RouteKeepOut[] = [],
  keepOutFreeRadiusMm = 0,
): Point[] | null {
  const obstacles = toObstacles(walls, openings);
  if (obstacles.length === 0 && keepOuts.length === 0) return null;

  // The grid's extent: the walls, both ends, and a margin.
  let minX = Math.min(start.x, goal.x);
  let maxX = Math.max(start.x, goal.x);
  let minY = Math.min(start.y, goal.y);
  let maxY = Math.max(start.y, goal.y);
  for (const point of keepOuts.flatMap((keepOut) => keepOut.path)) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
  }
  for (const wall of walls) {
    minX = Math.min(minX, wall.a.x, wall.b.x);
    maxX = Math.max(maxX, wall.a.x, wall.b.x);
    minY = Math.min(minY, wall.a.y, wall.b.y);
    maxY = Math.max(maxY, wall.a.y, wall.b.y);
  }
  minX -= GRID_MARGIN_MM;
  minY -= GRID_MARGIN_MM;
  maxX += GRID_MARGIN_MM;
  maxY += GRID_MARGIN_MM;
  const cell = Math.max(MIN_CELL_MM, Math.sqrt(((maxX - minX) * (maxY - minY)) / MAX_GRID_CELLS));

  // Line the grid up on the goal, so the last leg arrives at it exactly square.
  const originX = goal.x - Math.ceil((goal.x - minX) / cell) * cell;
  const originY = goal.y - Math.ceil((goal.y - minY) / cell) * cell;
  const cols = Math.ceil((maxX - originX) / cell) + 1;
  const rows = Math.ceil((maxY - originY) / cell) + 1;
  const cellCentre = (col: number, row: number): Point => ({ x: originX + col * cell, y: originY + row * cell });

  // Mark every cell a wall (grown by the clearance) covers.
  const blocked = new Uint8Array(cols * rows);
  for (const obstacle of obstacles) {
    const reach = obstacle.halfThicknessMm + clearanceMm;
    const ends = [obstacle.a, { x: obstacle.a.x + obstacle.u.x * obstacle.lengthMm, y: obstacle.a.y + obstacle.u.y * obstacle.lengthMm }];
    const c0 = Math.max(0, Math.floor((Math.min(ends[0].x, ends[1].x) - reach - clearanceMm - originX) / cell));
    const c1 = Math.min(cols - 1, Math.ceil((Math.max(ends[0].x, ends[1].x) + reach + clearanceMm - originX) / cell));
    const r0 = Math.max(0, Math.floor((Math.min(ends[0].y, ends[1].y) - reach - clearanceMm - originY) / cell));
    const r1 = Math.min(rows - 1, Math.ceil((Math.max(ends[0].y, ends[1].y) + reach + clearanceMm - originY) / cell));
    for (let row = r0; row <= r1; row++) {
      for (let col = c0; col <= c1; col++) {
        if (insideObstacle(obstacle, cellCentre(col, row), clearanceMm)) blocked[row * cols + col] = 1;
      }
    }
  }

  // Mark the cells near another run; they can be crossed, at a price.
  const penalised = new Uint8Array(cols * rows);
  for (const keepOut of keepOuts) {
    for (let i = 1; i < keepOut.path.length; i++) {
      const a = keepOut.path[i - 1];
      const b = keepOut.path[i];
      const reach = keepOut.clearanceMm;
      const c0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach - originX) / cell));
      const c1 = Math.min(cols - 1, Math.ceil((Math.max(a.x, b.x) + reach - originX) / cell));
      const r0 = Math.max(0, Math.floor((Math.min(a.y, b.y) - reach - originY) / cell));
      const r1 = Math.min(rows - 1, Math.ceil((Math.max(a.y, b.y) + reach - originY) / cell));
      for (let row = r0; row <= r1; row++) {
        for (let col = c0; col <= c1; col++) {
          const centre = cellCentre(col, row);
          if (Math.hypot(centre.x - goal.x, centre.y - goal.y) < keepOutFreeRadiusMm) continue;
          if (distanceToSegment(centre, a, b) < reach) penalised[row * cols + col] = 1;
        }
      }
    }
  }

  const toCell = (point: Point) => ({
    col: Math.min(cols - 1, Math.max(0, Math.round((point.x - originX) / cell))),
    row: Math.min(rows - 1, Math.max(0, Math.round((point.y - originY) / cell))),
  });
  const startCell = toCell(start);
  const goalCell = toCell(goal);
  // The ends themselves may sit against a wall (a manifold hangs on one): free them, and the
  // cells straight out from them, so the route can leave and arrive.
  const freeAround = (c: { col: number; row: number }) => {
    const radius = Math.ceil(clearanceMm / cell) + 1;
    for (let row = c.row - radius; row <= c.row + radius; row++) {
      for (let col = c.col - radius; col <= c.col + radius; col++) {
        if (row < 0 || col < 0 || row >= rows || col >= cols) continue;
        // Only where the end isn't actually inside the wall's body.
        const centre = cellCentre(col, row);
        if (!obstacles.some((obstacle) => insideObstacle(obstacle, centre, 0))) blocked[row * cols + col] = 0;
      }
    }
  };
  freeAround(startCell);
  freeAround(goalCell);

  // A* over (cell, heading): a turn costs extra, a U-turn isn't allowed.
  const stateCount = cols * rows * 4;
  const cost = new Float64Array(stateCount).fill(Infinity);
  const priority = new Float64Array(stateCount);
  const cameFrom = new Int32Array(stateCount).fill(-1);
  const heap = new MinHeap(priority);
  const goalIndex = goalCell.row * cols + goalCell.col;
  const heuristic = (col: number, row: number) => (Math.abs(col - goalCell.col) + Math.abs(row - goalCell.row)) * cell;

  const startDir = axisDirectionIndex(startDirection);
  const startState = (startCell.row * cols + startCell.col) * 4 + startDir;
  cost[startState] = 0;
  priority[startState] = heuristic(startCell.col, startCell.row);
  heap.push(startState);

  let reached = -1;
  while (heap.size > 0) {
    const state = heap.pop();
    const cellIndex = state >> 2;
    const dir = state & 3;
    if (cellIndex === goalIndex) {
      reached = state;
      break;
    }
    const col = cellIndex % cols;
    const row = (cellIndex - col) / cols;
    for (let nextDir = 0; nextDir < 4; nextDir++) {
      if (nextDir === (dir + 2) % 4) continue;
      const nextCol = col + DIRS[nextDir].x;
      const nextRow = row + DIRS[nextDir].y;
      if (nextCol < 0 || nextRow < 0 || nextCol >= cols || nextRow >= rows) continue;
      const nextCell = nextRow * cols + nextCol;
      if (blocked[nextCell]) continue;
      const nextState = nextCell * 4 + nextDir;
      const nextCost =
        cost[state] + cell + (nextDir === dir ? 0 : TURN_COST_MM) + (penalised[nextCell] ? KEEP_OUT_COST_PER_CELL_MM : 0);
      if (nextCost >= cost[nextState]) continue;
      cost[nextState] = nextCost;
      cameFrom[nextState] = state;
      priority[nextState] = nextCost + heuristic(nextCol, nextRow);
      heap.push(nextState);
    }
  }
  if (reached < 0) return null;

  // Walk back, keeping only the cells where the heading changes: the route's corners.
  const corners: Point[] = [];
  let state = reached;
  while (cameFrom[state] >= 0) {
    const previous = cameFrom[state];
    if ((previous & 3) !== (state & 3)) {
      const cellIndex = previous >> 2;
      const col = cellIndex % cols;
      corners.push(cellCentre(col, (cellIndex - col) / cols));
    }
    state = previous;
  }
  corners.reverse();

  // The grid is lined up on the goal, not the start: put the first corner back on the line
  // the pipe leaves along, so that leg stays straight.
  if (corners.length > 0) {
    const horizontal = startDir % 2 === 0;
    corners[0] = horizontal ? { x: corners[0].x, y: start.y } : { x: start.x, y: corners[0].y };
  }
  return [...corners, goal];
}
