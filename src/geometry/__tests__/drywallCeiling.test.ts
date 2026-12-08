import { describe, expect, it } from 'vitest';
import {
  collectProfileRuns,
  computeCeilingLayout,
  countBoardsNeeded,
  defaultGridRotationDeg,
  defaultJointStaggerMm,
  fittedBattenSpacingMm,
  maxBattenSpacingMm,
  maxHangerSpacingMm,
  planProfileStock,
  scanIntervals,
  splitRuns,
  summarizeBoards,
} from '../drywallCeiling';
import { CeilingZone, Point } from '../../types';

function rect(w: number, h: number, x = 0, y = 0): Point[] {
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
}

function zone(overrides: Partial<CeilingZone> = {}): CeilingZone {
  return {
    id: 'c1',
    name: 'Zone 1',
    color: '#000',
    polygon: { points: rect(4000, 3000) },
    system: 'cd-ud',
    battenSpacingMm: 500,
    mainProfileSpacingMm: 1000,
    hangerSpacingMm: 900,
    cwSize: 75,
    cwDoubled: false,
    boardLengthMm: 2000,
    boardWidthMm: 1250,
    boardThicknessMm: 12.5,
    boardType: 'GKB',
    jointStaggerMm: 500,
    gridRotationDeg: 0,
    floorElevationMm: 0,
    ceilingHeightMm: 2600,
    ...overrides,
  };
}

describe('scanIntervals', () => {
  it('finds the interior span of an L-shaped room', () => {
    const lShape: Point[] = [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 2000 },
      { x: 2000, y: 2000 },
      { x: 2000, y: 4000 },
      { x: 0, y: 4000 },
    ];
    expect(scanIntervals(lShape, 'x', 1000)).toEqual([[0, 4000]]);
    expect(scanIntervals(lShape, 'x', 3000)).toEqual([[0, 2000]]);
  });
});

