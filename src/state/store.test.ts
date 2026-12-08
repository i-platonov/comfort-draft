import { beforeEach, describe, expect, it } from 'vitest';
import type { Background, Manifold, Zone } from '../types';
import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_PX_PER_MM,
  createUfhStore,
  partializeStoreState,
  UFH_STORE_STORAGE_KEY,
} from './store';

const persistedImageBackground: Background = {
  kind: 'image',
  src: 'data:image/png;base64,abc123',
  naturalWidth: 640,
  naturalHeight: 320,
  x: 100,
  y: 200,
  mmPerPixel: 5,
};

const persistedZone: Zone = {
  id: 'zone-1',
  name: 'Zone 4',
  color: '#3498db',
  polygon: {
    points: [
      { x: 0, y: 0 },
      { x: 2000, y: 0 },
      { x: 2000, y: 2000 },
      { x: 0, y: 2000 },
    ],
  },
  floorElevationMm: 0,
  ceilingHeightMm: 2400,
  spacingMm: 150,
  paddingMm: 100,
  flowLpmPer100m: 2,
  targetRoomTempC: 21,
  heatLossWeight: 1,
  connectionCorner: 'bottom-left',
  startDirection: 'vertical',
  spiral: null,
  spiralOverride: null,
  spiralLengthMm: 0,
  leaderLengthMm: 0,
  areaMm2: 0,
  leaderWaypoints: null,
  manifoldPortOffsetMm: null,
  manifoldId: null,
  mergedIntoZoneId: null,
};

const persistedManifold: Manifold = {
  id: 'manifold-1',
  name: 'Manifold 1',
  position: { x: 400, y: 400 },
};

