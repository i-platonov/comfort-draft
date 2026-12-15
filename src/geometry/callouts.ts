import type { Point } from '../types';

export interface CalloutItem {
  key: string;
  /** The point the callout's leader starts from. */
  anchor: Point;
  width: number;
  height: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface PlacedCallout {
  key: string;
  anchor: Point;
  side: 'left' | 'right';
  /** Top-left corner of the callout box. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Where the leader meets the box: the middle of the edge that faces the drawing. */
  edge: Point;
}

/**
 * Callouts set outside a drawing, mind-map style: each item goes to the side of the drawing
 * nearer its anchor, the items of one side stacked in a column `margin` clear of the drawing,
 * in the order of their anchors from top to bottom (so their leaders don't cross), each as
 * close to level with its anchor as the column allows without two boxes coming nearer than
 * `gap`. All lengths in the same unit as the bounds.
 */
export function layoutCallouts(items: CalloutItem[], bounds: Bounds, margin: number, gap: number): PlacedCallout[] {
  const centreX = (bounds.minX + bounds.maxX) / 2;
  const left = items.filter((item) => item.anchor.x < centreX);
  const right = items.filter((item) => item.anchor.x >= centreX);
  return [...stackColumn(left, 'left', bounds, margin, gap), ...stackColumn(right, 'right', bounds, margin, gap)];
}

function stackColumn(items: CalloutItem[], side: 'left' | 'right', bounds: Bounds, margin: number, gap: number): PlacedCallout[] {
  const sorted = [...items].sort((a, b) => a.anchor.y - b.anchor.y || a.anchor.x - b.anchor.x);
  const desired = sorted.map((item) => item.anchor.y - item.height / 2);

  // Push each box down just far enough to clear the one above it, then centre each run of
  // touching boxes on its anchors, so a crowded run spreads up as well as down; centring can bring
  // two runs together, so repeat until nothing moves.
  const tops = [...desired];
  const bottomOf = (index: number) => tops[index] + sorted[index].height;
  const pushDown = () => {
    for (let index = 1; index < tops.length; index++) tops[index] = Math.max(tops[index], bottomOf(index - 1) + gap);
  };
  pushDown();
  for (let round = 0; round < sorted.length; round++) {
    let moved = false;
    let start = 0;
    while (start < tops.length) {
      let end = start + 1;
      while (end < tops.length && tops[end] - (bottomOf(end - 1) + gap) < 1e-9) end++;
      let sink = 0;
      for (let index = start; index < end; index++) sink += tops[index] - desired[index];
      sink /= end - start;
      if (sink > 1e-9) {
        for (let index = start; index < end; index++) tops[index] -= sink;
        moved = true;
      }
      start = end;
    }
    pushDown();
    if (!moved) break;
  }

  return sorted.map((item, index) => {
    const x = side === 'left' ? bounds.minX - margin - item.width : bounds.maxX + margin;
    const y = tops[index];
    return {
      key: item.key,
      anchor: item.anchor,
      side,
      x,
      y,
      width: item.width,
      height: item.height,
      edge: { x: side === 'left' ? x + item.width : x, y: y + item.height / 2 },
    };
  });
}
