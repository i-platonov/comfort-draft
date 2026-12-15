import type { VentDeflector, Zone } from '../types';
import { MAX_PRACTICAL_FLOW_LPM_PER_100M, pipeVolumeLitres, zoneFlowLpm, zoneHeatOutputW } from './heat';
import { mm2ToSquareMeters, mmToMeters } from './length';
import type { FloorEmission } from './floorEmission';

/**
 * The quantities the side panel quotes and the drawing export prints. Both read them from
 * here, so a figure on a printed sheet can never disagree with the one on screen.
 */

/** A zone's whole tube length — its spiral plus the leader pair back to the manifold — in metres. */
export function zonePipeLengthM(zone: Pick<Zone, 'spiralLengthMm' | 'leaderLengthMm'>): number {
  return mmToMeters(zone.spiralLengthMm + zone.leaderLengthMm);
}

export interface FlowTemperatures {
  supplyTempC: number;
  returnTempC: number;
}

export interface ZoneQuantities {
  pipeLengthM: number;
  areaM2: number;
  flowLpm: number;
  heatW: number;
  /** Heat output per m² of floor; 0 for a zone with no area. */
  wPerM2: number;
}

/**
 * A zone's flow and output. Given the temperature of the room it heats, the output is held to
 * what the floor can pass on to that room (see `floorEmission.ts`); left out, it is what the water
 * gives up between supply and return alone.
 */
export function zoneQuantities(zone: Zone, temps: FlowTemperatures, roomTempC?: number): ZoneQuantities {
  const pipeLengthM = zonePipeLengthM(zone);
  const areaM2 = mm2ToSquareMeters(zone.areaMm2);
  const flowLpm = zoneFlowLpm(pipeLengthM, zone.flowLpmPer100m);
  const heatW = zoneHeatOutputW(
    pipeLengthM,
    zone.flowLpmPer100m,
    temps.supplyTempC,
    temps.returnTempC,
    roomTempC === undefined ? undefined : zoneFloor(zone, roomTempC),
  );
  return { pipeLengthM, areaM2, flowLpm, heatW, wPerM2: areaM2 > 0 ? heatW / areaM2 : 0 };
}

export interface HeatingTotals {
  /** Every metre of tube: the loops plus the leaders, which already cover both flow and return. */
  totalPipeM: number;
  totalFlowLpm: number;
  totalHeatW: number;
  totalAreaM2: number;
  totalVolumeL: number;
}

/**
 * The most a zone can give at the highest practical flow rate, W: held by the water's spread and,
 * given its room's temperature, by what the floor can pass on.
 */
export function zoneMaxPracticalOutputW(zone: Zone, temps: FlowTemperatures, roomTempC?: number): number {
  return zoneQuantities({ ...zone, flowLpmPer100m: MAX_PRACTICAL_FLOW_LPM_PER_100M }, temps, roomTempC).heatW;
}

/** A zone's floor, as `floorEmission.ts` takes it. */
export function zoneFloor(zone: Zone, roomTempC: number): FloorEmission {
  return { areaM2: mm2ToSquareMeters(zone.areaMm2), spacingMm: zone.spacingMm, roomTempC };
}

/** Totals over the zones; with each zone's room temperature (as `zones`), outputs are held to what the floors can give. */
export function heatingTotals(zones: Zone[], temps: FlowTemperatures, pipeOuterDiameterMm: number, roomTempsC?: readonly number[]): HeatingTotals {
  let totalPipeM = 0;
  let totalFlowLpm = 0;
  let totalHeatW = 0;
  let totalAreaM2 = 0;
  for (const [index, zone] of zones.entries()) {
    const q = zoneQuantities(zone, temps, roomTempsC?.[index]);
    totalPipeM += q.pipeLengthM;
    totalFlowLpm += q.flowLpm;
    totalHeatW += q.heatW;
    totalAreaM2 += q.areaM2;
  }
  return { totalPipeM, totalFlowLpm, totalHeatW, totalAreaM2, totalVolumeL: pipeVolumeLitres(totalPipeM, pipeOuterDiameterMm) };
}

export interface VentTotals {
  supplyCount: number;
  extractCount: number;
  totalSupplyM3h: number;
  totalExtractM3h: number;
  totalDuctLengthM: number;
}

export function ventTotals(deflectors: VentDeflector[]): VentTotals {
  const totals: VentTotals = { supplyCount: 0, extractCount: 0, totalSupplyM3h: 0, totalExtractM3h: 0, totalDuctLengthM: 0 };
  for (const deflector of deflectors) {
    if (deflector.ductType === 'supply') {
      totals.supplyCount += 1;
      totals.totalSupplyM3h += deflector.airflowM3h;
    } else {
      totals.extractCount += 1;
      totals.totalExtractM3h += deflector.airflowM3h;
    }
    totals.totalDuctLengthM += mmToMeters(deflector.ductLengthMm);
  }
  return totals;
}
