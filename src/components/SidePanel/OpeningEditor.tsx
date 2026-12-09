import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { DOOR_TYPES } from '../../types';
import type { DoorType } from '../../types';
import { useStore } from '../../state/store';
import {
  doorSwing,
  hingeFor,
  hingeSeenFrom,
  openingHeightMm,
  openingSillMm,
  swingSideFor,
  swingTowards,
} from '../../geometry/openingDimensions';
import NumberInput from '../NumberInput';

/**
 * The settings of one door or window: kind, width, height and sill, and for a door its type, the
 * side it opens to and its hinge (or the way it slides). Shown under its row in the Openings tab.
 */
export default function OpeningEditor({ openingId }: { openingId: string }) {
  const { t } = useTranslation();
  const walls = useStore((state) => state.walls);
  const selectedOpening = useStore((state) => state.openings.find((opening) => opening.id === openingId)) ?? null;
  const updateOpeningKind = useStore((state) => state.updateOpeningKind);
  const updateOpeningWidth = useStore((state) => state.updateOpeningWidth);
  const updateOpeningDimensions = useStore((state) => state.updateOpeningDimensions);
  const updateOpeningSwing = useStore((state) => state.updateOpeningSwing);
  const updateOpeningDoorType = useStore((state) => state.updateOpeningDoorType);
  const deleteOpening = useStore((state) => state.deleteOpening);
  if (!selectedOpening) return null;
  const openingWall = walls.find((wall) => wall.id === selectedOpening.wallId) ?? null;

  return (
    <div className="opening-editor">
      <div className="setting-row">
        <select
          value={selectedOpening.kind}
          onChange={(event) => updateOpeningKind(selectedOpening.id, event.target.value as 'door' | 'window')}
        >
          <option value="door">{t('sidePanel.floorPlanExtraction.door')}</option>
          <option value="window">{t('sidePanel.floorPlanExtraction.window')}</option>
        </select>
        <button
          className="btn btn-secondary"
          title={t('sidePanel.floorPlanExtraction.deleteOpening')}
          onClick={() => deleteOpening(selectedOpening.id)}
        >
          <Trash2 />
        </button>
      </div>
      <div className="setting-row">
        <label>{t('sidePanel.floorPlanExtraction.openingWidth')}</label>
        <NumberInput
          type="number"
          min={100}
          step={50}
          value={Math.round(selectedOpening.widthMm)}
          onChange={(event) => updateOpeningWidth(selectedOpening.id, Number(event.target.value))}
        />
        <span>mm</span>
      </div>
      <div className="setting-row">
        <label>{t('sidePanel.floorPlanExtraction.openingHeight')}</label>
        <NumberInput
          type="number"
          min={100}
          step={50}
          value={openingHeightMm(selectedOpening)}
          onChange={(event) => updateOpeningDimensions(selectedOpening.id, { heightMm: Number(event.target.value) })}
        />
        <span>mm</span>
      </div>
      <div className="setting-row">
        <label>{t('sidePanel.floorPlanExtraction.openingSill')}</label>
        <NumberInput
          type="number"
          min={0}
          step={50}
          value={openingSillMm(selectedOpening)}
          onChange={(event) => updateOpeningDimensions(selectedOpening.id, { sillMm: Number(event.target.value) })}
        />
        <span>mm</span>
      </div>
      {selectedOpening.kind === 'door' && (
        <div className="setting-row">
          <label>{t('sidePanel.floorPlanExtraction.doorType')}</label>
          <select
            value={selectedOpening.doorType ?? 'swing'}
            onChange={(event) => updateOpeningDoorType(selectedOpening.id, event.target.value as DoorType)}
          >
            {DOOR_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`sidePanel.floorPlanExtraction.doorTypes.${type}`)}
              </option>
            ))}
          </select>
        </div>
      )}
      {selectedOpening.kind === 'door' && selectedOpening.doorType === 'opening' && (
        <p className="info" style={{ fontSize: '0.75rem' }}>
          {t('sidePanel.floorPlanExtraction.portalNote')}
        </p>
      )}
      {selectedOpening.kind === 'door' && openingWall && selectedOpening.doorType !== 'opening' && (
        <>
          {
            <div className="setting-row">
              <label>
                {t(
                  selectedOpening.doorType === 'sliding'
                    ? 'sidePanel.floorPlanExtraction.slidesOnSide'
                    : selectedOpening.doorType === 'pocket'
                      ? 'sidePanel.floorPlanExtraction.pocketViewedFrom'
                      : 'sidePanel.floorPlanExtraction.doorOpens',
                )}
              </label>
              <select
                value={swingTowards(openingWall, walls, doorSwing(selectedOpening).side)}
                onChange={(event) =>
                  updateOpeningSwing(selectedOpening.id, {
                    swingSide: swingSideFor(openingWall, walls, event.target.value as 'inside' | 'outside'),
                    // Keep the hinge on the same hand, as seen from the new side.
                    hinge: hingeFor(
                      openingWall,
                      swingSideFor(openingWall, walls, event.target.value as 'inside' | 'outside'),
                      hingeSeenFrom(openingWall, doorSwing(selectedOpening)),
                    ),
                  })
                }
              >
                <option value="inside">{t('sidePanel.floorPlanExtraction.opensInside')}</option>
                <option value="outside">{t('sidePanel.floorPlanExtraction.opensOutside')}</option>
              </select>
            </div>
          }
          <div className="setting-row">
            <label>
              {t(
                selectedOpening.doorType === 'sliding' || selectedOpening.doorType === 'pocket'
                  ? 'sidePanel.floorPlanExtraction.slidesToward'
                  : 'sidePanel.floorPlanExtraction.doorHinge',
              )}
            </label>
            <select
              value={hingeSeenFrom(openingWall, doorSwing(selectedOpening))}
              onChange={(event) =>
                updateOpeningSwing(selectedOpening.id, {
                  hinge: hingeFor(openingWall, doorSwing(selectedOpening).side, event.target.value as 'left' | 'right'),
                })
              }
            >
              <option value="left">{t('sidePanel.floorPlanExtraction.hingeLeft')}</option>
              <option value="right">{t('sidePanel.floorPlanExtraction.hingeRight')}</option>
            </select>
          </div>
          <p className="info" style={{ fontSize: '0.75rem' }}>
            {t(
              selectedOpening.doorType === 'pocket'
                ? 'sidePanel.floorPlanExtraction.pocketNote'
                : selectedOpening.doorType === 'sliding'
                  ? 'sidePanel.floorPlanExtraction.slidingNote'
                  : 'sidePanel.floorPlanExtraction.hingeNote',
            )}
          </p>
        </>
      )}
    </div>
  );
}
