import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../state/store';
import TileZoneCard from './TileZoneCard';

export default function TileZonesTab() {
    const { t } = useTranslation();
    const { tileZones, selectedTileZoneId, tileZoneFocusNonce } = useStore();

    const zoneCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
    useEffect(() => {
        if (!selectedTileZoneId) return;
        zoneCardRefs.current[selectedTileZoneId]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, [tileZoneFocusNonce, selectedTileZoneId]);

    return (
        <div className="side-panel-tab-content">
            <section className="panel-section">
                {tileZones.length === 0 && (
                    <p className="info">{t('tileZonesTab.empty')}</p>
                )}
                <div className="zone-list">
                    {tileZones.map((zone) => (
                        <TileZoneCard
                            key={zone.id}
                            ref={(el) => { zoneCardRefs.current[zone.id] = el; }}
                            zone={zone}
                            isSelected={zone.id === selectedTileZoneId}
                        />
                    ))}
                </div>
            </section>
        </div>
    );
}
