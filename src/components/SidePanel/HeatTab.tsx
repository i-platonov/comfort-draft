import { useMemo } from 'react';
import { Flame, Home, Thermometer, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFloorContext } from '../../state/useFloorContext';
import { otherFloorsZoneWeightM2 } from '../../state/floors';
import { useStore } from '../../state/store';
import {
  MAX_FLOOR_OUTPUT_W_PER_M2,
  MAX_PRACTICAL_FLOW_LPM_PER_100M,
  MIN_PRACTICAL_FLOW_LPM_PER_100M,
  PIPE_WALL_MM,
  pipeLitresPerMetre,
  requiredFlowLpmPer100m,
} from '../../geometry/heat';
import { zoneHeatDemand } from '../../geometry/zoneHeatDemand';
import { mm2ToSquareMeters } from '../../geometry/length';
import { heatingTotals, zonePipeLengthM, zoneQuantities } from '../../geometry/quantities';
import EditableSelect from './EditableSelect';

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
  } = useStore();

  const deltaT = Math.max(0, supplyTempC - returnTempC);
  // What each zone has to deliver: from the heat loss of the room it is in when the walls enclose rooms, else from the house figure.
  const walls = useStore((state) => state.walls);
  const openings = useStore((state) => state.openings);
  const skylights = useStore((state) => state.skylights);
  const deflectors = useStore((state) => state.deflectors);
  const ventZones = useStore((state) => state.ventZones);
  const roomDefinitions = useStore((state) => state.roomDefinitions);
  const construction = useStore((state) => state.construction);
  const floorContext = useFloorContext();
  const floors = useStore((state) => state.floors);
  const activeFloorId = useStore((state) => state.activeFloorId);
  const otherFloorData = useStore((state) => state.otherFloorData);
  const otherZonesWeight = useMemo(
    () => otherFloorsZoneWeightM2({ floors, activeFloorId, otherFloorData }),
    [floors, activeFloorId, otherFloorData],
  );
  const demand = useMemo(
    () =>
      zoneHeatDemand({
        zones,
        walls,
        openings,
        skylights,
        deflectors,
        ventZones,
        roomDefinitions,
        construction,
        designIndoorTempC,
        outdoorDesignTempC,
        houseHeatLossW,
        floorHeatingSharePct,
        floorContext,
        otherFloorsZoneWeightM2: otherZonesWeight,
      }),
    [zones, walls, openings, skylights, deflectors, ventZones, roomDefinitions, construction, designIndoorTempC, outdoorDesignTempC, houseHeatLossW, floorHeatingSharePct, floorContext, otherZonesWeight],
  );
  const requiredByZone = demand.requiredW;
  const roomLabel = (room: { name: string; named: boolean }) => (room.named ? room.name : t('heatLoss.roomNumber', { number: room.name }));
  // Heat output per room: what it needs (its heat loss) against what its zones deliver at their current flow.
  const roomOutputs =
    demand.mode === 'rooms'
      ? demand.rooms.map((room) => {
          const zoneIndices = zones.flatMap((_, index) => (demand.roomOfZone[index] === room ? [index] : []));
          const deliveredW = zoneIndices.reduce((sum, index) => sum + zoneQuantities(zones[index], { supplyTempC, returnTempC }).heatW, 0);
          const requiredW = Math.max(0, room.totalW);
          return { room, zoneIndices, deliveredW, requiredW, coveragePct: requiredW > 0 ? (deliveredW / requiredW) * 100 : null };
        })
      : [];
  const zonesOutsideRooms = demand.mode === 'rooms' ? zones.flatMap((_, index) => (demand.roomOfZone[index] === null ? [index] : [])) : [];
  const roomsNeedW = roomOutputs.reduce((sum, row) => sum + row.requiredW, 0);
  // Output beyond a room's need doesn't cover another room's, so coverage counts each room up to its need.
  const roomsCoveredW = roomOutputs.reduce((sum, row) => sum + Math.min(row.deliveredW, row.requiredW), 0);
  const zoneOutputCard = (zone: (typeof zones)[number]) => {
    const { flowLpm, heatW, wPerM2, pipeLengthM } = zoneQuantities(zone, { supplyTempC, returnTempC });
    return (
      <div key={zone.id} className="zone-card" style={{ borderLeftColor: zone.color, cursor: 'default' }}>
        <div className="zone-card-header">
          <span className="zone-name">{zone.name}</span>
          <span className="zone-name">{heatW.toFixed(0)} W</span>
        </div>
        <span className="info">
          {t('heatTab.zoneSummary', {
            flow: flowLpm.toFixed(2),
            rate: zone.flowLpmPer100m.toFixed(1),
            wPerM2: wPerM2.toFixed(0),
            length: pipeLengthM.toFixed(1),
          })}
        </span>
      </div>
    );
  };
  const { totalHeatW, totalFlowLpm, totalPipeM, totalVolumeL } = heatingTotals(
    zones,
    { supplyTempC, returnTempC },
    pipeOuterDiameterMm,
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

        <div className="zone-list">
          {zones.map((zone, index) => {
            const lengthM = zonePipeLengthM(zone);
            const areaM2 = mm2ToSquareMeters(zone.areaMm2);
            const requiredW = requiredByZone[index];
            const requiredWPerM2 = areaM2 > 0 ? requiredW / areaM2 : 0;
            const rate = requiredW > 0 ? requiredFlowLpmPer100m(requiredW, lengthM, supplyTempC, returnTempC) : null;
            const outOfRange =
              rate !== null && (rate < MIN_PRACTICAL_FLOW_LPM_PER_100M || rate > MAX_PRACTICAL_FLOW_LPM_PER_100M);
            const tooHot = requiredWPerM2 > MAX_FLOOR_OUTPUT_W_PER_M2;
            const inSync = rate !== null && Math.abs(rate - zone.flowLpmPer100m) < 0.01;
            return (
              <div key={zone.id} className="zone-card" style={{ borderLeftColor: zone.color, cursor: 'default' }}>
                <div className="zone-card-header">
                  <span className="zone-name">{zone.name}</span>
                  <span className="zone-name">{requiredW.toFixed(0)} W</span>
                </div>
                {demand.mode === 'rooms' && (
                  <span className="info">
                    {demand.roomOfZone[index]
                      ? t('heatTab.zoneInRoom', { room: roomLabel(demand.roomOfZone[index]!) })
                      : t('heatTab.zoneInNoRoom')}
                  </span>
                )}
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
                {/* The weight only matters where it shares something out: the house figure, or a room among its several zones. */}
                {(demand.mode === 'house' ||
                  (demand.roomOfZone[index] !== null &&
                    demand.roomOfZone.filter((room) => room === demand.roomOfZone[index]).length > 1)) && (
                <div className="zone-spacing zone-spacing-wide">
                  <label>{t(demand.mode === 'rooms' ? 'heatTab.heatLossWeightRoomShare' : 'heatTab.heatLossWeight')}</label>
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
                )}
                <span className="info">
                  {rate === null
                    ? t('heatTab.requiredFlowUnavailable')
                    : t('heatTab.requiredFlowSummary', {
                        wPerM2: requiredWPerM2.toFixed(0),
                        rate: rate.toFixed(2),
                        current: zone.flowLpmPer100m.toFixed(2),
                      })}
                </span>
                {tooHot && <p className="warning"><TriangleAlert /> {t('heatTab.requiredOutputTooHigh', { max: MAX_FLOOR_OUTPUT_W_PER_M2 })}</p>}
                {outOfRange && <p className="warning"><TriangleAlert /> {t('heatTab.requiredFlowOutOfRange', { min: MIN_PRACTICAL_FLOW_LPM_PER_100M, max: MAX_PRACTICAL_FLOW_LPM_PER_100M })}</p>}
                <button className="btn btn-primary" disabled={rate === null || inSync} onClick={() => applyRequiredFlow([zone.id])}>
                  {t('heatTab.applyFlow')}
                </button>
              </div>
            );
          })}
        </div>
        {zones.length > 1 && (
          <button className="btn btn-secondary" onClick={() => applyRequiredFlow(null)}>{t('heatTab.applyFlowAll')}</button>
        )}
      </section>

      <section className="panel-section">
        <h2><Flame /> {t('heatTab.heatOutput')}</h2>
        {zones.length === 0 && <p className="info">{t('heatTab.noZones')}</p>}
        <p className="info">{t('heatTab.flowPerZoneNote')}</p>
        {demand.mode === 'rooms' ? (
          <div className="zone-list">
            {roomOutputs.map(({ room, zoneIndices, deliveredW, requiredW, coveragePct }) => (
              <div
                key={room.id}
                className="zone-card"
                style={{ borderLeftColor: zoneIndices.length > 0 ? zones[zoneIndices[0]].color : 'var(--border-strong)', cursor: 'default' }}
              >
                <div className="zone-card-header">
                  <span className="zone-name">{roomLabel(room)}</span>
                  <span className="zone-name">{t('heatTab.roomNeeds', { watts: requiredW.toFixed(0) })}</span>
                </div>
                {zoneIndices.length === 0 ? (
                  <p className="warning">
                    <TriangleAlert /> {t('heatTab.roomNoHeating')}
                  </p>
                ) : (
                  <>
                    <span className="info">
                      {t('heatTab.roomDelivered', { watts: deliveredW.toFixed(0), pct: coveragePct === null ? '–' : coveragePct.toFixed(0) })}
                    </span>
                    {requiredW - deliveredW > requiredW * 0.05 && (
                      <p className="warning">
                        <TriangleAlert /> {t('heatTab.roomShort', { watts: (requiredW - deliveredW).toFixed(0) })}
                      </p>
                    )}
                    <div className="zone-list">{zoneIndices.map((index) => zoneOutputCard(zones[index]))}</div>
                  </>
                )}
              </div>
            ))}
            {zonesOutsideRooms.length > 0 && (
              <>
                <p className="info">{t('heatTab.zonesOutsideRooms')}</p>
                {zonesOutsideRooms.map((index) => zoneOutputCard(zones[index]))}
              </>
            )}
          </div>
        ) : (
          <div className="zone-list">{zones.map((zone) => zoneOutputCard(zone))}</div>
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
