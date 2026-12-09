import i18next from 'i18next';
import cs from '../../../i18n/locales/cs.json';
import de from '../../../i18n/locales/de.json';
import en from '../../../i18n/locales/en.json';
import { createUfhStore, mergePersistedStoreState } from '../../../state/store';
import type { InsulationMaterial, WallInsulation } from '../../../types';
import type { DrawingSource, Translate } from '../types';

/**
 * A small single-storey house used by the snapshot tests and the PNG render script:
 * 9 × 7 m: living room, kitchen, bedroom and bathroom around an unheated hall that
 * holds the manifold, all four loops routed. The hall also holds the ventilation unit's
 * distribution box and the distribution board; five valves and four circuits are routed.
 * Stored the way the app persists a project, then hydrated through the store, so the
 * spirals and every derived length are the ones the app itself would compute.
 */
const rect = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

function zone(id: string, name: string, color: string, points: { x: number; y: number }[], extra: Record<string, unknown>) {
  return {
    id,
    name,
    color,
    polygon: { points },
    floorElevationMm: 0,
    ceilingHeightMm: 2600,
    spacingMm: 150,
    paddingMm: 100,
    flowLpmPer100m: 2,
    targetRoomTempC: 21,
    heatLossWeight: 1,
    connectionCorner: 'bottom-left',
    spiralOverride: null,
    leaderWaypoints: null,
    manifoldPortOffsetMm: null,
    manifoldId: null,
    mergedIntoZoneId: null,
    ...extra,
  };
}

function valve(id: string, name: string, ductType: 'supply' | 'extract', position: { x: number; y: number }, airflowM3h: number, ductWaypoints: { x: number; y: number }[]) {
  return { id, name, position, ductType, airflowM3h, airflowLabelPosition: 'right', distributionBoxId: 'b1', ductWaypoints, ductLengthMm: 0 };
}

function circuit(id: string, name: string, color: string, runs: { x: number; y: number }[][]) {
  return { id, name, color, wires: runs.map((points, index) => ({ id: `${id}-w${index}`, points, fromDeviceId: null, toDeviceId: null })) };
}

function device(id: string, name: string, kind: string, position: { x: number; y: number }, circuitId: string | null, extra: Record<string, unknown> = {}) {
  return { id, name, kind, position, circuitId, controlledBySwitchId: null, heightFromFloorMm: kind === 'light' ? 2600 : kind === 'socket' ? 300 : 1200, ...extra };
}

