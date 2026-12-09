import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, TriangleAlert } from 'lucide-react';
import { useStore } from '../../state/store';
import { calculateHeatLoss } from '../../geometry/heatLoss';
import { ventTotals } from '../../geometry/quantities';
import type { ThermalSettings } from '../../types';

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

  const result = useMemo(
    () => calculateHeatLoss({ walls, openings, skylights, deflectors, construction, indoorC, outdoorC }),
    [walls, openings, skylights, deflectors, construction, indoorC, outdoorC],
  );
  const thermal = construction.thermal;
  const designSupply = ventTotals(deflectors).totalSupplyM3h;
  const roundedTotal = Math.round(result.totalW);
  const fmt = (value: number, digits: number) =>
    new Intl.NumberFormat(i18n.resolvedLanguage ?? 'en', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value);
  const setThermal = (patch: Partial<ThermalSettings>) => updateConstruction({ thermal: patch });

  /** A labelled number field. */
  const field = (id: string, label: string, value: number, unit: string, onChange: (value: number) => void, step = 1, disabled = false) => (
    <div className="setting-row">
      <label htmlFor={id}>{label}</label>
      <input id={id} type="number" step={step} value={value} disabled={disabled} onChange={(event) => onChange(Number(event.target.value))} />
      <span>{unit}</span>
    </div>
  );

  return (
    <div className="side-panel-tab-content">
      <section className="panel-section">
        <h2>{t('heatLoss.temperatures')}</h2>
        {field('hl-indoor', t('heatLoss.indoor'), indoorC, '°C', setDesignIndoorTempC)}
        {field('hl-outdoor', t('heatLoss.outdoor'), outdoorC, '°C', setOutdoorDesignTempC)}
        {field('hl-mean', t('heatLoss.meanAnnual'), thermal.meanAnnualTempC, '°C', (value) => setThermal({ meanAnnualTempC: value }), 0.5)}
      </section>

      <section className="panel-section">
        <h2>{t('heatLoss.envelope')}</h2>
        {field('hl-lambda', t('heatLoss.masonryLambda'), thermal.masonryLambda, 'W/mK', (value) => setThermal({ masonryLambda: value }), 0.01)}
        {field('hl-bridges', t('heatLoss.thermalBridges'), thermal.thermalBridgeU, 'W/m²K', (value) => setThermal({ thermalBridgeU: value }), 0.01)}
        <p className="info" style={{ fontSize: '0.75rem' }}>
          {t('heatLoss.masonryLambdaNote')} {t('heatLoss.envelopeNote')}
        </p>
      </section>

      <section className="panel-section">
        <h2>{t('heatLoss.ventilation')}</h2>
        <div className="setting-row">
          <label htmlFor="hl-vent">{t('heatLoss.ventilationKind')}</label>
          <select id="hl-vent" value={thermal.ventilation} onChange={(event) => setThermal({ ventilation: event.target.value as ThermalSettings['ventilation'] })}>
            <option value="mechanical">{t('heatLoss.mechanical')}</option>
            <option value="natural">{t('heatLoss.natural')}</option>
          </select>
        </div>
        {thermal.ventilation === 'natural' ? (
          field('hl-ach', t('heatLoss.airChange'), thermal.airChangePerH, '1/h', (value) => setThermal({ airChangePerH: value }), 0.1)
        ) : (
          <>
            {field('hl-recovery', t('heatLoss.heatRecovery'), thermal.heatRecoveryPct, '%', (value) => setThermal({ heatRecoveryPct: value }), 5)}
            <label className="export-drawing-checkbox">
              <input
                type="checkbox"
                checked={thermal.supplyAirflowM3h === null}
                onChange={(event) => setThermal({ supplyAirflowM3h: event.target.checked ? null : Math.round(designSupply) })}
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
              <td colSpan={3}>
                {t('heatLoss.ventilationLoss', { airflow: fmt(result.ventilation.effectiveM3h, 0) })}
              </td>
              <td>{fmt(result.ventilation.heatW, 0)}</td>
            </tr>
            <tr className="heat-loss-total">
              <td colSpan={3}>{t('heatLoss.total')}</td>
              <td>{fmt(result.totalW, 0)}</td>
            </tr>
          </tbody>
        </table>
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
        <button className="btn" disabled={roundedTotal <= 0 || roundedTotal === houseHeatLossW} onClick={() => setHouseHeatLossW(roundedTotal)}>
          <Check /> {roundedTotal === houseHeatLossW && roundedTotal > 0 ? t('heatLoss.inUse') : t('heatLoss.useForHeating', { watts: fmt(roundedTotal, 0) })}
        </button>
        <p className="info" style={{ fontSize: '0.75rem' }}>
          {t('heatLoss.useNote', { current: fmt(houseHeatLossW, 0) })}
        </p>
      </section>
    </div>
  );
}
