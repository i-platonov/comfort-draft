import { forwardRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Trash2 } from 'lucide-react';
import { useStore } from '../../state/store';
import type { TileZone } from '../../types';

interface Props {
    zone: TileZone;
    isSelected: boolean;
}

const TileZoneCard = forwardRef<HTMLDivElement, Props>(({ zone, isSelected }, ref) => {
    const { t } = useTranslation();
    const {
        selectTileZone,
        deleteTileZone,
        updateTileZoneName,
        updateTileGrid,
        updateTileLayout,
        updateTileZoneElevation,
        setToolMode,
    } = useStore();

    const [editingName, setEditingName] = useState(false);
    const [nameValue, setNameValue] = useState(zone.name);

    const commitName = () => {
        const next = nameValue.trim() || zone.name;
        setNameValue(next);
        updateTileZoneName(zone.id, next);
        setEditingName(false);
    };

    return (
        <div
            ref={ref}
            className={`zone-card ${isSelected ? 'selected' : ''}`}
            onClick={() => selectTileZone(zone.id)}
            style={{ borderLeftColor: zone.color }}
        >
            <div className="zone-card-header">
                {editingName ? (
                    <input
                        autoFocus
                        className="zone-name-input"
                        value={nameValue}
                        onChange={(e) => setNameValue(e.target.value)}
                        onBlur={commitName}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') commitName();
                            if (e.key === 'Escape') { setNameValue(zone.name); setEditingName(false); }
                        }}
                        onClick={(e) => e.stopPropagation()}
                    />
                ) : (
                    <span className="zone-name" onDoubleClick={() => setEditingName(true)}>
                        {zone.name}
                    </span>
                )}
                <div className="zone-actions">
                    <button
                        className="btn-icon"
                        title={t('tileZoneCard.editBoundary')}
                        onClick={(e) => {
                            e.stopPropagation();
                            selectTileZone(zone.id);
                            setToolMode('editTileZoneBoundary');
                        }}
                    >
                        <Pencil />
                    </button>
                    <button
                        className="btn-icon btn-danger"
                        title={t('tileZoneCard.deleteZone')}
                        onClick={(e) => { e.stopPropagation(); deleteTileZone(zone.id); }}
                    >
                        <Trash2 />
                    </button>
                </div>
            </div>

            <div className="setting-row">
                <label>{t('tileZoneCard.layout')}</label>
                <select
                    className="zone-select"
                    value={zone.layout}
                    onChange={(e) => updateTileLayout(zone.id, e.target.value as 'grid' | 'brick')}
                    onClick={(e) => e.stopPropagation()}
                >
                    <option value="grid">{t('tileZoneCard.layoutGrid')}</option>
                    <option value="brick">{t('tileZoneCard.layoutBrick')}</option>
                </select>
            </div>
            {zone.layout === 'brick' && (
                <div className="setting-row">
                    <label>{t('tileZoneCard.brickOffset')}</label>
                    <input
                        type="number"
                        min={0}
                        max={100}
                        step={1}
                        value={zone.brickOffsetPercent}
                        onChange={(e) => updateTileGrid(zone.id, { brickOffsetPercent: Number(e.target.value) })}
                        onClick={(e) => e.stopPropagation()}
                        style={{ width: '70px' }}
                    />
                    <span>%</span>
                </div>
            )}
            <div className="setting-row">
                <label>{t('tileZoneCard.tileWidth')}</label>
                <input
                    type="number"
                    min={1}
                    step={10}
                    value={zone.tileWidthMm}
                    onChange={(e) => updateTileGrid(zone.id, { tileWidthMm: Number(e.target.value) })}
                    onClick={(e) => e.stopPropagation()}
                    style={{ width: '70px' }}
                />
                <span>mm</span>
            </div>
            <div className="setting-row">
                <label>{t('tileZoneCard.tileLength')}</label>
                <input
                    type="number"
                    min={1}
                    step={10}
                    value={zone.tileLengthMm}
                    onChange={(e) => updateTileGrid(zone.id, { tileLengthMm: Number(e.target.value) })}
                    onClick={(e) => e.stopPropagation()}
                    style={{ width: '70px' }}
                />
                <span>mm</span>
            </div>
            <div className="setting-row">
                <label>{t('tileZoneCard.grout')}</label>
                <input
                    type="number"
                    min={0}
                    step={0.5}
                    value={zone.groutMm}
                    onChange={(e) => updateTileGrid(zone.id, { groutMm: Number(e.target.value) })}
                    onClick={(e) => e.stopPropagation()}
                    style={{ width: '70px' }}
                />
                <span>mm</span>
            </div>
            <div className="setting-row">
                <label>{t('tileZoneCard.floorElevation')}</label>
                <input
                    type="number"
                    step={10}
                    value={zone.floorElevationMm}
                    onChange={(e) => updateTileZoneElevation(zone.id, { floorElevationMm: Number(e.target.value) })}
                    onClick={(e) => e.stopPropagation()}
                    style={{ width: '70px' }}
                />
                <span>mm</span>
            </div>
            <div className="setting-row">
                <label>{t('tileZoneCard.ceilingHeight')}</label>
                <input
                    type="number"
                    min={1}
                    step={10}
                    value={zone.ceilingHeightMm}
                    onChange={(e) => updateTileZoneElevation(zone.id, { ceilingHeightMm: Number(e.target.value) })}
                    onClick={(e) => e.stopPropagation()}
                    style={{ width: '70px' }}
                />
                <span>mm</span>
            </div>
            <p className="info" style={{ marginTop: '8px' }}>
                {t('tileZoneCard.gridHint')}
            </p>
        </div>
    );
});

TileZoneCard.displayName = 'TileZoneCard';

export default TileZoneCard;