describe('computeCeilingLayout (CD/UD)', () => {
  const layout = computeCeilingLayout(zone());

  it('places battens every 500 mm plus an edge profile against each parallel wall', () => {
    // 4000 wide: edge CDs at 30 and 3970, battens at 500..3500 → 9, each spanning the full 3000 mm height.
    expect(layout.battens).toHaveLength(9);
    expect(layout.battens.map((s) => s.a.x)).toEqual([30, 500, 1000, 1500, 2000, 2500, 3000, 3500, 3970]);
    expect(layout.battens.every((s) => Math.abs(s.lengthMm - 3000) < 1e-6)).toBe(true);
  });

  it('merges a regular batten that falls on an edge profile', () => {
    // 4020 wide: the batten at 4000 would sit 10 mm from the edge CD at 3990.
    const xs = computeCeilingLayout(zone({ polygon: { points: rect(4020, 3000) } })).battens.map((s) => s.a.x);
    expect(xs).toEqual([30, 500, 1000, 1500, 2000, 2500, 3000, 3500, 3990]);
  });

  it('adds edge profiles to a hand-drawn polygon whose walls are a few mm off', () => {
    const wobbly: Point[] = [
      { x: 3, y: 0 },
      { x: 4000, y: 6 },
      { x: 3994, y: 3000 },
      { x: -4, y: 2996 },
    ];
    const battens = computeCeilingLayout(zone({ polygon: { points: wobbly } })).battens;
    const nearWall = (x: number) => battens.filter((s) => Math.abs((s.a.x + s.b.x) / 2 - x) < 40);
    expect(nearWall(30)).toHaveLength(1);
    expect(nearWall(3967)).toHaveLength(1);
  });

  it('runs an edge profile along a slanted wall, offset inside it', () => {
    // Trapezoid with a 45° wall on the right.
    const trapezoid: Point[] = [
      { x: 0, y: 0 },
      { x: 3000, y: 0 },
      { x: 4000, y: 1000 },
      { x: 4000, y: 3000 },
      { x: 0, y: 3000 },
    ];
    const battens = computeCeilingLayout(zone({ polygon: { points: trapezoid } })).battens;
    const slanted = battens.find((s) => Math.abs(Math.abs(s.b.x - s.a.x) - Math.abs(s.b.y - s.a.y)) < 1);
    expect(slanted).toBeDefined();
    // 30 mm inside the wall x - y = 3000 → x - y = 3000 - 30·√2.
    expect(slanted!.a.x - slanted!.a.y).toBeCloseTo(3000 - 30 * Math.SQRT2, 3);
    // The walls the battens cross squarely (top/bottom) get none.
    expect(battens.every((s) => Math.abs(s.a.y - s.b.y) > 1)).toBe(true);
  });

  it('adds edge profiles along the inner walls of an L-shaped room', () => {
    const lShape: Point[] = [
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 2000 },
      { x: 2200, y: 2000 },
      { x: 2200, y: 4000 },
      { x: 0, y: 4000 },
    ];
    const xs = computeCeilingLayout(zone({ polygon: { points: lShape } })).battens.map((s) => Math.round(s.a.x));
    // Edges at 30, 2170 (inner wall of the lower leg) and 3970.
    expect(xs).toContain(30);
    expect(xs).toContain(2170);
    expect(xs).toContain(3970);
  });

  it('centres main profiles and hangers', () => {
    // 3000 high, c = 1000 → 3 mains at 500/1500/2500, each 4000 long.
    expect(layout.mains).toHaveLength(3);
    expect(layout.mains.map((s) => s.a.y)).toEqual([500, 1500, 2500]);
    // 4000 long, a = 900 → 5 hangers per main.
    expect(layout.hangers).toHaveLength(15);
    // Every batten crosses every main.
    expect(layout.crossConnectors).toHaveLength(27);
  });

  it('has a four-edge perimeter track', () => {
    expect(layout.perimeter.map((s) => s.lengthMm)).toEqual([4000, 3000, 4000, 3000]);
  });

  it('lays boards that exactly cover the room with staggered joints', () => {
    const area = layout.boards.reduce((sum, p) => sum + p.areaMm2, 0);
    expect(area).toBeCloseTo(4000 * 3000, 0);
    // Row 0 starts at the wall: two whole boards.
    const row0 = layout.boards.filter((p) => p.row === 0);
    expect(row0.map((p) => p.lengthMm)).toEqual([2000, 2000]);
    // Row 1 is shifted 500 mm: 1500, 2000, 500.
    const row1 = layout.boards.filter((p) => p.row === 1).map((p) => Math.round(p.lengthMm));
    expect(row1).toEqual([1500, 2000, 500]);
    // Every board end joint lands on a batten or wall.
    for (const piece of layout.boards) {
      for (const pt of piece.points) {
        expect(Math.round(pt.x) % 500).toBe(0);
      }
    }
    expect(layout.warnings).toEqual([]);
  });

  it('rotates the grid with the zone', () => {
    const rotated = computeCeilingLayout(zone({ gridRotationDeg: 90 }));
    // Battens now run along drawing x, spaced across the 3000 mm height → 5 + 2 edge profiles.
    expect(rotated.battens).toHaveLength(7);
    expect(rotated.battens.every((s) => Math.abs(s.a.y - s.b.y) < 1e-6)).toBe(true);
    const area = rotated.boards.reduce((sum, p) => sum + p.areaMm2, 0);
    expect(area).toBeCloseTo(4000 * 3000, 0);
  });

  it('warns about non-Knauf spacings', () => {
    const bad = computeCeilingLayout(
      zone({ battenSpacingMm: 600, jointStaggerMm: 300, mainProfileSpacingMm: 1300, hangerSpacingMm: 1200 }),
    );
    const keys = bad.warnings.map((w) => w.key);
    expect(keys).toContain('battenSpacingTooWide');
    expect(keys).toContain('boardLengthNotMultiple');
    expect(keys).toContain('staggerTooSmall');
    expect(keys).toContain('mainSpacingTooWide');
    expect(keys).toContain('hangerSpacingTooWide');
  });
});

