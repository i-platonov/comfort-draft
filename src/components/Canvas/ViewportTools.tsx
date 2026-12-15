import { Grid2x2, Maximize2, RulerDimensionLine } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../state/store';
import { formatGridSpacing, gridSpacingForZoom } from '../../geometry/grid';

/**
 * Bottom-right canvas overlay for tools that act on the view rather than on the design:
 * measuring, the grid and fitting the drawing. Shared by every design mode.
 */
export default function ViewportTools() {
  const { t } = useTranslation();
  const toolMode = useStore((state) => state.toolMode);
  const setToolMode = useStore((state) => state.setToolMode);
  const fitViewToContent = useStore((state) => state.fitViewToContent);
  const measuring = toolMode === 'measure';
  const showGrid = useStore((state) => state.showGrid);
  const setShowGrid = useStore((state) => state.setShowGrid);
  const pxPerMm = useStore((state) => state.pxPerMm);
  const gridTitle = showGrid
    ? t('viewport.gridOn', { spacing: formatGridSpacing(gridSpacingForZoom(pxPerMm).minorMm) })
    : t('viewport.gridOff');

  return (
    <div className="viewport-tools" role="toolbar">
      <button
        className={`btn icon-btn ${measuring ? 'active' : ''}`}
        onClick={() => setToolMode(measuring ? 'select' : 'measure')}
        title={t('toolbar.measure')}
        aria-label={t('toolbar.measure')}
        aria-pressed={measuring}
      >
        <RulerDimensionLine />
      </button>
      <button
        className={`btn icon-btn ${showGrid ? 'active' : ''}`}
        onClick={() => setShowGrid(!showGrid)}
        title={gridTitle}
        aria-label={t('viewport.grid')}
        aria-pressed={showGrid}
      >
        <Grid2x2 />
      </button>
      <button
        className="btn icon-btn"
        onClick={() => fitViewToContent(window.innerWidth - 320, window.innerHeight - 44)}
        title={t('toolbar.fitViewTitle')}
        aria-label={t('toolbar.fitView')}
      >
        <Maximize2 />
      </button>
    </div>
  );
}