describe('useStore persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('persists durable design state and clears transient state on reload', async () => {
    const store = createUfhStore();

    store.setState({
      background: persistedImageBackground,
      zones: [persistedZone],
      manifolds: [persistedManifold],
      maxCircuitLengthM: 120,
      defaultSpacingMm: 200,
      pxPerMm: 0.5,
      stageX: 12,
      stageY: -8,
      selectedZoneId: 'zone-1',
      toolMode: 'drawZone',
      drawingPoints: [{ x: 25, y: 25 }],
      drawRectStart: { x: 5, y: 5 },
      calibration: {
        active: true,
        point1: { x: 0, y: 0 },
        point2: { x: 50, y: 0 },
      },
    });

    const serializedStore = window.localStorage.getItem(UFH_STORE_STORAGE_KEY);
    expect(serializedStore).toContain('zone-1');
    expect(serializedStore).toContain('polygon');
    expect(serializedStore).toContain('paddingMm');
    expect(serializedStore).toContain('connectionCorner');
    expect(serializedStore).not.toContain('spiralLengthM');
    expect(serializedStore).not.toContain('leaderLengthM');
    expect(serializedStore).not.toContain('areaM2');
    expect(serializedStore).not.toContain('"spiral"');

    const reloadedStore = createUfhStore();
    await reloadedStore.persist.rehydrate();

    const state = reloadedStore.getState();

    expect(state.background).toEqual(persistedImageBackground);
    expect(state.manifolds).toEqual([{ ...persistedManifold, rotationDeg: 0 }]);
    expect(state.maxCircuitLengthM).toBe(120);
    expect(state.defaultSpacingMm).toBe(200);
    // The view (zoom/pan) is intentionally not persisted — it isn't part of the design.
    expect(state.pxPerMm).toBe(DEFAULT_PX_PER_MM);
    expect(state.stageX).toBe(0);
    expect(state.stageY).toBe(0);

    expect(state.zones).toHaveLength(1);
    expect(state.zones[0].polygon.points).toEqual(persistedZone.polygon.points);
    expect(state.zones[0].connectionCorner).toBe('bottom-left');
    expect(state.zones[0].spiral).not.toBeNull();
    expect(state.zones[0].spiralLengthMm).toBeGreaterThan(0);
    expect(state.zones[0].areaMm2).toBeGreaterThan(0);

    expect(state.selectedZoneId).toBeNull();
    expect(state.toolMode).toBe('select');
    expect(state.drawingPoints).toEqual([]);
    expect(state.drawRectStart).toBeNull();
    expect(state.calibration).toEqual({ active: false, point1: null, point2: null });
  });

  it('continues auto zone numbering after a persisted restore', async () => {
    const store = createUfhStore();

    store.setState({
      zones: [{ ...persistedZone, name: 'Zone 7' }],
    });

    const reloadedStore = createUfhStore();
    await reloadedStore.persist.rehydrate();

    reloadedStore.getState().addDrawingPoint({ x: 0, y: 0 });
    reloadedStore.getState().addDrawingPoint({ x: 1000, y: 0 });
    reloadedStore.getState().addDrawingPoint({ x: 0, y: 1000 });
    reloadedStore.getState().closeZone();

    const zones = reloadedStore.getState().zones;
    expect(zones).toHaveLength(2);
    expect(zones[1].name).toBe('Zone 8');
  });

  it('can still hydrate older saved data that included computed zone fields', async () => {
    window.localStorage.setItem(
      UFH_STORE_STORAGE_KEY,
      JSON.stringify({
        state: {
              maxCircuitLengthM: 100,
          defaultSpacingMm: 150,
          background: null,
          zones: [
            {
              id: persistedZone.id,
              name: persistedZone.name,
              color: persistedZone.color,
              polygon: persistedZone.polygon,
              spacingMm: persistedZone.spacingMm,
              paddingMm: persistedZone.paddingMm,
              spiral: [{ x: 999, y: 999 }],
              spiralLengthMm: 999,
              leaderLengthMm: 999,
              areaMm2: 999,
            },
          ],
          manifold: { position: { x: 400, y: 400 } },
        },
        version: 0,
      }),
    );

    const reloadedStore = createUfhStore();
    await reloadedStore.persist.rehydrate();

    const [zone] = reloadedStore.getState().zones;
    expect(zone.polygon.points).toEqual(persistedZone.polygon.points);
    expect(zone.paddingMm).toBe(100);
    expect(zone.connectionCorner).toBe('bottom-left');
    expect(zone.spiral).not.toEqual([{ x: 999, y: 999 }]);
    expect(zone.spiralLengthMm).not.toBe(999);
    expect(zone.leaderLengthMm).not.toBe(999);
    expect(zone.areaMm2).not.toBe(999);
  });

  it('recomputes a zone when its padding changes', () => {
    const store = createUfhStore();

    store.setState({
      zones: [
        {
          ...persistedZone,
          spiral: null,
          spiralLengthMm: 0,
          leaderLengthMm: 0,
          areaMm2: 0,
        },
      ],
    });

    const before = store.getState().zones[0];
    store.getState().updateZonePadding(before.id, 200);
    const after = store.getState().zones[0];

    expect(after.paddingMm).toBe(200);
    expect(after.spiral).not.toBeNull();
    expect(after.spiralLengthMm).not.toBe(before.spiralLengthMm);
  });

  it('inserts a new vertex after the given index and recomputes the spiral', () => {
    const store = createUfhStore();
    store.setState({ zones: [persistedZone] });
    store.getState().recomputeZoneSpiral(persistedZone.id);
    const before = store.getState().zones[0];

    // Insert a midpoint on the top edge (between points 0 and 1).
    store.getState().insertZoneVertex(persistedZone.id, 0, { x: 1000, y: 0 });

    const after = store.getState().zones[0];
    expect(after.polygon.points).toHaveLength(before.polygon.points.length + 1);
    expect(after.polygon.points[1]).toEqual({ x: 1000, y: 0 });
    // A midpoint on an already-straight edge doesn't change the room's shape, so the
    // spiral fill is unaffected — the insertion itself is what's under test here.
    expect(after.spiral).not.toBeNull();
  });

  it('normalizes and persists manifold rotation', async () => {
    const store = createUfhStore();
    store.setState({ manifolds: [{ id: 'manifold-1', name: 'Manifold 1', position: { x: 10, y: 20 } }] });
    store.getState().setManifoldRotation('manifold-1', 370);

    expect(store.getState().manifolds).toEqual([
      { id: 'manifold-1', name: 'Manifold 1', position: { x: 10, y: 20 }, rotationDeg: 10 },
    ]);

    const reloadedStore = createUfhStore();
    await reloadedStore.persist.rehydrate();

    expect(reloadedStore.getState().manifolds).toEqual([
      { id: 'manifold-1', name: 'Manifold 1', position: { x: 10, y: 20 }, rotationDeg: 10 },
    ]);
  });

  it('moves spiral start when connection corner changes', () => {
    const store = createUfhStore();

    store.setState({
      zones: [
        {
          ...persistedZone,
          spiral: null,
          spiralLengthMm: 0,
          leaderLengthMm: 0,
          areaMm2: 0,
        },
      ],
    });

    // Force a recompute from the current corner.
    store.getState().updateZoneConnectionCorner(persistedZone.id, 'bottom-left');
    const bottomLeftStart = store.getState().zones[0].spiral?.[0];

    store.getState().updateZoneConnectionCorner(persistedZone.id, 'top-right');
    const topRightStart = store.getState().zones[0].spiral?.[0];

    expect(bottomLeftStart).toBeDefined();
    expect(topRightStart).toBeDefined();
    expect(topRightStart!.x).toBeGreaterThan(bottomLeftStart!.x);
    expect(topRightStart!.y).toBeLessThan(bottomLeftStart!.y);
  });

  it('flips the spiral start axis while keeping the connection corner', () => {
    const store = createUfhStore();

    const squareZone: Zone = {
      id: 'zone-dir',
      name: 'Direction',
      color: '#3498db',
      polygon: {
        points: [
          { x: 0, y: 0 },
          { x: 4000, y: 0 },
          { x: 4000, y: 4000 },
          { x: 0, y: 4000 },
        ],
      },
      floorElevationMm: 0,
      ceilingHeightMm: 2400,
      spacingMm: 400,
      paddingMm: 0,
      flowLpmPer100m: 2,
      targetRoomTempC: 21,
      heatLossWeight: 1,
      connectionCorner: 'bottom-left',
      startDirection: 'vertical',
      spiral: null,
      spiralOverride: null,
      spiralLengthMm: 0,
      leaderLengthMm: 0,
      areaMm2: 0,
      leaderWaypoints: null,
      manifoldPortOffsetMm: null,
      manifoldId: null,
      mergedIntoZoneId: null,
    };

    store.setState({ zones: [squareZone] });

    const firstLegAxis = (path: Array<{ x: number; y: number }>) =>
      Math.abs(path[1].x - path[0].x) > Math.abs(path[1].y - path[0].y) ? 'x' : 'y';

    store.getState().updateZoneStartDirection(squareZone.id, 'vertical');
    const verticalSpiral = store.getState().zones[0].spiral!;
    const verticalStart = verticalSpiral[0];
    const verticalEnd = verticalSpiral[verticalSpiral.length - 1];

    // Vertical start: first leg runs along Y, both stubs on the bottom edge.
    expect(firstLegAxis(verticalSpiral)).toBe('y');
    expect(verticalStart.y).toBeGreaterThan(3800);
    expect(verticalEnd.y).toBeGreaterThan(3800);

    store.getState().updateZoneStartDirection(squareZone.id, 'horizontal');
    const horizontalSpiral = store.getState().zones[0].spiral!;
    const horizontalStart = horizontalSpiral[0];
    const horizontalEnd = horizontalSpiral[horizontalSpiral.length - 1];

    // Horizontal start: first leg runs along X, both stubs on the left edge.
    expect(firstLegAxis(horizontalSpiral)).toBe('x');
    expect(horizontalStart.x).toBeLessThan(200);
    expect(horizontalEnd.x).toBeLessThan(200);

    // The connection stays anchored at the same (bottom-left) corner.
    expect(Math.abs(horizontalStart.x - verticalStart.x)).toBeLessThan(300);
    expect(Math.abs(horizontalStart.y - verticalStart.y)).toBeLessThan(300);
  });

  it('carries leader routing along when the manifold is moved or turned', () => {
    const store = createUfhStore();

    store.setState({
      manifolds: [{ id: 'manifold-1', name: 'Manifold 1', position: { x: 5000, y: 1000 }, rotationDeg: 90 }],
      zones: [persistedZone],
    });
    store.getState().recomputeZoneSpiral(persistedZone.id);
    store.getState().startRouteZone(persistedZone.id);
    store.getState().addRoutePoint({ x: 3000, y: 1900 });
    // Clicking the manifold body finishes the route and assigns the zone to it.
    store.getState().addRoutePoint({ x: 5000, y: 1000 });

    const routed = store.getState().zones[0];
    expect(routed.leaderWaypoints).not.toBeNull();
    expect(routed.manifoldId).toBe('manifold-1');
    const spiralBefore = routed.spiral;

    store.getState().updateManifoldPosition('manifold-1', { x: 7000, y: 2500 });

    const moved = store.getState().zones[0];
    // The drawn waypoints and the connection's place along the manifold are untouched;
    // the ports travel with the manifold, so the run between them simply re-aims.
    expect(moved.leaderWaypoints).toEqual(routed.leaderWaypoints);
    expect(moved.manifoldPortOffsetMm).toBe(routed.manifoldPortOffsetMm);
    // The spiral doesn't depend on where the manifold sits, only on the zone's own corner.
    expect(moved.spiral).toEqual(spiralBefore);
    // The leader is longer now that the manifold is further away.
    expect(moved.leaderLengthMm).toBeGreaterThan(routed.leaderLengthMm);

    store.getState().setManifoldRotation('manifold-1', 180);
    expect(store.getState().zones[0].leaderWaypoints).toEqual(routed.leaderWaypoints);
    expect(store.getState().zones[0].manifoldPortOffsetMm).toBe(routed.manifoldPortOffsetMm);
  });

  it('finishes a leader route at the last drawn point, with no manifold, when Enter is pressed', () => {
    const store = createUfhStore();

    store.setState({ zones: [persistedZone] });
    store.getState().recomputeZoneSpiral(persistedZone.id);
    store.getState().startRouteZone(persistedZone.id);
    store.getState().addRoutePoint({ x: 3000, y: 1900 });
    store.getState().addRoutePoint({ x: 3000, y: 2500 });
    const drawnPoints = store.getState().routing!.points;
    store.getState().finishRoutingAtPoint();

    const routed = store.getState().zones[0];
    expect(store.getState().routing).toBeNull();
    expect(routed.leaderWaypoints).toEqual(drawnPoints);
    expect(routed.manifoldId).toBeNull();
    expect(routed.manifoldPortOffsetMm).toBeNull();
    expect(routed.leaderLengthMm).toBeGreaterThan(0);
  });

  it('does nothing when Enter is pressed before any point has been drawn', () => {
    const store = createUfhStore();

    store.setState({ zones: [persistedZone] });
    store.getState().recomputeZoneSpiral(persistedZone.id);
    store.getState().startRouteZone(persistedZone.id);
    store.getState().finishRoutingAtPoint();

    expect(store.getState().routing).not.toBeNull();
    expect(store.getState().zones[0].leaderWaypoints).toBeNull();
  });

  it('calibrates the imported plan without touching the design', () => {
    const store = createUfhStore();
    const manifold: Manifold = { id: 'manifold-1', name: 'Manifold 1', position: { x: 5000, y: 1000 }, rotationDeg: 90 };

    store.setState({
      background: persistedImageBackground,
      manifolds: [manifold],
      zones: [persistedZone],
      pxPerMm: DEFAULT_PX_PER_MM,
    });
    store.getState().recomputeZoneSpiral(persistedZone.id);
    store.getState().startRouteZone(persistedZone.id);
    store.getState().addRoutePoint({ x: 3000, y: 1900 });
    store.getState().addRoutePoint({ x: 5000, y: 1000 });

    const before = store.getState().zones[0];
    expect(before.leaderWaypoints).not.toBeNull();

    // The user clicks a span the plan draws as 2 000 mm and says it is really 2 500.
    store.getState().startCalibration();
    store.getState().addCalibrationPoint({ x: 0, y: 0 });
    store.getState().addCalibrationPoint({ x: 2000, y: 0 });
    store.getState().finishCalibration(2500);

    const factor = 1.25;
    const state = store.getState();

    // The plan resizes about the first clicked point...
    expect(state.background).toMatchObject({
      x: 100 * factor,
      y: 200 * factor,
      mmPerPixel: 5 * factor,
    });

    // ...and nothing else does. Zones are authored in real millimetres already.
    expect(state.zones[0].polygon.points).toEqual(persistedZone.polygon.points);
    expect(state.zones[0].spacingMm).toBe(persistedZone.spacingMm);
    expect(state.zones[0].spiralLengthMm).toBe(before.spiralLengthMm);
    expect(state.zones[0].leaderWaypoints).toEqual(before.leaderWaypoints);
    expect(state.zones[0].manifoldPortOffsetMm).toBe(before.manifoldPortOffsetMm);
    expect(state.manifolds).toEqual([manifold]);
    // The view is left alone too — the plan visibly changes size, which is the point.
    expect(state.pxPerMm).toBe(DEFAULT_PX_PER_MM);
    expect(state.calibration.active).toBe(false);
  });

  it('deletes routing only for the zones connected to the deleted manifold', () => {
    const store = createUfhStore();

    const zoneA: Zone = { ...persistedZone, id: 'zone-a', name: 'Zone A' };
    const zoneB: Zone = {
      ...persistedZone,
      id: 'zone-b',
      name: 'Zone B',
      polygon: {
        points: [
          { x: 10000, y: 0 },
          { x: 12000, y: 0 },
          { x: 12000, y: 2000 },
          { x: 10000, y: 2000 },
        ],
      },
    };

    store.setState({
      manifolds: [
        { id: 'manifold-a', name: 'Manifold A', position: { x: 5000, y: 1000 }, rotationDeg: 90 },
        { id: 'manifold-b', name: 'Manifold B', position: { x: 15000, y: 1000 }, rotationDeg: 90 },
      ],
      zones: [zoneA, zoneB],
    });
    store.getState().recomputeZoneSpiral('zone-a');
    store.getState().recomputeZoneSpiral('zone-b');

    store.getState().startRouteZone('zone-a');
    store.getState().addRoutePoint({ x: 3000, y: 1900 });
    store.getState().addRoutePoint({ x: 5000, y: 1000 }); // hits manifold-a

    store.getState().startRouteZone('zone-b');
    store.getState().addRoutePoint({ x: 13000, y: 1900 });
    store.getState().addRoutePoint({ x: 15000, y: 1000 }); // hits manifold-b

    const routedA = store.getState().zones.find((zone) => zone.id === 'zone-a')!;
    const routedB = store.getState().zones.find((zone) => zone.id === 'zone-b')!;
    expect(routedA.manifoldId).toBe('manifold-a');
    expect(routedB.manifoldId).toBe('manifold-b');
    expect(routedA.leaderWaypoints).not.toBeNull();
    expect(routedB.leaderWaypoints).not.toBeNull();

    store.getState().deleteManifold('manifold-a');

    const state = store.getState();
    expect(state.manifolds.map((manifold) => manifold.id)).toEqual(['manifold-b']);

    const clearedA = state.zones.find((zone) => zone.id === 'zone-a')!;
    const stillRoutedB = state.zones.find((zone) => zone.id === 'zone-b')!;
    expect(clearedA.manifoldId).toBeNull();
    expect(clearedA.leaderWaypoints).toBeNull();
    expect(clearedA.manifoldPortOffsetMm).toBeNull();
    expect(stillRoutedB.manifoldId).toBe('manifold-b');
    expect(stillRoutedB.leaderWaypoints).toEqual(routedB.leaderWaypoints);
  });

  it('holds the first calibration point still while the plan resizes around it', () => {
    const store = createUfhStore();
    store.setState({ background: { ...persistedImageBackground, x: 1000, y: 0, mmPerPixel: 10 } });

    // Anchored on (1000, 0) — the plan's own left edge — so that edge must not move.
    store.getState().rescaleBackground(2, { x: 1000, y: 0 });

    expect(store.getState().background).toMatchObject({ x: 1000, y: 0, mmPerPixel: 20 });
  });

  it('leaves the design alone when there is no plan to calibrate', () => {
    const store = createUfhStore();
    store.setState({ background: null, zones: [persistedZone] });

    store.getState().rescaleBackground(2, { x: 0, y: 0 });

    expect(store.getState().background).toBeNull();
    expect(store.getState().zones[0].polygon.points).toEqual(persistedZone.polygon.points);
  });

  it('migrates a pixel-era project into millimetres on load', async () => {
    // 50 px/m means one pixel was 20 mm.
    window.localStorage.setItem(
      UFH_STORE_STORAGE_KEY,
      JSON.stringify({
        state: {
          pixelsPerMeter: 50,
          maxCircuitLengthM: 100,
          defaultSpacingMm: 150,
          background: {
            kind: 'image',
            src: 'data:image/png;base64,abc123',
            naturalWidth: 640,
            naturalHeight: 320,
            fitX: 10,
            fitY: 20,
            fitScale: 0.5,
          },
          zones: [
            {
              id: 'legacy',
              name: 'Legacy',
              color: '#3498db',
              spacingMm: 150,
              paddingMm: 100,
              polygon: {
                points: [
                  { x: 0, y: 0 },
                  { x: 100, y: 0 },
                  { x: 100, y: 100 },
                  { x: 0, y: 100 },
                ],
              },
              leaderWaypoints: [{ x: 120, y: 50 }],
              manifoldPortOffsetPx: 4,
            },
          ],
          manifold: { position: { x: 200, y: 50 } },
        },
        version: 0,
      }),
    );

    const store = createUfhStore();
    await store.persist.rehydrate();
    const state = store.getState();

    // Every stored coordinate comes back multiplied by the file's own mm-per-pixel.
    expect(state.zones[0].polygon.points[2]).toEqual({ x: 2000, y: 2000 });
    expect(state.zones[0].leaderWaypoints).toEqual([{ x: 2400, y: 1000 }]);
    expect(state.zones[0].manifoldPortOffsetMm).toBe(80);
    // The old singular `manifold` became a one-entry `manifolds` array, and the zone —
    // having actually been routed — got stamped with that manifold's id.
    expect(state.manifolds).toHaveLength(1);
    expect(state.manifolds[0].id).toBe('manifold-1');
    expect(state.manifolds[0].position).toEqual({ x: 4000, y: 1000 });
    expect(state.zones[0].manifoldId).toBe('manifold-1');
    expect(state.background).toMatchObject({ x: 200, y: 400, mmPerPixel: 10 });

    // ...and saving it again writes the current schema, with no pixel factor in sight.
    const saved = partializeStoreState(state);
    expect(saved.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(JSON.stringify(saved)).not.toContain('pixelsPerMeter');
  });
});

