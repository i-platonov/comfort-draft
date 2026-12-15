import { Building2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../state/store';
import { floorName } from '../../state/floors';

/**
 * Top-left canvas badge naming the floor being worked on, so it's clear which storey the
 * drawing belongs to without opening the side panel's floor picker.
 */
export default function FloorIndicator() {
  const { t } = useTranslation();
  const floors = useStore((state) => state.floors);
  const activeFloorId = useStore((state) => state.activeFloorId);
  const active = floors.find((floor) => floor.id === activeFloorId) ?? floors[0];
  if (!active) return null;
  const name = floorName(active, t);

  return (
    <div className="floor-indicator" role="status" title={t('viewport.currentFloor', { floor: name })}>
      <Building2 aria-hidden />
      <span>{name}</span>
    </div>
  );
}
