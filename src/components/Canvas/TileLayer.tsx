import { memo, useEffect, useRef, useState } from 'react';
import Konva from 'konva';
import { Circle, Group, Layer, Line, Path, Rect } from 'react-konva';
import { Point, TileZone, ToolMode } from '../../types';
import { useStore } from '../../state/store';
import { isAxisAlignedRect, resizeRectFromCorner } from '../../geometry/rect';
import { generateTileGridLines } from '../../geometry/tileGrid';
import { canvas } from '../../theme';

function setCursor(event: Konva.KonvaEventObject<Event>, cursor: string) {
  const stage = event.target.getStage();
  if (stage) stage.container().style.cursor = cursor;
}

function normalizeAngle(degrees: number): number {
  const wrapped = degrees % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

interface Props {
  zones: TileZone[];
  selectedZoneId: string | null;
  toolMode: ToolMode;
  /** Screen pixels per millimetre — handles are sized in screen terms, not drawing ones. */
  pxPerMm: number;
}

const SELECTED_DASH = [6, 6];
const DASH_PERIOD = SELECTED_DASH.reduce((sum, value) => sum + value, 0);
const VERTEX_HANDLE_RADIUS_PX = 6;
const EDGE_HIT_WIDTH_PX = 14;
const GRID_ROTATE_HANDLE_RADIUS_PX = 6;
const GRID_ROTATE_HANDLE_OFFSET_PX = 22;

function TileLayer({ zones, selectedZoneId, toolMode, pxPerMm }: Props) {
  const updateTileZoneVertex = useStore((state) => state.updateTileZoneVertex);
  const insertTileZoneVertex = useStore((state) => state.insertTileZoneVertex);
  const selectTileZone = useStore((state) => state.selectTileZone);
  const setToolMode = useStore((state) => state.setToolMode);
  const setTileGridOffset = useStore((state) => state.setTileGridOffset);
  const setTileGridRotation = useStore((state) => state.setTileGridRotation);
  const selectedLineRefWhite = useRef<Konva.Line | null>(null);
  const selectedLineRefBlack = useRef<Konva.Line | null>(null);
  const [dragPreview, setDragPreview] = useState<{ zoneId: string; points: Point[] } | null>(null);

  useEffect(() => {
    const whiteNode = selectedLineRefWhite.current;
    const blackNode = selectedLineRefBlack.current;
    if (!whiteNode || !blackNode) return;

    const anim = new Konva.Animation((frame) => {
      if (!frame) return;
      const offset = -(frame.time / 30) % DASH_PERIOD;
      whiteNode.dashOffset(offset);
      blackNode.dashOffset(offset + DASH_PERIOD / 2);
    }, whiteNode.getLayer());
    anim.start();

    return () => {
      anim.stop();
    };
  }, [selectedZoneId]);

  const vertexHandleRadiusMm = VERTEX_HANDLE_RADIUS_PX / pxPerMm;
  const edgeHitWidthMm = EDGE_HIT_WIDTH_PX / pxPerMm;
  const rotateHandleRadiusMm = GRID_ROTATE_HANDLE_RADIUS_PX / pxPerMm;
  const rotateHandleOffsetMm = GRID_ROTATE_HANDLE_OFFSET_PX / pxPerMm;

  return (
    <Layer>
      {zones.map((zone) => {
        const isSelected = zone.id === selectedZoneId;
        const displayPoints =
          dragPreview && dragPreview.zoneId === zone.id ? dragPreview.points : zone.polygon.points;
        const points = displayPoints.flatMap((point) => [point.x, point.y]);
        const gridDraggable = isSelected && toolMode === 'select';

        const { verticalPaths, horizontalYs, halfExtentMm } = generateTileGridLines(
          displayPoints,
          { x: zone.gridOffsetXMm, y: zone.gridOffsetYMm },
          zone.tileWidthMm,
          zone.tileLengthMm,
          zone.layout,
          zone.brickOffsetPercent,
        );

        return (
          <Group key={zone.id}>
            <Line
              points={points}
              closed
              // Transparent (not undefined) when unselected, so the zone stays clickable —
              // an undefined fill/stroke would drop it out of Konva's hit detection.
              fill={isSelected ? `${zone.color}33` : 'transparent'}
              onClick={(event) => {
                selectTileZone(zone.id);
                if (toolMode === 'select' || toolMode === 'editTileZoneBoundary') {
                  event.cancelBubble = true;
                }
              }}
              onDblClick={(event) => {
                if (toolMode !== 'select' && toolMode !== 'editTileZoneBoundary') return;
                event.cancelBubble = true;
                selectTileZone(zone.id);
                setToolMode('editTileZoneBoundary');
              }}
              onTap={() => selectTileZone(zone.id)}
            />

            {/* Tile grid — clipped to the zone's own boundary, so lines vanish outside it.
                Purely visual (listening=false throughout): interaction lives in the
                unclipped group below, so the drag handle and hit area still work even
                when the grid's origin sits right at (or past) the zone's own edge. */}
            <Group
              clipFunc={(ctx) => {
                if (displayPoints.length === 0) return;
                ctx.moveTo(displayPoints[0].x, displayPoints[0].y);
                for (let i = 1; i < displayPoints.length; i++) {
                  ctx.lineTo(displayPoints[i].x, displayPoints[i].y);
                }
                ctx.closePath();
              }}
            >
              <Group x={zone.gridOffsetXMm} y={zone.gridOffsetYMm} rotation={zone.gridRotationDeg}>
                {verticalPaths.map((data, index) => (
                  <Path
                    key={`v-${index}`}
                    data={data}
                    stroke={canvas.tileGridLine}
                    strokeWidth={zone.groutMm}
                    strokeScaleEnabled={false}
                    listening={false}
                  />
                ))}
                {horizontalYs.map((y) => (
                  <Line
                    key={`h-${y}`}
                    points={[-halfExtentMm, y, halfExtentMm, y]}
                    stroke={canvas.tileGridLine}
                    strokeWidth={zone.groutMm}
                    strokeScaleEnabled={false}
                    listening={false}
                  />
                ))}
              </Group>
            </Group>

            {/* Grid drag/rotate controls — deliberately outside the clip above, so they stay
                interactive regardless of where the grid's origin sits relative to the zone. */}
            {gridDraggable && (
              <Group
                x={zone.gridOffsetXMm}
                y={zone.gridOffsetYMm}
                rotation={zone.gridRotationDeg}
                draggable
                onClick={(event) => {
                  selectTileZone(zone.id);
                  event.cancelBubble = true;
                }}
                onDragEnd={(event) => {
                  event.cancelBubble = true;
                  setTileGridOffset(zone.id, { x: event.target.x(), y: event.target.y() });
                }}
              >
                <Rect
                  x={-halfExtentMm}
                  y={-halfExtentMm}
                  width={halfExtentMm * 2}
                  height={halfExtentMm * 2}
                  fill="transparent"
                  onMouseEnter={(event) => setCursor(event, 'move')}
                  onMouseLeave={(event) => setCursor(event, 'default')}
                />
                <Circle
                  x={0}
                  y={-rotateHandleOffsetMm}
                  radius={rotateHandleRadiusMm}
                  fill={canvas.manifoldHandleFill}
                  stroke={canvas.manifoldHandleStroke}
                  strokeWidth={1}
                  strokeScaleEnabled={false}
                  draggable
                  onMouseEnter={(event) => setCursor(event, 'grab')}
                  onMouseLeave={(event) => setCursor(event, 'default')}
                  onDragMove={(event) => {
                    const pointer = event.target.position();
                    const angle = (Math.atan2(pointer.y, pointer.x) * 180) / Math.PI + 90;
                    setTileGridRotation(zone.id, normalizeAngle(angle));
                    event.target.position({ x: 0, y: -rotateHandleOffsetMm });
                  }}
                  onDragEnd={(event) => {
                    event.cancelBubble = true;
                    event.target.position({ x: 0, y: -rotateHandleOffsetMm });
                  }}
                />
              </Group>
            )}

            {isSelected && (
              <>
                <Line
                  ref={selectedLineRefWhite}
                  points={points}
                  closed
                  stroke={canvas.selectionDashAlt}
                  strokeWidth={2.5}
                  strokeScaleEnabled={false}
                  dash={SELECTED_DASH}
                  listening={false}
                />
                <Line
                  ref={selectedLineRefBlack}
                  points={points}
                  closed
                  stroke={canvas.selectionDash}
                  strokeWidth={2.5}
                  strokeScaleEnabled={false}
                  dash={SELECTED_DASH}
                  listening={false}
                />
              </>
            )}

            {isSelected &&
              toolMode === 'editTileZoneBoundary' &&
              displayPoints.map((point, edgeIndex) => {
                const next = displayPoints[(edgeIndex + 1) % displayPoints.length];
                return (
                  <Line
                    key={`edge-${edgeIndex}`}
                    points={[point.x, point.y, next.x, next.y]}
                    stroke="transparent"
                    strokeWidth={edgeHitWidthMm}
                    hitStrokeWidth={edgeHitWidthMm}
                    onMouseEnter={(event) => setCursor(event, 'copy')}
                    onMouseLeave={(event) => setCursor(event, 'default')}
                    onClick={(event) => {
                      event.cancelBubble = true;
                    }}
                    onDblClick={(event) => {
                      event.cancelBubble = true;
                      const pos = event.target.getStage()?.getRelativePointerPosition();
                      if (!pos) return;
                      insertTileZoneVertex(zone.id, edgeIndex, pos);
                    }}
                  />
                );
              })}

            {isSelected &&
              toolMode === 'editTileZoneBoundary' &&
              displayPoints.map((point, vertexIndex) => (
                <Circle
                  key={vertexIndex}
                  x={point.x}
                  y={point.y}
                  radius={vertexHandleRadiusMm}
                  fill={canvas.vertexFill}
                  stroke={zone.color}
                  strokeWidth={2}
                  strokeScaleEnabled={false}
                  draggable
                  onClick={(event) => {
                    event.cancelBubble = true;
                  }}
                  onDragMove={(event) => {
                    const pos = { x: event.target.x(), y: event.target.y() };
                    const nextPoints = isAxisAlignedRect(zone.polygon.points)
                      ? resizeRectFromCorner(zone.polygon.points, vertexIndex, pos)
                      : zone.polygon.points.map((p, i) => (i === vertexIndex ? pos : p));
                    setDragPreview({ zoneId: zone.id, points: nextPoints });
                  }}
                  onDragEnd={(event) => {
                    event.cancelBubble = true;
                    updateTileZoneVertex(zone.id, vertexIndex, {
                      x: event.target.x(),
                      y: event.target.y(),
                    });
                    setDragPreview(null);
                  }}
                />
              ))}
          </Group>
        );
      })}
    </Layer>
  );
}

export default memo(TileLayer);