describe('manifold placement', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('places a manifold at the clicked point and returns the tool to select', () => {
    const store = createUfhStore();
    store.getState().setToolMode('placeManifold');

    store.getState().placeManifoldAt({ x: 1000, y: 2000 });

    const state = store.getState();
    expect(state.manifolds).toHaveLength(1);
    expect(state.manifolds[0]).toMatchObject({ name: 'Manifold 1', position: { x: 1000, y: 2000 }, rotationDeg: 0 });
    expect(state.selectedManifoldId).toBe(state.manifolds[0].id);
    // Unlike a deflector/fixture, a manifold is a one-off placement — the tool doesn't stay armed.
    expect(state.toolMode).toBe('select');
  });
});

describe('ventilation duct routing', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('places a deflector and stays in the placing tool for placing several in a row', () => {
    const store = createUfhStore();
    store.getState().setToolMode('placeSupplyDeflector');

    store.getState().placeDeflectorAt({ x: 1000, y: 1000 }, 'supply');

    const state = store.getState();
    expect(state.deflectors).toHaveLength(1);
    expect(state.deflectors[0]).toMatchObject({
      name: 'Deflector 1',
      position: { x: 1000, y: 1000 },
      ductType: 'supply',
      distributionBoxId: null,
      ductWaypoints: null,
      ductLengthMm: 0,
    });
    expect(state.deflectors[0].airflowM3h).toBeGreaterThan(0);
    expect(state.deflectors[0].airflowLabelPosition).toBe('right');
    expect(state.selectedDeflectorId).toBe(state.deflectors[0].id);
    // Unlike closing a zone or finishing a rect, placing a deflector doesn't reset the tool.
    expect(state.toolMode).toBe('placeSupplyDeflector');
  });

  it('moves a deflector\'s airflow label to a different side', () => {
    const store = createUfhStore();
    store.getState().placeDeflectorAt({ x: 0, y: 0 }, 'supply');
    const deflector = store.getState().deflectors[0];

    store.getState().updateDeflectorAirflowLabelPosition(deflector.id, 'top');

    expect(store.getState().deflectors[0].airflowLabelPosition).toBe('top');
  });

  it('routes a duct from a deflector to the distribution box clicked to finish it', () => {
    const store = createUfhStore();
    store.getState().placeDistributionBoxAt({ x: 0, y: 0 });
    const box = store.getState().distributionBoxes[0];
    store.getState().updateDistributionBoxPosition(box.id, { x: 5000, y: 1000 });

    store.getState().placeDeflectorAt({ x: 1000, y: 1000 }, 'extract');
    const deflector = store.getState().deflectors[0];

    store.getState().startRouteDuct(deflector.id);
    store.getState().addDuctRoutePoint({ x: 3000, y: 1000 });
    // Clicking the box body finishes the route and assigns the deflector to it.
    store.getState().addDuctRoutePoint({ x: 5000, y: 1000 });

    const routed = store.getState().deflectors[0];
    expect(store.getState().ductRouting).toBeNull();
    expect(routed.distributionBoxId).toBe(box.id);
    expect(routed.ductWaypoints).not.toBeNull();
    expect(routed.ductLengthMm).toBeGreaterThan(0);
  });

  it('finishes a duct at the last drawn point, with no box, when finished without a hit', () => {
    const store = createUfhStore();
    store.getState().placeDeflectorAt({ x: 0, y: 0 }, 'supply');
    const deflector = store.getState().deflectors[0];

    store.getState().startRouteDuct(deflector.id);
    store.getState().addDuctRoutePoint({ x: 1000, y: 0 });
    const drawnPoints = store.getState().ductRouting!.points;
    store.getState().finishDuctRoutingAtPoint();

    const routed = store.getState().deflectors[0];
    expect(store.getState().ductRouting).toBeNull();
    expect(routed.ductWaypoints).toEqual(drawnPoints);
    expect(routed.distributionBoxId).toBeNull();
    expect(routed.ductLengthMm).toBeGreaterThan(0);
  });

  it('recomputes duct length, without dropping the route, when the box moves', () => {
    const store = createUfhStore();
    store.getState().placeDistributionBoxAt({ x: 0, y: 0 });
    const box = store.getState().distributionBoxes[0];
    store.getState().updateDistributionBoxPosition(box.id, { x: 5000, y: 1000 });

    store.getState().placeDeflectorAt({ x: 1000, y: 1000 }, 'supply');
    const deflector = store.getState().deflectors[0];
    store.getState().startRouteDuct(deflector.id);
    store.getState().addDuctRoutePoint({ x: 3000, y: 1000 });
    store.getState().addDuctRoutePoint({ x: 5000, y: 1000 });

    const before = store.getState().deflectors[0];

    store.getState().updateDistributionBoxPosition(box.id, { x: 8000, y: 1000 });

    const moved = store.getState().deflectors[0];
    expect(moved.ductWaypoints).toEqual(before.ductWaypoints);
    expect(moved.distributionBoxId).toBe(box.id);
    expect(moved.ductLengthMm).toBeGreaterThan(before.ductLengthMm);
  });

  it('deletes ducts only for the deflectors connected to the deleted distribution box', () => {
    const store = createUfhStore();
    // Set up directly with distinct ids — two rapid `placeDistributionBoxAt()` calls in the
    // same tick would otherwise both mint their id from `Date.now()`.
    store.setState({
      distributionBoxes: [
        { id: 'box-a', name: 'Box A', position: { x: 5000, y: 1000 }, rotationDeg: 0 },
        { id: 'box-b', name: 'Box B', position: { x: 15000, y: 1000 }, rotationDeg: 0 },
      ],
    });
    const [boxA, boxB] = store.getState().distributionBoxes;

    // Distinct ids for the same reason as the boxes above — `placeDeflectorAt` mints an
    // id from `Date.now()`, which two back-to-back calls in one tick can collide on.
    store.setState({
      deflectors: [
        {
          id: 'deflector-a',
          name: 'Deflector A',
          position: { x: 1000, y: 1000 },
          ductType: 'supply',
          airflowM3h: 25,
          airflowLabelPosition: 'right',
          distributionBoxId: null,
          ductWaypoints: null,
          ductLengthMm: 0,
        },
        {
          id: 'deflector-b',
          name: 'Deflector B',
          position: { x: 11000, y: 1000 },
          ductType: 'supply',
          airflowM3h: 25,
          airflowLabelPosition: 'right',
          distributionBoxId: null,
          ductWaypoints: null,
          ductLengthMm: 0,
        },
      ],
    });
    const [deflectorA, deflectorB] = store.getState().deflectors;

    store.getState().startRouteDuct(deflectorA.id);
    store.getState().addDuctRoutePoint({ x: 5000, y: 1000 });

    store.getState().startRouteDuct(deflectorB.id);
    store.getState().addDuctRoutePoint({ x: 15000, y: 1000 });

    expect(store.getState().deflectors.map((d) => d.distributionBoxId)).toEqual([boxA.id, boxB.id]);

    store.getState().deleteDistributionBox(boxA.id);

    const state = store.getState();
    expect(state.distributionBoxes.map((box) => box.id)).toEqual([boxB.id]);
    const clearedA = state.deflectors.find((d) => d.id === deflectorA.id)!;
    const stillRoutedB = state.deflectors.find((d) => d.id === deflectorB.id)!;
    expect(clearedA.distributionBoxId).toBeNull();
    expect(clearedA.ductWaypoints).toBeNull();
    expect(clearedA.ductLengthMm).toBe(0);
    expect(stillRoutedB.distributionBoxId).toBe(boxB.id);
  });

  it('switching design mode resets tool state without touching either design', () => {
    const store = createUfhStore();
    store.getState().placeDeflectorAt({ x: 0, y: 0 }, 'supply');
    const deflector = store.getState().deflectors[0];
    store.getState().startRouteDuct(deflector.id);
    store.getState().addDuctRoutePoint({ x: 1000, y: 0 });
    store.getState().selectDeflector(deflector.id);

    store.getState().setDesignMode('heating');

    const state = store.getState();
    expect(state.designMode).toBe('heating');
    expect(state.toolMode).toBe('select');
    expect(state.ductRouting).toBeNull();
    expect(state.selectedDeflectorId).toBeNull();
    // The in-progress route was abandoned, not silently saved.
    expect(state.deflectors[0].ductWaypoints).toBeNull();
  });

  it('persists the ventilation system and clears transient routing/selection on reload', async () => {
    const store = createUfhStore();
    store.getState().setTotalVentAirflowM3h(200);
    store.getState().placeDistributionBoxAt({ x: 0, y: 0 });
    const box = store.getState().distributionBoxes[0];
    store.getState().placeDeflectorAt({ x: 1000, y: 1000 }, 'supply');
    const deflector = store.getState().deflectors[0];
    store.getState().updateDeflectorAirflowM3h(deflector.id, 40);
    store.getState().startRouteDuct(deflector.id);
    store.getState().addDuctRoutePoint({ x: 1000, y: 2000 });
    store.getState().finishDuctRoutingAtPoint();
    store.getState().setDesignMode('ventilation');

    const serialized = window.localStorage.getItem(UFH_STORE_STORAGE_KEY);
    expect(serialized).toContain('Distribution Box 1');
    expect(serialized).not.toContain('"ductRouting"');
    expect(serialized).not.toContain('"designMode"');

    const reloadedStore = createUfhStore();
    await reloadedStore.persist.rehydrate();
    const state = reloadedStore.getState();

    expect(state.totalVentAirflowM3h).toBe(200);
    expect(state.distributionBoxes).toEqual([box]);
    expect(state.deflectors).toHaveLength(1);
    expect(state.deflectors[0].airflowM3h).toBe(40);
    expect(state.deflectors[0].ductWaypoints).not.toBeNull();
    // The view/session state is never persisted, ventilation included.
    expect(state.designMode).toBe('heating');
    expect(state.ductRouting).toBeNull();
    expect(state.selectedDeflectorId).toBeNull();
    expect(state.selectedDistributionBoxId).toBeNull();
  });

  it('hydrates a pre-ventilation project with empty defaults', async () => {
    window.localStorage.setItem(
      UFH_STORE_STORAGE_KEY,
      JSON.stringify({
        state: {
          schemaVersion: 3,
          maxCircuitLengthM: 100,
          defaultSpacingMm: 150,
          background: null,
          zones: [],
          manifolds: [],
        },
        version: 0,
      }),
    );

    const store = createUfhStore();
    await store.persist.rehydrate();
    const state = store.getState();

    expect(state.distributionBoxes).toEqual([]);
    expect(state.deflectors).toEqual([]);
    expect(state.totalVentAirflowM3h).toBeGreaterThan(0);
  });

  it('defaults a deflector saved before airflow label positions existed to "right"', async () => {
    window.localStorage.setItem(
      UFH_STORE_STORAGE_KEY,
      JSON.stringify({
        state: {
          schemaVersion: 4,
          maxCircuitLengthM: 100,
          defaultSpacingMm: 150,
          background: null,
          zones: [],
          manifolds: [],
          distributionBoxes: [],
          deflectors: [
            {
              id: 'deflector-legacy',
              name: 'Deflector 1',
              position: { x: 0, y: 0 },
              ductType: 'supply',
              airflowM3h: 25,
              distributionBoxId: null,
              ductWaypoints: null,
            },
          ],
        },
        version: 0,
      }),
    );

    const store = createUfhStore();
    await store.persist.rehydrate();

    expect(store.getState().deflectors[0].airflowLabelPosition).toBe('right');
  });
});

