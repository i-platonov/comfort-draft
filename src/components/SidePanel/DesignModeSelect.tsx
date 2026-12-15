import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { BrickWall, Check, ChevronDown, Droplet, Flame, Grid3x3, Layers, Sofa, Wind, Zap } from 'lucide-react';
import { useStore } from '../../state/store';
import type { DesignMode } from '../../types';

/** The workspaces, in the order the dropdown lists them, each with its icon. */
const DESIGN_MODE_OPTIONS: { mode: DesignMode; Icon: typeof Flame }[] = [
    { mode: 'heating', Icon: Flame },
    { mode: 'ventilation', Icon: Wind },
    { mode: 'plumbing', Icon: Droplet },
    { mode: 'electrical', Icon: Zap },
    { mode: 'tiles', Icon: Grid3x3 },
    { mode: 'ceiling', Icon: Layers },
    { mode: 'construction', Icon: BrickWall },
    { mode: 'furniture', Icon: Sofa },
];

/**
 * Picks the active workspace: a button showing the current one, opening a list with an
 * icon before every option. Follows the ARIA "select-only combobox" pattern, so it works
 * from the keyboard (arrows, Home/End, Enter/Space, Esc) as well as with the mouse.
 */
export default function DesignModeSelect() {
    const { t } = useTranslation();
    const designMode = useStore((state) => state.designMode);
    const setDesignMode = useStore((state) => state.setDesignMode);
    const [open, setOpen] = useState(false);
    const currentIndex = Math.max(0, DESIGN_MODE_OPTIONS.findIndex((option) => option.mode === designMode));
    const [activeIndex, setActiveIndex] = useState(currentIndex);
    const rootRef = useRef<HTMLDivElement>(null);
    const buttonRef = useRef<HTMLButtonElement>(null);
    const listId = useId();

    // Close on a click anywhere outside.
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
        const option = DESIGN_MODE_OPTIONS[index];
        if (option && option.mode !== designMode) setDesignMode(option.mode);
        setOpen(false);
        buttonRef.current?.focus();
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
        const last = DESIGN_MODE_OPTIONS.length - 1;
        // Keep these keys from reaching the canvas's own shortcuts (Esc cancels a tool, Enter closes a zone).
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

    const { Icon: CurrentIcon } = DESIGN_MODE_OPTIONS[currentIndex];

    return (
        <div className="design-mode-switcher">
            <div ref={rootRef} className="design-mode-dropdown">
                <button
                    ref={buttonRef}
                    type="button"
                    className={`design-mode-trigger ${open ? 'open' : ''}`}
                    role="combobox"
                    aria-haspopup="listbox"
                    aria-expanded={open}
                    aria-controls={listId}
                    // No visible label: the name is still read out by screen readers.
                    aria-label={t('designMode.label')}
                    aria-activedescendant={open ? `${listId}-${DESIGN_MODE_OPTIONS[activeIndex].mode}` : undefined}
                    onClick={() => (open ? setOpen(false) : openList())}
                    onKeyDown={handleKeyDown}
                >
                    <CurrentIcon className="design-mode-option-icon" aria-hidden />
                    <span className="design-mode-trigger-text">{t(`designMode.${designMode}`)}</span>
                    <ChevronDown className="design-mode-chevron" aria-hidden />
                </button>
                {open && (
                    <ul id={listId} className="design-mode-menu" role="listbox" aria-label={t('designMode.label')}>
                        {DESIGN_MODE_OPTIONS.map(({ mode, Icon }, index) => {
                            const selected = mode === designMode;
                            return (
                                <li
                                    key={mode}
                                    id={`${listId}-${mode}`}
                                    role="option"
                                    aria-selected={selected}
                                    className={`design-mode-option ${index === activeIndex ? 'active' : ''} ${selected ? 'selected' : ''}`}
                                    onPointerEnter={() => setActiveIndex(index)}
                                    // Keep focus on the trigger, so the keyboard keeps working after a hover.
                                    onMouseDown={(event) => event.preventDefault()}
                                    onClick={() => choose(index)}
                                >
                                    <Icon className="design-mode-option-icon" aria-hidden />
                                    <span>{t(`designMode.${mode}`)}</span>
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
