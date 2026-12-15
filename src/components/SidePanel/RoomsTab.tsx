import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw, Trash2 } from 'lucide-react';
import { useStore } from '../../state/store';
import { definitionFor, detectRooms, resolveRoom, roomAt } from '../../geometry/rooms';
import { isPointInPolygon } from '../../geometry/ventZones';
import NumberInput from '../NumberInput';

/**
 * The rooms the walls enclose, each with a name and temperature of its own. Click a room on the
 * plan (or a row here) to select it. An empty field falls back to the heating zone in the room,
 * shown as the placeholder; settings whose room is gone after a wall edit are listed to delete.
 */
export default function RoomsTab() {
  const { t, i18n } = useTranslation();
  const walls = useStore((state) => state.walls);
  const zones = useStore((state) => state.zones);
  const ventZones = useStore((state) => state.ventZones);
  const definitions = useStore((state) => state.roomDefinitions);
  const indoorC = useStore((state) => state.designIndoorTempC);
  const selectedPoint = useStore((state) => state.selectedRoomPoint);
  const updateRoomDefinition = useStore((state) => state.updateRoomDefinition);
  const deleteRoomDefinition = useStore((state) => state.deleteRoomDefinition);
  const selectRoomAt = useStore((state) => state.selectRoomAt);
  const setShowRooms = useStore((state) => state.setShowRooms);
  const rowRefs = useRef<Record<number, HTMLDivElement | null>>({});

  useEffect(() => {
    setShowRooms(true);
    return () => setShowRooms(false);
  }, [setShowRooms]);

  const rooms = useMemo(() => detectRooms(walls), [walls]);
  const selected = selectedPoint ? roomAt(rooms, selectedPoint) : undefined;
  const orphans = definitions.filter(
    (definition) => !rooms.some((room) => isPointInPolygon(definition.anchor, { points: room.polygon })),
  );
  const fmt = (value: number, digits: number) =>
    new Intl.NumberFormat(i18n.resolvedLanguage ?? 'en', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);

  useEffect(() => {
    if (selected) rowRefs.current[selected.number]?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  if (rooms.length === 0) {
    return (
      <div className="side-panel-tab-content">
        <section className="panel-section">
          <p className="info">{t('rooms.none')}</p>
        </section>
      </div>
    );
  }

  return (
    <div className="side-panel-tab-content">
      <section className="panel-section">
        <p className="info" style={{ fontSize: '0.75rem' }}>
          {t('rooms.intro')}
        </p>
        {rooms.map((room) => {
          const definition = definitionFor(room, definitions);
          // What the room would be without its own setting: the placeholders.
          const fallback = resolveRoom(room, [], zones, ventZones, indoorC);
          const isSelected = selected?.number === room.number;
          const anchor = definition?.anchor ?? room.labelPoint;
          return (
            <div
              key={room.number}
              ref={(element) => {
                rowRefs.current[room.number] = element;
              }}
              className={`room-row ${isSelected ? 'selected' : ''}`}
              onClick={() => selectRoomAt(room.labelPoint)}
            >
              <div className="setting-row">
                <input
                  type="text"
                  value={definition?.name ?? ''}
                  placeholder={fallback.named ? fallback.name : t('heatLoss.roomNumber', { number: room.number })}
                  aria-label={t('rooms.name')}
                  style={{ flex: 1, minWidth: 0 }}
                  onFocus={() => selectRoomAt(room.labelPoint)}
                  onChange={(event) => updateRoomDefinition(anchor, { name: event.target.value }, definition?.id)}
                />
                <NumberInput
                  type="number"
                  min={5}
                  max={35}
                  step={0.5}
                  style={{ width: '64px' }}
                  value={definition?.temperatureC ?? ''}
                  placeholder={fmt(fallback.temperatureC, 0)}
                  aria-label={t('rooms.temperature')}
                  onFocus={() => selectRoomAt(room.labelPoint)}
                  onChange={(event) =>
                    updateRoomDefinition(
                      anchor,
                      { temperatureC: event.target.value === '' ? null : Number(event.target.value) },
                      definition?.id,
                    )
                  }
                />
                <span>°C</span>
                <button
                  className="btn btn-secondary"
                  disabled={!definition || (!definition.name && definition.temperatureC === null)}
                  title={t('rooms.reset')}
                  onClick={(event) => {
                    event.stopPropagation();
                    if (!definition) return;
                    // The room's ventilation type and airflows are kept: only its name and temperature go back.
                    const keepsVentilation =
                      definition.kind != null || definition.requiredSupplyM3h != null || definition.requiredExtractM3h != null;
                    if (keepsVentilation) updateRoomDefinition(definition.anchor, { name: '', temperatureC: null }, definition.id);
                    else deleteRoomDefinition(definition.id);
                  }}
                >
                  <RotateCcw />
                </button>
              </div>
              <p className="info" style={{ fontSize: '0.7rem', margin: 0 }}>
                {fmt(room.areaM2, 1)} m² ·{' '}
                {t(`rooms.source.${resolveRoom(room, definitions, zones, ventZones, indoorC).source}`)}
              </p>
            </div>
          );
        })}
      </section>

      {orphans.length > 0 && (
        <section className="panel-section">
          <h2>{t('rooms.orphansTitle')}</h2>
          <p className="info" style={{ fontSize: '0.75rem' }}>
            {t('rooms.orphansNote')}
          </p>
          {orphans.map((definition) => (
            <div className="setting-row" key={definition.id}>
              <span style={{ flex: 1 }}>
                {definition.name || '—'}
                {definition.temperatureC !== null ? ` · ${fmt(definition.temperatureC, 1)} °C` : ''}
              </span>
              <button
                className="btn btn-secondary"
                title={t('rooms.delete')}
                onClick={() => deleteRoomDefinition(definition.id)}
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