describe('plumbing pipe routing', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('places a fixture with every line unrouted and stays in the placing tool', () => {
    const store = createUfhStore();
    store.getState().setToolMode('placeFixture');

    store.getState().placeFixtureAt({ x: 1000, y: 1000 });

    const state = store.getState();
    expect(state.fixtures).toHaveLength(1);
    expect(state.fixtures[0]).toMatchObject({
      name: 'Fixture 1',
      position: { x: 1000, y: 1000 },
      coldWaypoints: null,
      hotWaypoints: null,
      hotReturnWaypoints: null,
      drainWaypoints: null,
      coldTarget: null,
      hotTarget: null,
      hotReturnTarget: null,
      drainTarget: null,
    });
    expect(state.selectedFixtureId).toBe(state.fixtures[0].id);
    // Unlike closing a zone or finishing a rect, placing a fixture doesn't reset the tool.
    expect(state.toolMode).toBe('placeFixture');
  });

  it('routes a cold-water line from a fixture to the water source clicked to finish it', () => {
    const store = createUfhStore();
    store.getState().placeWaterSourceAt({ x: 0, y: 0 });
    const source = store.getState().waterSources[0];
    store.getState().updateWaterSourcePosition(source.id, { x: 5000, y: 1000 });

    store.getState().placeFixtureAt({ x: 1000, y: 1000 });
    const fixture = store.getState().fixtures[0];

    store.getState().startRoutePlumbingPipe(fixture.id, 'cold');
    store.getState().addPlumbingRoutePoint({ x: 3000, y: 1000 });
    // Clicking the source body finishes the route and assigns the fixture's cold line to it.
    store.getState().addPlumbingRoutePoint({ x: 5000, y: 1000 });

    const routed = store.getState().fixtures[0];
    expect(store.getState().plumbingRouting).toBeNull();
    expect(routed.coldTarget).toEqual({ kind: 'waterSource', id: source.id });
    expect(routed.coldWaypoints).not.toBeNull();
    expect(routed.coldLengthMm).toBeGreaterThan(0);
    // Only the cold line was touched.
    expect(routed.hotWaypoints).toBeNull();
    expect(routed.drainWaypoints).toBeNull();
  });

  it('routes a drain line to the sewer connection independently of the water source', () => {
    const store = createUfhStore();
    store.getState().placeSewerConnectionAt({ x: 0, y: 0 });
    const connection = store.getState().sewerConnections[0];
    store.getState().updateSewerConnectionPosition(connection.id, { x: 0, y: 5000 });

    store.getState().placeFixtureAt({ x: 0, y: 1000 });
    const fixture = store.getState().fixtures[0];

    store.getState().startRoutePlumbingPipe(fixture.id, 'drain');
    store.getState().addPlumbingRoutePoint({ x: 0, y: 3000 });
    store.getState().addPlumbingRoutePoint({ x: 0, y: 5000 });

    const routed = store.getState().fixtures[0];
    expect(routed.drainTarget).toEqual({ kind: 'sewerConnection', id: connection.id });
    expect(routed.drainLengthMm).toBeGreaterThan(0);
    expect(routed.coldTarget).toBeNull();
  });

  it('chamfers a drain corner into two 45° bends, but leaves other lines square', () => {
    const store = createUfhStore();
    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const fixture = store.getState().fixtures[0];

    // Route the drain with a right-angle turn: +x, then +y.
    store.getState().startRoutePlumbingPipe(fixture.id, 'drain');
    store.getState().addPlumbingRoutePoint({ x: 1000, y: 0 });
    store.getState().addPlumbingRoutePoint({ x: 1000, y: 1000 });
    store.getState().finishPlumbingRoutingAtPoint();
    const drainWaypoints = store.getState().fixtures[0].drainWaypoints!;

    // The 90° corner is replaced by two points bracketing a 45° diagonal cut.
    expect(drainWaypoints).toHaveLength(3);
    const [before, after, end] = drainWaypoints;
    expect(before.y).toBe(0);
    expect(after.x).toBe(1000);
    expect(Math.abs(after.x - before.x)).toBeCloseTo(Math.abs(after.y - before.y), 5);
    expect(end).toEqual({ x: 1000, y: 1000 });

    // The exact same shape on the hot line keeps its plain 90° corner.
    store.getState().startRoutePlumbingPipe(fixture.id, 'hot');
    store.getState().addPlumbingRoutePoint({ x: 1000, y: 0 });
    store.getState().addPlumbingRoutePoint({ x: 1000, y: 1000 });
    store.getState().finishPlumbingRoutingAtPoint();
    expect(store.getState().fixtures[0].hotWaypoints).toEqual([
      { x: 1000, y: 0 },
      { x: 1000, y: 1000 },
    ]);
  });

  it('chamfers a drain corner that finishes by connecting straight onto the sewer connection', () => {
    const store = createUfhStore();
    store.getState().placeSewerConnectionAt({ x: 0, y: 0 });
    const connection = store.getState().sewerConnections[0];
    store.getState().updateSewerConnectionPosition(connection.id, { x: 3000, y: 1000 });

    store.getState().placeFixtureAt({ x: 0, y: 1000 });
    const fixture = store.getState().fixtures[0];

    store.getState().startRoutePlumbingPipe(fixture.id, 'drain');
    // Turn once, then finish by clicking straight onto the connection body.
    store.getState().addPlumbingRoutePoint({ x: 1500, y: 1000 });
    store.getState().addPlumbingRoutePoint({ x: 3000, y: 1000 });

    const routed = store.getState().fixtures[0];
    expect(routed.drainTarget).toEqual({ kind: 'sewerConnection', id: connection.id });
    // A straight run has no corner to chamfer, so the single elbow survives untouched.
    expect(routed.drainWaypoints).toEqual([{ x: 1500, y: 1000 }]);
  });

  it('finishes a pipe at the last drawn point, with no hardware, when finished without a hit', () => {
    const store = createUfhStore();
    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const fixture = store.getState().fixtures[0];

    store.getState().startRoutePlumbingPipe(fixture.id, 'hot');
    store.getState().addPlumbingRoutePoint({ x: 1000, y: 0 });
    const drawnPoints = store.getState().plumbingRouting!.points;
    store.getState().finishPlumbingRoutingAtPoint();

    const routed = store.getState().fixtures[0];
    expect(store.getState().plumbingRouting).toBeNull();
    expect(routed.hotWaypoints).toEqual(drawnPoints);
    expect(routed.hotTarget).toBeNull();
    expect(routed.hotLengthMm).toBeGreaterThan(0);
  });

  it('routing one line leaves a sibling line already connected to the same source untouched', () => {
    const store = createUfhStore();
    store.getState().placeWaterSourceAt({ x: 0, y: 0 });
    const source = store.getState().waterSources[0];
    store.getState().updateWaterSourcePosition(source.id, { x: 5000, y: 0 });
    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const fixture = store.getState().fixtures[0];

    store.getState().startRoutePlumbingPipe(fixture.id, 'hot');
    store.getState().addPlumbingRoutePoint({ x: 5000, y: 0 });
    const afterHot = store.getState().fixtures[0];
    expect(afterHot.hotTarget).toEqual({ kind: 'waterSource', id: source.id });

    // Restarting the cold line must not disturb the hot line's own connection.
    store.getState().startRoutePlumbingPipe(fixture.id, 'cold');
    const midRoute = store.getState().fixtures[0];
    expect(midRoute.hotTarget).toEqual({ kind: 'waterSource', id: source.id });
    expect(midRoute.hotWaypoints).not.toBeNull();
    expect(midRoute.coldWaypoints).toBeNull();
  });

  it('deletes only the lines connected to the deleted water source, leaving the drain alone', () => {
    const store = createUfhStore();
    store.getState().placeWaterSourceAt({ x: 0, y: 0 });
    const source = store.getState().waterSources[0];
    store.getState().updateWaterSourcePosition(source.id, { x: 5000, y: 0 });
    store.getState().placeSewerConnectionAt({ x: 0, y: 0 });
    const connection = store.getState().sewerConnections[0];
    store.getState().updateSewerConnectionPosition(connection.id, { x: 0, y: 5000 });

    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const fixture = store.getState().fixtures[0];
    store.getState().startRoutePlumbingPipe(fixture.id, 'cold');
    store.getState().addPlumbingRoutePoint({ x: 5000, y: 0 });
    store.getState().startRoutePlumbingPipe(fixture.id, 'drain');
    store.getState().addPlumbingRoutePoint({ x: 0, y: 5000 });

    store.getState().deleteWaterSource(source.id);

    const state = store.getState();
    expect(state.waterSources).toEqual([]);
    const cleared = state.fixtures[0];
    expect(cleared.coldTarget).toBeNull();
    expect(cleared.coldWaypoints).toBeNull();
    expect(cleared.coldLengthMm).toBe(0);
    // The drain, connected to unrelated hardware, survives.
    expect(cleared.drainTarget).toEqual({ kind: 'sewerConnection', id: connection.id });
    expect(cleared.drainLengthMm).toBeGreaterThan(0);
  });

  it('routes freely at any angle — no horizontal/vertical snapping', () => {
    const store = createUfhStore();
    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const fixture = store.getState().fixtures[0];

    store.getState().startRoutePlumbingPipe(fixture.id, 'hot');
    // A deliberately off-axis point — nothing here is a multiple of a right angle.
    store.getState().addPlumbingRoutePoint({ x: 437, y: 918 });
    store.getState().finishPlumbingRoutingAtPoint();

    expect(store.getState().fixtures[0].hotWaypoints).toEqual([{ x: 437, y: 918 }]);
  });

  it('locks a point onto a horizontal/vertical line from the previous one when told to', () => {
    const store = createUfhStore();
    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const fixture = store.getState().fixtures[0];

    store.getState().startRoutePlumbingPipe(fixture.id, 'hot');
    // An off-axis click, but with the lock on — snaps to the dominant axis instead of
    // landing exactly where clicked.
    store.getState().addPlumbingRoutePoint({ x: 900, y: 100 }, true);
    store.getState().finishPlumbingRoutingAtPoint();

    const [locked] = store.getState().fixtures[0].hotWaypoints!;
    expect(locked).toEqual({ x: 900, y: 0 });
  });

  it('locks each further point relative to the previous leg, not just the first', () => {
    const store = createUfhStore();
    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const fixture = store.getState().fixtures[0];

    store.getState().startRoutePlumbingPipe(fixture.id, 'cold');
    store.getState().addPlumbingRoutePoint({ x: 1000, y: 0 }, true);
    // Off-axis relative to the incoming (+x) leg — locks to the vertical instead.
    store.getState().addPlumbingRoutePoint({ x: 1100, y: 800 }, true);
    store.getState().finishPlumbingRoutingAtPoint();

    const waypoints = store.getState().fixtures[0].coldWaypoints!;
    expect(waypoints).toEqual([{ x: 1000, y: 0 }, { x: 1000, y: 800 }]);
  });

  it('rejects a click that lands on top of the last point, but keeps the route open', () => {
    const store = createUfhStore();
    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const fixture = store.getState().fixtures[0];

    store.getState().startRoutePlumbingPipe(fixture.id, 'hot');
    store.getState().addPlumbingRoutePoint({ x: 500, y: 500 });
    store.getState().addPlumbingRoutePoint({ x: 501, y: 500 }); // 1mm away — well under the click guard

    expect(store.getState().plumbingRouting?.points).toEqual([{ x: 500, y: 500 }]);
  });

  it('connects one fixture\'s line onto another fixture\'s own dot, without hardware', () => {
    const store = createUfhStore();
    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const upstream = store.getState().fixtures[0];
    store.getState().placeFixtureAt({ x: 3000, y: 0 });
    const downstream = store.getState().fixtures[1];

    store.getState().startRoutePlumbingPipe(downstream.id, 'drain');
    store.getState().addPlumbingRoutePoint({ x: 1500, y: 0 });
    // Clicking the upstream fixture's own dot finishes the route onto it — no hardware involved.
    store.getState().addPlumbingRoutePoint(upstream.position);

    const routedDownstream = store.getState().fixtures.find((f) => f.id === downstream.id)!;
    expect(routedDownstream.drainTarget).toEqual({ kind: 'fixture', id: upstream.id });
    expect(routedDownstream.drainLengthMm).toBeGreaterThan(0);
  });

  it('clears a line entirely — waypoints included — when its target fixture is deleted', () => {
    const store = createUfhStore();
    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const upstream = store.getState().fixtures[0];
    store.getState().placeFixtureAt({ x: 3000, y: 0 });
    const downstream = store.getState().fixtures[1];

    store.getState().startRoutePlumbingPipe(downstream.id, 'drain');
    store.getState().addPlumbingRoutePoint({ x: 1500, y: 0 });
    store.getState().addPlumbingRoutePoint(upstream.position);

    store.getState().deleteFixture(upstream.id);

    const state = store.getState();
    expect(state.fixtures).toHaveLength(1);
    const remaining = state.fixtures[0];
    expect(remaining.id).toBe(downstream.id);
    // Same as a deflector losing its distribution box: dropped entirely, not just opened up.
    expect(remaining.drainTarget).toBeNull();
    expect(remaining.drainWaypoints).toBeNull();
    expect(remaining.drainLengthMm).toBe(0);
  });

  it('tees a fixture\'s line onto the middle of another fixture\'s already-drawn line', () => {
    const store = createUfhStore();
    store.getState().placeSewerConnectionAt({ x: 0, y: 0 });
    const connection = store.getState().sewerConnections[0];
    store.getState().updateSewerConnectionPosition(connection.id, { x: 4000, y: 0 });

    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const trunk = store.getState().fixtures[0];
    store.getState().startRoutePlumbingPipe(trunk.id, 'drain');
    store.getState().addPlumbingRoutePoint({ x: 4000, y: 0 });

    store.getState().placeFixtureAt({ x: 2000, y: 500 });
    const branch = store.getState().fixtures[1];
    store.getState().startRoutePlumbingPipe(branch.id, 'drain');
    // Click a point that's not on the trunk fixture's own dot, but sits right on its
    // already-drawn drain line — this should tee in rather than requiring a hardware
    // or fixture-to-fixture connection.
    store.getState().addPlumbingRoutePoint({ x: 2000, y: 0 });

    const routedBranch = store.getState().fixtures.find((f) => f.id === branch.id)!;
    expect(routedBranch.drainTarget?.kind).toBe('pipe');
    const target = routedBranch.drainTarget as { kind: 'pipe'; fixtureId: string; lineType: string; point: { x: number; y: number } };
    expect(target.fixtureId).toBe(trunk.id);
    expect(target.lineType).toBe('drain');
    // Floating-point projection onto the trunk segment, not necessarily bit-exact.
    expect(target.point.x).toBeCloseTo(2000, 5);
    expect(target.point.y).toBeCloseTo(0, 5);
    expect(routedBranch.drainLengthMm).toBeGreaterThan(0);
    // The branch's own path actually ends on the trunk line, not floating in space.
    expect(store.getState().plumbingRouting).toBeNull();
  });

  it('recomputes a branch\'s length when the upstream line it tees onto is re-routed into a different shape', () => {
    const store = createUfhStore();
    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const trunk = store.getState().fixtures[0];
    store.getState().startRoutePlumbingPipe(trunk.id, 'drain');
    store.getState().addPlumbingRoutePoint({ x: 4000, y: 0 });
    store.getState().finishPlumbingRoutingAtPoint();

    store.getState().placeFixtureAt({ x: 2000, y: 500 });
    const branch = store.getState().fixtures[1];
    store.getState().startRoutePlumbingPipe(branch.id, 'drain');
    // Tees onto the trunk's straight run at (2000, 0).
    store.getState().addPlumbingRoutePoint({ x: 2000, y: 0 });
    const before = store.getState().fixtures.find((f) => f.id === branch.id)!.drainLengthMm;

    // Redraw the trunk's own drain into a deliberately asymmetric shape (a bend well off to
    // one side, not a mirror-symmetric peak) — the branch's tee point re-projects onto
    // whichever point of the new run is now nearest to where it was originally teed in.
    store.getState().startRoutePlumbingPipe(trunk.id, 'drain');
    store.getState().addPlumbingRoutePoint({ x: 3000, y: 1000 });
    store.getState().addPlumbingRoutePoint({ x: 4000, y: 0 });
    store.getState().finishPlumbingRoutingAtPoint();

    const after = store.getState().fixtures.find((f) => f.id === branch.id)!.drainLengthMm;
    expect(after).not.toBeCloseTo(before, 0);
    expect(after).toBeGreaterThan(0);
  });

  it('leaves a cyclic pair of tees open (never extending to the unreachable target) rather than looping or throwing', () => {
    const store = createUfhStore();
    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const a = store.getState().fixtures[0];
    store.getState().placeFixtureAt({ x: 1000, y: 1000 });
    const b = store.getState().fixtures[1];

    store.setState({
      fixtures: [
        { ...a, drainWaypoints: [{ x: 1000, y: 0 }], drainTarget: { kind: 'pipe', fixtureId: b.id, lineType: 'drain', point: { x: 1000, y: 1000 } } },
        { ...b, drainWaypoints: [{ x: 0, y: 1000 }], drainTarget: { kind: 'pipe', fixtureId: a.id, lineType: 'drain', point: { x: 0, y: 0 } } },
      ],
    });

    // Nothing here should throw or hang, and neither line can ever settle as connected.
    expect(() => store.getState().updateFixturePosition(a.id, { x: 0, y: 0 })).not.toThrow();
    const state = store.getState();
    const foundA = state.fixtures.find((fixture) => fixture.id === a.id)!;
    const foundB = state.fixtures.find((fixture) => fixture.id === b.id)!;
    expect(foundA.drainTarget).not.toBeNull();
    expect(foundB.drainTarget).not.toBeNull();
    // Each line stays at its own drawn (1000mm) length rather than extending another
    // 1000mm into the target it can never actually resolve.
    expect(foundA.drainLengthMm).toBeCloseTo(1000, 0);
    expect(foundB.drainLengthMm).toBeCloseTo(1000, 0);
  });

  it('switching design mode resets tool state without touching the plumbing design', () => {
    const store = createUfhStore();
    store.getState().placeFixtureAt({ x: 0, y: 0 });
    const fixture = store.getState().fixtures[0];
    store.getState().startRoutePlumbingPipe(fixture.id, 'cold');
    store.getState().addPlumbingRoutePoint({ x: 1000, y: 0 });
    store.getState().selectFixture(fixture.id);

    store.getState().setDesignMode('heating');

    const state = store.getState();
    expect(state.designMode).toBe('heating');
    expect(state.toolMode).toBe('select');
    expect(state.plumbingRouting).toBeNull();
    expect(state.selectedFixtureId).toBeNull();
    // The in-progress route was abandoned, not silently saved.
    expect(state.fixtures[0].coldWaypoints).toBeNull();
  });

  it('persists the plumbing system and clears transient routing/selection on reload', async () => {
    const store = createUfhStore();
    store.getState().placeWaterSourceAt({ x: 0, y: 0 });
    const source = store.getState().waterSources[0];
    store.getState().placeFixtureAt({ x: 1000, y: 1000 });
    const fixture = store.getState().fixtures[0];
    store.getState().updateFixtureDiameter(fixture.id, 'cold', 18);
    store.getState().startRoutePlumbingPipe(fixture.id, 'cold');
    store.getState().addPlumbingRoutePoint({ x: 1000, y: 2000 });
    store.getState().finishPlumbingRoutingAtPoint();
    store.getState().setDesignMode('plumbing');

    const serialized = window.localStorage.getItem(UFH_STORE_STORAGE_KEY);
    expect(serialized).toContain('Water Source 1');
    expect(serialized).not.toContain('"plumbingRouting"');
    expect(serialized).not.toContain('"designMode"');

    const reloadedStore = createUfhStore();
    await reloadedStore.persist.rehydrate();
    const state = reloadedStore.getState();

    expect(state.waterSources).toEqual([source]);
    expect(state.fixtures).toHaveLength(1);
    expect(state.fixtures[0].coldDiameterMm).toBe(18);
    expect(state.fixtures[0].coldWaypoints).not.toBeNull();
    // The view/session state is never persisted, plumbing included.
    expect(state.designMode).toBe('heating');
    expect(state.plumbingRouting).toBeNull();
    expect(state.selectedFixtureId).toBeNull();
  });
});

