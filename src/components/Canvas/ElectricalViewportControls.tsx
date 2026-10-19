import { Cable, Eye, EyeOff } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../state/store';

export default function ElectricalViewportControls() {
  const { t } = useTranslation();
  const designMode = useStore((state) => state.designMode);
  const showElectricalWires = useStore((state) => state.showElectricalWires);
  const toggleElectricalWires = useStore((state) => state.toggleElectricalWires);
  const autoWireElectricalCircuits = useStore((state) => state.autoWireElectricalCircuits);

  if (designMode !== 'electrical') return null;

  return (
    <div className="electrical-viewport-controls">
      <button
        className={`btn ${showElectricalWires ? 'active' : ''}`}
        onClick={toggleElectricalWires}
        title={t(showElectricalWires ? 'electricalViewportControls.hideWires' : 'electricalViewportControls.showWires')}
      >
        {showElectricalWires ? <Eye /> : <EyeOff />}
        {t(showElectricalWires ? 'electricalViewportControls.hideWires' : 'electricalViewportControls.showWires')}
      </button>
      <button
        className="btn"
        onClick={autoWireElectricalCircuits}
        title={t('electricalViewportControls.autoWireTitle')}
      >
        <Cable />
        {t('electricalViewportControls.autoWire')}
      </button>
    </div>
  );
}
