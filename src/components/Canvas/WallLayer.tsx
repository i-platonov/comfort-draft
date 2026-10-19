import { memo, useState } from 'react';
import Konva from 'konva';
import { Circle, Group, Layer, Line } from 'react-konva';
import { Opening, Point, Wall } from '../../types';
import { useStore } from '../../state/store';
import { openingCenter } from '../../geometry/floorPlanExtraction';
import { canvas, palette } from '../../theme';

function setCursor(event: Konva.KonvaEventObject<Event>, cursor: string) {
  const stage = event.target.getStage();
  if (stage) stage.container().style.cursor = cursor;
}

interface Props {
  walls: Wall[];
  openings: Opening[];
  selectedWallId: string | null;
  selectedOpeningId: string | null;
  /** Screen pixels per millimetre — handles are sized in screen terms, not drawing ones. */
  pxPerMm: number;
}

const ENDPOINT_HANDLE_RADIUS_PX = 6;
const OPENING_MARKER_LENGTH_PX = 16;

/**
 * Renders extracted (or hand-drawn) walls and their door/window openings — an editable
 * vector layer, unlike the raster/DXF background it's usually traced from. Shown in
 * every workspace, the same way the background is: it's structural reference for every
 * trade, not something specific to one of them.
 */
function WallLayer({ walls, openings, selectedWallId, selectedOpeningId, pxPerMm }: Props) {
  const selectWall = useStore((state) => state.selectWall);
  const selectOpening = useStore((state) => state.selectOpening);
  const updateWallEndpoint = useStore((state) => state.updateWallEndpoint);
  const updateOpeningPosition = useStore((state) => state.updateOpeningPosition);
  const [dragPreview, setDragPreview] = useState<{ wallId: string; a: Point; b: Point } | null>(null);

  const endpointHandleRadiusMm = ENDPOINT_HANDLE_RADIUS_PX / pxPerMm;
  const openingMarkerLengthMm = OPENING_MARKER_LENGTH_PX / pxPerMm;

  const wallsById = new Map(walls.map((wall) => [wall.id, wall]));

  return (
    <Layer>
      {walls.map((wall) => {
        const isSelected = wall.id === selectedWallId;
        const a = dragPreview && dragPreview.wallId === wall.id ? dragPreview.a : wall.a;
        const b = dragPreview && dragPreview.wallId === wall.id ? dragPreview.b : wall.b;

        return (
          <Group key={wall.id}>
            <Line
              points={[a.x, a.y, b.x, b.y]}
              stroke={isSelected ? palette.blue500 : canvas.planLine}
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
                selectWall(wall.id);
              }}
              onMouseEnter={(event) => setCursor(event, 'pointer')}
              onMouseLeave={(event) => setCursor(event, 'default')}
            />

            {isSelected &&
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
        const color = opening.kind === 'door' ? palette.amber500 : palette.blue400;

        return (
          <Line
            key={opening.id}
            points={[
              center.x - nx * halfMarker,
              center.y - ny * halfMarker,
              center.x + nx * halfMarker,
              center.y + ny * halfMarker,
            ]}
            stroke={isSelected ? palette.slate900 : color}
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