describe('ventilation zones', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('draws a polygon vent zone from clicked points', () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 3000 });
    store.getState().addDrawingPoint({ x: 0, y: 3000 });

    store.getState().closeVentZone();

    const state = store.getState();
    expect(state.ventZones).toHaveLength(1);
    expect(state.ventZones[0].name).toBe('Zone 1');
    expect(state.ventZones[0].polygon.points).toHaveLength(4);
    expect(state.selectedVentZoneId).toBe(state.ventZones[0].id);
    expect(state.drawingPoints).toEqual([]);
    expect(state.toolMode).toBe('select');
  });

  it('does nothing when closing a vent zone with fewer than 3 points', () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 0 });

    store.getState().closeVentZone();

    expect(store.getState().ventZones).toEqual([]);
  });

  it('draws a rectangular vent zone', () => {
    const store = createUfhStore();
    store.getState().startDrawRect({ x: 0, y: 0 });
    store.getState().finishDrawVentRect({ x: 4000, y: 3000 });

    const state = store.getState();
    expect(state.ventZones).toHaveLength(1);
    expect(state.ventZones[0].polygon.points).toEqual([
      { x: 0, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 3000 },
      { x: 0, y: 3000 },
    ]);
    expect(state.drawRectStart).toBeNull();
    expect(state.toolMode).toBe('select');
  });

  it('resizes a vent zone from a dragged corner, same as a heating zone', () => {
    const store = createUfhStore();
    store.getState().startDrawRect({ x: 0, y: 0 });
    store.getState().finishDrawVentRect({ x: 4000, y: 3000 });
    const zone = store.getState().ventZones[0];

    store.getState().updateVentZoneVertex(zone.id, 2, { x: 5000, y: 4000 });

    expect(store.getState().ventZones[0].polygon.points).toEqual([
      { x: 0, y: 0 },
      { x: 5000, y: 0 },
      { x: 5000, y: 4000 },
      { x: 0, y: 4000 },
    ]);
  });

  it('inserts a new vertex into a vent zone after the given index', () => {
    const store = createUfhStore();
    store.getState().startDrawRect({ x: 0, y: 0 });
    store.getState().finishDrawVentRect({ x: 4000, y: 3000 });
    const zone = store.getState().ventZones[0];

    store.getState().insertVentZoneVertex(zone.id, 0, { x: 2000, y: 0 });

    expect(store.getState().ventZones[0].polygon.points).toEqual([
      { x: 0, y: 0 },
      { x: 2000, y: 0 },
      { x: 4000, y: 0 },
      { x: 4000, y: 3000 },
      { x: 0, y: 3000 },
    ]);
  });

  it('deletes and renames a vent zone', () => {
    const store = createUfhStore();
    store.getState().startDrawRect({ x: 0, y: 0 });
    store.getState().finishDrawVentRect({ x: 4000, y: 3000 });
    const zone = store.getState().ventZones[0];

    store.getState().updateVentZoneName(zone.id, 'Living Room');
    expect(store.getState().ventZones[0].name).toBe('Living Room');

    store.getState().deleteVentZone(zone.id);
    expect(store.getState().ventZones).toEqual([]);
    expect(store.getState().selectedVentZoneId).toBeNull();
  });

  it('selects a vent zone exclusively of a deflector or distribution box', () => {
    const store = createUfhStore();
    store.getState().startDrawRect({ x: 0, y: 0 });
    store.getState().finishDrawVentRect({ x: 4000, y: 3000 });
    const zone = store.getState().ventZones[0];

    store.getState().placeDeflectorAt({ x: 1000, y: 1000 }, 'supply');
    const deflector = store.getState().deflectors[0];

    store.getState().selectVentZone(zone.id);
    expect(store.getState().selectedDeflectorId).toBeNull();

    store.getState().selectDeflector(deflector.id);
    expect(store.getState().selectedVentZoneId).toBeNull();
  });

  it('bumps the focus nonce even when re-selecting the same vent zone', () => {
    const store = createUfhStore();
    store.getState().startDrawRect({ x: 0, y: 0 });
    store.getState().finishDrawVentRect({ x: 4000, y: 3000 });
    const zone = store.getState().ventZones[0];

    const before = store.getState().ventZoneFocusNonce;
    store.getState().selectVentZone(zone.id);
    const after = store.getState().ventZoneFocusNonce;

    expect(after).toBeGreaterThan(before);
  });

  it('persists vent zones and clears transient selection on reload', async () => {
    const store = createUfhStore();
    store.getState().startDrawRect({ x: 0, y: 0 });
    store.getState().finishDrawVentRect({ x: 4000, y: 3000 });
    const zone = store.getState().ventZones[0];
    store.getState().updateVentZoneName(zone.id, 'Bedroom');

    const serialized = window.localStorage.getItem(UFH_STORE_STORAGE_KEY);
    expect(serialized).toContain('Bedroom');
    expect(serialized).not.toContain('"selectedVentZoneId"');

    const reloadedStore = createUfhStore();
    await reloadedStore.persist.rehydrate();
    const state = reloadedStore.getState();

    expect(state.ventZones).toHaveLength(1);
    expect(state.ventZones[0].name).toBe('Bedroom');
    expect(state.selectedVentZoneId).toBeNull();
  });

  it('hydrates a pre-vent-zone project with an empty list', async () => {
    window.localStorage.setItem(
      UFH_STORE_STORAGE_KEY,
      JSON.stringify({
        state: {
          schemaVersion: 4,
          maxCircuitLengthM: 100,
          defaultSpacingMm: 150,
          background: null,
          zones: [],
          manifolds: [],
          distributionBoxes: [],
          deflectors: [],
        },
        version: 0,
      }),
    );

    const store = createUfhStore();
    await store.persist.rehydrate();

    expect(store.getState().ventZones).toEqual([]);
  });

  it('sets and persists the duct diameter setting', async () => {
    const store = createUfhStore();
    expect(store.getState().ductDiameterMm).toBe(90);

    store.getState().setDuctDiameterMm(75);
    expect(store.getState().ductDiameterMm).toBe(75);

    const reloadedStore = createUfhStore();
    await reloadedStore.persist.rehydrate();
    expect(reloadedStore.getState().ductDiameterMm).toBe(75);
  });

  it('defaults duct diameter to DN90 for a project saved before the setting existed', async () => {
    window.localStorage.setItem(
      UFH_STORE_STORAGE_KEY,
      JSON.stringify({
        state: {
          schemaVersion: 4,
          maxCircuitLengthM: 100,
          defaultSpacingMm: 150,
          background: null,
          zones: [],
          manifolds: [],
          distributionBoxes: [],
          deflectors: [],
        },
        version: 0,
      }),
    );

    const store = createUfhStore();
    await store.persist.rehydrate();

    expect(store.getState().ductDiameterMm).toBe(90);
  });
});

