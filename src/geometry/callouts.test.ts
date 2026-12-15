import { describe, expect, it } from 'vitest';
import { layoutCallouts, type CalloutItem } from './callouts';

const bounds = { minX: 0, minY: 0, maxX: 1000, maxY: 600 };
const item = (key: string, x: number, y: number, height = 40): CalloutItem => ({ key, anchor: { x, y }, width: 100, height });

describe('layoutCallouts', () => {
  it('puts each callout outside the drawing on the side nearer its anchor', () => {
    const placed = layoutCallouts([item('a', 100, 300), item('b', 900, 300)], bounds, 20, 8);
    const a = placed.find((p) => p.key === 'a')!;
    const b = placed.find((p) => p.key === 'b')!;
    expect(a.side).toBe('left');
    expect(a.x + a.width).toBe(-20);
    expect(a.edge).toEqual({ x: -20, y: 300 });
    expect(b.side).toBe('right');
    expect(b.x).toBe(1020);
    expect(b.edge).toEqual({ x: 1020, y: 300 });
  });

  it('keeps a lone callout level with its anchor', () => {
    const [placed] = layoutCallouts([item('a', 100, 250)], bounds, 20, 8);
    expect(placed.y + placed.height / 2).toBe(250);
  });

  it('stacks callouts of one side in anchor order without overlap, centred on their anchors', () => {
    const placed = layoutCallouts([item('low', 100, 310), item('high', 120, 300), item('mid', 110, 305)], bounds, 20, 8);
    expect(placed.map((p) => p.key)).toEqual(['high', 'mid', 'low']);
    for (let i = 1; i < placed.length; i++) {
      expect(placed[i].y - (placed[i - 1].y + placed[i - 1].height)).toBeCloseTo(8);
    }
    const middle = (placed[0].y + placed[2].y + placed[2].height) / 2;
    expect(middle).toBeCloseTo(305, 0);
  });

  it('spreads a crowded run around its own anchors, leaving a distant callout alone', () => {
    const placed = layoutCallouts([item('far', 100, 50), item('a', 100, 400), item('b', 100, 400)], bounds, 20, 8);
    expect(placed[0].edge.y).toBe(50);
    expect((placed[1].edge.y + placed[2].edge.y) / 2).toBeCloseTo(400);
  });

  it('leaves well-spaced callouts where their anchors are', () => {
    const placed = layoutCallouts([item('a', 100, 100), item('b', 100, 400)], bounds, 20, 8);
    expect(placed.map((p) => p.edge.y)).toEqual([100, 400]);
  });
});
