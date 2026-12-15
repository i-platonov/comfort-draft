import { forwardRef, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, FlipHorizontal2, RotateCw, Trash2 } from 'lucide-react';
import { useStore } from '../../state/store';
import { FURNITURE_KINDS } from '../../types';
import type { FurnitureItem } from '../../types';
import { DEFAULT_FURNITURE_SIZE_MM, MAX_FURNITURE_SIZE_MM, MIN_FURNITURE_SIZE_MM } from '../../geometry/furniture';

interface CardProps {
    item: FurnitureItem;
    isSelected: boolean;
}

const FurnitureCard = forwardRef<HTMLDivElement, CardProps>(({ item, isSelected }, ref) => {
    const { t } = useTranslation();
    const selectFurniture = useStore((state) => state.selectFurniture);
    const updateFurniture = useStore((state) => state.updateFurniture);
    const deleteFurniture = useStore((state) => state.deleteFurniture);
    const duplicateFurniture = useStore((state) => state.duplicateFurniture);
    const kindLabel = t(`furniture.kinds.${item.kind}`);

    const numberInput = (value: number, onCommit: (next: number) => void, props: { min?: number; max?: number; step: number }) => (
        <input
            type="number"
            {...props}
            value={Math.round(value)}
            onChange={(event) => {
                const next = Number(event.target.value);
                if (event.target.value !== '' && Number.isFinite(next)) onCommit(next);
            }}
            onClick={(event) => event.stopPropagation()}
            style={{ width: '70px' }}
        />
    );

    return (
        <div ref={ref} className={`zone-card ${isSelected ? 'selected' : ''}`} onClick={() => selectFurniture(item.id)}>
            <div className="zone-card-header">
                <input
                    className="zone-name-input"
                    value={item.name}
                    placeholder={kindLabel}
                    aria-label={t('furniture.name')}
                    onChange={(event) => updateFurniture(item.id, { name: event.target.value })}
                    onClick={(event) => event.stopPropagation()}
                />
                <div className="zone-actions">
                    <button
                        className="btn-icon"
                        title={t('furniture.rotate')}
                        onClick={(event) => {
                            event.stopPropagation();
                            updateFurniture(item.id, { rotationDeg: Math.round(item.rotationDeg / 90) * 90 + 90 });
                        }}
                    >
                        <RotateCw />
                    </button>
                    <button
                        className={`btn-icon ${item.mirrored ? 'active' : ''}`}
                        title={t('furniture.mirror')}
                        aria-pressed={item.mirrored === true}
                        onClick={(event) => {
                            event.stopPropagation();
                            updateFurniture(item.id, { mirrored: !item.mirrored });
                        }}
                    >
                        <FlipHorizontal2 />
                    </button>
                    <button
                        className="btn-icon"
                        title={t('furniture.duplicate')}
                        onClick={(event) => {
                            event.stopPropagation();
                            duplicateFurniture(item.id);
                        }}
                    >
                        <Copy />
                    </button>
                    <button
                        className="btn-icon btn-danger"
                        title={t('furniture.delete')}
                        onClick={(event) => {
                            event.stopPropagation();
                            deleteFurniture(item.id);
                        }}
                    >
                        <Trash2 />
                    </button>
                </div>
            </div>
            {item.name.trim() !== '' && <p className="info" style={{ marginBottom: '4px' }}>{kindLabel}</p>}
            <div className="setting-row">
                <label>{t('furniture.width')}</label>
                {numberInput(item.widthMm, (next) => updateFurniture(item.id, { widthMm: next }), { min: MIN_FURNITURE_SIZE_MM, max: MAX_FURNITURE_SIZE_MM, step: 50 })}
                <span>mm</span>
            </div>
            <div className="setting-row">
                <label>{t('furniture.depth')}</label>
                {numberInput(item.depthMm, (next) => updateFurniture(item.id, { depthMm: next }), { min: MIN_FURNITURE_SIZE_MM, max: MAX_FURNITURE_SIZE_MM, step: 50 })}
                <span>mm</span>
            </div>
            <div className="setting-row">
                <label>{t('furniture.rotation')}</label>
                {numberInput(item.rotationDeg, (next) => updateFurniture(item.id, { rotationDeg: next }), { step: 15 })}
                <span>°</span>
            </div>
        </div>
    );
});
FurnitureCard.displayName = 'FurnitureCard';

export default function FurnitureTab() {
    const { t } = useTranslation();
    const furniture = useStore((state) => state.furniture);
    const selectedFurnitureId = useStore((state) => state.selectedFurnitureId);
    const furnitureFocusNonce = useStore((state) => state.furnitureFocusNonce);
    const toolMode = useStore((state) => state.toolMode);
    const furnitureKindToPlace = useStore((state) => state.furnitureKindToPlace);
    const startPlacingFurniture = useStore((state) => state.startPlacingFurniture);
    const showFurniture = useStore((state) => state.showFurniture);
    const setShowFurniture = useStore((state) => state.setShowFurniture);

    const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});
    useEffect(() => {
        if (!selectedFurnitureId) return;
        cardRefs.current[selectedFurnitureId]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, [furnitureFocusNonce, selectedFurnitureId]);

    return (
        <div className="side-panel-tab-content">
            <section className="panel-section">
                <h2>{t('furniture.catalogTitle')}</h2>
                <p className="info">{t('furniture.catalogHint')}</p>
                <div className="furniture-catalog">
                    {FURNITURE_KINDS.map((kind) => {
                        const size = DEFAULT_FURNITURE_SIZE_MM[kind];
                        const active = toolMode === 'placeFurniture' && furnitureKindToPlace === kind;
                        return (
                            <button
                                key={kind}
                                className={`btn furniture-catalog-item ${active ? 'active' : ''}`}
                                aria-pressed={active}
                                onClick={() => startPlacingFurniture(kind)}
                                title={`${t(`furniture.kinds.${kind}`)}: ${size.widthMm} × ${size.depthMm} mm`}
                            >
                                <span className="furniture-catalog-label">{t(`furniture.kinds.${kind}`)}</span>
                            </button>
                        );
                    })}
                </div>
                <div className="setting-row" style={{ marginTop: '10px' }}>
                    <label>{t('furniture.showInOtherWorkspaces')}</label>
                    <input type="checkbox" checked={showFurniture} onChange={(event) => setShowFurniture(event.target.checked)} style={{ width: 'auto' }} />
                </div>
            </section>
            <section className="panel-section">
                <h2>{t('furniture.placedTitle', { count: furniture.length })}</h2>
                {furniture.length === 0 && <p className="info">{t('furniture.empty')}</p>}
                <div className="zone-list">
                    {furniture.map((item) => (
                        <FurnitureCard
                            key={item.id}
                            ref={(el) => { cardRefs.current[item.id] = el; }}
                            item={item}
                            isSelected={item.id === selectedFurnitureId}
                        />
                    ))}
                </div>
            </section>
        </div>
    );
}