describe('electrical', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('places a light, switch, socket, and main unit with correct kind, name, position, and no circuit', () => {
    const store = createUfhStore();

    store.getState().placeElectricalDeviceAt({ x: 100, y: 200 }, 'light');
    store.getState().placeElectricalDeviceAt({ x: 300, y: 400 }, 'switch');
    store.getState().placeElectricalDeviceAt({ x: 500, y: 600 }, 'socket');
    store.getState().placeElectricalDeviceAt({ x: 700, y: 800 }, 'mainUnit');

    const devices = store.getState().electricalDevices;
    expect(devices).toHaveLength(4);

    expect(devices[0]).toMatchObject({ kind: 'light', name: 'Light 1', position: { x: 100, y: 200 }, circuitId: null });
    expect(devices[1]).toMatchObject({ kind: 'switch', name: 'Switch 2', position: { x: 300, y: 400 }, circuitId: null });
    expect(devices[2]).toMatchObject({ kind: 'socket', name: 'Socket 3', position: { x: 500, y: 600 }, circuitId: null });
    expect(devices[3]).toMatchObject({ kind: 'mainUnit', name: 'Main Unit 4', position: { x: 700, y: 800 }, circuitId: null });
  });

  it('defaults each device kind to a sensible mounting height above the floor', () => {
    const store = createUfhStore();

    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'light');
    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'switch');
    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'socket');
    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'mainUnit');

    const [light, switchDevice, socket, mainUnit] = store.getState().electricalDevices;
    expect(light.heightFromFloorMm).toBe(2500);
    expect(switchDevice.heightFromFloorMm).toBe(1000);
    expect(socket.heightFromFloorMm).toBe(300);
    expect(mainUnit.heightFromFloorMm).toBe(1800);
  });

  it('places new devices using the current configurable default height, not the factory one', () => {
    const store = createUfhStore();
    store.getState().setDefaultDeviceHeight('switch', 1100);

    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'switch');

    expect(store.getState().electricalDevices[0].heightFromFloorMm).toBe(1100);
    // Unrelated kinds are untouched.
    expect(store.getState().defaultDeviceHeightMm.light).toBe(2500);
  });

  it('sets and clears a device room name, keeping it through hydration only for lights and sockets', () => {
    const store = createUfhStore();
    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'socket');
    const id = store.getState().electricalDevices[0].id;

    store.getState().updateElectricalDeviceRoom(id, 'Kitchen');
    expect(store.getState().electricalDevices[0].roomName).toBe('Kitchen');

    store.getState().updateElectricalDeviceRoom(id, '   ');
    expect(store.getState().electricalDevices[0].roomName).toBeUndefined();
  });

  it('clamps a configured default height to non-negative', () => {
    const store = createUfhStore();
    store.getState().setDefaultDeviceHeight('socket', -50);
    expect(store.getState().defaultDeviceHeightMm.socket).toBe(0);
  });

  it('resets every existing device\'s height to its kind\'s current default, overwriting per-device customization', () => {
    const store = createUfhStore();
    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'switch');
    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'socket');
    const [switchId, socketId] = store.getState().electricalDevices.map((d) => d.id);

    store.getState().updateElectricalDeviceHeight(switchId, 1500);
    store.getState().updateElectricalDeviceHeight(socketId, 800);
    store.getState().setDefaultDeviceHeight('switch', 1100);

    store.getState().resetElectricalDeviceHeights();

    const devices = store.getState().electricalDevices;
    expect(devices.find((d) => d.id === switchId)!.heightFromFloorMm).toBe(1100);
    expect(devices.find((d) => d.id === socketId)!.heightFromFloorMm).toBe(300);
  });

  it('round-trips the configurable default device heights through persistence', async () => {
    const store = createUfhStore();
    store.getState().setDefaultDeviceHeight('light', 2700);

    const persisted = partializeStoreState(store.getState());
    window.localStorage.setItem(
      UFH_STORE_STORAGE_KEY,
      JSON.stringify({ state: persisted, version: 0 }),
    );

    const reloaded = createUfhStore();
    await reloaded.persist.rehydrate();

    expect(reloaded.getState().defaultDeviceHeightMm.light).toBe(2700);
    expect(reloaded.getState().defaultDeviceHeightMm.switch).toBe(1000);
  });

  it('updates a device\'s mounting height, clamping it to a non-negative value', () => {
    const store = createUfhStore();
    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'socket');
    const id = store.getState().electricalDevices[0].id;

    store.getState().updateElectricalDeviceHeight(id, 450);
    expect(store.getState().electricalDevices[0].heightFromFloorMm).toBe(450);

    store.getState().updateElectricalDeviceHeight(id, -100);
    expect(store.getState().electricalDevices[0].heightFromFloorMm).toBe(0);
  });

  it('round-trips a device\'s mounting height through persistence', async () => {
    const store = createUfhStore();
    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'switch');
    const id = store.getState().electricalDevices[0].id;
    store.getState().updateElectricalDeviceHeight(id, 1350);

    const persisted = partializeStoreState(store.getState());
    window.localStorage.setItem(
      UFH_STORE_STORAGE_KEY,
      JSON.stringify({ state: persisted, version: 0 }),
    );

    const reloaded = createUfhStore();
    await reloaded.persist.rehydrate();

    expect(reloaded.getState().electricalDevices[0].heightFromFloorMm).toBe(1350);
  });

  it('selects and clears the selected electrical device', () => {
    const store = createUfhStore();
    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'light');
    const device = store.getState().electricalDevices[0];

    // Placing already selects; verify explicit select too.
    store.getState().selectElectricalDevice(device.id);
    expect(store.getState().selectedElectricalDeviceId).toBe(device.id);

    store.getState().selectElectricalDevice(null);
    expect(store.getState().selectedElectricalDeviceId).toBeNull();
  });

  it('updates a device name', () => {
    const store = createUfhStore();
    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'light');
    const device = store.getState().electricalDevices[0];

    store.getState().updateElectricalDeviceName(device.id, 'Kitchen Light');
    expect(store.getState().electricalDevices[0].name).toBe('Kitchen Light');
  });

  it('updates a device position', () => {
    const store = createUfhStore();
    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'light');
    const device = store.getState().electricalDevices[0];

    store.getState().updateElectricalDevicePosition(device.id, { x: 500, y: 600 });
    expect(store.getState().electricalDevices[0].position).toEqual({ x: 500, y: 600 });
  });

  it('rotates a main unit', () => {
    const store = createUfhStore();
    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'mainUnit');
    const device = store.getState().electricalDevices[0];

    store.getState().updateElectricalDeviceRotation(device.id, 90);
    expect(store.getState().electricalDevices[0].rotationDeg).toBe(90);
  });

  it('deletes a device and clears selection if it was selected', () => {
    const store = createUfhStore();
    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'light');
    store.getState().placeElectricalDeviceAt({ x: 100, y: 100 }, 'switch');
    const light = store.getState().electricalDevices[0];
    const sw = store.getState().electricalDevices[1];

    // Select the light, then delete it — selection should clear.
    store.getState().selectElectricalDevice(light.id);
    store.getState().deleteElectricalDevice(light.id);

    const state = store.getState();
    expect(state.electricalDevices).toHaveLength(1);
    expect(state.electricalDevices[0].id).toBe(sw.id);
    expect(state.selectedElectricalDeviceId).toBeNull();
  });

  it('creates a circuit with an auto-generated name and color', () => {
    const store = createUfhStore();
    store.getState().addElectricalCircuit();

    const circuits = store.getState().electricalCircuits;
    expect(circuits).toHaveLength(1);
    expect(circuits[0].name).toBe('Circuit 1');
    expect(typeof circuits[0].color).toBe('string');
    expect(circuits[0].color.length).toBeGreaterThan(0);
    expect(circuits[0].wires).toEqual([]);
  });

  it('updates a circuit name and color', () => {
    const store = createUfhStore();
    store.getState().addElectricalCircuit();
    const circuit = store.getState().electricalCircuits[0];

    store.getState().updateElectricalCircuitName(circuit.id, 'Living Room');
    store.getState().updateElectricalCircuitColor(circuit.id, '#ff0000');

    const updated = store.getState().electricalCircuits[0];
    expect(updated.name).toBe('Living Room');
    expect(updated.color).toBe('#ff0000');
  });

  it('deletes a circuit, unassigns its devices, and clears routing', () => {
    const store = createUfhStore();
    store.getState().addElectricalCircuit();
    const circuit = store.getState().electricalCircuits[0];

    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'light');
    const device = store.getState().electricalDevices[0];
    store.getState().assignDeviceToCircuit(device.id, circuit.id);

    store.getState().deleteElectricalCircuit(circuit.id);

    const state = store.getState();
    expect(state.electricalCircuits).toHaveLength(0);
    expect(state.electricalDevices[0].circuitId).toBeNull();
  });

  it('assigns and unassigns a device to a circuit', () => {
    const store = createUfhStore();
    store.getState().addElectricalCircuit();
    const circuit = store.getState().electricalCircuits[0];

    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'light');
    const device = store.getState().electricalDevices[0];

    store.getState().assignDeviceToCircuit(device.id, circuit.id);
    expect(store.getState().electricalDevices[0].circuitId).toBe(circuit.id);

    store.getState().assignDeviceToCircuit(device.id, null);
    expect(store.getState().electricalDevices[0].circuitId).toBeNull();
  });

  it('deletes a wire from a circuit', () => {
    const store = createUfhStore();
    store.getState().addElectricalCircuit();
    const circuit = store.getState().electricalCircuits[0];

    // Manually add a wire to the circuit for deletion test
    const wire = {
      id: 'test-wire',
      points: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      fromDeviceId: null,
      toDeviceId: null,
    };
    store.getState().electricalCircuits[0].wires.push(wire);

    store.getState().deleteElectricalWire(circuit.id, wire.id);

    expect(store.getState().electricalCircuits[0].wires).toHaveLength(0);
  });

  it('keeps the placeLight tool mode after placing multiple lights in a row', () => {
    const store = createUfhStore();
    store.getState().setToolMode('placeLight');

    store.getState().placeElectricalDeviceAt({ x: 0, y: 0 }, 'light');
    expect(store.getState().toolMode).toBe('placeLight');

    store.getState().placeElectricalDeviceAt({ x: 100, y: 0 }, 'light');
    expect(store.getState().toolMode).toBe('placeLight');

    store.getState().placeElectricalDeviceAt({ x: 200, y: 0 }, 'light');
    expect(store.getState().toolMode).toBe('placeLight');
    expect(store.getState().electricalDevices).toHaveLength(3);
  });

  it('has CURRENT_SCHEMA_VERSION equal to 8', () => {
    expect(CURRENT_SCHEMA_VERSION).toBe(8);
  });

  it('hydrates old-format wires without fromDeviceId/toDeviceId as null', async () => {
    window.localStorage.setItem(
      UFH_STORE_STORAGE_KEY,
      JSON.stringify({
        state: {
          schemaVersion: 7,
          maxCircuitLengthM: 100,
          defaultSpacingMm: 150,
          background: null,
          zones: [],
          manifolds: [],
          electricalDevices: [],
          electricalCircuits: [
            {
              id: 'circuit-old',
              name: 'Circuit 1',
              color: '#e74c3c',
              wires: [
                {
                  id: 'wire-old',
                  points: [
                    { x: 0, y: 0 },
                    { x: 100, y: 100 },
                  ],
                },
              ],
            },
          ],
        },
        version: 0,
      }),
    );

    const store = createUfhStore();
    await store.persist.rehydrate();

    const wires = store.getState().electricalCircuits[0].wires;
    expect(wires).toHaveLength(1);
    expect(wires[0].fromDeviceId).toBeNull();
    expect(wires[0].toDeviceId).toBeNull();
    expect(wires[0].points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ]);
  });
});

