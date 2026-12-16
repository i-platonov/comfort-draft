import { Box, PencilRuler } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../state/store';

/**
 * Top-right switch of the Construction viewport between the plan of the floor being worked on
 * and the axonometric view of the whole building.
 */
export default function ConstructionViewportControls() {
  const { t } = useTranslation();
  const designMode = useStore((state) => state.designMode);
  const showAxonometric = useStore((state) => state.showAxonometric);
  const setShowAxonometric = useStore((state) => state.setShowAxonometric);

  if (designMode !== 'construction') return null;

  return (
    <div className="construction-viewport-controls" role="group" aria-label={t('viewport.axo.switch')}>
      <button className={`btn ${showAxonometric ? '' : 'active'}`} onClick={() => setShowAxonometric(false)} aria-pressed={!showAxonometric}>
        <PencilRuler />
        {t('viewport.axo.plan')}
      </button>
      <button className={`btn ${showAxonometric ? 'active' : ''}`} onClick={() => setShowAxonometric(true)} aria-pressed={showAxonometric} title={t('viewport.axo.title')}>
        <Box />
        {t('viewport.axo.building')}
      </button>
    </div>
  );
}
