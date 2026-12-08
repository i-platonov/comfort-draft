import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../state/store';
import { canvas } from '../../theme';
import CeilingZoneCard from './CeilingZoneCard';

export default function CeilingZonesTab() {
  const { t } = useTranslation();
  const {
    ceilingZones,
    selectedCeilingZoneId,
    ceilingZoneFocusNonce,
    showCeilingBoards,
    showCeilingGrid,
    toggleCeilingBoards,
    toggleCeilingGrid,
  } = useStore();

  const zoneCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  useEffect(() => {
    if (!selectedCeilingZoneId) return;
    zoneCardRefs.current[selectedCeilingZoneId]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [ceilingZoneFocusNonce, selectedCeilingZoneId]);

  return (
    <div className="side-panel-tab-content">
      <section className="panel-section">
        <div className="setting-row">
          <label>{t('ceilingTab.showBoards')}</label>
          <input type="checkbox" checked={showCeilingBoards} onChange={toggleCeilingBoards} style={{ width: 'auto' }} />
        </div>
        <div className="setting-row">
          <label>{t('ceilingTab.showGrid')}</label>
          <input type="checkbox" checked={showCeilingGrid} onChange={toggleCeilingGrid} style={{ width: 'auto' }} />
        </div>
        <div className="ceiling-legend">
          <span><i style={{ background: canvas.ceilingBatten }} /> {t('ceilingTab.legendBattens')}</span>
          <span><i className="dashed" style={{ borderColor: canvas.ceilingMain }} /> {t('ceilingTab.legendMains')}</span>
          <span><i style={{ background: canvas.ceilingPerimeter }} /> {t('ceilingTab.legendPerimeter')}</span>
          <span><i className="square" style={{ background: canvas.ceilingHanger }} /> {t('ceilingTab.legendHangers')}</span>
          <span><i className="board" style={{ background: canvas.ceilingBoardCut }} /> {t('ceilingTab.legendCutBoard')}</span>
        </div>
      </section>
      <section className="panel-section">
        {ceilingZones.length === 0 && <p className="info">{t('ceilingTab.empty')}</p>}
        <div className="zone-list">
          {ceilingZones.map((zone) => (
            <CeilingZoneCard
              key={zone.id}
              ref={(el) => {
                zoneCardRefs.current[zone.id] = el;
              }}
              zone={zone}
              isSelected={zone.id === selectedCeilingZoneId}
            />
          ))}
        </div>
        <p className="info">{t('ceilingTab.knaufNote')}</p>
      </section>
    </div>
  );
}
