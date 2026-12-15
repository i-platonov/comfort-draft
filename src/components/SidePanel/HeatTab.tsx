import { Flame, Home, Thermometer, TriangleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useRoomHeatOutputs } from '../../state/useRoomHeatOutputs';
import { useStore } from '../../state/store';
import {
  MAX_FLOOR_OUTPUT_W_PER_M2,
  MAX_PRACTICAL_FLOW_LPM_PER_100M,
  MIN_PRACTICAL_FLOW_LPM_PER_100M,
  PIPE_WALL_MM,
  pipeLitresPerMetre,
  requiredFlowLpmPer100m,
  zoneFlowLpm,
} from '../../geometry/heat';
import { mm2ToSquareMeters } from '../../geometry/length';
import { heatingTotals, zoneFloor, zoneMaxPracticalOutputW, zonePipeLengthM, zoneQuantities } from '../../geometry/quantities';
import { floorOutputAtFlowW } from '../../geometry/floorEmission';
import EditableSelect from './EditableSelect';
import { isPointInPolygon } from '../../geometry/ventZones';
import { isShort } from '../../geometry/roomVentilation';

const TARGET_TEMP_PRESETS = [18, 19, 20, 21, 22, 24];
const WEIGHT_PRESETS = [0.7, 1, 1.3, 1.5];
const HOUSE_LOSS_PRESETS = [3000, 5000, 8000, 10000, 15000];
const SHARE_PRESETS = [25, 50, 75, 100];
const DESIGN_INDOOR_PRESETS = [20, 21, 22];

