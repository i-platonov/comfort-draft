import { forwardRef, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, RotateCw, Trash2, TriangleAlert } from 'lucide-react';
import { useStore } from '../../state/store';
import type { BoardType, CeilingSystem, CeilingZone, CwProfileSize } from '../../types';
import {
  COMMON_BATTEN_SPACINGS_MM,
  COMMON_BOARD_LENGTHS_MM,
  COMMON_BOARD_THICKNESSES_MM,
  COMMON_BOARD_WIDTHS_MM,
  COMMON_HANGER_SPACINGS_MM,
  COMMON_MAIN_PROFILE_SPACINGS_MM,
  computeCeilingLayout,
  defaultJointStaggerMm,
  fittedBattenSpacingMm,
  maxCwSpanMm,
  type CeilingWarning,
} from '../../geometry/drywallCeiling';
import EditableSelect from './EditableSelect';

interface Props {
  zone: CeilingZone;
  isSelected: boolean;
}

const mm2ToM2 = (mm2: number) => (mm2 / 1e6).toFixed(2);
const mmToM = (mm: number) => (mm / 1000).toFixed(2);

const CeilingZoneCard = forwardRef<HTMLDivElement, Props>(({ zone, isSelected }, ref) => {
  const { t } = useTranslation();
  const { selectCeilingZone, deleteCeilingZone, updateCeilingZone, setToolMode } = useStore();
  const layout = useMemo(() => computeCeilingLayout(zone), [zone]);

  const [editingName, setEditingName] = useState(false);
  const [nameValue, setNameValue] = useState(zone.name);

  const commitName = () => {
    const next = nameValue.trim() || zone.name;
    setNameValue(next);
    updateCeilingZone(zone.id, { name: next });
    setEditingName(false);
  };

  const update = (patch: Parameters<typeof updateCeilingZone>[1]) => updateCeilingZone(zone.id, patch);

  const setBattenSpacing = (value: number) => {
    // Keep the joint stagger in step with the batten spacing while it's still on its default.
    const followsDefault = zone.jointStaggerMm === defaultJointStaggerMm(zone.battenSpacingMm);
    update(
      followsDefault && value > 0
        ? { battenSpacingMm: value, jointStaggerMm: defaultJointStaggerMm(value) }
        : { battenSpacingMm: value },
    );
  };

  // isCd: any CD/UD build (hung on direct hangers); isTwoLevel: with main profiles above.
  // Changing the board size re-fits the batten spacing so board ends keep landing on a
  // batten — as long as the spacing is still the fitted one (a hand-typed spacing is kept).
  const setBoardSize = (patch: { boardLengthMm?: number; boardThicknessMm?: number }) => {
    const length = patch.boardLengthMm ?? zone.boardLengthMm;
    const thickness = patch.boardThicknessMm ?? zone.boardThicknessMm;
    const followsFit = zone.battenSpacingMm === fittedBattenSpacingMm(zone.boardLengthMm, zone.boardThicknessMm);
    if (!followsFit || !(length > 0) || !(thickness > 0)) {
      update(patch);
      return;
    }
    const battenSpacingMm = fittedBattenSpacingMm(length, thickness);
    update({ ...patch, battenSpacingMm, jointStaggerMm: defaultJointStaggerMm(battenSpacingMm) });
  };

  const isCd = zone.system !== 'cw-uw';
  const isTwoLevel = zone.system === 'cd-ud';
  const fullBoards = layout.boards.filter((p) => p.full).length;
  const cutBoards = layout.boards.length - fullBoards;
  const battenTotal = layout.battens.reduce((sum, s) => sum + s.lengthMm, 0) * (!isCd && zone.cwDoubled ? 2 : 1);
  const mainTotal = layout.mains.reduce((sum, s) => sum + s.lengthMm, 0);
  const perimeterTotal = layout.perimeter.reduce((sum, s) => sum + s.lengthMm, 0);

  const warningText = (warning: CeilingWarning) => {
    switch (warning.key) {
      case 'battenSpacingTooWide':
        return t('ceilingZoneCard.warnings.battenSpacingTooWide', { max: warning.max, thickness: zone.boardThicknessMm });
      case 'boardLengthNotMultiple':
        return t('ceilingZoneCard.warnings.boardLengthNotMultiple');
      case 'staggerTooSmall':
        return t('ceilingZoneCard.warnings.staggerTooSmall', { min: warning.min });
      case 'staggerNotMultiple':
        return t('ceilingZoneCard.warnings.staggerNotMultiple');
      case 'mainSpacingTooWide':
        return t('ceilingZoneCard.warnings.mainSpacingTooWide', { max: warning.max });
      case 'hangerSpacingTooWide':
        return t('ceilingZoneCard.warnings.hangerSpacingTooWide', { max: warning.max });
      case 'singleHangerSpacingTooWide':
        return t('ceilingZoneCard.warnings.singleHangerSpacingTooWide', { max: warning.max });
      case 'cwSpanTooLong':
        return t('ceilingZoneCard.warnings.cwSpanTooLong', { span: mmToM(warning.span), max: mmToM(warning.max) });
    }
  };

  return (
    <div
      ref={ref}
      className={`zone-card ${isSelected ? 'selected' : ''}`}
      onClick={() => selectCeilingZone(zone.id)}
      style={{ borderLeftColor: zone.color }}
    >
      <div className="zone-card-header">
        {editingName ? (
          <input
            autoFocus
            className="zone-name-input"
            value={nameValue}
            onChange={(e) => setNameValue(e.target.value)}
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitName();
              if (e.key === 'Escape') {
                setNameValue(zone.name);
                setEditingName(false);
              }
            }}
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <span className="zone-name" onDoubleClick={() => setEditingName(true)}>
            {zone.name}
          </span>
        )}
        <div className="zone-actions">
          <button
            className="btn-icon"
            title={t('ceilingZoneCard.rotateGrid')}
            onClick={(e) => {
              e.stopPropagation();
              update({ gridRotationDeg: zone.gridRotationDeg + 90 });
            }}
          >
            <RotateCw />
          </button>
          <button
            className="btn-icon"
            title={t('ceilingZoneCard.editBoundary')}
            onClick={(e) => {
              e.stopPropagation();
              selectCeilingZone(zone.id);
              setToolMode('editCeilingZoneBoundary');
            }}
          >
            <Pencil />
          </button>
          <button
            className="btn-icon btn-danger"
            title={t('ceilingZoneCard.deleteZone')}
            onClick={(e) => {
              e.stopPropagation();
              deleteCeilingZone(zone.id);
            }}
          >
            <Trash2 />
          </button>
        </div>
      </div>

      <div className="setting-row">
        <label>{t('ceilingZoneCard.system')}</label>
        <select
          className="zone-select"
          value={zone.system}
          onChange={(e) => update({ system: e.target.value as CeilingSystem })}
          onClick={(e) => e.stopPropagation()}
        >
          <option value="cd-ud">{t('ceilingZoneCard.systemCdUd')}</option>
          <option value="cd-single">{t('ceilingZoneCard.systemCdSingle')}</option>
          <option value="cw-uw">{t('ceilingZoneCard.systemCwUw')}</option>
        </select>
      </div>

      {!isCd && (
        <>
          <div className="setting-row">
            <label>{t('ceilingZoneCard.cwSize')}</label>
            <select
              className="zone-select"
              value={zone.cwSize}
              onChange={(e) => update({ cwSize: Number(e.target.value) as CwProfileSize })}
              onClick={(e) => e.stopPropagation()}
            >
              {[50, 75, 100].map((size) => (
                <option key={size} value={size}>
                  CW {size} / UW {size}
                </option>
              ))}
            </select>
          </div>
          <div className="setting-row">
            <label>{t('ceilingZoneCard.cwDoubled')}</label>
            <input
              type="checkbox"
              checked={zone.cwDoubled}
              onChange={(e) => update({ cwDoubled: e.target.checked })}
              onClick={(e) => e.stopPropagation()}
              style={{ width: 'auto' }}
            />
          </div>
          <p className="info">
            {t('ceilingZoneCard.cwSpan', {
              span: mmToM(layout.maxBattenSpanMm),
              max: mmToM(maxCwSpanMm(zone.cwSize, zone.cwDoubled)),
            })}
          </p>
        </>
      )}

      <div className="setting-row">
        <label title={t('ceilingZoneCard.battenSpacingHint')}>
          {isTwoLevel
            ? t('ceilingZoneCard.battenSpacing')
            : isCd
              ? t('ceilingZoneCard.cdSpacing')
              : t('ceilingZoneCard.cwSpacing')}
        </label>
        <EditableSelect value={zone.battenSpacingMm} presets={COMMON_BATTEN_SPACINGS_MM} min={100} onChange={setBattenSpacing} />
        <span>mm</span>
      </div>
      {isTwoLevel && (
        <div className="setting-row">
          <label title={t('ceilingZoneCard.mainSpacingHint')}>{t('ceilingZoneCard.mainSpacing')}</label>
          <EditableSelect
            value={zone.mainProfileSpacingMm}
            presets={COMMON_MAIN_PROFILE_SPACINGS_MM}
            min={100}
            onChange={(value) => update({ mainProfileSpacingMm: value })}
          />
          <span>mm</span>
        </div>
      )}
      {isCd && (
        <div className="setting-row">
          <label title={isTwoLevel ? t('ceilingZoneCard.hangerSpacingHint') : t('ceilingZoneCard.singleHangerSpacingHint')}>
            {t('ceilingZoneCard.hangerSpacing')}
          </label>
          <EditableSelect
            value={zone.hangerSpacingMm}
            presets={COMMON_HANGER_SPACINGS_MM}
            min={100}
            onChange={(value) => update({ hangerSpacingMm: value })}
          />
          <span>mm</span>
        </div>
      )}

      <div className="setting-row">
        <label title={t('ceilingZoneCard.boardTypeHint')}>{t('ceilingZoneCard.boardType')}</label>
        <select
          className="zone-select"
          value={zone.boardType}
          onChange={(e) => update({ boardType: e.target.value as BoardType })}
          onClick={(e) => e.stopPropagation()}
        >
          <option value="GKB">{t('ceilingZoneCard.boardTypeGkb')}</option>
          <option value="GKBI">{t('ceilingZoneCard.boardTypeGkbi')}</option>
        </select>
      </div>
      <div className="setting-row">
        <label>{t('ceilingZoneCard.boardLength')}</label>
        <EditableSelect
          value={zone.boardLengthMm}
          presets={COMMON_BOARD_LENGTHS_MM}
          min={100}
          onChange={(value) => setBoardSize({ boardLengthMm: value })}
        />
        <span>mm</span>
      </div>
      <div className="setting-row">
        <label>{t('ceilingZoneCard.boardWidth')}</label>
        <EditableSelect
          value={zone.boardWidthMm}
          presets={COMMON_BOARD_WIDTHS_MM}
          min={100}
          onChange={(value) => update({ boardWidthMm: value })}
        />
        <span>mm</span>
      </div>
      <div className="setting-row">
        <label>{t('ceilingZoneCard.boardThickness')}</label>
        <EditableSelect
          value={zone.boardThicknessMm}
          presets={COMMON_BOARD_THICKNESSES_MM}
          min={1}
          onChange={(value) => setBoardSize({ boardThicknessMm: value })}
        />
        <span>mm</span>
      </div>
      <div className="setting-row">
        <label title={t('ceilingZoneCard.jointStaggerHint')}>{t('ceilingZoneCard.jointStagger')}</label>
        <input
          type="number"
          min={0}
          step={zone.battenSpacingMm}
          value={zone.jointStaggerMm}
          onChange={(e) => update({ jointStaggerMm: Number(e.target.value) })}
          onClick={(e) => e.stopPropagation()}
          style={{ width: '70px' }}
        />
        <span>mm</span>
      </div>
      <div className="setting-row">
        <label>{t('ceilingZoneCard.ceilingHeight')}</label>
        <input
          type="number"
          min={1}
          step={10}
          value={zone.ceilingHeightMm}
          onChange={(e) => update({ ceilingHeightMm: Number(e.target.value) })}
          onClick={(e) => e.stopPropagation()}
          style={{ width: '70px' }}
        />
        <span>mm</span>
      </div>

      <div className="ceiling-zone-summary">
        <div>
          <span>{t('ceilingZoneCard.area')}</span>
          <strong>{mm2ToM2(layout.areaMm2)} m²</strong>
        </div>
        <div>
          <span>
            {isTwoLevel
              ? t('ceilingZoneCard.battens')
              : isCd
                ? t('ceilingZoneCard.cdProfiles')
                : t('ceilingZoneCard.cwProfiles')}
          </span>
          <strong>
            {layout.battens.length * (!isCd && zone.cwDoubled ? 2 : 1)} × · {mmToM(battenTotal)} m
          </strong>
        </div>
        {isTwoLevel && (
          <div>
            <span>{t('ceilingZoneCard.mains')}</span>
            <strong>
              {layout.mains.length} × · {mmToM(mainTotal)} m
            </strong>
          </div>
        )}
        {isCd && (
          <>
            <div>
              <span>{t('ceilingZoneCard.hangers')}</span>
              <strong>{layout.hangers.length}</strong>
            </div>
          </>
        )}
        <div>
          <span>{isCd ? t('ceilingZoneCard.perimeterUd') : t('ceilingZoneCard.perimeterUw')}</span>
          <strong>{mmToM(perimeterTotal)} m</strong>
        </div>
        <div>
          <span>{t('ceilingZoneCard.boardPieces')}</span>
          <strong>{t('ceilingZoneCard.boardPiecesValue', { full: fullBoards, cut: cutBoards })}</strong>
        </div>
      </div>

      {layout.warnings.map((warning) => (
        <p key={warning.key} className="warning">
          <TriangleAlert /> {warningText(warning)}
        </p>
      ))}
    </div>
  );
});

CeilingZoneCard.displayName = 'CeilingZoneCard';

export default CeilingZoneCard;