export const SAMPLE_PROJECT = {
  skylights: [
    { id: 'sky-1', name: 'Střešní okno 1', widthMm: 780, heightMm: 1180, uw: 1.0 },
    { id: 'sky-2', name: 'Střešní okno 2', widthMm: 1140, heightMm: 1180 },
  ],
  // The building around the sample's rooms: a plinth, insulated floor and ceiling, and a plan whose north is 25° off the top.
  construction: {
    wallHeightMm: 2600,
    soklHeightMm: 300,
    plinthInsulation: { material: 'xps', thicknessMm: 120 },
    floorInsulation: { material: 'greyEps', thicknessMm: 100 },
    ceiling: { areaSqM: null, insulation: { material: 'glassWool', thicknessMm: 250 } },
    northOffsetDeg: 25,
  },
  schemaVersion: 8,
  supplyTempC: 35,
  returnTempC: 30,
  pipeOuterDiameterMm: 16,
  zones: [
    zone('z-living', 'Obývací pokoj', '#3b82f6', rect(150, 150, 4025, 6850), {
      connectionCorner: 'bottom-right',
      startDirection: 'horizontal',
      spacingMm: 200,
      manifoldId: 'm1',
      manifoldPortOffsetMm: 250,
      leaderWaypoints: [
        { x: 4600, y: 6550 },
        { x: 4600, y: 5550 },
      ],
    }),
    zone('z-kitchen', 'Kuchyně', '#f59e0b', rect(4175, 150, 5425, 3725), {
      startDirection: 'vertical',
      manifoldId: 'm1',
      manifoldPortOffsetMm: 100,
      leaderWaypoints: [{ x: 4425, y: 5400 }],
    }),
    zone('z-bed', 'Ložnice', '#ef4444', rect(5575, 150, 8850, 3725), {
      startDirection: 'vertical',
      manifoldId: 'm1',
      manifoldPortOffsetMm: -50,
      leaderWaypoints: [
        { x: 5825, y: 3800 },
        { x: 4700, y: 3800 },
        { x: 4700, y: 5250 },
      ],
    }),
    zone('z-bath', 'Koupelna', '#10b981', rect(5575, 3875, 8850, 6850), {
      connectionCorner: 'top-left',
      startDirection: 'horizontal',
      floorElevationMm: -20,
      heatLossWeight: 1.4,
      targetRoomTempC: 24,
      manifoldId: 'm1',
      manifoldPortOffsetMm: -200,
      leaderWaypoints: [
        { x: 4950, y: 4125 },
        { x: 4950, y: 5100 },
      ],
    }),
  ],
  // Wall-mounted in the unheated hall, ports facing into the hall.
  manifolds: [{ id: 'm1', name: 'R1', position: { x: 5280, y: 5300 }, rotationDeg: 90 }],
  walls: [
    { id: 'w-top', a: { x: 0, y: 0 }, b: { x: 9000, y: 0 }, thicknessMm: 300, insulation: outside('eps', 100) },
    { id: 'w-right', a: { x: 9000, y: 0 }, b: { x: 9000, y: 7000 }, thicknessMm: 300, insulation: outside('greyEps', 100) },
    { id: 'w-bottom', a: { x: 9000, y: 7000 }, b: { x: 0, y: 7000 }, thicknessMm: 300, insulation: outside('glassWool', 80) },
    { id: 'w-left', a: { x: 0, y: 7000 }, b: { x: 0, y: 0 }, thicknessMm: 300, insulation: outside('stoneWool', 100) },
    { id: 'w-living', a: { x: 4100, y: 0 }, b: { x: 4100, y: 7000 }, thicknessMm: 150 },
    { id: 'w-mid', a: { x: 5500, y: 0 }, b: { x: 5500, y: 7000 }, thicknessMm: 150 },
    { id: 'w-cross', a: { x: 4100, y: 3800 }, b: { x: 9000, y: 3800 }, thicknessMm: 150 },
  ],
  ventZones: [
    { id: 'v-living', name: 'Obývací pokoj', color: '#3b82f6', polygon: { points: rect(150, 150, 4025, 6850) }, floorElevationMm: 0, ceilingHeightMm: 2600 },
    { id: 'v-kitchen', name: 'Kuchyně', color: '#f59e0b', polygon: { points: rect(4175, 150, 5425, 3725) }, floorElevationMm: 0, ceilingHeightMm: 2600 },
    { id: 'v-bed', name: 'Ložnice', color: '#ef4444', polygon: { points: rect(5575, 150, 8850, 3725) }, floorElevationMm: 0, ceilingHeightMm: 2600 },
    { id: 'v-bath', name: 'Koupelna', color: '#10b981', polygon: { points: rect(5575, 3875, 8850, 6850) }, floorElevationMm: -20, ceilingHeightMm: 2600 },
    { id: 'v-hall', name: 'Chodba', color: '#64748b', polygon: { points: rect(4175, 3875, 5425, 6850) }, floorElevationMm: 0, ceilingHeightMm: 2600 },
  ],
  distributionBoxes: [{ id: 'b1', name: 'VZT1', position: { x: 4500, y: 5100 }, rotationDeg: 0 }],
  deflectors: [
    valve('d-living-1', 'P1', 'supply', { x: 2000, y: 2000 }, 60, [{ x: 3500, y: 2000 }, { x: 3500, y: 4950 }]),
    valve('d-living-2', 'P2', 'supply', { x: 2000, y: 5200 }, 60, [{ x: 3800, y: 5200 }]),
    valve('d-bed', 'P3', 'supply', { x: 7200, y: 1900 }, 40, [{ x: 7200, y: 3300 }, { x: 5000, y: 3300 }, { x: 5000, y: 4600 }]),
    valve('d-kitchen', 'O1', 'extract', { x: 4750, y: 1800 }, 50, [{ x: 4750, y: 4600 }]),
    valve('d-bath', 'O2', 'extract', { x: 7200, y: 5400 }, 60, [{ x: 5100, y: 5400 }]),
  ],
  electricalCircuits: [
    circuit('c-light', 'WL1', '#eab308', [
      [{ x: 4475, y: 5300 }, { x: 4800, y: 5300 }, { x: 4800, y: 4400 }],
      [{ x: 4800, y: 4400 }, { x: 4800, y: 1950 }, { x: 7200, y: 1950 }],
      [{ x: 4800, y: 4400 }, { x: 7200, y: 4400 }, { x: 7200, y: 5350 }],
      [{ x: 4800, y: 4400 }, { x: 2100, y: 4400 }, { x: 2100, y: 3500 }],
      [{ x: 3950, y: 5450 }, { x: 3950, y: 4400 }],
      [{ x: 4300, y: 3550 }, { x: 4800, y: 3550 }],
      [{ x: 5700, y: 3350 }, { x: 5700, y: 1950 }],
      [{ x: 5700, y: 5150 }, { x: 5700, y: 4400 }],
      [{ x: 5350, y: 6700 }, { x: 5350, y: 5300 }, { x: 4800, y: 5300 }],
    ]),
    circuit('c-living', 'WP1', '#3b82f6', [
      [{ x: 4175, y: 5150 }, { x: 3800, y: 5150 }, { x: 3800, y: 1500 }, { x: 3950, y: 1500 }],
      [{ x: 3800, y: 1500 }, { x: 3800, y: 500 }, { x: 300, y: 500 }, { x: 300, y: 5800 }],
    ]),
    circuit('c-kitchen', 'WP2', '#f97316', [[{ x: 4400, y: 5050 }, { x: 4400, y: 600 }, { x: 5300, y: 600 }]]),
    circuit('c-bed-bath', 'WP3', '#a855f7', [
      [{ x: 4475, y: 5500 }, { x: 6000, y: 5500 }, { x: 6000, y: 6000 }, { x: 8700, y: 6000 }],
      [{ x: 6000, y: 5500 }, { x: 6000, y: 900 }, { x: 5700, y: 900 }],
      [{ x: 6000, y: 2800 }, { x: 8700, y: 2800 }],
    ]),
  ],
  electricalDevices: [
    device('e-board', 'RD', 'mainUnit', { x: 4325, y: 5300 }, null, { rotationDeg: 90 }),
    device('e-l-hall', 'L1', 'light', { x: 4800, y: 4400 }, 'c-light', { roomName: 'Chodba' }),
    device('e-l-kitchen', 'L2', 'light', { x: 4800, y: 1950 }, 'c-light', { roomName: 'Kuchyně' }),
    device('e-l-bed', 'L3', 'light', { x: 7200, y: 1950 }, 'c-light', { roomName: 'Ložnice' }),
    device('e-l-bath', 'L4', 'light', { x: 7200, y: 5350 }, 'c-light', { roomName: 'Koupelna' }),
    device('e-l-living', 'L5', 'light', { x: 2100, y: 3500 }, 'c-light', { roomName: 'Obývací pokoj' }),
    device('e-s-living', 'S1', 'switch', { x: 3950, y: 5450 }, 'c-light', { roomName: 'Obývací pokoj' }),
    device('e-s-kitchen', 'S2', 'switch', { x: 4300, y: 3550 }, 'c-light', { roomName: 'Kuchyně' }),
    device('e-s-bed', 'S3', 'switch', { x: 5700, y: 3350 }, 'c-light', { roomName: 'Ložnice' }),
    device('e-s-bath', 'S4', 'switch', { x: 5700, y: 5150 }, 'c-light', { roomName: 'Koupelna' }),
    device('e-s-hall', 'S5', 'switch', { x: 5350, y: 6700 }, 'c-light', { roomName: 'Chodba' }),
    device('e-z-living-1', 'Z1', 'socket', { x: 3950, y: 1500 }, 'c-living', { roomName: 'Obývací pokoj', rotationDeg: 90 }),
    device('e-z-living-2', 'Z2', 'socket', { x: 300, y: 1200 }, 'c-living', { roomName: 'Obývací pokoj', rotationDeg: -90 }),
    device('e-z-living-3', 'Z3', 'socket', { x: 300, y: 5800 }, 'c-living', { roomName: 'Obývací pokoj', rotationDeg: -90, socketCount: 2 }),
    device('e-z-kitchen-1', 'Z4', 'socket', { x: 5300, y: 600 }, 'c-kitchen', { roomName: 'Kuchyně', rotationDeg: 90, socketCount: 2 }),
    device('e-z-kitchen-2', 'Z5', 'socket', { x: 4400, y: 2500 }, 'c-kitchen', { roomName: 'Kuchyně', rotationDeg: -90, socketCount: 2 }),
    device('e-z-bed-1', 'Z6', 'socket', { x: 8700, y: 2800 }, 'c-bed-bath', { roomName: 'Ložnice', rotationDeg: 90 }),
    device('e-z-bed-2', 'Z7', 'socket', { x: 5700, y: 900 }, 'c-bed-bath', { roomName: 'Ložnice', rotationDeg: -90 }),
    device('e-z-bath', 'Z8', 'socket', { x: 8700, y: 6000 }, 'c-bed-bath', { roomName: 'Koupelna', rotationDeg: 90 }),
  ],
  openings: [
    { id: 'o-living-window', kind: 'window', wallId: 'w-top', positionFraction: 0.22, widthMm: 1800, heightMm: 1500, sillMm: 600, uw: 0.85 },
    { id: 'o-living-window-2', kind: 'window', wallId: 'w-left', positionFraction: 0.5, widthMm: 1500, uw: 0.9 },
    { id: 'o-kitchen-window', kind: 'window', wallId: 'w-top', positionFraction: 0.53, widthMm: 900, uw: 1.1 },
    { id: 'o-bed-window', kind: 'window', wallId: 'w-right', positionFraction: 0.27, widthMm: 1200, uw: 0.9 },
    { id: 'o-bath-window', kind: 'window', wallId: 'w-right', positionFraction: 0.78, widthMm: 600, uw: 1.1 },
    { id: 'o-entrance', kind: 'door', wallId: 'w-bottom', positionFraction: 0.467, widthMm: 1000, swingSide: -1, hinge: 'b', uw: 1.0 },
    { id: 'o-living-door', kind: 'door', wallId: 'w-living', positionFraction: 0.86, widthMm: 800 },
    { id: 'o-kitchen-door', kind: 'door', wallId: 'w-cross', positionFraction: 0.13, widthMm: 800 },
    { id: 'o-bed-door', kind: 'door', wallId: 'w-mid', positionFraction: 0.4, widthMm: 800 },
    { id: 'o-bath-door', kind: 'door', wallId: 'w-mid', positionFraction: 0.66, widthMm: 700 },
  ],
};

/** One insulation layer on the outer face of the sample house — all four walls run clockwise, so the outside is the -1 side. */
function outside(material: InsulationMaterial, thicknessMm: number): WallInsulation {
  return { side: -1, layers: [{ id: `ins-${material}`, material, thicknessMm }] };
}

export function loadSampleProject(): DrawingSource {
  return mergePersistedStoreState(SAMPLE_PROJECT, createUfhStore().getState());
}

/** A translator for one locale, independent of the app's i18n singleton (no localStorage, no React). */
export function sampleTranslator(language: 'cs' | 'en' | 'de'): Translate {
  const instance = i18next.createInstance();
  void instance.init({
    lng: language,
    fallbackLng: 'en',
    resources: { en: { translation: en }, cs: { translation: cs }, de: { translation: de } },
    interpolation: { escapeValue: false },
    initAsync: false,
  });
  return (key, options) => instance.t(key, options);
}
