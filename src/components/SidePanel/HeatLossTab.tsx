import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Loader2, MapPin, Search, TriangleAlert } from 'lucide-react';
import { fetchClimate, searchPlaces } from '../../climate/openMeteo';
import type { Place } from '../../climate/openMeteo';
import { useStore } from '../../state/store';
import { calculateHeatLoss } from '../../geometry/heatLoss';
import { useFloorContext } from '../../state/useFloorContext';
import { buildingHeatLoss, floorName, isFloorHeated } from '../../state/floors';
import { calculateRoomHeatLoss } from '../../geometry/roomHeatLoss';
import { wallBuildUps } from '../../geometry/wallBuildUp';
import { ventTotals } from '../../geometry/quantities';
import type { ThermalSettings } from '../../types';
import NumberInput from '../NumberInput';

/**
 * The building's design heat loss from what the model holds: transmission through each part of
 * the envelope, ventilation, and the total — with the inputs the geometry doesn't give.
 * The total can be handed to the heating design, which spreads it over the rooms.
 */
export default function HeatLossTab() {
  const { t, i18n } = useTranslation();
  const walls = useStore((state) => state.walls);
  const openings = useStore((state) => state.openings);
  const skylights = useStore((state) => state.skylights);
  const deflectors = useStore((state) => state.deflectors);
  const construction = useStore((state) => state.construction);
  const indoorC = useStore((state) => state.designIndoorTempC);
  const outdoorC = useStore((state) => state.outdoorDesignTempC);
  const houseHeatLossW = useStore((state) => state.houseHeatLossW);
  const updateConstruction = useStore((state) => state.updateConstruction);
  const setDesignIndoorTempC = useStore((state) => state.setDesignIndoorTempC);
  const setOutdoorDesignTempC = useStore((state) => state.setOutdoorDesignTempC);
  const setHouseHeatLossW = useStore((state) => state.setHouseHeatLossW);

  const zones = useStore((state) => state.zones);
  const ventZones = useStore((state) => state.ventZones);
  const roomDefinitions = useStore((state) => state.roomDefinitions);
  const setShowRoomHeatLoss = useStore((state) => state.setShowRoomHeatLoss);
  const floorContext = useFloorContext();
  const floors = useStore((state) => state.floors);
  const activeFloorId = useStore((state) => state.activeFloorId);
  const otherFloorData = useStore((state) => state.otherFloorData);
  const setFloorHeated = useStore((state) => state.setFloorHeated);
  const activeFloor = floors.find((floor) => floor.id === activeFloorId) ?? floors[0];
  const multiStorey = floors.length > 1;
  // The plan labels each room with its loss while this tab is open.
  useEffect(() => {
    setShowRoomHeatLoss(true);
    return () => setShowRoomHeatLoss(false);
  }, [setShowRoomHeatLoss]);
  const rooms = useMemo(
    () =>
      calculateRoomHeatLoss({
        walls,
        openings,
        skylights,
        deflectors,
        construction,
        indoorC,
        outdoorC,
        zones,
        ventZones,
        roomDefinitions,
        floorContext,
      }),
    [walls, openings, skylights, deflectors, construction, indoorC, outdoorC, zones, ventZones, roomDefinitions, floorContext],
  );
  const roomsTotal = rooms.reduce((sum, room) => sum + room.totalW, 0);
  const selectWall = useStore((state) => state.selectWall);
  // Each wall's build-up and U, so what the outside-wall figure rests on can be checked.
  const buildUps = useMemo(
    () => wallBuildUps(walls, construction.thermal.masonryLambda),
    [walls, construction.thermal.masonryLambda],
  );
  const outsideWalls = buildUps.filter((row) => row.outside);
  const insulatedInside = buildUps.filter((row) => !row.outside && row.layers.length > 0);
  const buildUpText = (row: (typeof buildUps)[number]) => {
    const wall = walls.find((candidate) => candidate.id === row.wallId);
    const masonry = `${wall?.material ? t(`masonry.${wall.material}`) : t('heatLoss.masonry')} ${Math.round(wall?.thicknessMm ?? 0)} mm (λ ${fmt(row.masonryLambda, 3)})`;
    const layers = row.layers.map(
      (layer) => `${t(`insulationMaterial.${layer.material}`)} ${layer.thicknessMm} mm (λ ${fmt(layer.lambda, 3)})`,
    );
    return [masonry, ...layers].join(' + ');
  };
  const result = useMemo(
    () => calculateHeatLoss({ walls, openings, skylights, deflectors, construction, indoorC, outdoorC, floorContext }),
    [walls, openings, skylights, deflectors, construction, indoorC, outdoorC, floorContext],
  );
  // Every floor's loss, and the building's: what the heating has to cover in all.
  const building = useMemo(
    () =>
      buildingHeatLoss(
        { floors, activeFloorId, otherFloorData, walls, openings, skylights, deflectors, zones, ventZones, roomDefinitions },
        construction,
        indoorC,
        outdoorC,
      ),
    [floors, activeFloorId, otherFloorData, walls, openings, skylights, deflectors, zones, ventZones, roomDefinitions, construction, indoorC, outdoorC],
  );
  const below = floorContext.below ? (floorContext.below.heated ? 'heated' : 'unheated') : 'ground';
  const above = floorContext.above ? (floorContext.above.heated ? 'heated' : 'unheated') : 'roof';
  const thermal = construction.thermal;
  const designSupply = ventTotals(deflectors).totalSupplyM3h;
  const roundedTotal = Math.round(multiStorey ? building.totalW : result.totalW);
  const fmt = (value: number, digits: number) =>
    new Intl.NumberFormat(i18n.resolvedLanguage ?? 'en', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  const setThermal = (patch: Partial<ThermalSettings>) => updateConstruction({ thermal: patch });

  // Looking the climate up by place: search Open-Meteo's geocoding, pick a place, fetch its daily temperatures.
  const location = construction.location;
  const [query, setQuery] = useState(location?.name ?? '');
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState<'searching' | 'loading' | null>(null);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const placeLabel = (place: Place) => [place.name, place.admin1, place.country].filter(Boolean).join(', ');

  const search = async () => {
    setBusy('searching');
    setLookupError(null);
    try {
      setPlaces(await searchPlaces(query, (i18n.resolvedLanguage ?? 'en').slice(0, 2)));
    } catch (error) {
      setLookupError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  const choose = async (place: Place) => {
    setBusy('loading');
    setLookupError(null);
    try {
      const climate = await fetchClimate(place.latitude, place.longitude);
      updateConstruction({
        location: { name: placeLabel(place), latitude: place.latitude, longitude: place.longitude, climate },
        thermal: { meanAnnualTempC: climate.meanAnnualC },
      });
      setOutdoorDesignTempC(climate.outdoorDesignC);
      setQuery(placeLabel(place));
      setPlaces(null);
    } catch (error) {
      setLookupError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };

  /** A labelled number field. */
  const field = (
    id: string,
    label: string,
    value: number,
    unit: string,
    onChange: (value: number) => void,
    step = 1,
    disabled = false,
  ) => (
    <div className="setting-row">
      <label htmlFor={id}>{label}</label>
      <NumberInput
        id={id}
        type="number"
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span>{unit}</span>
    </div>
  );

  return (
    <div className="side-panel-tab-content">
      <section className="panel-section">
        <h2>{t('heatLoss.temperatures')}</h2>
        <div className="setting-row">
          <input
            type="text"
            value={query}
            placeholder={t('heatLoss.locationPlaceholder')}
            aria-label={t('heatLoss.location')}
            style={{ flex: 1, minWidth: 0 }}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && query.trim() !== '') void search();
            }}
          />
          <button
            className="btn btn-secondary"
            disabled={busy !== null || query.trim() === ''}
            onClick={() => void search()}
          >
            {busy === 'searching' ? <Loader2 className="spin" /> : <Search />} {t('heatLoss.lookUp')}
          </button>
        </div>
        {places && places.length === 0 && <p className="info">{t('heatLoss.noPlaces')}</p>}
        {places && places.length > 0 && (
          <div className="location-results">
            {places.map((place) => (
              <button
                key={`${place.latitude},${place.longitude}`}
                className="btn btn-secondary"
                disabled={busy !== null}
                onClick={() => void choose(place)}
              >
                <MapPin /> {placeLabel(place)}
              </button>
            ))}
          </div>
        )}
        {busy === 'loading' && (
          <p className="info">
            <Loader2 className="spin" /> {t('heatLoss.loadingClimate')}
          </p>
        )}
        {lookupError && <p className="error">{t('heatLoss.lookupFailed', { error: lookupError })}</p>}
        {location?.climate && (
          <p className="info" style={{ fontSize: '0.75rem' }}>
            <MapPin />{' '}
            {t('heatLoss.climateFrom', {
              place: location.name,
              from: location.climate.fromYear,
              to: location.climate.toYear,
              design: fmt(location.climate.outdoorDesignC, 0),
              mean: fmt(location.climate.meanAnnualC, 1),
            })}{' '}
            <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
              {t('heatLoss.attribution')}
            </a>
          </p>
        )}
        <p className="info" style={{ fontSize: '0.75rem' }}>
          {t('heatLoss.locationNote')}
        </p>
        {field('hl-indoor', t('heatLoss.indoor'), indoorC, '°C', setDesignIndoorTempC)}
        {field('hl-outdoor', t('heatLoss.outdoor'), outdoorC, '°C', setOutdoorDesignTempC)}
        {field(
          'hl-mean',
          t('heatLoss.meanAnnual'),
          thermal.meanAnnualTempC,
          '°C',
          (value) => setThermal({ meanAnnualTempC: value }),
          0.5,
        )}
      </section>

      <section className="panel-section">
        <h2>{t('heatLoss.envelope')}</h2>
        {field(
          'hl-lambda',
          t('heatLoss.masonryLambda'),
          thermal.masonryLambda,
          'W/mK',
          (value) => setThermal({ masonryLambda: value }),
          0.01,
        )}
        {field(
          'hl-bridges',
          t('heatLoss.thermalBridges'),
          thermal.thermalBridgeU,
          'W/m²K',
          (value) => setThermal({ thermalBridgeU: value }),
          0.01,
        )}
        <p className="info" style={{ fontSize: '0.75rem' }}>
          {t('heatLoss.masonryLambdaNote')} {t('heatLoss.envelopeNote')} {t('heatLoss.thermalBridgesNote')}
        </p>
      </section>

      <section className="panel-section">
        <h2>{t('heatLoss.ventilation')}</h2>
        <div className="setting-row">
          <label htmlFor="hl-vent">{t('heatLoss.ventilationKind')}</label>
          <select
            id="hl-vent"
            value={thermal.ventilation}
            onChange={(event) => setThermal({ ventilation: event.target.value as ThermalSettings['ventilation'] })}
          >
            <option value="mechanical">{t('heatLoss.mechanical')}</option>
            <option value="natural">{t('heatLoss.natural')}</option>
          </select>
        </div>
        {thermal.ventilation === 'natural' ? (
          field(
            'hl-ach',
            t('heatLoss.airChange'),
            thermal.airChangePerH,
            '1/h',
            (value) => setThermal({ airChangePerH: value }),
            0.1,
          )
        ) : (
          <>
            {field(
              'hl-recovery',
              t('heatLoss.heatRecovery'),
              thermal.heatRecoveryPct,
              '%',
              (value) => setThermal({ heatRecoveryPct: value }),
              5,
            )}
            <label className="export-drawing-checkbox">
              <input
                type="checkbox"
                checked={thermal.supplyAirflowM3h === null}
                onChange={(event) =>
                  setThermal({ supplyAirflowM3h: event.target.checked ? null : Math.round(designSupply) })
                }
              />
              {t('heatLoss.airflowFromDesign', { airflow: fmt(designSupply, 0) })}
            </label>
            {field(
              'hl-supply',
              t('heatLoss.supplyAirflow'),
              thermal.supplyAirflowM3h ?? Math.round(designSupply),
              'm³/h',
              (value) => setThermal({ supplyAirflowM3h: value }),
              5,
              thermal.supplyAirflowM3h === null,
            )}
          </>
        )}
        {thermal.ventilation === 'mechanical' && result.ventilation.supplyM3h === 0 && (
          <p className="warning">
            <TriangleAlert /> {t('heatLoss.noSupply')}
          </p>
        )}
        {field('hl-n50', t('heatLoss.n50'), thermal.n50, '1/h', (value) => setThermal({ n50: value }), 0.1)}
      </section>

      <section className="panel-section">
        <h2>{t('heatLoss.result')}</h2>
        {multiStorey && (
          <>
            <p className="info">
              {t('heatLoss.floorPosition', {
                floor: floorName(activeFloor, t),
                below: t(`heatLoss.below.${below}`),
                above: t(`heatLoss.above.${above}`),
              })}
            </p>
            <div className="setting-row">
              <label htmlFor="hl-floor-heated">{t('heatLoss.floorHeated')}</label>
              <input
                id="hl-floor-heated"
                type="checkbox"
                checked={isFloorHeated(activeFloor)}
                onChange={(event) => setFloorHeated(activeFloor.id, event.target.checked)}
                style={{ width: 'auto' }}
              />
            </div>
          </>
        )}
        {result.unheated ? (
          <p className="info">{t('heatLoss.floorUnheated')}</p>
        ) : (
        <table className="heat-loss-table">
          <thead>
            <tr>
              <th />
              <th>m²</th>
              <th>U</th>
              <th>W</th>
            </tr>
          </thead>
          <tbody>
            {result.elements.map((element) => (
              <tr key={element.key}>
                <td>
                  {t(`heatLoss.element.${element.key}`)}
                  {element.assumed > 0 && <sup title={t('heatLoss.assumedNote')}>*</sup>}
                </td>
                <td>{fmt(element.areaM2, 1)}</td>
                <td>{element.uValue === null ? `+${fmt(thermal.thermalBridgeU, 2)}` : fmt(element.uValue, 2)}</td>
                <td>{fmt(element.heatW, 0)}</td>
              </tr>
            ))}
            <tr className="heat-loss-subtotal">
              <td colSpan={3}>{t('heatLoss.transmission')}</td>
              <td>{fmt(result.transmissionW, 0)}</td>
            </tr>
            <tr>
              <td colSpan={3}>{t('heatLoss.ventilationLoss', { airflow: fmt(result.ventilation.effectiveM3h, 0) })}</td>
              <td>{fmt(result.ventilation.heatW, 0)}</td>
            </tr>
            <tr className="heat-loss-total">
              <td colSpan={3}>{multiStorey ? t('heatLoss.floorTotal', { floor: floorName(activeFloor, t) }) : t('heatLoss.total')}</td>
              <td>{fmt(result.totalW, 0)}</td>
            </tr>
          </tbody>
        </table>
        )}
        <details className="heat-loss-walls">
          <summary>{t('heatLoss.wallsBreakdown', { count: outsideWalls.length })}</summary>
          <table className="heat-loss-table">
            <thead>
              <tr>
                <th />
                <th>{t('heatLoss.buildUp')}</th>
                <th>U</th>
              </tr>
            </thead>
            <tbody>
              {outsideWalls.map((row) => (
                <tr key={row.wallId}>
                  <td>
                    <button
                      className="link-button"
                      onClick={() => selectWall(row.wallId)}
                      title={t('heatLoss.showWall')}
                    >
                      {t('heatLoss.wallNumber', { number: row.number })}
                    </button>
                  </td>
                  <td>{buildUpText(row)}</td>
                  <td>{fmt(row.uValue, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        {insulatedInside.length > 0 && (
          <p className="warning">
            <TriangleAlert />{' '}
            {t('heatLoss.insulatedInside', {
              walls: insulatedInside.map((row) => t('heatLoss.wallNumber', { number: row.number })).join(', '),
            })}
          </p>
        )}
        <p className="info" style={{ fontSize: '0.75rem' }}>
          {t('heatLoss.summary', {
            deltaT: fmt(result.deltaT, 0),
            perArea: fmt(result.perFloorAreaWm2, 1),
            area: fmt(result.floorAreaM2, 1),
            volume: fmt(result.ventilation.volumeM3, 0),
          })}
        </p>
        {result.elements.some((element) => element.assumed > 0) && (
          <p className="info" style={{ fontSize: '0.75rem' }}>
            * {t('heatLoss.assumedNote')}
          </p>
        )}
        {rooms.length > 0 && (
          <>
            <h2 style={{ marginTop: '14px' }}>{t('heatLoss.rooms')}</h2>
            <table className="heat-loss-table">
              <thead>
                <tr>
                  <th />
                  <th>°C</th>
                  <th>W</th>
                  <th>W/m²</th>
                </tr>
              </thead>
              <tbody>
                {rooms.map((room) => (
                  <tr
                    key={room.id}
                    title={t('heatLoss.roomBreakdown', {
                      transmission: fmt(room.transmissionW, 0),
                      ventilation: fmt(room.ventilationW, 0),
                      internal: fmt(room.internalW, 0),
                    })}
                  >
                    <td>{room.named ? room.name : t('heatLoss.roomNumber', { number: room.name })}</td>
                    <td>{fmt(room.temperatureC, 0)}</td>
                    <td>{fmt(room.totalW, 0)}</td>
                    <td>{fmt(room.perAreaWm2, 0)}</td>
                  </tr>
                ))}
                <tr className="heat-loss-total">
                  <td colSpan={2}>{t('heatLoss.roomsTotal')}</td>
                  <td>{fmt(roomsTotal, 0)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
            <p className="info" style={{ fontSize: '0.75rem' }}>
              {t('heatLoss.roomsNote')}
            </p>
          </>
        )}
        {multiStorey && (
          <>
            <h2 style={{ marginTop: '14px' }}>{t('heatLoss.building')}</h2>
            <table className="heat-loss-table">
              <thead>
                <tr>
                  <th />
                  <th>m²</th>
                  <th>W</th>
                  <th>W/m²</th>
                </tr>
              </thead>
              <tbody>
                {[...building.floors].reverse().map(({ floor, result: floorResult }) => (
                  <tr key={floor.id} className={floor.id === activeFloorId ? 'heat-loss-current' : undefined}>
                    <td>
                      {floorName(floor, t)}
                      {floorResult.unheated && ` (${t('heatLoss.unheated')})`}
                    </td>
                    <td>{fmt(floorResult.floorAreaM2, 1)}</td>
                    <td>{fmt(floorResult.totalW, 0)}</td>
                    <td>{floorResult.unheated ? '–' : fmt(floorResult.perFloorAreaWm2, 0)}</td>
                  </tr>
                ))}
                <tr className="heat-loss-total">
                  <td>{t('heatLoss.buildingTotal')}</td>
                  <td>{fmt(building.floorAreaM2, 1)}</td>
                  <td>{fmt(building.totalW, 0)}</td>
                  <td>{building.floorAreaM2 > 0 ? fmt(building.totalW / building.floorAreaM2, 0) : '–'}</td>
                </tr>
              </tbody>
            </table>
            <p className="info" style={{ fontSize: '0.75rem' }}>
              {t('heatLoss.buildingNote')}
            </p>
          </>
        )}
        <button
          className="btn"
          disabled={roundedTotal <= 0 || roundedTotal === houseHeatLossW}
          onClick={() => setHouseHeatLossW(roundedTotal)}
        >
          <Check />{' '}
          {roundedTotal === houseHeatLossW && roundedTotal > 0
            ? t('heatLoss.inUse')
            : t('heatLoss.useForHeating', { watts: fmt(roundedTotal, 0) })}
        </button>
        <p className="info" style={{ fontSize: '0.75rem' }}>
          {t('heatLoss.useNote', { current: fmt(houseHeatLossW, 0) })}
        </p>
      </section>
    </div>
  );
}