export default function HeatTab() {
  const { t } = useTranslation();
  const {
    zones,
    supplyTempC,
    returnTempC,
    outdoorDesignTempC,
    houseHeatLossW,
    designIndoorTempC,
    floorHeatingSharePct,
    pipeOuterDiameterMm,
    setSupplyTempC,
    setReturnTempC,
    setOutdoorDesignTempC,
    setHouseHeatLossW,
    setDesignIndoorTempC,
    setFloorHeatingSharePct,
    updateZoneHeatDemand,
    applyRequiredFlow,
    highlightedRoomId,
    setHighlightedRoomId,
    roomDefinitions,
    updateRoomDefinition,
  } = useStore();
  // Picking a room in the output list picks out its zones in the plan; picking it again lets go.
  const toggleRoomHighlight = (id: string) => setHighlightedRoomId(highlightedRoomId === id ? null : id);
  // A room picked from its callout in the plan is brought into view here.
  useEffect(() => {
    if (!highlightedRoomId) return;
    document
      .querySelector(`.room-card[data-room-id="${CSS.escape(highlightedRoomId)}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [highlightedRoomId]);

  const deltaT = Math.max(0, supplyTempC - returnTempC);
  // What each zone has to deliver (from the heat loss of the room it is in when the walls enclose rooms,
  // else from the house figure), and per room what it needs against what its zones deliver at their current flow.
  const { demand, rooms: roomOutputs, zonesOutsideRooms, leaderElsewhereW, roomTempsC } = useRoomHeatOutputs();
  const requiredByZone = demand.requiredW;
  const roomLabel = (room: { name: string; named: boolean }) => (room.named ? room.name : t('heatLoss.roomNumber', { number: room.name }));
  const roomsNeedW = roomOutputs.reduce((sum, row) => sum + row.requiredW, 0);
  // Output beyond a room's need doesn't cover another room's, so coverage counts each room up to its need.
  const roomsCoveredW = roomOutputs.reduce((sum, row) => sum + Math.min(row.deliveredW, row.requiredW), 0);
  // A zone's card: what it gives at its flow, what it has to give and the flow that would do it.
  const zoneCard = (index: number) => {
    const zone = zones[index];
    const floor = zoneFloor(zone, roomTempsC[index]);
    const { flowLpm, heatW, wPerM2, pipeLengthM } = zoneQuantities(zone, { supplyTempC, returnTempC }, roomTempsC[index]);
    const areaM2 = mm2ToSquareMeters(zone.areaMm2);
    const requiredW = requiredByZone[index] ?? 0;
    const requiredWPerM2 = areaM2 > 0 ? requiredW / areaM2 : 0;
    const rate = requiredW > 0 ? requiredFlowLpmPer100m(requiredW, zonePipeLengthM(zone), supplyTempC, returnTempC, floor) : null;
    // What the zone can give at the highest practical flow, and what of that the floor lets through.
    const pipeM = zonePipeLengthM(zone);
    const practicalMaxW = zoneMaxPracticalOutputW(zone, { supplyTempC, returnTempC }, roomTempsC[index]);
    const floorPracticalW = floorOutputAtFlowW(floor, zoneFlowLpm(pipeM, MAX_PRACTICAL_FLOW_LPM_PER_100M), supplyTempC);
    // Short of its room even at that flow (with rooms, as the demand worked it out); then it runs at that flow.
    const limited =
      requiredW > 0 && deltaT > 0 && pipeM > 0 && (demand.mode === 'rooms' ? demand.limited[index] : requiredW > floorPracticalW + 0.5);
    // Held by the floor (the water isn't warm enough for the room), or by how much heat the water can carry.
    const floorBound = floorPracticalW <= practicalMaxW + 0.5;
    const targetRate = limited ? MAX_PRACTICAL_FLOW_LPM_PER_100M : rate;
    const outOfRange = !limited && rate !== null && (rate < MIN_PRACTICAL_FLOW_LPM_PER_100M || rate > MAX_PRACTICAL_FLOW_LPM_PER_100M);
    const tooHot = requiredWPerM2 > MAX_FLOOR_OUTPUT_W_PER_M2;
    const inSync = targetRate !== null && Math.abs(targetRate - zone.flowLpmPer100m) < 0.01;
    const outsideRooms = demand.mode === 'rooms' && demand.roomOfZone[index] === null;
    return (
      <div key={zone.id} className="zone-card" style={{ borderLeftColor: zone.color, cursor: 'default' }}>
        <div className="zone-card-header">
          <span className="zone-name">{zone.name}</span>
          <span className="zone-name">{heatW.toFixed(0)} W</span>
        </div>
        <p className="info">
          {t('heatTab.zoneSummary', {
            flow: flowLpm.toFixed(2),
            rate: zone.flowLpmPer100m.toFixed(1),
            wPerM2: wPerM2.toFixed(0),
            length: pipeLengthM.toFixed(1),
          })}
        </p>
        {leaderElsewhereW[index] >= 0.5 && (
          <p className="info">{t('heatTab.zoneLeaderElsewhere', { watts: leaderElsewhereW[index].toFixed(0) })}</p>
        )}
        {/* Without rooms the house figure is shared out by zone, at each zone's own temperature and weight. */}
        {demand.mode === 'house' && (
          <>
            <div className="zone-spacing zone-spacing-wide">
              <label>{t('heatTab.targetRoomTemp')}</label>
              <div className="spacing-presets">
                <EditableSelect
                  value={zone.targetRoomTempC}
                  presets={TARGET_TEMP_PRESETS}
                  min={5}
                  max={30}
                  onChange={(value) => updateZoneHeatDemand(zone.id, { targetRoomTempC: value })}
                />
                <span>°C</span>
              </div>
            </div>
            <div className="zone-spacing zone-spacing-wide">
              <label>{t('heatTab.heatLossWeight')}</label>
              <div className="spacing-presets">
                <EditableSelect
                  value={zone.heatLossWeight}
                  presets={WEIGHT_PRESETS}
                  min={0}
                  max={5}
                  onChange={(value) => updateZoneHeatDemand(zone.id, { heatLossWeight: value })}
                />
                <span>×</span>
              </div>
            </div>
          </>
        )}
        {outsideRooms ? (
          <p className="info">{t('heatTab.zoneInNoRoom')}</p>
        ) : (
          <>
            <p className="info">
              {limited
                ? t('heatTab.zoneLimited', {
                    max: practicalMaxW.toFixed(0),
                    rate: MAX_PRACTICAL_FLOW_LPM_PER_100M.toFixed(2),
                    current: zone.flowLpmPer100m.toFixed(2),
                  })
                : rate === null
                ? t(
                    // With rooms, nothing to give means its room is already covered (by passing leaders) or loses no heat.
                    demand.mode === 'rooms' && requiredW <= 0 && zonePipeLengthM(zone) > 0
                      ? 'heatTab.zoneNothingNeeded'
                      : 'heatTab.requiredFlowUnavailable',
                  )
                : t('heatTab.requiredFlowSummary', {
                    watts: requiredW.toFixed(0),
                    wPerM2: requiredWPerM2.toFixed(0),
                    rate: rate.toFixed(2),
                    current: zone.flowLpmPer100m.toFixed(2),
                  })}
            </p>
            {limited && (
              <p className="warning">
                <TriangleAlert />{' '}
                {floorBound
                  ? t('heatTab.supplyTooLowForRoom', {
                      supply: supplyTempC.toFixed(1),
                      room: roomTempsC[index].toFixed(1),
                      rate: MAX_PRACTICAL_FLOW_LPM_PER_100M,
                      max: floorPracticalW.toFixed(0),
                    })
                  : t('heatTab.limitedByFlow', { rate: MAX_PRACTICAL_FLOW_LPM_PER_100M, max: practicalMaxW.toFixed(0) })}
              </p>
            )}
            {tooHot && <p className="warning"><TriangleAlert /> {t('heatTab.requiredOutputTooHigh', { max: MAX_FLOOR_OUTPUT_W_PER_M2 })}</p>}
            {outOfRange && <p className="warning"><TriangleAlert /> {t('heatTab.requiredFlowOutOfRange', { min: MIN_PRACTICAL_FLOW_LPM_PER_100M, max: MAX_PRACTICAL_FLOW_LPM_PER_100M })}</p>}
            <div className="zone-card-actions">
              <button className="btn btn-primary" disabled={targetRate === null || inSync} onClick={() => applyRequiredFlow([zone.id])}>
                {t('heatTab.applyFlow')}
              </button>
            </div>
          </>
        )}
      </div>
    );
  };
  const { totalHeatW, totalFlowLpm, totalPipeM, totalVolumeL } = heatingTotals(
    zones,
    { supplyTempC, returnTempC },
    pipeOuterDiameterMm,
    roomTempsC,
  );

  return (
    <div className="side-panel-tab-content">
      <section className="panel-section">
        <h2><Thermometer /> {t('heatTab.flowWater')}</h2>

        <div className="slider-row">
          <div className="slider-row-label">
            <label>{t('heatTab.supplyTemp')}</label>
            <span className="slider-value">{supplyTempC.toFixed(1)}°C</span>
          </div>
          <input
            type="range"
            min={20}
            max={60}
            step={0.5}
            value={supplyTempC}
            onChange={(event) => setSupplyTempC(Number(event.target.value))}
          />
        </div>

        <div className="slider-row">
          <div className="slider-row-label">
            <label>{t('heatTab.returnTemp')}</label>
            <span className="slider-value">{returnTempC.toFixed(1)}°C</span>
          </div>
          <input
            type="range"
            min={15}
            max={55}
            step={0.5}
            value={returnTempC}
            onChange={(event) => setReturnTempC(Number(event.target.value))}
          />
        </div>

        {deltaT === 0 && <p className="warning"><TriangleAlert /> {t('heatTab.returnBelowSupplyWarning')}</p>}
        <p className="info">{t('heatTab.deltaFormula', { deltaT: deltaT.toFixed(1) })}</p>
      </section>

      <section className="panel-section">
        <h2><Home /> {t('heatTab.requiredFlow')}</h2>
        <p className="info">{t(demand.mode === 'rooms' ? 'heatTab.requiredFlowNoteRooms' : 'heatTab.requiredFlowNote')}</p>

        <div className="slider-row">
          <div className="slider-row-label">
            <label>{t('heatTab.outdoorDesignTemp')}</label>
            <span className="slider-value">{outdoorDesignTempC.toFixed(0)}°C</span>
          </div>
          <input
            type="range"
            min={-30}
            max={10}
            step={1}
            value={outdoorDesignTempC}
            onChange={(event) => setOutdoorDesignTempC(Number(event.target.value))}
          />
        </div>

        {demand.mode === 'rooms' ? (
          <>
            <p className="info">
              <strong>{t('heatTab.coverageFromRooms', { pct: demand.coveragePct.toFixed(0) })}</strong>
            </p>
            <p className="info">{t('heatTab.coverageDetail', { covered: demand.coveredW.toFixed(0), building: demand.buildingW.toFixed(0) })}</p>
            {demand.uncoveredRooms.length > 0 && (
              <p className="info">{t('heatTab.uncoveredRooms', { rooms: demand.uncoveredRooms.map(roomLabel).join(', ') })}</p>
            )}
            <p className="info">{t('heatTab.roomsSourceNote')}</p>
          </>
        ) : (
          <>
        <div className="zone-spacing zone-spacing-wide">
          <label>{t('heatTab.houseHeatLoss')}</label>
          <div className="spacing-presets">
            <EditableSelect value={houseHeatLossW} presets={HOUSE_LOSS_PRESETS} min={0} max={100000} onChange={setHouseHeatLossW} />
            <span>W</span>
          </div>
        </div>
        <div className="zone-spacing zone-spacing-wide">
          <label>{t('heatTab.designIndoorTemp')}</label>
          <div className="spacing-presets">
            <EditableSelect value={designIndoorTempC} presets={DESIGN_INDOOR_PRESETS} min={10} max={30} onChange={setDesignIndoorTempC} />
            <span>°C</span>
          </div>
        </div>
        <div className="zone-spacing zone-spacing-wide">
          <label>{t('heatTab.floorHeatingShare')}</label>
          <div className="spacing-presets">
            <EditableSelect value={floorHeatingSharePct} presets={SHARE_PRESETS} min={0} max={100} onChange={setFloorHeatingSharePct} />
            <span>%</span>
          </div>
        </div>
          </>
        )}
        {demand.mode === 'house' && houseHeatLossW <= 0 && <p className="info">{t('heatTab.enterHouseHeatLoss')}</p>}
      </section>

      <section className="panel-section">
        <h2><Flame /> {t('heatTab.heatOutput')}</h2>
        {zones.length === 0 && <p className="info">{t('heatTab.noZones')}</p>}
        <p className="info">{t('heatTab.flowPerZoneNote')}</p>
        {demand.mode === 'rooms' ? (
          <div className="zone-list">
            {roomOutputs.map(({ room, zoneIndices, deliveredW, passingLeadersW, requiredW, coveragePct }) => {
              const definition = roomDefinitions.find((candidate) => isPointInPolygon(candidate.anchor, { points: room.polygon }));
              const picked = highlightedRoomId === room.id;
              return (
                <div
                  key={room.id}
                  data-room-id={room.id}
                  className={`zone-card room-card${picked ? ' selected' : ''}`}
                  onClick={(event) => {
                    // The card picks its room out in the plan, but not when a control in it is used.
                    if ((event.target as HTMLElement).closest('input, button, select, textarea, label, .editable-select')) return;
                    toggleRoomHighlight(room.id);
                  }}
                >
                  <div className="zone-card-header">
                    <button
                      type="button"
                      className="room-card-title zone-name"
                      aria-pressed={picked}
                      title={t('heatTab.roomHighlightTitle')}
                      onClick={() => toggleRoomHighlight(room.id)}
                    >
                      {roomLabel(room)}
                    </button>
                    <span className="zone-name">{t('heatTab.roomNeeds', { watts: requiredW.toFixed(0) })}</span>
                  </div>
                  {/* The room's own temperature, as in Construction → Rooms: what its heat loss is worked out at. */}
                  <div className="zone-spacing zone-spacing-wide">
                    <label>{t('heatTab.targetRoomTemp')}</label>
                    <div className="spacing-presets">
                      <EditableSelect
                        value={room.temperatureC}
                        presets={TARGET_TEMP_PRESETS}
                        min={5}
                        max={35}
                        onChange={(value) => updateRoomDefinition(definition?.anchor ?? room.labelPoint, { temperatureC: value }, definition?.id)}
                      />
                      <span>°C</span>
                    </div>
                  </div>
                  {zoneIndices.length === 0 && deliveredW < 0.5 ? (
                    <p className="warning">
                      <TriangleAlert /> {t('heatTab.roomNoHeating')}
                    </p>
                  ) : (
                    <>
                      <p className="info">
                        {t('heatTab.roomDelivered', { watts: deliveredW.toFixed(0), pct: coveragePct === null ? '–' : coveragePct.toFixed(0) })}
                      </p>
                      {passingLeadersW >= 0.5 && (
                        <p className="info">{t('heatTab.roomFromPassingLeaders', { watts: passingLeadersW.toFixed(0) })}</p>
                      )}
                      {isShort(deliveredW, requiredW) && (
                        <p className="warning">
                          <TriangleAlert /> {t('heatTab.roomShort', { watts: (requiredW - deliveredW).toFixed(0) })}
                        </p>
                      )}
                      {zoneIndices.length > 0 && <div className="zone-list">{zoneIndices.map((index) => zoneCard(index))}</div>}
                    </>
                  )}
                </div>
              );
            })}
            {zonesOutsideRooms.length > 0 && (
              <>
                <p className="info">{t('heatTab.zonesOutsideRooms')}</p>
                {zonesOutsideRooms.map((index) => zoneCard(index))}
              </>
            )}
          </div>
        ) : (
          <div className="zone-list">{zones.map((_, index) => zoneCard(index))}</div>
        )}
        {zones.length > 1 && (
          <div className="zone-list-actions">
            <button className="btn btn-secondary" onClick={() => applyRequiredFlow(null)}>{t('heatTab.applyFlowAll')}</button>
          </div>
        )}

        {demand.mode === 'rooms' && roomOutputs.length > 0 && (
          <div className="grand-total">
            <strong>
              {t('heatTab.roomsOutputTotal', {
                need: roomsNeedW.toFixed(0),
                delivered: totalHeatW.toFixed(0),
                pct: roomsNeedW > 0 ? ((roomsCoveredW / roomsNeedW) * 100).toFixed(0) : '–',
              })}
            </strong>
          </div>
        )}
        {zones.length > 0 && (
          <div className="grand-total">
            <strong>{t('heatTab.totalHeatOutput', { value: totalHeatW.toFixed(0) })}</strong>
            <br />
            <strong>{t('heatTab.totalFlowRequired', { value: totalFlowLpm.toFixed(2) })}</strong>
          </div>
        )}
        {zones.length > 0 && (
          <>
            <div className="grand-total">
              <strong>{t('heatTab.totalSystemVolume', { value: totalVolumeL.toFixed(1) })}</strong>
              <br />
              <strong>{t('heatTab.totalPipe', { value: totalPipeM.toFixed(1) })}</strong>
            </div>
          </>
        )}
        <p className="info">
          {t('heatTab.pipeInfo', {
            od: pipeOuterDiameterMm,
            wall: PIPE_WALL_MM,
            bore: pipeOuterDiameterMm - 2 * PIPE_WALL_MM,
            litresPerM: pipeLitresPerMetre(pipeOuterDiameterMm).toFixed(3),
          })}
        </p>
      </section>
    </div>
  );
}