describe('computeCeilingLayout (CW/UW)', () => {
  it('has no hangers or mains, and checks the free span', () => {
    const layout = computeCeilingLayout(zone({ system: 'cw-uw', cwSize: 50 }));
    expect(layout.mains).toHaveLength(0);
    expect(layout.hangers).toHaveLength(0);
    expect(layout.warnings.map((w) => w.key)).toContain('cwSpanTooLong');
    const ok = computeCeilingLayout(zone({ system: 'cw-uw', cwSize: 100, cwDoubled: true }));
    expect(ok.warnings).toEqual([]);
  });

  it('doubles the CW runs when profiles are doubled', () => {
    const z = zone({ system: 'cw-uw', cwSize: 75, cwDoubled: true });
    const runs = collectProfileRuns([{ zone: z, layout: computeCeilingLayout(z) }]);
    expect(runs.CW75).toHaveLength(18);
    expect(runs.UW75).toHaveLength(4);
    expect(runs.CD60).toBeUndefined();
  });
});

describe('helpers', () => {
  it('picks the shorter room side for the battens', () => {
    expect(defaultGridRotationDeg(rect(4000, 3000))).toBe(0);
    expect(defaultGridRotationDeg(rect(3000, 4000))).toBe(90);
  });

  it('rounds the stagger up to a batten multiple of at least 400', () => {
    expect(defaultJointStaggerMm(500)).toBe(500);
    expect(defaultJointStaggerMm(300)).toBe(600);
    expect(defaultJointStaggerMm(400)).toBe(400);
  });

  it('interpolates the hanger spacing limit', () => {
    expect(maxHangerSpacingMm(500)).toBe(1200);
    expect(maxHangerSpacingMm(1000)).toBe(950);
  });
});

describe('profile stock planning', () => {
  it('splits runs longer than the longest bar', () => {
    expect(splitRuns([9000, 2000], 4000)).toEqual({ cuts: [4000, 4000, 1000, 2000], spliceCount: 2 });
  });

  it('auto-picks the least metal from the enabled lengths', () => {
    // Seven 2600 runs: one bar of 2600 each is exact.
    const plan = planProfileStock(Array(7).fill(2600), { enabledLengthsMm: [2600, 3000, 4000], manualQuantities: null }, []);
    expect(plan.quantities).toEqual({ 2600: 7 });
    expect(plan.wasteMm).toBeCloseTo(0);
  });

  it('mixes lengths to fit', () => {
    // 2700 + 2900 runs, only 2750/3000 bought: one of each.
    const plan = planProfileStock([2700, 2900], { enabledLengthsMm: [2750, 3000], manualQuantities: null }, []);
    expect(plan.quantities).toEqual({ 2750: 1, 3000: 1 });
  });

  it('reports a shortfall for a hand-picked mix that is too small', () => {
    const plan = planProfileStock(
      [2700, 2700, 2900],
      { enabledLengthsMm: [2750, 3000], manualQuantities: { 2750: 2, 3000: 0 } },
      [],
    );
    expect(plan.mode).toBe('manual');
    expect(plan.purchasedMm).toBe(5500);
    // Longest bar bought is 2750, so the 2900 run is spliced (2750 + 150) and one 2700 is left over.
    expect(plan.spliceCount).toBe(1);
    expect(plan.shortageCuts).toEqual([2700, 150]);
  });

  it('accepts a sufficient hand-picked mix', () => {
    const plan = planProfileStock(
      [2700, 2700, 2900],
      { enabledLengthsMm: [2750, 3000], manualQuantities: { 2750: 2, 3000: 1 } },
      [],
    );
    expect(plan.shortageCuts).toEqual([]);
    expect(plan.purchasedMm).toBe(8500);
    expect(plan.wasteMm).toBeCloseTo(200);
  });
});

