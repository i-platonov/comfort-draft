import { Fragment, memo, useMemo, useState } from 'react';
import Konva from 'konva';
import { Circle, Group, Layer, Line, Shape } from 'react-konva';
import { InsulationMaterial, Opening, Point, Wall } from '../../types';
import { useStore } from '../../state/store';
import { openingCenter } from '../../geometry/floorPlanExtraction';
import { canvas, palette } from '../../theme';
import { insulationStrips } from '../../geometry/wallInsulation';
import { WALL_SNAP_RADIUS_PX, wallEndPoint } from '../../geometry/wallSnap';
import { cutWallRegions, openingCutout, openingSymbolParts, wallFootprint } from '../../export/drawing/walls';
import type { OpeningSymbolPart } from '../../export/drawing/walls';

function setCursor(event: Konva.KonvaEventObject<Event>, cursor: string) {
  const stage = event.target.getStage();
  if (stage) stage.container().style.cursor = cursor;
}

interface Props {
  walls: Wall[];
  openings: Opening[];
  selectedWallIds: string[];
  selectedOpeningId: string | null;
  /** Openings to outline, whatever else is selected: those ticked in the Openings tab. */
  highlightedOpeningIds: string[];
  /** Where an opening being placed would go: drawn as a preview, not yet part of the design. */
  previewOpening: Opening | null;
  /** Whether walls can be selected and edited: only in the construction workspace, elsewhere they are background. */
  interactive: boolean;
  /** Screen pixels per millimetre — handles are sized in screen terms, not drawing ones. */
  pxPerMm: number;
}

// Line weights in screen pixels — the same hierarchy as the sheet's cut, outline and thin lines.
const CUT_LINE_PX = 2;
const OUTLINE_LINE_PX = 1.5;
const THIN_LINE_PX = 1;
/** The hatch tile is drawn at this multiple of its on-screen size so it stays sharp on dense displays. */
const HATCH_TILE_SCALE = 2;
const ENDPOINT_HANDLE_RADIUS_PX = 6;
const OPENING_MARKER_LENGTH_PX = 16;

type HatchKind = 'masonry' | InsulationMaterial;

/** One tile of each material's hatch on its ground, in screen pixels, with a function that draws it. */
const HATCH_TILES: Record<HatchKind, { w: number; h: number; ground: string; draw: (g: CanvasRenderingContext2D) => void }> = {
  // Dense 45° diagonal lines, as on a drawn construction sheet.
  masonry: {
    w: 4,
    h: 4,
    ground: canvas.wallFill,
    draw: (g) => {
      // Corner segments are drawn too, so the clipped ends meet across tile edges.
      for (const [x0, y0, x1, y1] of [[0, 4, 4, 0], [-2, 2, 2, -2], [2, 6, 6, 2]]) {
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.stroke();
      }
    },
  },
  eps: {
    w: 6,
    h: 6,
    ground: '#ffffff',
    draw: (g) => {
      for (const [x, y] of [[1.5, 1.5], [4.5, 4.5]]) {
        g.beginPath();
        g.arc(x, y, 0.8, 0, Math.PI * 2);
        g.fill();
      }
    },
  },
  greyEps: {
    w: 5,
    h: 5,
    ground: '#c3c8ce',
    draw: (g) => {
      for (const [x, y] of [[1.25, 1.25], [3.75, 3.75]]) {
        g.beginPath();
        g.arc(x, y, 1.1, 0, Math.PI * 2);
        g.fill();
      }
    },
  },
  stoneWool: {
    w: 6,
    h: 6,
    ground: '#e9dcb8',
    draw: (g) => {
      for (const [x0, y0, x1, y1] of [[0, 0, 6, 6], [0, 6, 6, 0], [-6, 0, 0, 6], [6, 0, 12, 6], [0, -6, 6, 0], [0, 6, 6, 12]]) {
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.stroke();
      }
    },
  },
  glassWool: {
    w: 8,
    h: 8,
    ground: '#f7e9b0',
    draw: (g) => {
      for (const cx of [-1, 3, 7]) {
        g.beginPath();
        g.ellipse(cx + 1, 4, 3, 2.6, 0, 0, Math.PI * 2);
        g.stroke();
      }
    },
  },
};

