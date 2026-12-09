import { memo, useMemo, useState } from 'react';
import Konva from 'konva';
import { Circle, Group, Layer, Line, Shape } from 'react-konva';
import { Opening, Point, Wall } from '../../types';
import { useStore } from '../../state/store';
import { openingCenter } from '../../geometry/floorPlanExtraction';
import { canvas, palette } from '../../theme';
import { cutWallRegions, openingSymbolParts, wallFootprint } from '../../export/drawing/walls';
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
  /** Screen pixels per millimetre — handles are sized in screen terms, not drawing ones. */
  pxPerMm: number;
}

// Line weights in screen pixels — the same hierarchy as the sheet's cut, outline and thin lines.
const CUT_LINE_PX = 2;
const OUTLINE_LINE_PX = 1.5;
const THIN_LINE_PX = 1;
/** The hatch tile is drawn at this multiple of its on-screen size so it stays sharp on dense displays. */
const HATCH_TILE_SCALE = 2;
const HATCH_TILE_PX = { w: 8, h: 4 };
const ENDPOINT_HANDLE_RADIUS_PX = 6;
const OPENING_MARKER_LENGTH_PX = 16;

let masonryTile: HTMLCanvasElement | null = null;

/** One tile of the sheet's masonry hatch (a row of chevrons) on the wall ground, as an image for a pattern fill. */
function masonryHatchTile(): HTMLCanvasElement {
  if (masonryTile) return masonryTile;
  const tile = document.createElement('canvas');
  tile.width = HATCH_TILE_PX.w * HATCH_TILE_SCALE;
  tile.height = HATCH_TILE_PX.h * HATCH_TILE_SCALE;
  const g = tile.getContext('2d');
  if (g) {
    const { width, height } = tile;
    g.fillStyle = canvas.wallFill;
    g.fillRect(0, 0, width, height);
    g.strokeStyle = canvas.wallHatch;
    g.lineWidth = THIN_LINE_PX * 0.8 * HATCH_TILE_SCALE;
    g.lineCap = 'square';
    // The chevron is drawn one tile up and down as well, so its clipped ends meet across tile edges.
    for (const dy of [-height, 0, height]) {
      g.beginPath();
      g.moveTo(0, height + dy);
      g.lineTo(width / 2, dy);
      g.lineTo(width, height + dy);
      g.stroke();
    }
  }
  masonryTile = tile;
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
function WallLayer({ walls, openings, selectedWallIds, selectedOpeningId, pxPerMm }: Props) {
  const selectWall = useStore((state) => state.selectWall);
  const selectOpening = useStore((state) => state.selectOpening);
  const updateWallEndpoint = useStore((state) => state.updateWallEndpoint);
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
  const hatch = useMemo(() => masonryHatchTile(), []);
  const hatchScale = 1 / (HATCH_TILE_SCALE * pxPerMm);

  return (
    <Layer>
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
        stroke={canvas.planLine}
        strokeWidth={CUT_LINE_PX}
        strokeScaleEnabled={false}
        lineJoin="round"
      />
      {symbols.map((part, index) => (
        <Line
          key={index}
          listening={false}
          points={symbolPoints(part)}
          stroke={canvas.planLine}
          strokeWidth={part.role === 'outline' ? OUTLINE_LINE_PX : THIN_LINE_PX}
          strokeScaleEnabled={false}
        />
      ))}
      {walls.map((wall) => {
        const isSelected = selectedWallIds.includes(wall.id);
        // Handles only for a lone selected wall: with several selected there is nothing to drag.
        const showHandles = isSelected && selectedWallIds.length === 1;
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
                stroke={palette.blue500}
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
                    stroke={palette.blue500}
                    strokeWidth={2}
                    strokeScaleEnabled={false}
                    draggable
                    onMouseEnter={(event) => setCursor(event, 'grab')}
                    onMouseLeave={(event) => setCursor(event, 'default')}
                    onClick={(event) => {
                      event.cancelBubble = true;
                    }}
                    onDragMove={(event) => {
                      const pos = { x: event.target.x(), y: event.target.y() };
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

        return (
          <Line
            key={opening.id}
            points={[
              center.x - nx * halfMarker,
              center.y - ny * halfMarker,
              center.x + nx * halfMarker,
              center.y + ny * halfMarker,
            ]}
            // The symbol drawn above shows the opening; this marker is its grab handle,
            // visible only while selected.
            stroke={isSelected ? palette.blue500 : 'transparent'}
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
        );
      })}
    </Layer>
  );
}

export default memo(WallLayer);
