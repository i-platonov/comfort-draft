import { Maximize2, RulerDimensionLine } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../state/store';

/**
 * Bottom-right canvas overlay for tools that act on the view rather than on the design:
 * measuring and fitting the drawing. Shared by every design mode.
 */
export default function ViewportTools() {
  const { t } = useTranslation();
  const toolMode = useStore((state) => state.toolMode);
  const setToolMode = useStore((state) => state.setToolMode);
  const fitViewToContent = useStore((state) => state.fitViewToContent);
  const measuring = toolMode === 'measure';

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
