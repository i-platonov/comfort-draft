import { memo, useEffect, useMemo, useRef, useState } from 'react';
import Konva from 'konva';
import { Circle, Group, Layer, Line, Rect } from 'react-konva';
import { CeilingZone, Point, ToolMode } from '../../types';
import { useStore } from '../../state/store';
import { isAxisAlignedRect, resizeRectFromCorner } from '../../geometry/rect';
import { computeCeilingLayout } from '../../geometry/drywallCeiling';
import { canvas } from '../../theme';

function setCursor(event: Konva.KonvaEventObject<Event>, cursor: string) {
  const stage = event.target.getStage();
  if (stage) stage.container().style.cursor = cursor;
}

interface Props {
  zones: CeilingZone[];
  selectedZoneId: string | null;
  toolMode: ToolMode;
  /** Screen pixels per millimetre — handles are sized in screen terms, not drawing ones. */
  pxPerMm: number;
  showBoards: boolean;
  showGrid: boolean;
}

const SELECTED_DASH = [6, 6];
const DASH_PERIOD = SELECTED_DASH.reduce((sum, value) => sum + value, 0);
const VERTEX_HANDLE_RADIUS_PX = 6;
const EDGE_HIT_WIDTH_PX = 14;
const HANGER_SIZE_PX = 7;

/**
 * The derived drawing of one ceiling zone — boards, then the profile grid on top. Purely
 * visual (nothing listens), and memoized on the zone itself, so a drag elsewhere on the
 * plan doesn't re-run the layout.
 */
const CeilingZoneGraphics = memo(function CeilingZoneGraphics({
  zone,
  pxPerMm,
  showBoards,
  showGrid,
}: {
  zone: CeilingZone;
  pxPerMm: number;
  showBoards: boolean;
  showGrid: boolean;
}) {
  const layout = useMemo(() => computeCeilingLayout(zone), [zone]);
  const hangerSizeMm = HANGER_SIZE_PX / pxPerMm;

  return (
    <Group listening={false}>
      {showBoards &&
        layout.boards.map((piece, index) => (
          <Line
            key={`board-${index}`}
            points={piece.points.flatMap((p) => [p.x, p.y])}
            closed
            fill={
              zone.boardType === 'GKBI'
                ? piece.full
                  ? canvas.ceilingBoardFullWet
                  : canvas.ceilingBoardCutWet
                : piece.full
                  ? canvas.ceilingBoardFull
                  : canvas.ceilingBoardCut
            }
            stroke={canvas.ceilingBoardJoint}
            strokeWidth={1}
            strokeScaleEnabled={false}
          />
        ))}
      {showGrid && (
        <>
          {layout.battens.map((s, index) => (
            <Line
              key={`batten-${index}`}
              points={[s.a.x, s.a.y, s.b.x, s.b.y]}
              stroke={canvas.ceilingBatten}
              strokeWidth={2}
              strokeScaleEnabled={false}
            />
          ))}
          {layout.mains.map((s, index) => (
            <Line
              key={`main-${index}`}
              points={[s.a.x, s.a.y, s.b.x, s.b.y]}
              stroke={canvas.ceilingMain}
              strokeWidth={2.5}
              dash={[10, 5]}
              strokeScaleEnabled={false}
            />
          ))}
          {layout.perimeter.map((s, index) => (
            <Line
              key={`perimeter-${index}`}
              points={[s.a.x, s.a.y, s.b.x, s.b.y]}
              stroke={canvas.ceilingPerimeter}
              strokeWidth={4}
              strokeScaleEnabled={false}
            />
          ))}
          {layout.hangers.map((p, index) => (
            <Rect
              key={`hanger-${index}`}
              x={p.x - hangerSizeMm / 2}
              y={p.y - hangerSizeMm / 2}
              width={hangerSizeMm}
              height={hangerSizeMm}
              fill={canvas.ceilingHanger}
            />
          ))}
        </>
      )}
    </Group>
  );
});

function CeilingLayer({ zones, selectedZoneId, toolMode, pxPerMm, showBoards, showGrid }: Props) {
  const updateCeilingZoneVertex = useStore((state) => state.updateCeilingZoneVertex);
  const insertCeilingZoneVertex = useStore((state) => state.insertCeilingZoneVertex);
  const selectCeilingZone = useStore((state) => state.selectCeilingZone);
  const setToolMode = useStore((state) => state.setToolMode);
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

  return (
    <Layer>
      {zones.map((zone) => {
        const isSelected = zone.id === selectedZoneId;
        const previewing = dragPreview && dragPreview.zoneId === zone.id;
        const displayPoints = previewing ? dragPreview.points : zone.polygon.points;
        const displayZone = previewing ? { ...zone, polygon: { points: displayPoints } } : zone;
        const points = displayPoints.flatMap((point) => [point.x, point.y]);

        return (
          <Group key={zone.id}>
            <Line
              points={points}
              closed
              // Transparent (not undefined) when unselected, so the zone stays clickable —
              // an undefined fill/stroke would drop it out of Konva's hit detection.
              fill={isSelected ? `${zone.color}22` : 'transparent'}
              stroke={zone.color}
              strokeWidth={1.5}
              strokeScaleEnabled={false}
              onClick={(event) => {
                selectCeilingZone(zone.id);
                if (toolMode === 'select' || toolMode === 'editCeilingZoneBoundary') {
                  event.cancelBubble = true;
                }
              }}
              onDblClick={(event) => {
                if (toolMode !== 'select' && toolMode !== 'editCeilingZoneBoundary') return;
                event.cancelBubble = true;
                selectCeilingZone(zone.id);
                setToolMode('editCeilingZoneBoundary');
              }}
              onTap={() => selectCeilingZone(zone.id)}
            />

            <CeilingZoneGraphics zone={displayZone} pxPerMm={pxPerMm} showBoards={showBoards} showGrid={showGrid} />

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
              toolMode === 'editCeilingZoneBoundary' &&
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
                      insertCeilingZoneVertex(zone.id, edgeIndex, pos);
                    }}
                  />
                );
              })}

            {isSelected &&
              toolMode === 'editCeilingZoneBoundary' &&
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
                    updateCeilingZoneVertex(zone.id, vertexIndex, {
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

export default memo(CeilingLayer);
