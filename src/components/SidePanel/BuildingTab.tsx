import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../state/store';
import { buildingQuantities } from '../../geometry/buildingQuantities';
import { FLOOR_INSULATION_MATERIALS, INSULATION_MATERIALS, PLINTH_INSULATION_MATERIALS, RING_BEAM_INSULATION_MATERIALS } from '../../types';
import type { FloorInsulationMaterial, InsulationMaterial, PlinthInsulationMaterial, RingBeamInsulationMaterial } from '../../types';
import { RING_BEAM_CONCRETE_LAMBDA } from '../../geometry/heatLoss';
import { insulationLambda } from '../../geometry/thermalConductivity';
import { ceilingSlopeFactor, MAX_CEILING_SLOPE_DEG } from '../../state/construction';
import NumberInput from '../NumberInput';

const DEFAULT_THICKNESS_MM = 100;
/** Insulation first put in front of a ring beam, mm: a common thickness for one set into the wall's line. */
const DEFAULT_RING_BEAM_INSULATION_MM = 80;
const DEFAULT_CEILING_THICKNESS_MM = 250;

/**
 * The building's own parameters, apart from its walls: wall height, the plinth with its
 * insulation, the insulation under the floor and on the ceiling with the areas it covers, and which way north is.
 */
export default function BuildingTab() {
  const { t, i18n } = useTranslation();
  const construction = useStore((state) => state.construction);
  const walls = useStore((state) => state.walls);
  const updateConstruction = useStore((state) => state.updateConstruction);
  const openings = useStore((state) => state.openings);
  const quantities = useMemo(() => buildingQuantities(walls, construction, openings), [walls, construction, openings]);
  const number = (value: number, digits = 2) =>
    new Intl.NumberFormat(i18n.resolvedLanguage ?? 'en', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);

  const { floorInsulation, plinthInsulation, ceiling, ringBeam } = construction;

  return (
    <div className="side-panel-tab-content">
      <section className="panel-section">
        <h2>{t('building.heights')}</h2>
        <div className="setting-row">
          <label htmlFor="wall-height">{t('building.wallHeight')}</label>
          <NumberInput
            id="wall-height"
            type="number"
            min={500}
            max={10000}
            step={50}
            value={construction.wallHeightMm}
            onChange={(event) => updateConstruction({ wallHeightMm: Number(event.target.value) })}
          />
          <span>mm</span>
        </div>
      </section>

      <section className="panel-section">
        <h2>{t('building.plinth')}</h2>
        <div className="setting-row">
          <label htmlFor="sokl-height">{t('building.soklHeight')}</label>
          <NumberInput
            id="sokl-height"
            type="number"
            min={0}
            step={10}
            value={construction.soklHeightMm}
            onChange={(event) => updateConstruction({ soklHeightMm: Number(event.target.value) })}
          />
          <span>mm</span>
        </div>
        <div className="setting-row">
          <label htmlFor="plinth-insulation">{t('building.insulationType')}</label>
          <select
            id="plinth-insulation"
            value={plinthInsulation?.material ?? 'none'}
            onChange={(event) =>
              updateConstruction({
                plinthInsulation:
                  event.target.value === 'none'
                    ? null
                    : {
                        material: event.target.value as PlinthInsulationMaterial,
                        thicknessMm: plinthInsulation?.thicknessMm ?? DEFAULT_THICKNESS_MM,
                      },
              })
            }
          >
            <option value="none">{t('building.none')}</option>
            {PLINTH_INSULATION_MATERIALS.map((material) => (
              <option key={material} value={material}>
                {t(`insulationMaterial.${material}`)}
              </option>
            ))}
          </select>
        </div>
        {plinthInsulation && (
          <>
            <div className="setting-row">
              <label htmlFor="plinth-thickness">{t('building.thickness')}</label>
              <NumberInput
                id="plinth-thickness"
                type="number"
                min={5}
                step={10}
                value={plinthInsulation.thicknessMm}
                onChange={(event) =>
                  updateConstruction({
                    plinthInsulation: { material: plinthInsulation.material, thicknessMm: Number(event.target.value) },
                  })
                }
              />
              <span>mm</span>
            </div>
            <div className="setting-row">
              <label htmlFor="plinth-lambda">λ</label>
              <NumberInput
                id="plinth-lambda"
                type="number"
                min={0.01}
                step={0.001}
                value={insulationLambda(plinthInsulation)}
                onChange={(event) =>
                  updateConstruction({ plinthInsulation: { ...plinthInsulation, lambda: Number(event.target.value) } })
                }
              />
              <span>W/mK</span>
            </div>
          </>
        )}
        {quantities.plinthInsulation && (
          <>
            <div className="setting-row">
              <label>{t('building.plinthArea')}</label>
              <span>{number(quantities.plinthInsulation.areaM2)} m²</span>
            </div>
            <div className="setting-row">
              <label>{t('building.volume')}</label>
              <span>{number(quantities.plinthInsulation.volumeM3)} m³</span>
            </div>
          </>
        )}
        <p className="info" style={{ fontSize: '0.75rem' }}>
          {t('building.soklNote')}
        </p>
      </section>

      <section className="panel-section">
        <h2>{t('building.ringBeam')}</h2>
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', margin: '4px 0 8px', fontSize: '0.85rem' }}>
          <input
            type="checkbox"
            checked={ringBeam !== null}
            onChange={(event) => updateConstruction({ ringBeam: event.target.checked ? {} : null })}
          />
          {t('building.ringBeamOn')}
        </label>
        {ringBeam && (
          <>
            <div className="setting-row">
              <label htmlFor="ring-beam-height">{t('building.ringBeamHeight')}</label>
              <NumberInput
                id="ring-beam-height"
                type="number"
                min={50}
                step={10}
                value={ringBeam.heightMm}
                onChange={(event) => updateConstruction({ ringBeam: { heightMm: Number(event.target.value) } })}
              />
              <span>mm</span>
            </div>
            <div className="setting-row">
              <label htmlFor="ring-beam-insulation">{t('building.ringBeamInsulation')}</label>
              <select
                id="ring-beam-insulation"
                value={ringBeam.insulation?.material ?? 'none'}
                onChange={(event) =>
                  updateConstruction({
                    ringBeam: {
                      insulation:
                        event.target.value === 'none'
                          ? null
                          : {
                              material: event.target.value as RingBeamInsulationMaterial,
                              thicknessMm: ringBeam.insulation?.thicknessMm ?? DEFAULT_RING_BEAM_INSULATION_MM,
                            },
                    },
                  })
                }
              >
                <option value="none">{t('building.none')}</option>
                {RING_BEAM_INSULATION_MATERIALS.map((material) => (
                  <option key={material} value={material}>
                    {t(`insulationMaterial.${material}`)}
                  </option>
                ))}
              </select>
            </div>
            {ringBeam.insulation && (
              <>
                <div className="setting-row">
                  <label htmlFor="ring-beam-thickness">{t('building.thickness')}</label>
                  <NumberInput
                    id="ring-beam-thickness"
                    type="number"
                    min={5}
                    step={10}
                    value={ringBeam.insulation.thicknessMm}
                    onChange={(event) =>
                      updateConstruction({
                        ringBeam: { insulation: { material: ringBeam.insulation!.material, thicknessMm: Number(event.target.value) } },
                      })
                    }
                  />
                  <span>mm</span>
                </div>
                <div className="setting-row">
                  <label htmlFor="ring-beam-lambda">λ</label>
                  <NumberInput
                    id="ring-beam-lambda"
                    type="number"
                    min={0.01}
                    step={0.001}
                    value={insulationLambda(ringBeam.insulation)}
                    onChange={(event) =>
                      updateConstruction({ ringBeam: { insulation: { ...ringBeam.insulation!, lambda: Number(event.target.value) } } })
                    }
                  />
                  <span>W/mK</span>
                </div>
              </>
            )}
          </>
        )}
        <p className="info" style={{ fontSize: '0.75rem' }}>
          {t('building.ringBeamNote', { lambda: RING_BEAM_CONCRETE_LAMBDA })}
        </p>
      </section>

      <section className="panel-section">
        <h2>{t('building.floor')}</h2>
        <div className="setting-row">
          <label htmlFor="floor-insulation">{t('building.insulation')}</label>
          <select
            id="floor-insulation"
            value={floorInsulation?.material ?? 'none'}
            onChange={(event) =>
              updateConstruction({
                floorInsulation:
                  event.target.value === 'none'
                    ? null
                    : {
                        material: event.target.value as FloorInsulationMaterial,
                        thicknessMm: floorInsulation?.thicknessMm ?? DEFAULT_THICKNESS_MM,
                      },
              })
            }
          >
            <option value="none">{t('building.none')}</option>
            {FLOOR_INSULATION_MATERIALS.map((material) => (
              <option key={material} value={material}>
                {t(`insulationMaterial.${material}`)}
              </option>
            ))}
          </select>
        </div>
        {floorInsulation && (
          <>
            <div className="setting-row">
              <label htmlFor="floor-thickness">{t('building.thickness')}</label>
              <NumberInput
                id="floor-thickness"
                type="number"
                min={5}
                step={10}
                value={floorInsulation.thicknessMm}
                onChange={(event) =>
                  updateConstruction({
                    floorInsulation: { material: floorInsulation.material, thicknessMm: Number(event.target.value) },
                  })
                }
              />
              <span>mm</span>
            </div>
            <div className="setting-row">
              <label htmlFor="floor-lambda">λ</label>
              <NumberInput
                id="floor-lambda"
                type="number"
                min={0.01}
                step={0.001}
                value={insulationLambda(floorInsulation)}
                onChange={(event) =>
                  updateConstruction({ floorInsulation: { ...floorInsulation, lambda: Number(event.target.value) } })
                }
              />
              <span>W/mK</span>
            </div>
          </>
        )}
        <div className="setting-row">
          <label>{t('building.floorArea')}</label>
          <span>{number(quantities.floorAreaM2)} m²</span>
        </div>
        {!quantities.enclosed && walls.length > 0 && (
          <p className="info" style={{ fontSize: '0.75rem' }}>
            {t('building.notEnclosed')}
          </p>
        )}
        {quantities.floorInsulation && (
          <div className="setting-row">
            <label>{t('building.volume')}</label>
            <span>{number(quantities.floorInsulation.volumeM3)} m³</span>
          </div>
        )}
      </section>

      <section className="panel-section">
        <h2>{t('building.ceiling')}</h2>
        <label className="export-drawing-checkbox">
          <input
            type="checkbox"
            checked={ceiling.areaSqM === null}
            onChange={(event) =>
              updateConstruction({
                ceiling: { areaSqM: event.target.checked ? null : Math.round(quantities.floorAreaM2 * 100) / 100 },
              })
            }
          />
          {t('building.ceilingAreaAuto')}
        </label>
        <div className="setting-row">
          <label htmlFor="ceiling-area">{t('building.ceilingArea')}</label>
          <NumberInput
            id="ceiling-area"
            type="number"
            min={0}
            step={0.5}
            disabled={ceiling.areaSqM === null}
            value={ceiling.areaSqM === null ? Math.round(quantities.ceilingAreaM2 * 100) / 100 : ceiling.areaSqM}
            onChange={(event) => updateConstruction({ ceiling: { areaSqM: Number(event.target.value) } })}
          />
          <span>m²</span>
        </div>
        <div className="setting-row">
          <label htmlFor="ceiling-slope">{t('building.ceilingSlope')}</label>
          <NumberInput
            id="ceiling-slope"
            type="number"
            min={0}
            max={MAX_CEILING_SLOPE_DEG}
            step={1}
            value={ceiling.slopeDeg}
            onChange={(event) => updateConstruction({ ceiling: { slopeDeg: Number(event.target.value) } })}
          />
          <span>°</span>
        </div>
        {ceiling.slopeDeg > 0 && (
          <p className="info">
            {ceiling.areaSqM === null
              ? t('building.ceilingSlopeNote', {
                  factor: number(ceilingSlopeFactor(construction)),
                  plan: number(quantities.floorAreaM2),
                  area: number(quantities.ceilingAreaM2),
                })
              : t('building.ceilingSlopeManual')}
          </p>
        )}
        <div className="setting-row">
          <label htmlFor="ceiling-insulation">{t('building.insulation')}</label>
          <select
            id="ceiling-insulation"
            value={ceiling.insulation?.material ?? 'none'}
            onChange={(event) =>
              updateConstruction({
                ceiling: {
                  insulation:
                    event.target.value === 'none'
                      ? null
                      : {
                          material: event.target.value as InsulationMaterial,
                          thicknessMm: ceiling.insulation?.thicknessMm ?? DEFAULT_CEILING_THICKNESS_MM,
                        },
                },
              })
            }
          >
            <option value="none">{t('building.none')}</option>
            {INSULATION_MATERIALS.map((material) => (
              <option key={material} value={material}>
                {t(`insulationMaterial.${material}`)}
              </option>
            ))}
          </select>
        </div>
        {ceiling.insulation && (
          <>
            <div className="setting-row">
              <label htmlFor="ceiling-thickness">{t('building.thickness')}</label>
              <NumberInput
                id="ceiling-thickness"
                type="number"
                min={5}
                step={10}
                value={ceiling.insulation.thicknessMm}
                onChange={(event) =>
                  updateConstruction({
                    ceiling: {
                      insulation: { material: ceiling.insulation!.material, thicknessMm: Number(event.target.value) },
                    },
                  })
                }
              />
              <span>mm</span>
            </div>
            <div className="setting-row">
              <label htmlFor="ceiling-lambda">λ</label>
              <NumberInput
                id="ceiling-lambda"
                type="number"
                min={0.01}
                step={0.001}
                value={insulationLambda(ceiling.insulation)}
                onChange={(event) =>
                  updateConstruction({
                    ceiling: { insulation: { ...ceiling.insulation!, lambda: Number(event.target.value) } },
                  })
                }
              />
              <span>W/mK</span>
            </div>
          </>
        )}
        {quantities.ceilingInsulation && (
          <div className="setting-row">
            <label>{t('building.volume')}</label>
            <span>{number(quantities.ceilingInsulation.volumeM3)} m³</span>
          </div>
        )}
      </section>

      <section className="panel-section">
        <h2>{t('building.orientation')}</h2>
        <div className="setting-row">
          <label htmlFor="north-offset">{t('building.northOffset')}</label>
          <NumberInput
            id="north-offset"
            type="number"
            min={0}
            max={359}
            step={1}
            value={Math.round(construction.northOffsetDeg * 10) / 10}
            onChange={(event) => updateConstruction({ northOffsetDeg: Number(event.target.value) })}
          />
          <span>°</span>
          <svg width="44" height="44" viewBox="-22 -22 44 44" role="img" aria-label={t('building.northOffset')}>
            <circle r="19" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <g transform={`rotate(${construction.northOffsetDeg})`}>
              <polygon points="0,-17 5,6 0,2" fill="currentColor" />
              <polygon points="0,-17 -5,6 0,2" fill="none" stroke="currentColor" strokeWidth="1" />
            </g>
          </svg>
        </div>
        <p className="info" style={{ fontSize: '0.75rem' }}>
          {t('building.northNote')}
        </p>
      </section>
    </div>
  );
}