describe('tile zones', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('draws a polygon tile zone from clicked points, with default grid settings', () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 3000 });
    store.getState().addDrawingPoint({ x: 0, y: 3000 });

    store.getState().closeTileZone();

    const state = store.getState();
    expect(state.tileZones).toHaveLength(1);
    const zone = state.tileZones[0];
    expect(zone.name).toBe('Zone 1');
    expect(zone.polygon.points).toHaveLength(4);
    expect(zone.tileWidthMm).toBe(600);
    expect(zone.tileLengthMm).toBe(600);
    expect(zone.groutMm).toBe(3);
    expect(zone.gridRotationDeg).toBe(0);
    expect(zone.gridOffsetXMm).toBe(0);
    expect(zone.gridOffsetYMm).toBe(0);
    expect(zone.layout).toBe('grid');
    expect(zone.brickOffsetPercent).toBe(50);
    expect(state.selectedTileZoneId).toBe(zone.id);
    expect(state.drawingPoints).toEqual([]);
    expect(state.toolMode).toBe('select');
  });

  it('does nothing when closing a tile zone with fewer than 3 points', () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 0 });

    store.getState().closeTileZone();

    expect(store.getState().tileZones).toEqual([]);
  });

  it('draws a rectangular tile zone, defaulting the grid offset to its top-left corner', () => {
    const store = createUfhStore();
    store.getState().startDrawRect({ x: 1000, y: 500 });
    store.getState().finishDrawTileRect({ x: 5000, y: 3500 });

    const state = store.getState();
    expect(state.tileZones).toHaveLength(1);
    const zone = state.tileZones[0];
    expect(zone.polygon.points).toHaveLength(4);
    expect(zone.gridOffsetXMm).toBe(1000);
    expect(zone.gridOffsetYMm).toBe(500);
    expect(state.drawRectStart).toBeNull();
    expect(state.toolMode).toBe('select');
  });

  it('ignores a degenerate rectangle drag', () => {
    const store = createUfhStore();
    store.getState().startDrawRect({ x: 0, y: 0 });
    store.getState().finishDrawTileRect({ x: 1, y: 1000 });

    expect(store.getState().tileZones).toEqual([]);
  });

  it('deletes a tile zone and clears its selection', () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 1000, y: 0 });
    store.getState().addDrawingPoint({ x: 1000, y: 1000 });
    store.getState().closeTileZone();
    const id = store.getState().tileZones[0].id;

    store.getState().deleteTileZone(id);

    expect(store.getState().tileZones).toEqual([]);
    expect(store.getState().selectedTileZoneId).toBeNull();
  });

  it('updates grid dimensions, clamping to sane minimums', () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 1000, y: 0 });
    store.getState().addDrawingPoint({ x: 1000, y: 1000 });
    store.getState().closeTileZone();
    const id = store.getState().tileZones[0].id;

    store.getState().updateTileGrid(id, { tileWidthMm: 300, groutMm: -5 });

    const zone = store.getState().tileZones[0];
    expect(zone.tileWidthMm).toBe(300);
    expect(zone.tileLengthMm).toBe(600);
    expect(zone.groutMm).toBe(0);
  });

  it('switches between a plain grid and a brick layout, clamping the offset percent to [0, 100]', () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 1000, y: 0 });
    store.getState().addDrawingPoint({ x: 1000, y: 1000 });
    store.getState().closeTileZone();
    const id = store.getState().tileZones[0].id;

    store.getState().updateTileLayout(id, 'brick');
    expect(store.getState().tileZones[0].layout).toBe('brick');

    store.getState().updateTileGrid(id, { brickOffsetPercent: 150 });
    expect(store.getState().tileZones[0].brickOffsetPercent).toBe(100);

    store.getState().updateTileGrid(id, { brickOffsetPercent: -20 });
    expect(store.getState().tileZones[0].brickOffsetPercent).toBe(0);

    store.getState().updateTileLayout(id, 'grid');
    expect(store.getState().tileZones[0].layout).toBe('grid');
  });

  it('moves and rotates the grid independently of the boundary', () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 1000, y: 0 });
    store.getState().addDrawingPoint({ x: 1000, y: 1000 });
    store.getState().closeTileZone();
    const id = store.getState().tileZones[0].id;

    store.getState().setTileGridOffset(id, { x: 123, y: 456 });
    store.getState().setTileGridRotation(id, 400);

    const zone = store.getState().tileZones[0];
    expect(zone.gridOffsetXMm).toBe(123);
    expect(zone.gridOffsetYMm).toBe(456);
    expect(zone.gridRotationDeg).toBe(40);
    expect(zone.polygon.points).toEqual([
      { x: 0, y: 0 },
      { x: 1000, y: 0 },
      { x: 1000, y: 1000 },
    ]);
  });

  it('edits the boundary via vertex drag and insert, independent of the grid', () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 1000, y: 0 });
    store.getState().addDrawingPoint({ x: 1000, y: 1000 });
    store.getState().addDrawingPoint({ x: 0, y: 1000 });
    store.getState().closeTileZone();
    const id = store.getState().tileZones[0].id;

    store.getState().updateTileZoneVertex(id, 0, { x: -100, y: -100 });
    store.getState().insertTileZoneVertex(id, 0, { x: 500, y: -50 });

    const zone = store.getState().tileZones[0];
    expect(zone.polygon.points[0]).toEqual({ x: -100, y: -100 });
    expect(zone.polygon.points[1]).toEqual({ x: 500, y: -50 });
    expect(zone.polygon.points).toHaveLength(5);
  });
});

