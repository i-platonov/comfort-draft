import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Building2, Check, ChevronDown, Plus } from 'lucide-react';
import { useStore } from '../../state/store';
import { floorName } from '../../state/floors';

type Item = { kind: 'floor'; id: string; label: string } | { kind: 'add'; where: 'above' | 'below'; label: string };

/**
 * Picks the floor being worked on: a button showing it, opening the building's floors top
 * to bottom, the way they stand, with adding a floor above or below at the end. Same ARIA
 * "select-only combobox" behaviour as the workspace dropdown.
 */
export default function FloorSelect() {
    const { t } = useTranslation();
    const floors = useStore((state) => state.floors);
    const activeFloorId = useStore((state) => state.activeFloorId);
    const switchFloor = useStore((state) => state.switchFloor);
    const addFloor = useStore((state) => state.addFloor);
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const listId = useId();

    const hasBasement = floors.some((floor) => floor.level < 0);
    const items: Item[] = [
        ...[...floors].reverse().map((floor): Item => ({ kind: 'floor', id: floor.id, label: floorName(floor, t) })),
        { kind: 'add', where: 'above', label: t('floors.addAbove') },
        { kind: 'add', where: 'below', label: hasBasement ? t('floors.addBelow') : t('floors.addBasement') },
    ];
    const currentIndex = Math.max(0, items.findIndex((item) => item.kind === 'floor' && item.id === activeFloorId));
    const [activeIndex, setActiveIndex] = useState(currentIndex);
    const active = floors.find((floor) => floor.id === activeFloorId) ?? floors[0];

    useEffect(() => {
        if (!open) return;
        const handlePointerDown = (event: PointerEvent) => {
            if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
        };
        document.addEventListener('pointerdown', handlePointerDown);
        return () => document.removeEventListener('pointerdown', handlePointerDown);
    }, [open]);

    const openList = () => {
        setActiveIndex(currentIndex);
        setOpen(true);
    };

    const choose = (index: number) => {
        const item = items[index];
        if (item?.kind === 'floor' && item.id !== activeFloorId) switchFloor(item.id);
        if (item?.kind === 'add') addFloor(item.where);
        setOpen(false);
        buttonRef.current?.focus();
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
        const last = items.length - 1;
        const handled = () => {
            event.preventDefault();
            event.stopPropagation();
        };
        if (!open) {
            if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
                handled();
                openList();
            }
            return;
        }
        switch (event.key) {
            case 'ArrowDown':
                handled();
                setActiveIndex((index) => Math.min(last, index + 1));
                break;
            case 'ArrowUp':
                handled();
                setActiveIndex((index) => Math.max(0, index - 1));
                break;
            case 'Home':
                handled();
                setActiveIndex(0);
                break;
            case 'End':
                handled();
                setActiveIndex(last);
                break;
            case 'Enter':
            case ' ':
                handled();
                choose(activeIndex);
                break;
            case 'Escape':
                handled();
                setOpen(false);
                break;
            case 'Tab':
                setOpen(false);
                break;
        }
    };

    const optionId = (index: number) => `${listId}-${index}`;

    return (
        <div className="floor-switcher">
            <div ref={rootRef} className="design-mode-dropdown">
                <button
                    ref={buttonRef}
                    type="button"
                    className={`design-mode-trigger floor-trigger ${open ? 'open' : ''}`}
                    role="combobox"
                    aria-haspopup="listbox"
                    aria-expanded={open}
                    aria-controls={listId}
                    aria-label={t('floors.label')}
                    aria-activedescendant={open ? optionId(activeIndex) : undefined}
                    onClick={() => (open ? setOpen(false) : openList())}
                    onKeyDown={handleKeyDown}
                >
                    <Building2 className="design-mode-option-icon" aria-hidden />
                    <span className="design-mode-trigger-text">{floorName(active, t)}</span>
                    {floors.length > 1 && (
                        <span className="floor-count">{t('floors.count', { count: floors.length })}</span>
                    )}
                    <ChevronDown className="design-mode-chevron" aria-hidden />
                </button>
                {open && (
                    <ul id={listId} className="design-mode-menu floor-menu" role="listbox" aria-label={t('floors.label')}>
                        {items.map((item, index) => {
                            const selected = item.kind === 'floor' && item.id === activeFloorId;
                            return (
                                <li
                                    key={item.kind === 'floor' ? item.id : `add-${item.where}`}
                                    id={optionId(index)}
                                    role="option"
                                    aria-selected={selected}
                                    className={`design-mode-option floor-option ${item.kind === 'add' ? 'floor-option-add' : ''} ${index === activeIndex ? 'active' : ''} ${selected ? 'selected' : ''}`}
                                    onPointerEnter={() => setActiveIndex(index)}
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={() => choose(index)}
                                >
                                    {item.kind === 'floor' ? (
                                        <Building2 className="design-mode-option-icon" aria-hidden />
                                    ) : (
                                        <Plus className="design-mode-option-icon" aria-hidden />
                                    )}
                                    <span>{item.label}</span>
                                    {selected && <Check className="design-mode-check" aria-hidden />}
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        </div>
    );
}
