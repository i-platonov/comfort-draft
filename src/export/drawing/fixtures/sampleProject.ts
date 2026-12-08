import i18next from 'i18next';
import cs from '../../../i18n/locales/cs.json';
import de from '../../../i18n/locales/de.json';
import en from '../../../i18n/locales/en.json';
import { createUfhStore, mergePersistedStoreState } from '../../../state/store';
import type { DrawingSource, Translate } from '../types';

/**
 * A small single-storey house used by the snapshot tests and the PNG render script:
 * 9 × 7 m: living room, kitchen, bedroom and bathroom around an unheated hall that
 * holds the manifold, all four loops routed.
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

export const SAMPLE_PROJECT = {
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
    { id: 'w-top', a: { x: 0, y: 0 }, b: { x: 9000, y: 0 }, thicknessMm: 300 },
    { id: 'w-right', a: { x: 9000, y: 0 }, b: { x: 9000, y: 7000 }, thicknessMm: 300 },
    { id: 'w-bottom', a: { x: 9000, y: 7000 }, b: { x: 0, y: 7000 }, thicknessMm: 300 },
    { id: 'w-left', a: { x: 0, y: 7000 }, b: { x: 0, y: 0 }, thicknessMm: 300 },
    { id: 'w-living', a: { x: 4100, y: 0 }, b: { x: 4100, y: 7000 }, thicknessMm: 150 },
    { id: 'w-mid', a: { x: 5500, y: 0 }, b: { x: 5500, y: 7000 }, thicknessMm: 150 },
    { id: 'w-cross', a: { x: 4100, y: 3800 }, b: { x: 9000, y: 3800 }, thicknessMm: 150 },
  ],
  openings: [
    { id: 'o-living-window', kind: 'window', wallId: 'w-top', positionFraction: 0.22, widthMm: 1800 },
    { id: 'o-living-window-2', kind: 'window', wallId: 'w-left', positionFraction: 0.5, widthMm: 1500 },
    { id: 'o-kitchen-window', kind: 'window', wallId: 'w-top', positionFraction: 0.53, widthMm: 900 },
    { id: 'o-bed-window', kind: 'window', wallId: 'w-right', positionFraction: 0.27, widthMm: 1200 },
    { id: 'o-bath-window', kind: 'window', wallId: 'w-right', positionFraction: 0.78, widthMm: 600 },
    { id: 'o-entrance', kind: 'door', wallId: 'w-bottom', positionFraction: 0.467, widthMm: 1000 },
    { id: 'o-living-door', kind: 'door', wallId: 'w-living', positionFraction: 0.86, widthMm: 800 },
    { id: 'o-kitchen-door', kind: 'door', wallId: 'w-cross', positionFraction: 0.13, widthMm: 800 },
    { id: 'o-bed-door', kind: 'door', wallId: 'w-mid', positionFraction: 0.4, widthMm: 800 },
    { id: 'o-bath-door', kind: 'door', wallId: 'w-mid', positionFraction: 0.66, widthMm: 700 },
  ],
};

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