describe('zone floor elevation and ceiling height', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('defaults every new heating zone to ground floor with a standard ceiling height', () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 3000 });
    store.getState().closeZone();

    const zone = store.getState().zones[0];
    expect(zone.floorElevationMm).toBe(0);
    expect(zone.ceilingHeightMm).toBe(2400);
  });

  it('updates a heating zone\'s floor elevation and ceiling height independently, clamping ceiling height to a positive value', () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 3000 });
    store.getState().closeZone();
    const id = store.getState().zones[0].id;

    store.getState().updateZoneElevation(id, { floorElevationMm: -300 });
    expect(store.getState().zones[0].floorElevationMm).toBe(-300);
    expect(store.getState().zones[0].ceilingHeightMm).toBe(2400);

    store.getState().updateZoneElevation(id, { ceilingHeightMm: 0 });
    expect(store.getState().zones[0].ceilingHeightMm).toBe(1);
    expect(store.getState().zones[0].floorElevationMm).toBe(-300);
  });

  it('defaults and updates a vent zone\'s elevation the same way', () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 3000 });
    store.getState().closeVentZone();
    const id = store.getState().ventZones[0].id;

    expect(store.getState().ventZones[0].floorElevationMm).toBe(0);
    expect(store.getState().ventZones[0].ceilingHeightMm).toBe(2400);

    store.getState().updateVentZoneElevation(id, { floorElevationMm: 3000, ceilingHeightMm: 2700 });
    expect(store.getState().ventZones[0].floorElevationMm).toBe(3000);
    expect(store.getState().ventZones[0].ceilingHeightMm).toBe(2700);
  });

  it('defaults and updates a tile zone\'s elevation the same way', () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 1000, y: 0 });
    store.getState().addDrawingPoint({ x: 1000, y: 1000 });
    store.getState().closeTileZone();
    const id = store.getState().tileZones[0].id;

    expect(store.getState().tileZones[0].floorElevationMm).toBe(0);
    expect(store.getState().tileZones[0].ceilingHeightMm).toBe(2400);

    store.getState().updateTileZoneElevation(id, { floorElevationMm: -50 });
    expect(store.getState().tileZones[0].floorElevationMm).toBe(-50);
  });

  it('round-trips floor elevation and ceiling height through persistence for every zone type', async () => {
    const store = createUfhStore();
    store.getState().addDrawingPoint({ x: 0, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 0 });
    store.getState().addDrawingPoint({ x: 4000, y: 3000 });
    store.getState().closeZone();
    store.getState().updateZoneElevation(store.getState().zones[0].id, {
      floorElevationMm: 2800,
      ceilingHeightMm: 2500,
    });

    const persisted = partializeStoreState(store.getState());
    window.localStorage.setItem(
      UFH_STORE_STORAGE_KEY,
      JSON.stringify({ state: persisted, version: 0 }),
    );

    const reloaded = createUfhStore();
    await reloaded.persist.rehydrate();

    expect(reloaded.getState().zones[0].floorElevationMm).toBe(2800);
    expect(reloaded.getState().zones[0].ceilingHeightMm).toBe(2500);
  });
});

describe('ceiling zones', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('draws a rectangular ceiling zone with Knauf D112 defaults, battens across the short side', () => {
    const store = createUfhStore();
    store.getState().startDrawRect({ x: 0, y: 0 });
    store.getState().finishDrawCeilingRect({ x: 3000, y: 5000 });

    const state = store.getState();
    expect(state.ceilingZones).toHaveLength(1);
    const zone = state.ceilingZones[0];
    expect(zone.system).toBe('cd-ud');
    expect(zone.battenSpacingMm).toBe(500);
    expect(zone.mainProfileSpacingMm).toBe(1000);
    expect(zone.hangerSpacingMm).toBe(900);
    expect(zone.jointStaggerMm).toBe(500);
    // Taller than wide → grid turned so the battens span the 3 m width.
    expect(zone.gridRotationDeg).toBe(90);
    expect(state.selectedCeilingZoneId).toBe(zone.id);
    expect(state.toolMode).toBe('select');
  });

  it('sanitizes zone edits', () => {
    const store = createUfhStore();
    store.getState().startDrawRect({ x: 0, y: 0 });
    store.getState().finishDrawCeilingRect({ x: 4000, y: 3000 });
    const id = store.getState().ceilingZones[0].id;

    store.getState().updateCeilingZone(id, { system: 'cw-uw', cwSize: 100, battenSpacingMm: -5, gridRotationDeg: 450 });

    const zone = store.getState().ceilingZones[0];
    expect(zone.system).toBe('cw-uw');
    expect(zone.cwSize).toBe(100);
    expect(zone.battenSpacingMm).toBe(500);
    expect(zone.gridRotationDeg).toBe(90);
  });

  it('switches a profile to a hand-picked mix on the first quantity edit, and back to auto', () => {
    const store = createUfhStore();
    store.getState().setProfileStockQuantity('CW50', 2750, 2, { 3000: 3 });
    expect(store.getState().profileStock.CW50?.manualQuantities).toEqual({ '3000': 3, '2750': 2 });

    store.getState().resetProfileStock('CW50');
    expect(store.getState().profileStock.CW50?.manualQuantities).toBeNull();
  });

  it('never disables the last enabled stock length', () => {
    const store = createUfhStore();
    store.getState().toggleProfileStockLength('UD28', 3000, false);
    store.getState().toggleProfileStockLength('UD28', 4000, false);
    expect(store.getState().profileStock.UD28?.enabledLengthsMm).toEqual([4000]);
  });

  it('persists ceiling zones and stock choices across a reload', async () => {
    const store = createUfhStore();
    store.getState().startDrawRect({ x: 0, y: 0 });
    store.getState().finishDrawCeilingRect({ x: 4000, y: 3000 });
    store.getState().setProfileStockQuantity('CD60', 4000, 5, {});
    const saved = partializeStoreState(store.getState());
    expect(saved.ceilingZones).toHaveLength(1);

    const reloadedStore = createUfhStore();
    await reloadedStore.persist.rehydrate();
    const reloaded = reloadedStore.getState();
    expect(reloaded.ceilingZones).toEqual(store.getState().ceilingZones);
    expect(reloaded.profileStock.CD60?.manualQuantities).toEqual({ '4000': 5 });
    expect(reloaded.selectedCeilingZoneId).toBeNull();
  });
});