const hatchTiles = new Map<HatchKind, HTMLCanvasElement>();

/** A material's hatch as an image for a Konva pattern fill; drawn at twice its size so it stays sharp on dense displays. */
function hatchTile(kind: HatchKind): HTMLCanvasElement {
  const cached = hatchTiles.get(kind);
  if (cached) return cached;
  const spec = HATCH_TILES[kind];
  const tile = document.createElement('canvas');
  tile.width = spec.w * HATCH_TILE_SCALE;
  tile.height = spec.h * HATCH_TILE_SCALE;
  const g = tile.getContext('2d');
  if (g) {
    g.fillStyle = spec.ground;
    g.fillRect(0, 0, tile.width, tile.height);
    g.scale(HATCH_TILE_SCALE, HATCH_TILE_SCALE);
    g.strokeStyle = canvas.wallHatch;
    g.fillStyle = canvas.wallHatch;
    g.lineWidth = THIN_LINE_PX * 0.8;
    g.lineCap = 'square';
    spec.draw(g);
  }
  hatchTiles.set(kind, tile);
  return tile;
}

/** The points of an opening symbol's stroke: a line, or a quarter-turn arc sampled finely enough to look round. */
function symbolPoints(part: OpeningSymbolPart): number[] {
  if (part.kind === 'line') return [part.a.x, part.a.y, part.b.x, part.b.y];
  const start = Math.atan2(part.from.y - part.hinge.y, part.from.x - part.hinge.x);
  const end = Math.atan2(part.to.y - part.hinge.y, part.to.x - part.hinge.x);
  // Always the short way round: a door swings a quarter turn.
  let delta = end - start;
  while (delta > Math.PI) delta -= 2 * Math.PI;
  while (delta < -Math.PI) delta += 2 * Math.PI;
  const points: number[] = [];
  for (let step = 0; step <= 16; step += 1) {
    const angle = start + (delta * step) / 16;
    points.push(part.hinge.x + Math.cos(angle) * part.radius, part.hinge.y + Math.sin(angle) * part.radius);
  }
  return points;
}

/**
 * Renders extracted (or hand-drawn) walls and their door/window openings — an editable
 * vector layer, unlike the raster/DXF background it's usually traced from. Shown in
 * every workspace, the same way the background is: it's structural reference for every
 * trade, not something specific to one of them.
 *
 * Drawn the way the exported sheets draw them: all walls merged into one outline with the
 * openings cut out, masonry hatch inside, a heavy cut line around it, and door swings and
 * window lines in the openings. Clicking and dragging work on invisible hit shapes laid
 * over that drawing.
 */
