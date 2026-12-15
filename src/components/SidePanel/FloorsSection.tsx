import { useTranslation } from 'react-i18next';
import { Building2, Flame, Plus, Trash2 } from 'lucide-react';
import { useStore } from '../../state/store';
import { defaultFloorName, floorName, isFloorHeated } from '../../state/floors';

/** The building's floors, top to bottom: name them, switch between them, add or delete one. */
export default function FloorsSection() {
    const { t } = useTranslation();
    const floors = useStore((state) => state.floors);
    const activeFloorId = useStore((state) => state.activeFloorId);
    const switchFloor = useStore((state) => state.switchFloor);
    const addFloor = useStore((state) => state.addFloor);
    const renameFloor = useStore((state) => state.renameFloor);
    const deleteFloor = useStore((state) => state.deleteFloor);
    const setFloorHeated = useStore((state) => state.setFloorHeated);
    const hasBasement = floors.some((floor) => floor.level < 0);

    return (
        <section className="panel-section">
            <h2><Building2 /> {t('floors.title')}</h2>
            <p className="info">{t('floors.hint')}</p>
            <ul className="floor-list">
                {[...floors].reverse().map((floor) => {
                    const active = floor.id === activeFloorId;
                    return (
                        <li key={floor.id} className={`floor-row ${active ? 'active' : ''}`}>
                            <button
                                type="button"
                                className="floor-row-pick"
                                onClick={() => switchFloor(floor.id)}
                                aria-pressed={active}
                                title={t('floors.switchTo', { name: floorName(floor, t) })}
                            >
                                <Building2 aria-hidden />
                            </button>
                            <input
                                className="floor-row-name"
                                value={floor.name ?? ''}
                                placeholder={defaultFloorName(floor.level, t)}
                                aria-label={t('floors.name')}
                                onChange={(event) => renameFloor(floor.id, event.target.value)}
                            />
                            <label
                                className={`floor-row-heated ${isFloorHeated(floor) ? 'on' : ''}`}
                                title={isFloorHeated(floor) ? t('floors.heated') : t('floors.unheated')}
                            >
                                <input
                                    type="checkbox"
                                    checked={isFloorHeated(floor)}
                                    aria-label={t('floors.heatedLabel', { name: floorName(floor, t) })}
                                    onChange={(event) => setFloorHeated(floor.id, event.target.checked)}
                                />
                                <Flame aria-hidden />
                            </label>
                            <button
                                type="button"
                                className="btn-icon btn-danger"
                                disabled={floors.length <= 1}
                                title={t('floors.delete')}
                                aria-label={t('floors.delete')}
                                onClick={() => {
                                    if (window.confirm(t('floors.confirmDelete', { name: floorName(floor, t) }))) deleteFloor(floor.id);
                                }}
                            >
                                <Trash2 />
                            </button>
                        </li>
                    );
                })}
            </ul>
            <div className="floor-actions">
                <button type="button" className="btn btn-secondary" onClick={() => addFloor('above')}>
                    <Plus /> {t('floors.addAbove')}
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => addFloor('below')}>
                    <Plus /> {hasBasement ? t('floors.addBelow') : t('floors.addBasement')}
                </button>
            </div>
        </section>
    );
}
