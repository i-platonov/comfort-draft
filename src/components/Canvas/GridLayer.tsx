import { memo } from 'react';
import { Layer, Shape } from 'react-konva';
import { gridSpacingForZoom } from '../../geometry/grid';
import { palette } from '../../theme';

interface Props {
  /** Screen pixels per millimetre and the stage offset, to draw only the part of the grid in view. */
  pxPerMm: number;
  stageX: number;
  stageY: number;
  /** The canvas size on screen, px. */
  width: number;
  height: number;
}

const MINOR_COLOR = 'rgba(100, 116, 139, 0.14)';
const MAJOR_COLOR = 'rgba(100, 116, 139, 0.32)';
const ORIGIN_COLOR = palette.slate400;

/**
 * A square grid in millimetres, aligned to the drawing's origin, under everything drawn on
 * the plan. Its spacing follows the zoom (see `gridSpacingForZoom`); lines stay 1 px wide.
 * Drawn as one shape over only the visible area, so it costs the same however large the plan.
 */
function GridLayer({ pxPerMm, stageX, stageY, width, height }: Props) {
  const { minorMm, majorMm } = gridSpacingForZoom(pxPerMm);
  const minX = -stageX / pxPerMm;
  const minY = -stageY / pxPerMm;
  const maxX = (width - stageX) / pxPerMm;
  const maxY = (height - stageY) / pxPerMm;
  const lineWidth = 1 / pxPerMm;

  return (
    <Layer listening={false}>
      <Shape
        sceneFunc={(context) => {
          const pass = (spacing: number, color: string, skip?: number) => {
            context.beginPath();
            for (let x = Math.ceil(minX / spacing) * spacing; x <= maxX; x += spacing) {
              if (skip && Math.round(x) % skip === 0) continue;
              context.moveTo(x, minY);
              context.lineTo(x, maxY);
            }
            for (let y = Math.ceil(minY / spacing) * spacing; y <= maxY; y += spacing) {
              if (skip && Math.round(y) % skip === 0) continue;
              context.moveTo(minX, y);
              context.lineTo(maxX, y);
            }
            context.setAttr('strokeStyle', color);
            context.setAttr('lineWidth', lineWidth);
            context.stroke();
          };
          // Minor lines, leaving out where a major one goes so the two don't double up.
          pass(minorMm, MINOR_COLOR, majorMm);
          pass(majorMm, MAJOR_COLOR);
          // The drawing's origin, a touch stronger, when it is in view.
          context.beginPath();
          if (minX <= 0 && maxX >= 0) {
            context.moveTo(0, minY);
            context.lineTo(0, maxY);
          }
          if (minY <= 0 && maxY >= 0) {
            context.moveTo(minX, 0);
            context.lineTo(maxX, 0);
          }
          context.setAttr('strokeStyle', ORIGIN_COLOR);
          context.setAttr('lineWidth', lineWidth);
          context.stroke();
        }}
      />
    </Layer>
  );
}

export default memo(GridLayer);
