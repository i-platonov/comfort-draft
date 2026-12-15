import { House } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../state/store';
import { generateSampleProject, isProjectEmpty } from '../../state/sampleProject';

const PANEL_WIDTH = 320;
const TOP_TOOLBAR_HEIGHT = 44;

/**
 * Shown over an empty plan only: offers to fill it with a sample house — walls, doors and
 * windows, heating, ventilation, electrics and furniture — to explore the app with.
 */
export default function SampleProjectPrompt() {
  const { t } = useTranslation();
  const empty = useStore(isProjectEmpty);
  const fitViewToContent = useStore((state) => state.fitViewToContent);
  if (!empty) return null;

  return (
    <div className="sample-project-prompt">
      <House className="sample-project-icon" aria-hidden />
      <p className="sample-project-title">{t('sampleProject.title')}</p>
      <p className="sample-project-text">{t('sampleProject.text')}</p>
      <button
        className="btn btn-primary"
        onClick={() => {
          generateSampleProject(useStore);
          fitViewToContent(Math.max(window.innerWidth - PANEL_WIDTH, 320), window.innerHeight - TOP_TOOLBAR_HEIGHT);
        }}
      >
        <House /> {t('sampleProject.generate')}
      </button>
    </div>
  );
}