describe('board counting', () => {
  it('reuses offcuts between pieces', () => {
    // Two 1000 x 1250 halves come out of one 2000 x 1250 board.
    expect(
      countBoardsNeeded(
        [
          { lengthMm: 1000, widthMm: 1250, full: false },
          { lengthMm: 1000, widthMm: 1250, full: false },
          { lengthMm: 2000, widthMm: 1250, full: true },
        ],
        2000,
        1250,
      ),
    ).toBe(2);
  });

  it('summarizes a 4 x 3 m room', () => {
    const z = zone();
    const [summary] = summarizeBoards([{ zone: z, layout: computeCeilingLayout(z) }]);
    expect(summary.areaMm2).toBeCloseTo(12e6, 0);
    // 12 m² of 2.5 m² boards: at least 5; offcut reuse keeps it close to that.
    expect(summary.boardsNeeded).toBeGreaterThanOrEqual(5);
    expect(summary.boardsNeeded).toBeLessThanOrEqual(7);
  });
});

describe('computeCeilingLayout (single CD grid)', () => {
  const z = zone({ system: 'cd-single' });
  const layout = computeCeilingLayout(z);

  it('hangs the CD profiles directly — no mains, no cross connectors', () => {
    expect(layout.battens).toHaveLength(9);
    expect(layout.mains).toHaveLength(0);
    expect(layout.crossConnectors).toHaveLength(0);
    // Each 3000 mm CD at a = 900 → 4 hangers, all sitting on the CD line.
    expect(layout.hangers).toHaveLength(36);
    const battenXs = new Set(layout.battens.map((s) => s.a.x));
    expect(layout.hangers.every((h) => battenXs.has(h.x))).toBe(true);
    expect(layout.warnings).toEqual([]);
  });

  it('buys CD and UD only', () => {
    const runs = collectProfileRuns([{ zone: z, layout }]);
    expect(runs.CD60).toHaveLength(9);
    expect(runs.UD28).toHaveLength(4);
  });

  it('warns when hangers are too far apart', () => {
    const wide = computeCeilingLayout(zone({ system: 'cd-single', hangerSpacingMm: 1200 }));
    expect(wide.warnings.map((w) => w.key)).toEqual(['singleHangerSpacingTooWide']);
  });
});

describe('fitting the batten spacing to the board length', () => {
  it('matches the Knauf spacings for common board lengths', () => {
    expect(fittedBattenSpacingMm(2000, 12.5)).toBe(500);
    expect(fittedBattenSpacingMm(2600, 12.5)).toBe(433.3);
    expect(fittedBattenSpacingMm(1250, 12.5)).toBe(416.7);
    expect(fittedBattenSpacingMm(3000, 15)).toBe(500);
  });

  it('uses the Knauf D11 maxima by board thickness', () => {
    expect([12.5, 15, 18, 20, 25].map((t) => maxBattenSpacingMm(t))).toEqual([500, 550, 625, 625, 800]);
  });

  it('lands every board end on a batten with a 2600 board', () => {
    const b = fittedBattenSpacingMm(2600, 12.5);
    const layout = computeCeilingLayout(
      zone({ boardLengthMm: 2600, battenSpacingMm: b, jointStaggerMm: defaultJointStaggerMm(b) }),
    );
    expect(layout.warnings).toEqual([]);
  });
});

describe('impregnated boards', () => {
  it('keeps standard and impregnated boards on separate lines of the board summary', () => {
    const dry = zone({ id: 'dry' });
    const wet = zone({ id: 'wet', boardType: 'GKBI', polygon: { points: rect(2000, 2500, 5000, 0) } });
    const summary = summarizeBoards([dry, wet].map((z) => ({ zone: z, layout: computeCeilingLayout(z) })));
    expect(summary.map((e) => e.boardType).sort()).toEqual(['GKB', 'GKBI']);
    const wetEntry = summary.find((e) => e.boardType === 'GKBI')!;
    expect(wetEntry.areaMm2).toBeCloseTo(5e6, 0);
  });
});