function WallLayer({ walls, openings, selectedWallIds, selectedOpeningId, highlightedOpeningIds, previewOpening, interactive, pxPerMm }: Props) {
  const selectWall = useStore((state) => state.selectWall);
  const selectOpening = useStore((state) => state.selectOpening);
  const updateWallEndpoint = useStore((state) => state.updateWallEndpoint);
  const wallOrthoSnap = useStore((state) => state.wallOrthoSnap);
  const updateOpeningPosition = useStore((state) => state.updateOpeningPosition);
  const [dragPreview, setDragPreview] = useState<{ wallId: string; a: Point; b: Point } | null>(null);

  const endpointHandleRadiusMm = ENDPOINT_HANDLE_RADIUS_PX / pxPerMm;
  const openingMarkerLengthMm = OPENING_MARKER_LENGTH_PX / pxPerMm;

  const wallsById = new Map(walls.map((wall) => [wall.id, wall]));

  // The walls as they are mid-drag, so the drawn outline follows the handle.
  const shownWalls = useMemo(
    () => (dragPreview ? walls.map((wall) => (wall.id === dragPreview.wallId ? { ...wall, a: dragPreview.a, b: dragPreview.b } : wall)) : walls),
    [walls, dragPreview],
  );
  const regions = useMemo(() => cutWallRegions(shownWalls, openings), [shownWalls, openings]);
  const symbols = useMemo(() => openingSymbolParts(shownWalls, openings), [shownWalls, openings]);
  // The openings to outline: those ticked in the panel, and the one selected on the plan.
  const highlighted = useMemo(
    () => openings.filter((opening) => highlightedOpeningIds.includes(opening.id) || opening.id === selectedOpeningId),
    [openings, highlightedOpeningIds, selectedOpeningId],
  );
  const highlightedShapes = useMemo(() => {
    const byId = new Map(shownWalls.map((wall) => [wall.id, wall]));
    return highlighted.flatMap((opening) => {
      const wall = byId.get(opening.wallId);
      return wall ? [{ id: opening.id, cutout: openingCutout(wall, opening), symbol: openingSymbolParts([wall], [opening]) }] : [];
    });
  }, [shownWalls, highlighted]);
  const previewShape = useMemo(() => {
    const wall = previewOpening ? shownWalls.find((candidate) => candidate.id === previewOpening.wallId) : undefined;
    return previewOpening && wall ? { cutout: openingCutout(wall, previewOpening), symbol: openingSymbolParts([wall], [previewOpening]) } : null;
  }, [shownWalls, previewOpening]);
  const hatch = useMemo(() => hatchTile('masonry'), []);
  const strips = useMemo(() => insulationStrips(shownWalls, openings), [shownWalls, openings]);
  const hatchScale = 1 / (HATCH_TILE_SCALE * pxPerMm);

  return (
    <Layer listening={interactive}>
      {strips.map((strip, index) => (
        <Line
          key={`${strip.layerId}-${index}`}
          points={strip.polygon.flatMap((point) => [point.x, point.y])}
          closed
          fillPatternImage={hatchTile(strip.material) as unknown as HTMLImageElement}
          fillPatternRepeat="repeat"
          fillPatternScale={{ x: hatchScale, y: hatchScale }}
          stroke={canvas.planLine}
          strokeWidth={THIN_LINE_PX}
          strokeScaleEnabled={false}
          onClick={(event) => {
            event.cancelBubble = true;
            selectWall(strip.wallId, event.evt.shiftKey || event.evt.ctrlKey || event.evt.metaKey);
          }}
        />
      ))}
      <Shape
        listening={false}
        sceneFunc={(context, shape) => {
          context.beginPath();
          for (const region of regions) {
            for (const ring of region) {
              ring.forEach((point, index) => (index === 0 ? context.moveTo(point.x, point.y) : context.lineTo(point.x, point.y)));
              context.closePath();
            }
          }
          context.fillStrokeShape(shape);
        }}
        fillPatternImage={hatch as unknown as HTMLImageElement}
        fillPatternRepeat="repeat"
        fillPatternScale={{ x: hatchScale, y: hatchScale }}
        stroke={canvas.wallLine}
        strokeWidth={CUT_LINE_PX}
        strokeScaleEnabled={false}
        lineJoin="round"
      />
      {symbols.map((part, index) => (
        <Line
          key={index}
          listening={false}
          points={symbolPoints(part)}
          stroke={canvas.wallLine}
          strokeWidth={part.role === 'outline' ? OUTLINE_LINE_PX : THIN_LINE_PX}
          strokeScaleEnabled={false}
        />
      ))}
      {previewShape && (
        <Group listening={false}>
          <Line
            points={previewShape.cutout.flatMap((point) => [point.x, point.y])}
            closed
            fill="rgba(59, 130, 246, 0.25)"
            stroke={palette.brick500}
            strokeWidth={OUTLINE_LINE_PX + 1}
            strokeScaleEnabled={false}
            dash={[6, 3]}
          />
          {previewShape.symbol.map((part, index) => (
            <Line key={index} points={symbolPoints(part)} stroke={palette.brick500} strokeWidth={OUTLINE_LINE_PX} strokeScaleEnabled={false} />
          ))}
        </Group>
      )}
      {highlightedShapes.map((shape) => (
        <Group key={`highlight-${shape.id}`} listening={false}>
          <Line
            points={shape.cutout.flatMap((point) => [point.x, point.y])}
            closed
            fill="rgba(245, 158, 11, 0.35)"
            stroke={palette.amber500}
            strokeWidth={OUTLINE_LINE_PX + 1}
            strokeScaleEnabled={false}
          />
          {shape.symbol.map((part, index) => (
            <Line
              key={index}
              points={symbolPoints(part)}
              stroke={palette.amber500}
              strokeWidth={OUTLINE_LINE_PX + 1}
              strokeScaleEnabled={false}
            />
          ))}
        </Group>
      ))}
      {walls.map((wall) => {
        const isSelected = selectedWallIds.includes(wall.id);
        // Handles only for a lone selected wall: with several selected there is nothing to drag.
        const showHandles = interactive && isSelected && selectedWallIds.length === 1;
        const a = dragPreview && dragPreview.wallId === wall.id ? dragPreview.a : wall.a;
        const b = dragPreview && dragPreview.wallId === wall.id ? dragPreview.b : wall.b;

        return (
          <Group key={wall.id}>
            {isSelected && (
              <Line
                listening={false}
                points={wallFootprint({ ...wall, a, b }).flatMap((point) => [point.x, point.y])}
                closed
                fill="rgba(59, 130, 246, 0.22)"
                stroke={palette.brick500}
                strokeWidth={2}
                strokeScaleEnabled={false}
              />
            )}
            <Line
              points={[a.x, a.y, b.x, b.y]}
              stroke="transparent"
              strokeWidth={wall.thicknessMm}
              // "square" rather than "butt": each wall is its own independent Line, not a
              // joined polyline, so nothing miters two walls together at a corner. A square
              // cap extends half the stroke width past the (now-welded, see
              // floorPlanExtraction.ts) shared endpoint, which fills a 90° corner cleanly
              // instead of leaving the small butt-capped notch a real wall corner doesn't have.
              lineCap="square"
              hitStrokeWidth={Math.max(wall.thicknessMm, 14 / pxPerMm)}
              onClick={(event) => {
                event.cancelBubble = true;
                // Shift, Ctrl or Cmd adds the wall to the selection instead of replacing it.
                selectWall(wall.id, event.evt.shiftKey || event.evt.ctrlKey || event.evt.metaKey);
              }}
              onMouseEnter={(event) => setCursor(event, 'pointer')}
              onMouseLeave={(event) => setCursor(event, 'default')}
            />

            {showHandles &&
              (['a', 'b'] as const).map((end) => {
                const point = end === 'a' ? a : b;
                return (
                  <Circle
                    key={end}
                    x={point.x}
                    y={point.y}
                    radius={endpointHandleRadiusMm}
                    fill={canvas.vertexFill}
                    stroke={palette.brick500}
                    strokeWidth={2}
                    strokeScaleEnabled={false}
                    draggable
                    onMouseEnter={(event) => setCursor(event, 'grab')}
                    onMouseLeave={(event) => setCursor(event, 'default')}
                    onClick={(event) => {
                      event.cancelBubble = true;
                    }}
                    onDragMove={(event) => {
                      // Snapped like a wall being drawn: square to its other end (Shift flips the 90° option) and onto other walls' ends.
                      const other = end === 'a' ? b : a;
                      const pos = wallEndPoint(
                        other,
                        { x: event.target.x(), y: event.target.y() },
                        walls.filter((candidate) => candidate.id !== wall.id),
                        WALL_SNAP_RADIUS_PX / pxPerMm,
                        wallOrthoSnap !== event.evt.shiftKey,
                      );
                      event.target.position(pos);
                      setDragPreview({
                        wallId: wall.id,
                        a: end === 'a' ? pos : a,
                        b: end === 'b' ? pos : b,
                      });
                    }}
                    onDragEnd={(event) => {
                      event.cancelBubble = true;
                      updateWallEndpoint(wall.id, end, {
                        x: event.target.x(),
                        y: event.target.y(),
                      });
                      setDragPreview(null);
                    }}
                  />
                );
              })}
          </Group>
        );
      })}

      {openings.map((opening) => {
        const wall = wallsById.get(opening.wallId);
        if (!wall) return null;
        const preview = dragPreview && dragPreview.wallId === wall.id ? dragPreview : null;
        const wallA = preview ? preview.a : wall.a;
        const wallB = preview ? preview.b : wall.b;
        const center = openingCenter({ ...wall, a: wallA, b: wallB }, opening.positionFraction);
        const dx = wallB.x - wallA.x;
        const dy = wallB.y - wallA.y;
        const wallLengthMm = Math.hypot(dx, dy) || 1;
        const ux = dx / wallLengthMm;
        const uy = dy / wallLengthMm;
        // Perpendicular to the wall, so the marker crosses it like a real opening symbol.
        const nx = -uy;
        const ny = ux;
        const halfMarker = openingMarkerLengthMm / 2;
        const isSelected = opening.id === selectedOpeningId;

        const halfWidth = opening.widthMm / 2;
        return (
          <Fragment key={opening.id}>
            {/* The whole opening is a click target for selecting it; the marker below is its drag handle. */}
            <Line
              points={[center.x - ux * halfWidth, center.y - uy * halfWidth, center.x + ux * halfWidth, center.y + uy * halfWidth]}
              stroke="transparent"
              hitStrokeWidth={Math.max(wall.thicknessMm, 14 / pxPerMm)}
              onClick={(event) => {
                event.cancelBubble = true;
                selectOpening(opening.id);
              }}
              onMouseEnter={(event) => setCursor(event, 'pointer')}
              onMouseLeave={(event) => setCursor(event, 'default')}
            />
          <Line
            points={[
              center.x - nx * halfMarker,
              center.y - ny * halfMarker,
              center.x + nx * halfMarker,
              center.y + ny * halfMarker,
            ]}
            // The symbol drawn above shows the opening; this marker is its grab handle,
            // visible only while selected.
            stroke={isSelected ? palette.brick500 : 'transparent'}
            strokeWidth={isSelected ? 4 : 3}
            hitStrokeWidth={14 / pxPerMm}
            draggable
            // The node's own drag offset is never read — only which fraction along the
            // wall the pointer is over matters, so the marker is put back at (0,0) every
            // tick and let the store-driven `points` above place it precisely on the wall.
            onClick={(event) => {
              event.cancelBubble = true;
              selectOpening(opening.id);
            }}
            onMouseEnter={(event) => setCursor(event, 'ew-resize')}
            onMouseLeave={(event) => setCursor(event, 'default')}
            onDragMove={(event) => {
              const world = event.target.getStage()?.getRelativePointerPosition();
              if (!world) return;
              const t = ((world.x - wallA.x) * dx + (world.y - wallA.y) * dy) / (wallLengthMm * wallLengthMm);
              updateOpeningPosition(opening.id, t);
              event.target.position({ x: 0, y: 0 });
            }}
            onDragEnd={(event) => {
              event.cancelBubble = true;
              event.target.position({ x: 0, y: 0 });
            }}
          />
          </Fragment>
        );
      })}
    </Layer>
  );
}

export default memo(WallLayer);
