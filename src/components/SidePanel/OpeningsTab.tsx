import { Fragment, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import { useStore } from '../../state/store';
import { exteriorWallIds, isExteriorOpening } from '../../geometry/exteriorWalls';
import { openingHeightMm } from '../../geometry/openingDimensions';
import { summarizeOpenings } from '../../geometry/openingQuantities';
import NumberInput from '../NumberInput';
import OpeningEditor from './OpeningEditor';

type GroupKey = 'windows' | 'doors' | 'skylights';

/** A line in one of the lists: a window, a door or a roof window. */
interface Row {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
  uw?: number;
  /** Doors only: whether it is an outside door. */
  outside?: boolean;
}

const uwOf = (text: string): number | undefined => (text.trim() === '' ? undefined : Number(text.replace(',', '.')));

/**
 * Windows, outside doors and roof windows with their Uw (W/m²K). Tick any number of them and
 * set the Uw of all at once; each row also takes its own. Doors inside the building have no
 * Uw to speak of, so they're only listed to be marked outside if the walls got that wrong.
 */
export default function OpeningsTab() {
  const { t, i18n } = useTranslation();
  const walls = useStore((state) => state.walls);
  const openings = useStore((state) => state.openings);
  const skylights = useStore((state) => state.skylights);
  const selectOpening = useStore((state) => state.selectOpening);
  const selectedOpeningId = useStore((state) => state.selectedOpeningId);
  // The editor of the door or window selected (here or on the plan) opens under its row: bring it into view.
  useEffect(() => {
    if (selectedOpeningId) document.querySelector('.opening-editor')?.scrollIntoView({ block: 'nearest' });
  }, [selectedOpeningId]);
  const updateOpeningsUw = useStore((state) => state.updateOpeningsUw);
  const updateOpeningExterior = useStore((state) => state.updateOpeningExterior);
  const toolMode = useStore((state) => state.toolMode);
  const setToolMode = useStore((state) => state.setToolMode);
  const updateSkylight = useStore((state) => state.updateSkylight);
  const deleteSkylights = useStore((state) => state.deleteSkylights);
  const updateSkylightsUw = useStore((state) => state.updateSkylightsUw);

  // The ticked rows live in the store so the plan can outline them; they stop being outlined when the tab is left.
  const checkedIds = useStore((state) => state.checkedOpeningIds);
  const setCheckedOpeningIds = useStore((state) => state.setCheckedOpeningIds);
  const selected: ReadonlySet<string> = useMemo(() => new Set(checkedIds), [checkedIds]);
  useEffect(() => () => setCheckedOpeningIds([]), [setCheckedOpeningIds]);
  const [bulk, setBulk] = useState<Record<GroupKey, string>>({ windows: '', doors: '', skylights: '' });
  const number = (value: number, digits = 2) =>
    new Intl.NumberFormat(i18n.resolvedLanguage ?? 'en', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);

  const exterior = useMemo(() => exteriorWallIds(walls), [walls]);
  const windows: Row[] = openings
    .filter((opening) => opening.kind === 'window')
    .map((opening, index) => ({
      id: opening.id,
      label: `${t('openingsTab.window')} ${index + 1}`,
      widthMm: opening.widthMm,
      heightMm: openingHeightMm(opening),
      uw: opening.uw,
    }));
  const doors: Row[] = openings
    .filter((opening) => opening.kind === 'door')
    .map((opening, index) => ({
      id: opening.id,
      label: `${t('openingsTab.door')} ${index + 1}${opening.doorType && opening.doorType !== 'swing' ? ` · ${t(`sidePanel.floorPlanExtraction.doorTypes.${opening.doorType}`)}` : ''}`,
      widthMm: opening.widthMm,
      heightMm: openingHeightMm(opening),
      uw: opening.uw,
      outside: isExteriorOpening(opening, exterior),
    }));
  const outsideDoors = doors.filter((door) => door.outside);
  const roof: Row[] = skylights.map((skylight) => ({
    id: skylight.id,
    label: skylight.name,
    widthMm: skylight.widthMm,
    heightMm: skylight.heightMm,
    uw: skylight.uw,
  }));

  const toggle = (id: string) =>
    setCheckedOpeningIds(selected.has(id) ? checkedIds.filter((other) => other !== id) : [...checkedIds, id]);
  const setAll = (rows: Row[], on: boolean) => {
    const rest = checkedIds.filter((id) => !rows.some((row) => row.id === id));
    setCheckedOpeningIds(on ? [...rest, ...rows.map((row) => row.id)] : rest);
  };

  /** One list: its summary, a select-all, a bulk Uw, and a row per item. */
  const renderSection = (
    key: GroupKey,
    title: string,
    rows: Row[],
    setUw: (ids: string[], uw: number | undefined) => void,
  ) => {
    const chosen = rows.filter((row) => selected.has(row.id));
    const summary = summarizeOpenings(rows);
    const allChosen = rows.length > 0 && chosen.length === rows.length;
    return (
      <section className="panel-section">
        <h2>{title}</h2>
        {rows.length === 0 ? (
          <p className="info">{t(`openingsTab.none.${key}`)}</p>
        ) : (
          <>
            <p className="info" style={{ fontSize: '0.75rem' }}>
              {t('openingsTab.summary', { count: summary.count })} · {number(summary.areaM2)} m²
              {summary.meanUw !== null && ` · ${t('openingsTab.meanUw')} ${number(summary.meanUw)}`}
              {summary.withoutUw > 0 && ` · ${t('openingsTab.withoutUw', { count: summary.withoutUw })}`}
            </p>
            <label className="export-drawing-checkbox">
              <input type="checkbox" checked={allChosen} onChange={(event) => setAll(rows, event.target.checked)} />
              {t('openingsTab.selectAll')}
            </label>
            <div className="setting-row">
              <label htmlFor={`bulk-uw-${key}`}>Uw</label>
              <input
                id={`bulk-uw-${key}`}
                type="number"
                min={0.1}
                max={10}
                step={0.05}
                placeholder="W/m²K"
                value={bulk[key]}
                onChange={(event) => setBulk((current) => ({ ...current, [key]: event.target.value }))}
              />
              <button
                className="btn btn-secondary"
                disabled={chosen.length === 0 || uwOf(bulk[key]) === undefined}
                onClick={() =>
                  setUw(
                    chosen.map((row) => row.id),
                    uwOf(bulk[key]),
                  )
                }
              >
                {t('openingsTab.applyToSelected', { count: chosen.length })}
              </button>
            </div>
            {rows.map((row) => (
              <Fragment key={row.id}>
                <div className={`setting-row ${row.id === selectedOpeningId ? 'opening-row-selected' : ''}`}>
                  <input
                    type="checkbox"
                    checked={selected.has(row.id)}
                    aria-label={row.label}
                    onChange={() => toggle(row.id)}
                  />
                  {key === 'doors' || key === 'windows' ? (
                    <button
                      className="btn btn-secondary"
                      style={{ flex: 1, minWidth: 0, padding: '7px 6px' }}
                      title={t('openingsTab.edit')}
                      onClick={() => selectOpening(row.id === selectedOpeningId ? null : row.id)}
                    >
                      {row.label}
                    </button>
                  ) : (
                    <span style={{ flex: 1 }}>{row.label}</span>
                  )}
                  <span style={{ fontSize: '0.7rem', whiteSpace: 'nowrap' }}>
                    {Math.round(row.widthMm)}×{Math.round(row.heightMm)}
                  </span>
                  <NumberInput
                    type="number"
                    min={0.1}
                    max={10}
                    step={0.05}
                    style={{ width: '64px' }}
                    placeholder="Uw"
                    aria-label={`${row.label} Uw`}
                    value={row.uw ?? ''}
                    onChange={(event) => setUw([row.id], uwOf(event.target.value))}
                  />
                </div>
                {key === 'windows' && row.id === selectedOpeningId && <OpeningEditor openingId={row.id} />}
              </Fragment>
            ))}
          </>
        )}
      </section>
    );
  };

  return (
    <div className="side-panel-tab-content">
      {renderSection('windows', t('openingsTab.windows'), windows, updateOpeningsUw)}
      {renderSection('doors', t('openingsTab.outsideDoors'), outsideDoors, updateOpeningsUw)}

      {doors.length > 0 && (
        <section className="panel-section">
          <h2>{t('openingsTab.allDoors')}</h2>
          <p className="info" style={{ fontSize: '0.75rem' }}>
            {t('openingsTab.doorsNote')}
          </p>
          {doors.map((door) => (
            <Fragment key={door.id}>
              <div className={`setting-row ${door.id === selectedOpeningId ? 'opening-row-selected' : ''}`}>
                <input
                  type="checkbox"
                  checked={selected.has(door.id)}
                  aria-label={`${door.label} (${t('openingsTab.show')})`}
                  onChange={() => toggle(door.id)}
                />
                <button
                  className="btn btn-secondary"
                  style={{ flex: 1, minWidth: 0, padding: '7px 6px' }}
                  title={t('openingsTab.edit')}
                  onClick={() => selectOpening(door.id === selectedOpeningId ? null : door.id)}
                >
                  {door.label}
                </button>
                <label className="export-drawing-checkbox">
                  <input
                    type="checkbox"
                    checked={door.outside}
                    onChange={(event) => updateOpeningExterior(door.id, event.target.checked)}
                  />
                  {t('openingsTab.outside')}
                </label>
              </div>
              {door.id === selectedOpeningId && <OpeningEditor openingId={door.id} />}
            </Fragment>
          ))}
        </section>
      )}

      {renderSection('skylights', t('openingsTab.roofWindows'), roof, updateSkylightsUw)}
      <section className="panel-section">
        <button
          className={`btn ${toolMode === 'placeSkylight' ? 'active' : ''}`}
          onClick={() => setToolMode(toolMode === 'placeSkylight' ? 'select' : 'placeSkylight')}
        >
          <Plus /> {toolMode === 'placeSkylight' ? t('openingsTab.donePlacing') : t('openingsTab.addRoofWindow')}
        </button>
        {toolMode === 'placeSkylight' && (
          <p className="info" style={{ fontSize: '0.75rem' }}>
            {t('openingsTab.placeHint')}
          </p>
        )}
        {skylights.map((skylight) => (
          <div className="setting-row" key={skylight.id}>
            <input
              type="text"
              value={skylight.name}
              aria-label={t('openingsTab.name')}
              style={{ flex: 1, minWidth: 0 }}
              onChange={(event) => updateSkylight(skylight.id, { name: event.target.value })}
            />
            <NumberInput
              type="number"
              min={100}
              step={10}
              style={{ width: '64px' }}
              aria-label={`${skylight.name} ${t('openingsTab.width')}`}
              value={skylight.widthMm}
              onChange={(event) => updateSkylight(skylight.id, { widthMm: Number(event.target.value) })}
            />
            <span>×</span>
            <NumberInput
              type="number"
              min={100}
              step={10}
              style={{ width: '64px' }}
              aria-label={`${skylight.name} ${t('openingsTab.height')}`}
              value={skylight.heightMm}
              onChange={(event) => updateSkylight(skylight.id, { heightMm: Number(event.target.value) })}
            />
            <button
              className="btn btn-secondary"
              title={t('openingsTab.deleteRoofWindow')}
              onClick={() => deleteSkylights([skylight.id])}
            >
              <Trash2 />
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
