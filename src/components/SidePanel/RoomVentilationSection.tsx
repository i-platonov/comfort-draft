import { useMemo } from 'react';
import { LayoutGrid, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../state/store';
import {
  EXTRACT_M3H,
  MAX_ROOM_AIRFLOW_M3H,
  ROOM_KINDS,
  SUPPLY_M3H_PER_M2,
  calculateRoomVentilation,
  defaultExtractM3h,
  defaultSupplyM3h,
  isRoomKind,
  isShort,
  type RoomVentilation,
} from '../../geometry/roomVentilation';
import NumberInput from '../NumberInput';

/**
 * The Ventilation workspace's list of rooms (the spaces the walls enclose): each room's type —
 * which decides whether air is supplied to it, extracted from it, or both — the air it needs, and
 * the air its valves give. The type is guessed from the room's name until set; the needed airflow
 * follows the type until a figure is typed in.
 */
export default function RoomVentilationSection() {
  const { t, i18n } = useTranslation();
  const walls = useStore((state) => state.walls);
  const deflectors = useStore((state) => state.deflectors);
  const roomDefinitions = useStore((state) => state.roomDefinitions);
  const zones = useStore((state) => state.zones);
  const ventZones = useStore((state) => state.ventZones);
  const indoorC = useStore((state) => state.designIndoorTempC);
  const updateRoomDefinition = useStore((state) => state.updateRoomDefinition);
  const rows = useMemo(
    () => calculateRoomVentilation({ walls, deflectors, roomDefinitions, zones, ventZones, indoorC }),
    [walls, deflectors, roomDefinitions, zones, ventZones, indoorC],
  );
  const fmt = (value: number) => new Intl.NumberFormat(i18n.resolvedLanguage ?? 'en', { maximumFractionDigits: 0 }).format(value);
  const roomName = (row: RoomVentilation) => (row.named ? row.name : t('heatLoss.roomNumber', { number: row.name }));

  if (rows.length === 0) {
    return (
      <section className="panel-section">
        <h2><LayoutGrid /> {t('roomVent.title')}</h2>
        <p className="info">{t('roomVent.noRooms')}</p>
      </section>
    );
  }

  const totals = rows.reduce(
    (sum, row) => ({
      requiredSupply: sum.requiredSupply + row.requiredSupplyM3h,
      requiredExtract: sum.requiredExtract + row.requiredExtractM3h,
    }),
    { requiredSupply: 0, requiredExtract: 0 },
  );
  const shortRooms = rows.filter((row) => row.short);
  const untyped = rows.filter((row) => row.kind === null);

  return (
    <section className="panel-section">
      <h2><LayoutGrid /> {t('roomVent.title')}</h2>
      <p className="info">
        {t('roomVent.intro', {
          perM2: SUPPLY_M3H_PER_M2.toLocaleString(i18n.resolvedLanguage ?? 'en'),
          kitchen: EXTRACT_M3H.kitchen,
          bathroom: EXTRACT_M3H.bathroom,
          wc: EXTRACT_M3H.wc,
        })}
      </p>
      <div className="zone-list">
        {rows.map((row) => {
          const anchor = row.definition?.anchor ?? row.room.labelPoint;
          const id = row.definition?.id;
          const guessed = row.kindGuessed && row.kind ? t('roomVent.kindGuessed', { kind: t(`roomKinds.${row.kind}`) }) : t('roomVent.kindNotSet');
          const supplyShort = row.needsSupply && isShort(row.supplyM3h, row.requiredSupplyM3h);
          const extractShort = row.needsExtract && isShort(row.extractM3h, row.requiredExtractM3h);
          const colour = row.short ? 'var(--danger)' : row.needsSupply || row.needsExtract ? 'var(--success)' : 'var(--border-strong)';
          const airflowField = (side: 'supply' | 'extract') => {
            const set = side === 'supply' ? row.definition?.requiredSupplyM3h : row.definition?.requiredExtractM3h;
            const fallback = side === 'supply' ? defaultSupplyM3h(row.kind, row.room.areaM2) : defaultExtractM3h(row.kind);
            const given = side === 'supply' ? row.supplyM3h : row.extractM3h;
            const short = side === 'supply' ? supplyShort : extractShort;
            return (
              <div className="setting-row" key={side}>
                <label style={{ flex: 1 }}>{t(side === 'supply' ? 'roomVent.supplyNeeded' : 'roomVent.extractNeeded')}</label>
                <NumberInput
                  min={0}
                  max={MAX_ROOM_AIRFLOW_M3H}
                  step={5}
                  style={{ width: '64px' }}
                  value={set ?? ''}
                  placeholder={fmt(fallback)}
                  aria-label={t(side === 'supply' ? 'roomVent.supplyNeeded' : 'roomVent.extractNeeded')}
                  onChange={(event) =>
                    updateRoomDefinition(
                      anchor,
                      side === 'supply'
                        ? { requiredSupplyM3h: event.target.value === '' ? null : Number(event.target.value) }
                        : { requiredExtractM3h: event.target.value === '' ? null : Number(event.target.value) },
                      id,
                    )
                  }
                />
                <span>m&sup3;/h</span>
                <span className={short ? 'warning' : 'info'} style={{ minWidth: '84px', textAlign: 'right', margin: 0 }}>
                  {t('roomVent.given', { value: fmt(given) })}
                </span>
              </div>
            );
          };
          return (
            <div
              key={row.room.number}
              className="zone-card"
              style={{ borderLeftColor: colour, cursor: 'default' }}
            >
              <div className="zone-card-header">
                <span className="zone-name">{roomName(row)}</span>
                <span className="info" style={{ margin: 0 }}>{fmt(row.room.areaM2)} m²</span>
              </div>
              <div className="setting-row">
                <label style={{ flex: 1 }}>{t('roomVent.kind')}</label>
                <select
                  value={row.definition?.kind ?? ''}
                  aria-label={t('roomVent.kind')}
                  onChange={(event) =>
                    updateRoomDefinition(anchor, { kind: isRoomKind(event.target.value) ? event.target.value : null }, id)
                  }
                >
                  <option value="">{guessed}</option>
                  {ROOM_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(`roomKinds.${kind}`)}
                    </option>
                  ))}
                </select>
              </div>
              {row.needsSupply && airflowField('supply')}
              {row.needsExtract && airflowField('extract')}
              {!row.needsSupply && !row.needsExtract && (
                <span className="info">
                  {row.kind ? t('roomVent.noAirNeeded') : t('roomVent.setKind')}
                  {row.supplyM3h + row.extractM3h > 0 &&
                    ` ${t('roomVent.valvesAnyway', { supply: fmt(row.supplyM3h), extract: fmt(row.extractM3h) })}`}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="grand-total">
        <strong>{t('roomVent.totalSupplyNeeded', { value: fmt(totals.requiredSupply) })}</strong>
        <br />
        <strong>{t('roomVent.totalExtractNeeded', { value: fmt(totals.requiredExtract) })}</strong>
      </div>
      {shortRooms.length > 0 && (
        <p className="warning">
          <TriangleAlert /> {t('roomVent.shortRooms', { rooms: shortRooms.map(roomName).join(', ') })}
        </p>
      )}
      {untyped.length > 0 && <p className="info">{t('roomVent.untypedRooms', { rooms: untyped.map(roomName).join(', ') })}</p>}
    </section>
  );
}
