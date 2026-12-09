import { memo } from 'react';
import { Group, Layer, Line, Rect, Text } from 'react-konva';
import type { Skylight } from '../../types';
import { useStore } from '../../state/store';
import { canvas, palette } from '../../theme';

interface Props {
  skylights: Skylight[];
  /** Ticked in the Openings tab: drawn in the highlight colour. */
  highlightedIds: string[];
  /** Whether they can be dragged: only in the construction workspace. */
  interactive: boolean;
  /** Screen pixels per millimetre, to keep line weights and the label readable at any zoom. */
  pxPerMm: number;
}

const LINE_PX = 1.5;
const LABEL_PX = 11;

/**
 * Roof windows that have a place on the plan, as dashed rectangles at their real size with
 * their name. Roof geometry isn't modelled, so this is only where they are: drag one to move it.
 */
function SkylightLayer({ skylights, highlightedIds, interactive, pxPerMm }: Props) {
  const updateSkylight = useStore((state) => state.updateSkylight);
  return (
    <Layer listening={interactive}>
      {skylights.map((skylight) => {
        if (!skylight.position) return null;
        const highlighted = highlightedIds.includes(skylight.id);
        const stroke = highlighted ? palette.amber500 : canvas.planLine;
        return (
          <Group
            key={skylight.id}
            x={skylight.position.x}
            y={skylight.position.y}
            draggable={interactive}
            onDragEnd={(event) => {
              updateSkylight(skylight.id, { position: { x: event.target.x(), y: event.target.y() } });
            }}
          >
            <Rect
              x={-skylight.widthMm / 2}
              y={-skylight.heightMm / 2}
              width={skylight.widthMm}
              height={skylight.heightMm}
              fill={highlighted ? 'rgba(245, 158, 11, 0.35)' : 'rgba(147, 197, 253, 0.35)'}
              stroke={stroke}
              strokeWidth={LINE_PX}
              strokeScaleEnabled={false}
              dash={[6, 3]}
            />
            {/* The diagonals are the usual plan mark for a window in the roof. */}
            <Line
              points={[-skylight.widthMm / 2, -skylight.heightMm / 2, skylight.widthMm / 2, skylight.heightMm / 2]}
              stroke={stroke}
              strokeWidth={1}
              strokeScaleEnabled={false}
              listening={false}
            />
            <Line
              points={[skylight.widthMm / 2, -skylight.heightMm / 2, -skylight.widthMm / 2, skylight.heightMm / 2]}
              stroke={stroke}
              strokeWidth={1}
              strokeScaleEnabled={false}
              listening={false}
            />
            <Text
              text={skylight.name}
              x={-skylight.widthMm / 2}
              y={skylight.heightMm / 2 + 40 / pxPerMm}
              width={skylight.widthMm}
              align="center"
              fontSize={LABEL_PX / pxPerMm}
              fill={canvas.planLine}
              listening={false}
            />
          </Group>
        );
      })}
    </Layer>
  );
}

export default memo(SkylightLayer);
