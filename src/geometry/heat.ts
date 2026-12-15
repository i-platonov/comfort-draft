import { floorOutputAtFlowW, flowForFloorOutputLpm, type FloorEmission } from './floorEmission';

/**
 * Heat carried away from the flow water as it cools from supply to return
 * temperature: Q = mass flow x specific heat x delta-T. Water is treated as
 * a constant 1 kg/L, cp = 4186 J/(kg*K), which is accurate enough over
 * typical underfloor-heating temperature ranges for this estimate.
 */
const WATER_HEAT_CONSTANT = 4186 / 60; // W per (L/min * K)

/** A zone's loop flow rate, scaled from a system-wide rate-per-100m by its own pipe length. */
export function zoneFlowLpm(pipeLengthM: number, flowLpmPer100m: number): number {
  return (pipeLengthM / 100) * flowLpmPer100m;
}

/**
 * Heat output (W) of a single zone's loop, given its own flow rate and the shared supply/return
 * delta-T. Given the floor (`floor`), never more than the floor can pass on to its room at that flow
 * (see `floorOutputAtFlowW`): nothing once the supply is no warmer than the room.
 */
export function zoneHeatOutputW(
  pipeLengthM: number,
  flowLpmPer100m: number,
  supplyTempC: number,
  returnTempC: number,
  floor?: FloorEmission,
): number {
  const deltaT = Math.max(0, supplyTempC - returnTempC);
  const flowLpm = zoneFlowLpm(pipeLengthM, flowLpmPer100m);
  const waterW = flowLpm * deltaT * WATER_HEAT_CONSTANT;
  return floor ? Math.min(waterW, floorOutputAtFlowW(floor, flowLpm, supplyTempC)) : waterW;
}

/**
 * Loop tube sizes, given as outside diameter in mm. Both common sizes have a 2 mm wall,
 * so the bore — the bit that holds water — is the outside diameter less two walls.
 */
export const PIPE_WALL_MM = 2;
export const DEFAULT_PIPE_OUTER_DIAMETER_MM = 16;
export const COMMON_PIPE_OUTER_DIAMETERS_MM = [16, 17, 18, 20];

/** Water held per metre of pipe, litres, for a tube of the given outside diameter. */
export function pipeLitresPerMetre(outerDiameterMm: number): number {
  const boreMm = Math.max(0, outerDiameterMm - 2 * PIPE_WALL_MM);
  return (Math.PI * (boreMm / 2) ** 2) / 1000;
}

/** Water volume (L) held by a length of pipe of the given outside diameter. */
export function pipeVolumeLitres(pipeLengthM: number, outerDiameterMm: number): number {
  return pipeLengthM * pipeLitresPerMetre(outerDiameterMm);
}

/** Default design inputs for the required-flow calculation. */
export const DEFAULT_TARGET_ROOM_TEMP_C = 20;
export const DEFAULT_DESIGN_INDOOR_TEMP_C = 20;
export const DEFAULT_HEAT_LOSS_WEIGHT = 1;
export const DEFAULT_OUTDOOR_DESIGN_TEMP_C = -10;
export const DEFAULT_FLOOR_HEATING_SHARE_PCT = 100;
/** Practical ceiling for floor output (~29 °C surface in occupied areas, EN 1264). */
export const MAX_FLOOR_OUTPUT_W_PER_M2 = 100;
/** Sensible band for a loop's flow rate; outside it the suggestion is flagged. */
export const MIN_PRACTICAL_FLOW_LPM_PER_100M = 0.5;
export const MAX_PRACTICAL_FLOW_LPM_PER_100M = 6;

export interface HeatDemandZone {
  areaM2: number;
  /** Relative heat loss per m² (1 = average). */
  weight: number;
  targetRoomTempC: number;
}

export interface HeatDemandSettings {
  /** Whole-house heat loss at design conditions, W. */
  houseHeatLossW: number;
  /** Share of that loss the underfloor heating has to cover, 0–100. */
  floorHeatingSharePct: number;
  /** Indoor temperature the house heat loss was calculated for, °C. */
  designIndoorTempC: number;
  outdoorDesignTempC: number;
  /** Σ area × weight of zones not in `zones` that share the house figure — those on other floors, m². */
  otherZonesWeightM2?: number;
}

/**
 * Splits the whole-house heat loss across zones by area x weight, then scales each
 * zone's slice by how far its target temperature sits above outdoors compared with the
 * design indoor temperature the house figure was calculated at. Returns watts per zone.
 */
export function allocateRequiredHeatW(zones: HeatDemandZone[], settings: HeatDemandSettings): number[] {
  const designDelta = settings.designIndoorTempC - settings.outdoorDesignTempC;
  const ownWeight = zones.reduce((sum, z) => sum + Math.max(0, z.areaM2) * Math.max(0, z.weight), 0);
  const weightSum = ownWeight + Math.max(0, settings.otherZonesWeightM2 ?? 0);
  if (ownWeight <= 0 || designDelta <= 0 || settings.houseHeatLossW <= 0) return zones.map(() => 0);
  const covered = settings.houseHeatLossW * Math.min(100, Math.max(0, settings.floorHeatingSharePct)) / 100;
  return zones.map((z) => {
    const slice = (covered * Math.max(0, z.areaM2) * Math.max(0, z.weight)) / weightSum;
    const tempScale = Math.max(0, z.targetRoomTempC - settings.outdoorDesignTempC) / designDelta;
    return slice * tempScale;
  });
}

/**
 * Loop flow rate (L/min per 100 m of pipe) that delivers `requiredW` at the given
 * supply/return temperatures. Inverse of `zoneHeatOutputW`. Null when it can't be
 * solved — no pipe, or return not below supply.
 */
export function requiredFlowLpmPer100m(
  requiredW: number,
  pipeLengthM: number,
  supplyTempC: number,
  returnTempC: number,
  floor?: FloorEmission,
): number | null {
  const deltaT = supplyTempC - returnTempC;
  if (pipeLengthM <= 0 || deltaT <= 0) return null;
  let flowLpm = requiredW / (deltaT * WATER_HEAT_CONSTANT);
  // The floor must also be able to pass the heat on: more flow keeps the loop warmer, up to a limit.
  if (floor) {
    const floorFlowLpm = flowForFloorOutputLpm(floor, requiredW, supplyTempC);
    if (floorFlowLpm === null) return null;
    flowLpm = Math.max(flowLpm, floorFlowLpm);
  }
  return flowLpm / (pipeLengthM / 100);
}
