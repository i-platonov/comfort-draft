import { Point, TileLayout } from '../types';

export interface PolygonBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Axis-aligned bounding box of a set of points, in drawing coordinates (mm). */
export function polygonBoundsMm(points: Point[]): PolygonBounds {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  };
}

export interface TileGridLines {
  /** Local-frame y positions of the grid's horizontal (row) lines — rows are full-width
   *  regardless of layout; only the vertical seams within a row shift for a brick bond. */
  horizontalYs: number[];
  /**
   * One SVG path `d` string per vertical seam. For a plain grid each seam is a single
   * straight run (one path, one node). For a brick bond, seams alternate half a tile
   * (or `brickOffsetPercent`) between rows, so a seam at a given x only exists within the
   * rows it lines up with — each path groups every row sharing that seam's phase into one
   * multi-segment `M x y0 L x y1 M x y2 L x y3 ...` string, keeping the node count the same
   * order as a plain grid instead of growing with the row count.
   */
  verticalPaths: string[];
  /** How far each line should extend, in mm, either side of the grid origin. */
  halfExtentMm: number;
}

/**
 * Grid-line geometry for a tile pattern covering `polygon`, anchored at `offset` (the
 * grid's local (0,0) in drawing coordinates) and spaced by `tileWidthMm`/`tileLengthMm`.
 * `layout` picks a plain grid or a running-bond brick pattern, offset by
 * `brickOffsetPercent` of a tile width between alternating rows (50 = classic half-brick).
 *
 * The grid can be rotated independently of the polygon, so `halfExtentMm` is sized from
 * the farthest polygon-bounds corner to `offset` — a distance that doesn't change as the
 * grid rotates — guaranteeing full coverage at any rotation. Lines are meant to be drawn
 * in the grid's own (rotated, offset) local frame and clipped to the polygon separately;
 * over-covering slightly past the polygon is harmless.
 */
export function generateTileGridLines(
  polygon: Point[],
  offset: Point,
  tileWidthMm: number,
  tileLengthMm: number,
  layout: TileLayout = 'grid',
  brickOffsetPercent: number = 50,
): TileGridLines {
  const width = Math.max(1, tileWidthMm);
  const length = Math.max(1, tileLengthMm);

  if (polygon.length === 0) {
    const half = Math.max(width, length);
    return { horizontalYs: [0], verticalPaths: [`M 0 ${-half} L 0 ${half}`], halfExtentMm: half };
  }

  const bounds = polygonBoundsMm(polygon);
  const corners: Point[] = [
    { x: bounds.minX, y: bounds.minY },
    { x: bounds.maxX, y: bounds.minY },
    { x: bounds.minX, y: bounds.maxY },
    { x: bounds.maxX, y: bounds.maxY },
  ];
  const halfExtentMm = corners.reduce(
    (max, corner) => Math.max(max, Math.hypot(corner.x - offset.x, corner.y - offset.y)),
    Math.max(width, length),
  );

  const horizontalYs: number[] = [];
  for (let y = 0; y <= halfExtentMm; y += length) {
    horizontalYs.push(y);
    if (y > 0) horizontalYs.push(-y);
  }

  if (layout !== 'brick') {
    const verticalPaths: string[] = [];
    for (let x = 0; x <= halfExtentMm; x += width) {
      verticalPaths.push(`M ${x} ${-halfExtentMm} L ${x} ${halfExtentMm}`);
      if (x > 0) verticalPaths.push(`M ${-x} ${-halfExtentMm} L ${-x} ${halfExtentMm}`);
    }
    return { horizontalYs, verticalPaths, halfExtentMm };
  }

  // Brick bond: every other row's seams shift by a fraction of a tile width. Rows are
  // indexed by integer i (row i spans [i*length, (i+1)*length]); rowPhase(i) is 0 or 1,
  // normalized so negative rows alternate the same way as positive ones.
  const offsetMm = width * (Math.max(0, Math.min(100, brickOffsetPercent)) / 100);
  const rowCount = Math.ceil(halfExtentMm / length) + 1;
  const seamCount = Math.ceil(halfExtentMm / width) + 2;
  const rowPhase = (i: number) => (((i % 2) + 2) % 2);

  const verticalPaths: string[] = [];
  for (let phase = 0; phase <= 1; phase++) {
    const phaseOffset = phase === 0 ? 0 : offsetMm;
    for (let n = -seamCount; n <= seamCount; n++) {
      const x = phaseOffset + n * width;
      const segments: string[] = [];
      for (let i = -rowCount; i < rowCount; i++) {
        if (rowPhase(i) !== phase) continue;
        segments.push(`M ${x} ${i * length} L ${x} ${(i + 1) * length}`);
      }
      if (segments.length > 0) verticalPaths.push(segments.join(' '));
    }
  }

  return { horizontalYs, verticalPaths, halfExtentMm };
}
