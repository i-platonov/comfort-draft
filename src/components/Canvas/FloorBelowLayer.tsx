import { memo } from 'react';
import { Layer, Line } from 'react-konva';
import type { Wall } from '../../types';

interface Props {
  /** The walls of the floor under the one being worked on, as saved. */
  walls: readonly Wall[];
}

const FILL = 'rgba(100, 116, 139, 0.14)';
const STROKE = 'rgba(100, 116, 139, 0.45)';

/**
 * The floor below, faint and dashed under everything: something to draw the walls of this
 * floor over, the way a tracing sheet shows the plan beneath it. Not interactive.
 */
function FloorBelowLayer({ walls }: Props) {
  return (
    <Layer listening={false}>
      {walls.map((wall) => {
        const dx = wall.b.x - wall.a.x;
        const dy = wall.b.y - wall.a.y;
        const length = Math.hypot(dx, dy);
        if (length === 0) return null;
        const half = (wall.thicknessMm ?? 150) / 2;
        const nx = (-dy / length) * half;
        const ny = (dx / length) * half;
        return (
          <Line
            key={wall.id}
            points={[wall.a.x + nx, wall.a.y + ny, wall.b.x + nx, wall.b.y + ny, wall.b.x - nx, wall.b.y - ny, wall.a.x - nx, wall.a.y - ny]}
            closed
            fill={FILL}
            stroke={STROKE}
            strokeWidth={1}
            strokeScaleEnabled={false}
            dash={[6, 4]}
          />
        );
      })}
    </Layer>
  );
}

export default memo(FloorBelowLayer);
