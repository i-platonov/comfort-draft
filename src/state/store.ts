import { DOOR_TYPES } from '../types';
import { DEFAULT_FURNITURE_SIZE_MM, clampFurnitureSize, hydrateFurniture, normalizeRotationDeg } from '../geometry/furniture';
import type { DoorType, Floor } from '../types';
import {
  DEFAULT_FLOORS,
  emptyFloorData,
  floorContextFor,
  floorDrawings,
  GROUND_FLOOR_ID,
  otherFloorsZoneWeightM2,
  hydrateFloors,
  hydrateOtherFloorData,
  pickFloorData,
  type FloorData,
} from './floors';
import { create, type StateCreator } from 'zustand';
import { isRoomKind, isValidRoomAirflow } from '../geometry/roomVentilation';
import { floorOutputAtFlowW, zoneRoomTempsC } from '../geometry/floorEmission';
import { zoneFloor, zoneMaxPracticalOutputW } from '../geometry/quantities';
import { createJSONStorage, persist, type PersistOptions } from 'zustand/middleware';
import {
  AirflowLabelPosition,
  Background,
  CalibrationState,
  CeilingSystem,
  CeilingZone,
  CwProfileSize,
  DesignMode,
  FurnitureItem,
  FurnitureKind,
  ConstructionSettings,
  DrawingSheetSettings,
  InsulationLayer,
  InsulationMaterial,
  MasonryMaterial,
  RoomDefinition,
  Skylight,
  DuctRoutingState,
  ElectricalCircuit,
  ElectricalDevice,
  ElectricalDeviceKind,
  ElectricalWire,
  LeaderRoutingState,
  Manifold,
  SwitchType,
  MeasurementState,
  PlumbingConnectionTarget,
  PlumbingFixture,
  PlumbingLineType,
  PlumbingRoutingState,
  Point,
  ProfileStockChoice,
  Polygon,
  SewerConnection,
  SpiralStartDirection,
  TileLayout,
  TitleBlockFields,
  TileZone,
  ToolMode,
  VentDeflector,
  VentDistributionBox,
  VentDuctType,
  VentZone,
  WaterSource,
  Wall,
  Opening,
  OpeningKind,
  Zone,
  ZoneConnectionCorner,
} from '../types';
import { convertExtractedFloorPlan, type RawExtractedFloorPlan } from '../geometry/floorPlanExtraction';
import { DEFAULT_OPENING_WIDTH_MM, DEFAULT_SKYLIGHT_SIZE_MM } from '../geometry/openingPlacement';
import { isValidLambda } from '../geometry/thermalConductivity';
import { MASONRY } from '../geometry/masonry';
import { outwardSide } from '../geometry/wallInsulation';
import { zoneHeatDemand } from '../geometry/zoneHeatDemand';
import { DEFAULT_CONSTRUCTION, applyConstructionPatch, hydrateConstruction } from './construction';
import type { ConstructionPatch } from './construction';
import { generateSerpentine, getSpiralStubs } from '../geometry/spiral';
import { distanceMm, pathLengthMm } from '../geometry/length';
import { polygonArea } from '../geometry/offset';
import {
  clampManifoldOffset,
  getManifoldLayout,
  getZoneManifoldPorts,
  projectPointOntoManifold,
} from '../geometry/manifoldRouting';
import { isAxisAlignedRect, resizeRectFromCorner } from '../geometry/rect';
import { polygonBoundsMm } from '../geometry/tileGrid';
import {
  PROFILE_CATALOG,
  type ProfileKey,
  defaultGridRotationDeg,
  defaultJointStaggerMm,
} from '../geometry/drywallCeiling';
import {
  DEFAULT_DESIGN_INDOOR_TEMP_C,
  DEFAULT_FLOOR_HEATING_SHARE_PCT,
  DEFAULT_HEAT_LOSS_WEIGHT,
  DEFAULT_OUTDOOR_DESIGN_TEMP_C,
  DEFAULT_PIPE_OUTER_DIAMETER_MM,
  DEFAULT_TARGET_ROOM_TEMP_C,
  requiredFlowLpmPer100m,
  MAX_PRACTICAL_FLOW_LPM_PER_100M,
  zoneFlowLpm,
} from '../geometry/heat';
import { dxfBoundingBox } from '../geometry/dxfHelpers';
import { ZONE_COLORS } from '../theme';
import {
  assembleLeaderPath,
  getIncomingLegDirection,
  getStubExitDirection,
  isPointOnManifold,
  leaderPairPitchMm,
  manifoldApproachPoints,
  MAX_DIAGONAL_APPROACH_MM,
  midpoint,
  openLeaderLengthMm,
  reflowLeaderWaypoints,
  snapElbowPoint,
  snapFirstLegPoint,
  unitDelta,
} from '../geometry/manualRouting';
import { pathCrossesWalls, pathHitsKeepOuts, routeAroundWalls, type RouteKeepOut } from '../geometry/wallAvoidance';
import { setSpiralCorner, type SpiralCorner } from '../geometry/spiralEditing';
import {
  closestPointOnPath,
  getLeaderCenterline,
  reattachMergedLeaders,
  wouldCreateMergeCycle,
} from '../geometry/zoneMerge';
import {
  buildDeflectorDuctPaths,
  DEFAULT_DUCT_DIAMETER_MM,
  getDuctIncomingDirection,
  isPointOnDistributionBox,
  snapFirstDuctPoint,
} from '../geometry/ductRouting';
import {
  buildFixturePipePaths,
  chamferLastDrainElbow,
  DEFAULT_DRAIN_DIAMETER_MM,
  DEFAULT_SUPPLY_DIAMETER_MM,
  findPlumbingConnectionHit,
  MIN_PLUMBING_CLICK_DISTANCE_MM,
} from '../geometry/plumbingRouting';

const MANIFOLD_CLICK_MARGIN_MM = 100;
/**
 * How far past the edge of another leader's drawn pair a routing click may land and still
 * merge into it. Kept tight: leaders are routinely bundled a single spacing apart, and an
 * ordinary elbow clicked beside a neighbour must not turn into a merge.
 */
const LEADER_MERGE_CLICK_MARGIN_MM = 20;
const MIN_LEADER_SEGMENT_MM = 150;
/** Below this, a zone resize is treated as not having moved the connection point — existing leader routing is kept. */
const ZONE_RESIZE_ROUTING_TOLERANCE_MM = 200;

const DEFAULT_HOT_RETURN_DIAMETER_MM = 12;

/** Padding a newly drawn loop starts with: none, so the pipe runs right to the loop's outline. */
const NEW_ZONE_PADDING_MM = 0;
/** Padding assumed for a zone saved before zones stored their own, so older projects keep their layout. */
const DEFAULT_ZONE_PADDING_MM = 100;
const DEFAULT_ZONE_FLOW_LPM_PER_100M = 2;
const DEFAULT_ZONE_CONNECTION_CORNER: ZoneConnectionCorner = 'bottom-left';
/** Ground floor by convention; a room's floor sits at this height above the building datum, mm. */
const DEFAULT_FLOOR_ELEVATION_MM = 0;
/** A common minimum residential ceiling height, mm — the default until the user sets a real one. */
const DEFAULT_CEILING_HEIGHT_MM = 2400;

/** Factory mounting heights above the floor, mm, by device kind — the starting point for
 *  the user-configurable `defaultDeviceHeightMm` setting (see Setup tab, electrical mode)
 *  and the fallback for a saved project missing that setting entirely. */
const FACTORY_DEFAULT_DEVICE_HEIGHT_MM: Record<ElectricalDeviceKind, number> = {
  switch: 1000,
  socket: 300,
  light: 2500,
  mainUnit: 1800,
};

function getDefaultDeviceHeightMm(value: unknown): Record<ElectricalDeviceKind, number> {
  const source = (value ?? {}) as Partial<Record<ElectricalDeviceKind, number>>;
  const result = {} as Record<ElectricalDeviceKind, number>;
  (Object.keys(FACTORY_DEFAULT_DEVICE_HEIGHT_MM) as ElectricalDeviceKind[]).forEach((kind) => {
    result[kind] = typeof source[kind] === 'number' ? (source[kind] as number) : FACTORY_DEFAULT_DEVICE_HEIGHT_MM[kind];
  });
  return result;
}

const DISTRIBUTION_BOX_CLICK_MARGIN_MM = 100;
const MIN_DUCT_SEGMENT_MM = 150;
const DEFAULT_DEFLECTOR_AIRFLOW_M3H = 25;
const DEFAULT_TOTAL_VENT_AIRFLOW_M3H = 150;

/**
 * Historically each connection corner was hard-wired to a single manifold edge:
 * bottom-left/top-right left the manifold vertically, bottom-right/top-left left
 * horizontally. Keeping those as the defaults means existing designs look
 * unchanged until the user explicitly picks a start direction.
 */
function getDefaultStartDirection(corner: ZoneConnectionCorner): SpiralStartDirection {
  return corner === 'bottom-left' || corner === 'top-right' ? 'vertical' : 'horizontal';
}

const DEFAULT_ZONE_START_DIRECTION: SpiralStartDirection = getDefaultStartDirection(
  DEFAULT_ZONE_CONNECTION_CORNER,
);

/**
 * Screen pixels per millimetre at the default view. A 10 m wall is 10 000 mm, so at 0.1
 * it spans 1000 px — a whole house fits a laptop screen. This is the Konva stage scale,
 * i.e. the single place the drawing's millimetres become pixels.
 */
export const DEFAULT_PX_PER_MM = 0.1;

export interface StoreState {
  /** Screen pixels per millimetre: zoom and unit conversion in one number. */
  pxPerMm: number;
  maxCircuitLengthM: number;
  defaultSpacingMm: number;
  /** Flow-water supply temperature at the manifold, °C. */
  supplyTempC: number;
  /** Flow-water return temperature at the manifold, °C. */
  returnTempC: number;
  /** Outdoor design temperature for heat-loss sizing, °C. */
  outdoorDesignTempC: number;
  /** Whole-house heat loss at design conditions, W. 0 = not entered yet. */
  houseHeatLossW: number;
  /** Indoor temperature the house heat-loss figure was calculated for, °C. */
  designIndoorTempC: number;
  /** Percentage of the house heat loss the underfloor heating covers. */
  floorHeatingSharePct: number;
  /** Default loop flow rate for newly-created zones, in L/min per 100m of pipe — each zone can be tuned individually afterward. */
  defaultFlowLpmPer100m: number;
  /** Outside diameter of the loop tube, mm. The wall is taken as 2 mm, as on the common sizes. */
  pipeOuterDiameterMm: number;
  /** Discriminated-union background layer (DXF or raster image, or null) */
  background: Background | null;
  zones: Zone[];
  selectedZoneId: string | null;
  /**
   * The room picked in the Heat tab's output list, whose zones the heating plan picks out. A
   * room id as `RoomHeatLoss.id` gives it; not persisted.
   */
  highlightedRoomId: string | null;
  manifolds: Manifold[];
  selectedManifoldId: string | null;
  /** Which workspace is active — see `DesignMode`. Not persisted, like `toolMode`. */
  designMode: DesignMode;
  /** Rated total air exchange for the whole ventilation system, m³/h. */
  totalVentAirflowM3h: number;
  /** Nominal duct diameter for newly-drawn ducts, mm — DN75 or DN90. Project-wide, like the heating pipe size. */
  ductDiameterMm: number;
  distributionBoxes: VentDistributionBox[];
  selectedDistributionBoxId: string | null;
  deflectors: VentDeflector[];
  selectedDeflectorId: string | null;
  /**
   * Bumped on every deflector selection, even a re-click of the one already selected —
   * unlike `selectedDeflectorId`, which doesn't change in that case. The side panel
   * watches this (not just the id) to know when to scroll a card into view, since a
   * user who switched tabs away and clicked the same deflector again still wants it
   * brought back on screen.
   */
  deflectorFocusNonce: number;
  /** Room outlines for the ventilation workspace — see `VentZone`. */
  ventZones: VentZone[];
  selectedVentZoneId: string | null;
  /** Same purpose as `deflectorFocusNonce`, for vent zone selection. */
  ventZoneFocusNonce: number;
  /** In-progress manual duct-routing session, if any */
  ductRouting: DuctRoutingState | null;
  toolMode: ToolMode;
  drawingPoints: Point[];
  /** First corner for rectangle-zone drawing */
  drawRectStart: Point | null;
  /** In-progress manual leader-routing session, if any */
  routing: LeaderRoutingState | null;

  /** The main house water connection(s) — see `WaterSource`. */
  waterSources: WaterSource[];
  selectedWaterSourceId: string | null;
  /** Where drain/soil pipes ultimately connect — see `SewerConnection`. */
  sewerConnections: SewerConnection[];
  selectedSewerConnectionId: string | null;
  /** Water outlets for the plumbing workspace — see `PlumbingFixture`. */
  fixtures: PlumbingFixture[];
  selectedFixtureId: string | null;
  /** Same purpose as `deflectorFocusNonce`, for fixture selection. */
  fixtureFocusNonce: number;
  /** In-progress manual routing session for one of a fixture's four lines, if any. */
  plumbingRouting: PlumbingRoutingState | null;
  /** Nominal diameters for newly-drawn plumbing lines, mm — project-wide, like the heating pipe size. */
  defaultColdDiameterMm: number;
  defaultHotDiameterMm: number;
  defaultHotReturnDiameterMm: number;
  defaultDrainDiameterMm: number;

  /** Electrical devices placed on the plan — lights, switches, sockets, and the main unit. */
  electricalDevices: ElectricalDevice[];
  selectedElectricalDeviceId: string | null;
  /** Incremented each time the selected device changes so the side panel can scroll it into view. */
  electricalDeviceFocusNonce: number;
  /** Electrical circuits — each groups one or more devices and holds the wire geometry. */
  electricalCircuits: ElectricalCircuit[];
  selectedElectricalCircuitId: string | null;
  /** Whether circuit wires are drawn on the electrical layer. */
  showElectricalWires: boolean;
  /** User-configurable default mounting height, mm, applied to a newly-placed device of
   *  each kind — edited in the Setup tab (electrical mode). */
  defaultDeviceHeightMm: Record<ElectricalDeviceKind, number>;

  /** Tile zones — each a drawn floor boundary plus its own independent tile grid. */
  tileZones: TileZone[];
  selectedTileZoneId: string | null;
  /** Incremented each time the selected tile zone changes so the side panel can scroll it into view. */
  tileZoneFocusNonce: number;

  /** Drywall ceiling zones — each a drawn boundary plus its Knauf substructure/board parameters. */
  ceilingZones: CeilingZone[];
  selectedCeilingZoneId: string | null;
  /** Incremented each time the selected ceiling zone changes so the side panel can scroll it into view. */
  ceilingZoneFocusNonce: number;
  /**
   * Which stock lengths of each profile type to buy for the ceiling shopping list — only
   * the user's choices are kept; the quantities themselves are derived (see `planProfileStock`).
   * A profile with no entry uses every catalogue length, auto-picked.
   */
  profileStock: Partial<Record<ProfileKey, ProfileStockChoice>>;
  /** Whether the ceiling plan shows the plasterboard layout / the profile grid (view-only, not saved). */
  showCeilingBoards: boolean;
  showCeilingGrid: boolean;
  toggleCeilingBoards: () => void;
  toggleCeilingGrid: () => void;

  /**
   * Structural walls and door/window openings — drawn by hand or, more often, produced in
   * one batch by the vision-LLM floor-plan importer (see `src/llm/floorPlanVision.ts`).
   * Reference geometry shown in every workspace, the same way the raster/DXF background is.
   */
  walls: Wall[];
  openings: Opening[];
  /** The selected walls, in the order they were picked — several at once so a change (insulation, thickness) applies to all. */
  selectedWallIds: string[];
  selectedOpeningId: string | null;
  /** The openings (and roof windows) ticked in the Openings tab: they are outlined on the plan while ticked. */
  checkedOpeningIds: string[];
  /** Whether the plan shows each room's heat loss: while the Heat loss tab is open. */
  showRoomHeatLoss: boolean;
  /** First point of a wall being drawn by hand — the wall counterpart of `drawRectStart`. */
  drawWallStart: Point | null;

  calibration: CalibrationState;
  /** The tape measure's two ends, in mm; both null when nothing is being measured. */
  measurement: MeasurementState;
  /** Stage translation, in screen pixels. */
  stageX: number;
  stageY: number;

  setBackground: (bg: Background | null) => void;
  /**
   * Shift the floor plan by a world-space delta, leaving zones and the manifold where
   * they are — for lining an imported plan up with work already drawn against it.
   */
  moveBackground: (deltaX: number, deltaY: number) => void;
  setToolMode: (mode: ToolMode) => void;
  /**
   * Switch between the heating and ventilation workspaces. Resets tool state and
   * selection the same way `setToolMode` resets drawing state, so nothing left over from
   * one workspace (an in-progress route, a selected zone) bleeds into the other.
   */
  setDesignMode: (mode: DesignMode) => void;
  /** Place a new manifold at a clicked point — activated by the "Add manifold" button. */
  placeManifoldAt: (pt: Point) => void;
  /** Remove a manifold and clear routing for every zone that was connected to it. */
  deleteManifold: (id: string) => void;
  selectManifold: (id: string | null) => void;
  updateManifoldName: (id: string, name: string) => void;
  updateManifoldPosition: (id: string, pos: Point) => void;
  setManifoldRotation: (id: string, rotationDeg: number) => void;
  addDrawingPoint: (pt: Point) => void;
  closeZone: () => void;
  cancelDrawing: () => void;
  /** Start a rectangle zone: record the first corner */
  startDrawRect: (pt: Point) => void;
  /** Finish a rectangle zone: record the opposite corner and create the zone */
  finishDrawRect: (pt: Point) => void;
  cancelDrawRect: () => void;
  deleteZone: (id: string) => void;
  selectZone: (id: string | null) => void;
  setHighlightedRoomId: (id: string | null) => void;
  updateZoneSpacing: (id: string, spacingMm: number) => void;
  updateZonePadding: (id: string, paddingMm: number) => void;
  updateZoneFlowLpmPer100m: (id: string, lpm: number) => void;
  updateZoneHeatDemand: (
    id: string,
    patch: Partial<Pick<Zone, 'targetRoomTempC' | 'heatLossWeight'>>,
  ) => void;
  /** Writes the flow rate needed to meet each zone's target into `flowLpmPer100m`. `null` = every zone. */
  applyRequiredFlow: (ids: string[] | null) => void;
  updateZoneConnectionCorner: (id: string, corner: ZoneConnectionCorner) => void;
  updateZoneStartDirection: (id: string, direction: SpiralStartDirection) => void;
  updateZoneName: (id: string, name: string) => void;
  /** Update either or both of a zone's floor elevation / ceiling height, mm. */
  updateZoneElevation: (id: string, elevation: Partial<Pick<Zone, 'floorElevationMm' | 'ceilingHeightMm'>>) => void;
  updateZoneVertex: (zoneId: string, vertexIdx: number, pt: Point) => void;
  /** Insert a new vertex right after `afterIndex` — double-clicking an edge while editing a boundary. */
  insertZoneVertex: (zoneId: string, afterIndex: number, pt: Point) => void;
  /** Begin (or restart) manual leader routing for a zone. */
  startRouteZone: (zoneId: string) => void;
  /**
   * Add a click to the in-progress leader path; finishes routing automatically — and
   * assigns the zone to that manifold — if the click lands on any manifold. A click on
   * another zone's leader (or its spiral ends) finishes the route there instead, merging
   * this zone into that zone's circuit (see `src/geometry/zoneMerge.ts`).
   */
  addRoutePoint: (pt: Point) => void;
  /**
   * Finish the in-progress route at the last drawn point, without connecting to a manifold —
   * the pipe simply ends there. No-op if nothing has been drawn yet.
   */
  finishRoutingAtPoint: () => void;
  /** Abandon the in-progress route without saving it. */
  cancelRouting: () => void;
  /**
   * Split a merged zone back out of the circuit it joined. Its drawn tap is kept as an
   * open-ended leader, ready to be re-routed to a manifold.
   */
  unmergeZone: (zoneId: string) => void;
  /** Drag a single waypoint of an already-drawn leader path; adjacent bends are repaired to stay orthogonal. */
  updateLeaderWaypoint: (zoneId: string, waypointIndex: number, pt: Point, reflow: boolean) => void;
  /** Slide a purely horizontal/vertical leader segment by moving its two endpoint waypoints together along the perpendicular axis. */
  updateLeaderSegment: (
    zoneId: string,
    waypointIndexA: number,
    waypointIndexB: number,
    axis: 'x' | 'y',
    value: number,
    reflow: boolean,
  ) => void;
  /**
   * Slide the leader's final segment (the one connecting into the manifold) by moving its
   * last waypoint and the manifold connection point together, repairing the trailing
   * connector to stay orthogonal.
   */
  updateLeaderManifoldSegment: (
    zoneId: string,
    waypointIndex: number,
    axis: 'x' | 'y',
    value: number,
    reflow: boolean,
  ) => void;
  /**
   * Slide a zone's manifold connection along the manifold's edge by dragging its port
   * dot to `pt`; the dot isn't confined to the edge itself, the point is projected onto
   * it. The drawn waypoints stay put — only the derived approach re-aims.
   */
  slideZoneManifoldPort: (zoneId: string, pt: Point) => void;
  /**
   * Drag one corner of a zone's spiral to an arbitrary point, sliding its two adjoining
   * lanes to follow — offsetting the fill from its auto-generated shape. `commit` mirrors
   * the leader editors' `reflow` flag: pass false on every live drag tick and true on
   * release, when the leader run into this zone (if any) should be repaired or, if the
   * connection point moved too far, dropped.
   */
  updateSpiralCorner: (
    zoneId: string,
    corner: SpiralCorner,
    value: Point,
    commit: boolean,
  ) => void;
  /** Discard a zone's manually-edited spiral, reverting to the auto-generated fill. */
  resetSpiralOverride: (zoneId: string) => void;
  /**
   * Resize the imported floor plan by `factor`, holding `anchor` still — what calibration
   * does once it learns the plan came in at the wrong size. Nothing else in the drawing
   * moves: zones and the manifold are authored in real millimetres and are already right.
   */
  rescaleBackground: (factor: number, anchor: Point) => void;
  setMaxCircuitLength: (m: number) => void;
  setDefaultSpacing: (mm: number) => void;
  setSupplyTempC: (celsius: number) => void;
  setReturnTempC: (celsius: number) => void;
  setOutdoorDesignTempC: (celsius: number) => void;
  setHouseHeatLossW: (watts: number) => void;
  setDesignIndoorTempC: (celsius: number) => void;
  setFloorHeatingSharePct: (pct: number) => void;
  setDefaultFlowLpmPer100m: (lpm: number) => void;
  setPipeOuterDiameter: (mm: number) => void;
  /**
   * Place a tape-measure end. The first click starts a reading, the second completes it,
   * and a third starts a fresh one — so repeated measurements need no reset in between.
   */
  addMeasurePoint: (pt: Point) => void;
  clearMeasurement: () => void;
  startCalibration: () => void;
  addCalibrationPoint: (pt: Point) => void;
  finishCalibration: (realDistanceMm: number) => void;
  cancelCalibration: () => void;
  setStageTransform: (pxPerMm: number, x: number, y: number) => void;
  /** Frame the whole drawing in a viewport of the given screen size. */
  fitViewToContent: (viewportWidth: number, viewportHeight: number) => void;
  recomputeZoneSpiral: (zoneId: string) => void;

  setTotalVentAirflowM3h: (m3h: number) => void;
  setDuctDiameterMm: (mm: number) => void;

  /** Place a new distribution box at a clicked point — activated by the "Add distribution box" button. */
  placeDistributionBoxAt: (pt: Point) => void;
  /** Remove a distribution box and clear routing for every deflector that was connected to it. */
  deleteDistributionBox: (id: string) => void;
  selectDistributionBox: (id: string | null) => void;
  updateDistributionBoxName: (id: string, name: string) => void;
  updateDistributionBoxPosition: (id: string, pos: Point) => void;
  setDistributionBoxRotation: (id: string, rotationDeg: number) => void;

  /** Place a new deflector at a clicked point. Stays in the placing tool afterward, so several can be dropped in a row. */
  placeDeflectorAt: (pt: Point, ductType: VentDuctType) => void;
  deleteDeflector: (id: string) => void;
  selectDeflector: (id: string | null) => void;
  updateDeflectorName: (id: string, name: string) => void;
  updateDeflectorAirflowM3h: (id: string, m3h: number) => void;
  updateDeflectorDuctType: (id: string, ductType: VentDuctType) => void;
  /** Move the airflow label to a different side of the deflector dot, to dodge nearby ducts or other labels. */
  updateDeflectorAirflowLabelPosition: (id: string, position: AirflowLabelPosition) => void;
  /** Drag a deflector to a new position — it's its own duct anchor, so this just moves the anchor and recomputes length. */
  updateDeflectorPosition: (id: string, pt: Point) => void;

  /** Begin (or restart) manual duct routing for a deflector. */
  startRouteDuct: (deflectorId: string) => void;
  /**
   * Add a click to the in-progress duct path; finishes routing automatically — and
   * assigns the deflector to that box — if the click lands on any distribution box.
   */
  addDuctRoutePoint: (pt: Point) => void;
  /** Finish the in-progress duct at the last drawn point, without connecting to a box. */
  finishDuctRoutingAtPoint: () => void;
  /** Abandon the in-progress duct route without saving it. */
  cancelDuctRouting: () => void;
  /** Drag a single waypoint of an already-drawn duct; adjacent bends are repaired to stay orthogonal. */
  updateDuctWaypoint: (deflectorId: string, waypointIndex: number, pt: Point, reflow: boolean) => void;
  /** Slide a purely horizontal/vertical duct segment by moving its two endpoint waypoints together along the perpendicular axis. */
  updateDuctSegment: (
    deflectorId: string,
    waypointIndexA: number,
    waypointIndexB: number,
    axis: 'x' | 'y',
    value: number,
    reflow: boolean,
  ) => void;

  /** Finish drawing a vent zone's room outline from the clicked points — the ventilation counterpart of `closeZone`. */
  closeVentZone: () => void;
  /** Finish drawing a vent zone's room outline as a rectangle — the ventilation counterpart of `finishDrawRect`. */
  finishDrawVentRect: (pt: Point) => void;
  deleteVentZone: (id: string) => void;
  selectVentZone: (id: string | null) => void;
  updateVentZoneName: (id: string, name: string) => void;
  /** Update either or both of a vent zone's floor elevation / ceiling height, mm. */
  updateVentZoneElevation: (id: string, elevation: Partial<Pick<VentZone, 'floorElevationMm' | 'ceilingHeightMm'>>) => void;
  updateVentZoneVertex: (zoneId: string, vertexIdx: number, pt: Point) => void;
  /** Insert a new vertex right after `afterIndex` — double-clicking an edge while editing a boundary. */
  insertVentZoneVertex: (zoneId: string, afterIndex: number, pt: Point) => void;

  setDefaultColdDiameterMm: (mm: number) => void;
  setDefaultHotDiameterMm: (mm: number) => void;
  setDefaultHotReturnDiameterMm: (mm: number) => void;
  setDefaultDrainDiameterMm: (mm: number) => void;

  /** Place a new water source at a clicked point — activated by the "Add water source" button. */
  placeWaterSourceAt: (pt: Point) => void;
  /** Remove a water source and open up every fixture line that was connected to it. */
  deleteWaterSource: (id: string) => void;
  selectWaterSource: (id: string | null) => void;
  updateWaterSourceName: (id: string, name: string) => void;
  updateWaterSourcePosition: (id: string, pos: Point) => void;
  setWaterSourceRotation: (id: string, rotationDeg: number) => void;

  /** Place a new sewer connection at a clicked point — activated by the "Add sewer connection" button. */
  placeSewerConnectionAt: (pt: Point) => void;
  /** Remove a sewer connection and open up every fixture's drain that was connected to it. */
  deleteSewerConnection: (id: string) => void;
  selectSewerConnection: (id: string | null) => void;
  updateSewerConnectionName: (id: string, name: string) => void;
  updateSewerConnectionPosition: (id: string, pos: Point) => void;
  setSewerConnectionRotation: (id: string, rotationDeg: number) => void;

  /** Place a new fixture at a clicked point. Stays in the placing tool afterward, so several can be dropped in a row. */
  placeFixtureAt: (pt: Point) => void;
  deleteFixture: (id: string) => void;
  selectFixture: (id: string | null) => void;
  updateFixtureName: (id: string, name: string) => void;
  updateFixtureDiameter: (id: string, lineType: PlumbingLineType, mm: number) => void;
  /** Drag a fixture to a new position — it's its own anchor for all four lines, so this just moves the anchor and recomputes lengths. */
  updateFixturePosition: (id: string, pt: Point) => void;

  /** Begin (or restart) manual routing for one of a fixture's four lines. */
  startRoutePlumbingPipe: (fixtureId: string, lineType: PlumbingLineType) => void;
  /**
   * Add a click to the in-progress pipe path; finishes routing automatically — and
   * connects that line to it — if the click lands on the right kind of target (hardware,
   * another fixture, or an existing pipe to tee onto). `lockToAngle` — held Shift — snaps
   * the new point onto a horizontal/vertical line from the previous one instead of placing
   * it exactly where clicked, for drawing a straight run without needing a steady hand.
   */
  addPlumbingRoutePoint: (pt: Point, lockToAngle?: boolean) => void;
  /** Finish the in-progress line at the last drawn point, without connecting to any hardware. */
  finishPlumbingRoutingAtPoint: () => void;
  /** Abandon the in-progress route without saving it. */
  cancelPlumbingRouting: () => void;
  /**
   * Drag a single waypoint of an already-drawn line. Routing is free-angle, so — unlike the
   * leader's/duct's equivalent — nothing else needs repairing; `reflow` is kept only so the
   * layer's drag-move/drag-end calls share the same shape as every other routing type.
   */
  updateFixtureWaypoint: (
    fixtureId: string,
    lineType: PlumbingLineType,
    waypointIndex: number,
    pt: Point,
    reflow: boolean,
  ) => void;
  /** Slide a segment that happens to be purely horizontal/vertical by moving its two endpoint waypoints together along the perpendicular axis. */
  updateFixtureSegment: (
    fixtureId: string,
    lineType: PlumbingLineType,
    waypointIndexA: number,
    waypointIndexB: number,
    axis: 'x' | 'y',
    value: number,
    reflow: boolean,
  ) => void;

  /** Place a new electrical device of the given kind at a clicked point. */
  placeElectricalDeviceAt: (pt: Point, kind: ElectricalDeviceKind) => void;
  deleteElectricalDevice: (id: string) => void;
  selectElectricalDevice: (id: string | null) => void;
  updateElectricalDeviceName: (id: string, name: string) => void;
  /** Sets the room a light/socket is in; an empty/blank name clears it. */
  updateElectricalDeviceRoom: (id: string, roomName: string) => void;
  updateElectricalDevicePosition: (id: string, pos: Point) => void;
  updateElectricalDeviceRotation: (id: string, rotationDeg: number) => void;
  /** Set a device's mounting height above the floor, mm. */
  updateElectricalDeviceHeight: (id: string, heightFromFloorMm: number) => void;
  /** Set the default mounting height, mm, applied to newly-placed devices of a given kind. */
  setDefaultDeviceHeight: (kind: ElectricalDeviceKind, heightMm: number) => void;
  /** Reset every existing device's height to its kind's current default — overwrites any
   *  per-device customization. */
  resetElectricalDeviceHeights: () => void;
  assignDeviceToCircuit: (deviceId: string, circuitId: string | null) => void;
  /** Set which switch controls a light. Also sets the light's circuit to match the switch's circuit. */
  setLightControllingSwitch: (lightId: string, switchId: string | null) => void;
  /** Set the socket count for a socket device. */
  updateSocketCount: (deviceId: string, count: number) => void;
  /** Set the switch type (master/slave) for a switch device. */
  updateSwitchType: (deviceId: string, switchType: SwitchType) => void;
  /** Set which master switch a slave switch belongs to. */
  setMasterSwitch: (slaveSwitchId: string, masterSwitchId: string | null) => void;

  addElectricalCircuit: () => void;
  deleteElectricalCircuit: (id: string) => void;
  selectElectricalCircuit: (id: string | null) => void;
  updateElectricalCircuitName: (id: string, name: string) => void;
  updateElectricalCircuitColor: (id: string, color: string) => void;

  /** Delete a wire from a circuit. */
  deleteElectricalWire: (circuitId: string, wireId: string) => void;
  /** Toggle whether circuit wires are drawn on the electrical layer. */
  toggleElectricalWires: () => void;
  /** Regenerate wires for every circuit from the devices assigned to it — switches to the lights
   *  they control, master to slave switches, and sockets chained together. Replaces each circuit's
   *  existing wires. */
  autoWireElectricalCircuits: () => void;

  /** Finish a tile zone's freehand boundary (the tiling counterpart of `closeZone`). */
  closeTileZone: () => void;
  /** Finish a tile zone's rectangle boundary (the tiling counterpart of `finishDrawRect`). */
  finishDrawTileRect: (pt: Point) => void;
  deleteTileZone: (id: string) => void;
  selectTileZone: (id: string | null) => void;
  updateTileZoneName: (id: string, name: string) => void;
  /** Update either or both of a tile zone's floor elevation / ceiling height, mm. */
  updateTileZoneElevation: (id: string, elevation: Partial<Pick<TileZone, 'floorElevationMm' | 'ceilingHeightMm'>>) => void;
  updateTileZoneVertex: (zoneId: string, vertexIdx: number, pt: Point) => void;
  insertTileZoneVertex: (zoneId: string, afterIndex: number, pt: Point) => void;
  /** Update any subset of a tile zone's grid dimensions (tile width/length, grout thickness, brick offset). */
  updateTileGrid: (
    id: string,
    grid: Partial<Pick<TileZone, 'tileWidthMm' | 'tileLengthMm' | 'groutMm' | 'brickOffsetPercent'>>,
  ) => void;
  /** Switch a tile zone between a plain grid and a brick/running-bond layout. */
  updateTileLayout: (id: string, layout: TileLayout) => void;
  /** Move the tile grid's origin, independent of the zone boundary — dragging the grid on canvas. */
  setTileGridOffset: (id: string, offset: Point) => void;
  /** Rotate the tile grid, independent of the zone boundary — dragging the grid's rotation handle. */
  setTileGridRotation: (id: string, rotationDeg: number) => void;

  /** Finish a ceiling zone's freehand boundary (the ceiling counterpart of `closeZone`). */
  closeCeilingZone: () => void;
  /** Finish a ceiling zone's rectangle boundary (the ceiling counterpart of `finishDrawRect`). */
  finishDrawCeilingRect: (pt: Point) => void;
  deleteCeilingZone: (id: string) => void;
  selectCeilingZone: (id: string | null) => void;
  /** Update any of a ceiling zone's own parameters (not its id or polygon); values are sanitized. */
  updateCeilingZone: (id: string, patch: CeilingZonePatch) => void;
  updateCeilingZoneVertex: (zoneId: string, vertexIdx: number, pt: Point) => void;
  insertCeilingZoneVertex: (zoneId: string, afterIndex: number, pt: Point) => void;
  /** Allow or exclude one stock length of a profile type from the auto-picked shopping list. */
  toggleProfileStockLength: (key: ProfileKey, lengthMm: number, enabled: boolean) => void;
  /**
   * Hand-set how many bars of one stock length to buy. The first edit switches that profile
   * to a manual mix, seeded with `seed` (the auto-picked quantities it's replacing).
   */
  setProfileStockQuantity: (key: ProfileKey, lengthMm: number, quantity: number, seed: Record<number, number>) => void;
  /** Drop a profile's hand-picked quantities and go back to auto-picking. */
  resetProfileStock: (key: ProfileKey) => void;

  /**
   * Replace the current walls/openings with a freshly extracted floor plan — one call
   * per extraction run, since the model returns the whole plan at once rather than one
   * wall at a time.
   */
  importExtractedFloorPlan: (raw: RawExtractedFloorPlan) => void;
  /** Discard every extracted (or hand-drawn) wall and opening. */
  clearFloorPlanGeometry: () => void;
  addWall: (a: Point, b: Point) => void;
  deleteWall: (id: string) => void;
  deleteWalls: (ids: string[]) => void;
  /** Select one wall, or with `additive` add it to the selection (or take it out if it is already in). `null` clears. */
  selectWall: (id: string | null, additive?: boolean) => void;
  selectAllWalls: () => void;
  updateWallEndpoint: (id: string, end: 'a' | 'b', pt: Point) => void;
  updateWallThickness: (id: string, thicknessMm: number) => void;
  updateWallsThickness: (ids: string[], thicknessMm: number) => void;
  /** Set what the walls are built of (null for the project default); a block sold by width sets their thickness too. */
  updateWallsMaterial: (ids: string[], material: MasonryMaterial | null) => void;
  /** Set the walls' masonry λ from a data sheet; undefined goes back to the material's typical value. */
  updateWallsLambda: (ids: string[], lambda: number | undefined) => void;
  /** Stop the chain of walls being drawn but stay in the tool, ready to start another. */
  endDrawWall: () => void;
  /**
   * Add one more insulation layer, outermost, to each of the walls. A wall with none yet gets
   * it on its outer face; one already insulated keeps its face.
   */
  addWallInsulationLayer: (wallIds: string[], material: InsulationMaterial, thicknessMm: number, lambda?: number) => void;
  /** Change a layer; a new material goes back to that material's typical λ unless a λ comes with it. */
  updateWallInsulationLayer: (wallId: string, layerId: string, patch: Partial<Pick<InsulationLayer, 'material' | 'thicknessMm' | 'lambda'>>) => void;
  /** Move a layer one place toward the masonry (`-1`) or away from it (`1`). */
  moveWallInsulationLayer: (wallId: string, layerId: string, direction: -1 | 1) => void;
  removeWallInsulationLayer: (wallId: string, layerId: string) => void;
  /** Put the insulation of each wall on its other face. */
  flipWallInsulationSide: (wallIds: string[]) => void;
  clearWallInsulation: (wallIds: string[]) => void;
  /** Start drawing a wall by hand: record its first point. */
  startDrawWall: (pt: Point) => void;
  /** Finish the wall being drawn by hand at its second point and stay in the tool. */
  finishDrawWall: (pt: Point) => void;
  /** Add a door or window to the middle of an existing wall — the manual counterpart of an extracted opening. */
  addOpening: (wallId: string, kind: OpeningKind, positionFraction?: number, swingSide?: 1 | -1) => void;

  /** The building's own parameters: wall height, plinth, floor and ceiling insulation, north. */
  construction: ConstructionSettings;
  updateConstruction: (patch: ConstructionPatch) => void;

  /** Title block and last-used options of the drawing-sheet export. */
  drawingSheet: DrawingSheetSettings;
  updateDrawingSheet: (patch: DrawingSheetPatch) => void;
  deleteOpening: (id: string) => void;
  selectOpening: (id: string | null) => void;
  setCheckedOpeningIds: (ids: string[]) => void;
  setShowRoomHeatLoss: (show: boolean) => void;
  /** Slide an opening along its wall (0 at `a`, 1 at `b`) — dragging its marker on canvas. */
  updateOpeningPosition: (id: string, positionFraction: number) => void;
  updateOpeningWidth: (id: string, widthMm: number) => void;
  updateOpeningKind: (id: string, kind: OpeningKind) => void;
  /** Set an opening's height and/or how far it is raised from the floor; a value that makes no sense is ignored. */
  updateOpeningDimensions: (id: string, patch: Partial<Pick<Opening, 'heightMm' | 'sillMm'>>) => void;
  /** Set which face a door opens to and/or which end it is hinged at. */
  updateOpeningSwing: (id: string, patch: Partial<Pick<Opening, 'swingSide' | 'hinge'>>) => void;
  /** Set how a door opens; a door type that isn't known is ignored. */
  updateOpeningDoorType: (id: string, doorType: DoorType) => void;
  /** Set the Uw of every opening listed (windows and doors alike); `undefined` clears it. A value that makes no sense is ignored. */
  updateOpeningsUw: (ids: string[], uw: number | undefined) => void;
  /** Mark a door as outside or inside; `undefined` goes back to working it out from its wall. */
  updateOpeningExterior: (id: string, exterior: boolean | undefined) => void;

  /** Names and temperatures given to rooms in the Construction workspace. */
  roomDefinitions: RoomDefinition[];
  /** Set a room's name, temperature, type or airflows: the setting with this id, or a new one pinned at `anchor`. Nonsense is ignored. */
  updateRoomDefinition: (
    anchor: Point,
    patch: Partial<Pick<RoomDefinition, 'name' | 'temperatureC' | 'kind' | 'requiredSupplyM3h' | 'requiredExtractM3h'>>,
    id?: string,
  ) => void;
  deleteRoomDefinition: (id: string) => void;
  /** The room selected on the plan or in the Rooms tab, as a point inside it; null for none. */
  selectedRoomPoint: Point | null;
  selectRoomAt: (point: Point | null) => void;
  /** Whether the plan shows the rooms with their names: while the Rooms tab is open. */
  showRooms: boolean;
  setShowRooms: (show: boolean) => void;
  /** Whether the Construction viewport shows the whole building, every floor, in axonometric instead of the plan. Not saved. */
  showAxonometric: boolean;
  setShowAxonometric: (show: boolean) => void;
  /** Whether a wall being drawn is kept horizontal or vertical (Shift draws one at any angle meanwhile). Saved with the project. */
  wallOrthoSnap: boolean;
  setWallOrthoSnap: (on: boolean) => void;

  /** Windows in the roof. */
  skylights: Skylight[];
  /** Add a roof window, at `position` on the plan if given. */
  addSkylight: (position?: Point) => void;
  updateSkylight: (id: string, patch: Partial<Pick<Skylight, 'name' | 'widthMm' | 'heightMm' | 'position'>>) => void;
  deleteSkylights: (ids: string[]) => void;
  updateSkylightsUw: (ids: string[], uw: number | undefined) => void;

  /** Furniture on the plan — context for laying out the systems around it. */
  furniture: FurnitureItem[];
  selectedFurnitureId: string | null;
  /** Bumped on every canvas selection, so the Furniture tab scrolls the card into view even on a re-click. */
  furnitureFocusNonce: number;
  /** The piece the "place furniture" tool puts down: chosen in the Furniture tab's catalog. */
  furnitureKindToPlace: FurnitureKind;
  /** Whether furniture is drawn in the other workspaces too (faintly, under their systems). Saved with the project. */
  showFurniture: boolean;
  setShowFurniture: (show: boolean) => void;
  /** Whether the millimetre grid is drawn under the plan. Saved with the project. */
  showGrid: boolean;
  setShowGrid: (show: boolean) => void;
  /** Whether the heating and ventilation plans show the rooms, labelled with what each needs and gets. Saved with the project. */
  showRoomOverlay: boolean;
  setShowRoomOverlay: (show: boolean) => void;

  /** The building's floors, bottom to top. One to start with: no basement, a single storey. */
  floors: Floor[];
  /** The floor being worked on: its drawing is the one in the fields above. */
  activeFloorId: string;
  /** Every other floor's drawing, as saved, by floor id. */
  otherFloorData: Record<string, FloorData>;
  /** Put the current floor's drawing away and bring up another's. */
  switchFloor: (floorId: string) => void;
  /** Add a floor on top of the building, or one under it (a basement), and switch to it. */
  addFloor: (where: 'above' | 'below') => void;
  /** Name a floor; an empty name goes back to calling it by its level. */
  renameFloor: (floorId: string, name: string) => void;
  /** Delete a floor and everything drawn on it; the last floor can't be. The ones above or below close up. */
  deleteFloor: (floorId: string) => void;
  /** Mark a floor heated or not: an unheated one (a cellar) has no heat loss, and the floors against it lose heat to it. */
  setFloorHeated: (floorId: string, heated: boolean) => void;
  /** Pick a piece from the catalog and arm the place tool with it. */
  startPlacingFurniture: (kind: FurnitureKind) => void;
  placeFurnitureAt: (position: Point) => void;
  selectFurniture: (id: string | null) => void;
  updateFurniture: (id: string, patch: Partial<Pick<FurnitureItem, 'name' | 'position' | 'widthMm' | 'depthMm' | 'rotationDeg' | 'mirrored'>>) => void;
  deleteFurniture: (id: string) => void;
  duplicateFurniture: (id: string) => void;
}

export type PersistedZone = Pick<
  Zone,
  | 'id'
  | 'name'
  | 'color'
  | 'polygon'
  | 'floorElevationMm'
  | 'ceilingHeightMm'
  | 'spacingMm'
  | 'paddingMm'
  | 'flowLpmPer100m'
  | 'targetRoomTempC'
  | 'heatLossWeight'
  | 'connectionCorner'
  | 'startDirection'
  | 'spiralOverride'
  | 'leaderWaypoints'
  | 'manifoldPortOffsetMm'
  | 'manifoldId'
  | 'mergedIntoZoneId'
>;

export type PersistedDeflector = Pick<
  VentDeflector,
  | 'id'
  | 'name'
  | 'position'
  | 'ductType'
  | 'airflowM3h'
  | 'airflowLabelPosition'
  | 'distributionBoxId'
  | 'ductWaypoints'
>;

export type PersistedFixture = Pick<
  PlumbingFixture,
  | 'id'
  | 'name'
  | 'position'
  | 'coldDiameterMm'
  | 'hotDiameterMm'
  | 'hotReturnDiameterMm'
  | 'drainDiameterMm'
  | 'coldWaypoints'
  | 'coldTarget'
  | 'hotWaypoints'
  | 'hotTarget'
  | 'hotReturnWaypoints'
  | 'hotReturnTarget'
  | 'drainWaypoints'
  | 'drainTarget'
>;

export interface PersistedStoreState {
  /** Bumped when the on-disk shape changes; drives migration on load. */
  schemaVersion: number;
  maxCircuitLengthM: number;
  defaultSpacingMm: number;
  supplyTempC: number;
  returnTempC: number;
  outdoorDesignTempC: number;
  houseHeatLossW: number;
  designIndoorTempC: number;
  floorHeatingSharePct: number;
  defaultFlowLpmPer100m: number;
  pipeOuterDiameterMm: number;
  background: Background | null;
  zones: PersistedZone[];
  manifolds: Manifold[];
  totalVentAirflowM3h: number;
  ductDiameterMm: number;
  distributionBoxes: VentDistributionBox[];
  deflectors: PersistedDeflector[];
  ventZones: VentZone[];
  waterSources: WaterSource[];
  sewerConnections: SewerConnection[];
  fixtures: PersistedFixture[];
  defaultColdDiameterMm: number;
  defaultHotDiameterMm: number;
  defaultHotReturnDiameterMm: number;
  defaultDrainDiameterMm: number;
  electricalDevices: ElectricalDevice[];
  electricalCircuits: ElectricalCircuit[];
  defaultDeviceHeightMm: Record<ElectricalDeviceKind, number>;
  tileZones: TileZone[];
  ceilingZones: CeilingZone[];
  profileStock: Partial<Record<ProfileKey, ProfileStockChoice>>;
  walls: Wall[];
  openings: Opening[];
  /** Optional: projects saved before drawing export have none, and get the defaults. */
  drawingSheet?: DrawingSheetSettings;
  /** Optional: projects saved before the construction workspace have none, and get the defaults. */
  construction?: ConstructionSettings;
  skylights?: Skylight[];
  roomDefinitions?: RoomDefinition[];
  wallOrthoSnap?: boolean;
  /** Optional: projects saved before furniture have none. */
  furniture?: FurnitureItem[];
  showFurniture?: boolean;
  showGrid?: boolean;
  showRoomOverlay?: boolean;
  /** Optional: projects saved before floors are a single floor. */
  floors?: Floor[];
  activeFloorId?: string;
  otherFloorData?: Record<string, FloorData>;
}

export type CeilingZonePatch = Partial<Omit<CeilingZone, 'id' | 'polygon'>>;

export const UFH_STORE_STORAGE_KEY = 'ufh-designer-store';

let zoneCounter = 1;
let manifoldCounter = 1;
let distributionBoxCounter = 1;
let deflectorCounter = 1;
let ventZoneCounter = 1;
let waterSourceCounter = 1;
let sewerConnectionCounter = 1;
let fixtureCounter = 1;
let electricalDeviceCounter = 1;
let electricalCircuitCounter = 1;
let tileZoneCounter = 1;
let ceilingZoneCounter = 1;
let manualWallCounter = 1;
let insulationLayerCounter = 1;
let skylightCounter = 1;
let furnitureCounter = 1;
let floorCounter = 1;
let roomCounter = 1;
const ROOM_NAME_MAX = 60;


let manualOpeningCounter = 1;
/** Minimum wall length, mm — below this a hand-drawn click-pair is treated as a misclick, not a wall. */
const MIN_WALL_LENGTH_MM = 50;

function createTransientState(): Pick<
  StoreState,
  | 'selectedZoneId'
  | 'highlightedRoomId'
  | 'selectedManifoldId'
  | 'designMode'
  | 'selectedDistributionBoxId'
  | 'selectedDeflectorId'
  | 'deflectorFocusNonce'
  | 'selectedVentZoneId'
  | 'ventZoneFocusNonce'
  | 'ductRouting'
  | 'selectedWaterSourceId'
  | 'selectedSewerConnectionId'
  | 'selectedFixtureId'
  | 'fixtureFocusNonce'
  | 'plumbingRouting'
  | 'selectedElectricalDeviceId'
  | 'electricalDeviceFocusNonce'
  | 'selectedElectricalCircuitId'
  | 'selectedTileZoneId'
  | 'tileZoneFocusNonce'
  | 'selectedCeilingZoneId'
  | 'ceilingZoneFocusNonce'
  | 'selectedFurnitureId'
  | 'furnitureFocusNonce'
  | 'furnitureKindToPlace'
  | 'selectedWallIds'
  | 'selectedOpeningId'
  | 'checkedOpeningIds'
  | 'showRoomHeatLoss'
  | 'selectedRoomPoint'
  | 'showRooms'
  | 'showAxonometric'
  | 'toolMode'
  | 'drawingPoints'
  | 'drawRectStart'
  | 'drawWallStart'
  | 'routing'
  | 'calibration'
  | 'measurement'
> {
  return {
    selectedZoneId: null,
    highlightedRoomId: null,
    selectedManifoldId: null,
    designMode: 'heating',
    selectedDistributionBoxId: null,
    selectedDeflectorId: null,
    deflectorFocusNonce: 0,
    selectedVentZoneId: null,
    ventZoneFocusNonce: 0,
    ductRouting: null,
    selectedWaterSourceId: null,
    selectedSewerConnectionId: null,
    selectedFixtureId: null,
    fixtureFocusNonce: 0,
    plumbingRouting: null,
    selectedElectricalDeviceId: null,
    electricalDeviceFocusNonce: 0,
    selectedElectricalCircuitId: null,
    selectedTileZoneId: null,
    tileZoneFocusNonce: 0,
    selectedCeilingZoneId: null,
    ceilingZoneFocusNonce: 0,
    selectedFurnitureId: null,
    furnitureFocusNonce: 0,
    furnitureKindToPlace: 'sofa',
    selectedWallIds: [],
    selectedOpeningId: null,
    checkedOpeningIds: [],
    showRoomHeatLoss: false,
    selectedRoomPoint: null,
    showRooms: false,
    showAxonometric: false,
    toolMode: 'select',
    drawingPoints: [],
    drawRectStart: null,
    drawWallStart: null,
    routing: null,
    calibration: { active: false, point1: null, point2: null },
    measurement: { start: null, end: null },
  };
}

/**
 * Recompute spirals for freshly-hydrated zones, keeping their persisted manual
 * leader waypoints intact, then re-derive `leaderLengthMm` (also derived data,
 * not persisted) from those waypoints against the current stub/port geometry.
 * Each zone resolves its own manifold via `manifoldId` — they needn't share one.
 */
function recomputeZones(
  zones: Zone[],
  manifolds: Manifold[],
): Zone[] {
  return reattachMergedLeaders(recomputeZoneLeaders(zones, manifolds), manifolds);
}

function recomputeZoneLeaders(
  zones: Zone[],
  manifolds: Manifold[],
): Zone[] {
  const withSpirals = zones.map((zone) => {
    const manifold = manifolds.find((candidate) => candidate.id === zone.manifoldId) ?? null;
    return recomputeSpiral(zone, manifold, { preserveLeaderRouting: true, preserveSpiralOverride: true });
  });

  return withSpirals.map((zone) => {
    if (!zone.leaderWaypoints) return zone;
    const stubs = zone.spiral ? getSpiralStubs(zone.spiral) : null;
    if (!stubs) return { ...zone, leaderLengthMm: 0 };
    const anchor = midpoint(stubs.start, stubs.end);

    // Finished without a manifold (see `finishRoutingAtPoint`): the path just ends at the
    // last drawn waypoint, with no approach to derive.
    if (!zone.manifoldId) {
      return { ...zone, leaderLengthMm: openLeaderLengthMm(anchor, zone.leaderWaypoints) };
    }

    const manifold = manifolds.find((candidate) => candidate.id === zone.manifoldId) ?? null;
    const pair = manifold ? getZoneManifoldPorts(manifold, zone) : null;
    if (!pair) return { ...zone, leaderLengthMm: 0 };

    const fullPath = assembleLeaderPath(anchor, zone.leaderWaypoints, midpoint(pair.supplyPort, pair.returnPort));
    // One drawn path represents the supply+return pair, so it accounts for two pipe runs.
    return { ...zone, leaderLengthMm: pathLengthMm(fullPath) * 2 };
  });
}

/**
 * A single deflector's duct length: a single run, never doubled like a heating leader's
 * supply+return pair. Zero when nothing's routed yet, or when the deflector's
 * distribution box has been deleted out from under it. Built on the same
 * `buildDeflectorDuctPaths` the canvas renders from, so the stored length always
 * matches what's drawn.
 */
function computeDuctLengthMm(deflector: VentDeflector, distributionBoxes: VentDistributionBox[]): number {
  const [result] = buildDeflectorDuctPaths([deflector], distributionBoxes);
  return result ? pathLengthMm(result.path) : 0;
}

/** Recompute every deflector's derived `ductLengthMm` against the current box layout. */
function recomputeDeflectors(
  deflectors: VentDeflector[],
  distributionBoxes: VentDistributionBox[],
): VentDeflector[] {
  const lengthById = new Map(
    buildDeflectorDuctPaths(deflectors, distributionBoxes).map((result) => [
      result.deflectorId,
      pathLengthMm(result.path),
    ]),
  );
  return deflectors.map((deflector) => ({
    ...deflector,
    ductLengthMm: lengthById.get(deflector.id) ?? 0,
  }));
}

/** Clear a deflector's manual duct routing (and chosen box) — used whenever the box it was connected to is deleted. */
function clearDeflectorDuctRouting(deflector: VentDeflector): VentDeflector {
  if (deflector.ductWaypoints === null && deflector.distributionBoxId === null && deflector.ductLengthMm === 0) {
    return deflector;
  }
  return { ...deflector, ductWaypoints: null, distributionBoxId: null, ductLengthMm: 0 };
}

/**
 * Recompute every fixture's derived line lengths against the current hardware layout — the
 * only correct way to do it now that a target can be another fixture: resolving that kind
 * of target needs the *whole* fixtures array, not just the one being recomputed, so this is
 * called on the full array even when only a single fixture actually changed.
 */
function recomputeFixtures(
  fixtures: PlumbingFixture[],
  waterSources: WaterSource[],
  sewerConnections: SewerConnection[],
): PlumbingFixture[] {
  const lengthByKey = new Map(
    buildFixturePipePaths(fixtures, waterSources, sewerConnections).map((result) => [
      `${result.fixtureId}:${result.lineType}`,
      pathLengthMm(result.path),
    ]),
  );
  return fixtures.map((fixture) => ({
    ...fixture,
    coldLengthMm: lengthByKey.get(`${fixture.id}:cold`) ?? 0,
    hotLengthMm: lengthByKey.get(`${fixture.id}:hot`) ?? 0,
    hotReturnLengthMm: lengthByKey.get(`${fixture.id}:hotReturn`) ?? 0,
    drainLengthMm: lengthByKey.get(`${fixture.id}:drain`) ?? 0,
  }));
}

/**
 * Clear a single line's manual routing (and its own target) — used when the user restarts
 * routing that one line. Siblings on the same fixture (e.g. `hot` while `cold` is being
 * redrawn) are untouched, since each line owns its own target.
 */
function clearFixtureLine(fixture: PlumbingFixture, lineType: PlumbingLineType): PlumbingFixture {
  switch (lineType) {
    case 'cold':
      return { ...fixture, coldWaypoints: null, coldTarget: null, coldLengthMm: 0 };
    case 'hot':
      return { ...fixture, hotWaypoints: null, hotTarget: null, hotLengthMm: 0 };
    case 'hotReturn':
      return { ...fixture, hotReturnWaypoints: null, hotReturnTarget: null, hotReturnLengthMm: 0 };
    case 'drain':
      return { ...fixture, drainWaypoints: null, drainTarget: null, drainLengthMm: 0 };
  }
}

/**
 * Clear every line of `fixture` whose target matches `predicate` — the routing (waypoints,
 * target, and length) is dropped entirely, not just opened up, mirroring
 * `clearDeflectorDuctRouting`. Shared by hardware deletion (a fixed target id) and fixture
 * deletion (any line that targeted the now-gone fixture).
 */
function clearFixtureLinesMatching(
  fixture: PlumbingFixture,
  predicate: (target: PlumbingConnectionTarget) => boolean,
): PlumbingFixture {
  let next = fixture;
  if (next.coldTarget && predicate(next.coldTarget)) {
    next = { ...next, coldTarget: null, coldWaypoints: null, coldLengthMm: 0 };
  }
  if (next.hotTarget && predicate(next.hotTarget)) {
    next = { ...next, hotTarget: null, hotWaypoints: null, hotLengthMm: 0 };
  }
  if (next.hotReturnTarget && predicate(next.hotReturnTarget)) {
    next = { ...next, hotReturnTarget: null, hotReturnWaypoints: null, hotReturnLengthMm: 0 };
  }
  if (next.drainTarget && predicate(next.drainTarget)) {
    next = { ...next, drainTarget: null, drainWaypoints: null, drainLengthMm: 0 };
  }
  return next;
}

/**
 * Resize a placed floor plan about `anchor`: the anchor point keeps its place in the
 * drawing and everything on the plan moves away from (or toward) it by `factor`.
 */
function scaleBackgroundAbout(background: Background, factor: number, anchor: Point): Background {
  const about = (value: number, origin: number) => origin + (value - origin) * factor;

  if (background.kind === 'image') {
    return {
      ...background,
      x: about(background.x, anchor.x),
      y: about(background.y, anchor.y),
      mmPerPixel: background.mmPerPixel * factor,
    };
  }

  // A DXF point lands at `unit * scale + offset` (y negated), so scaling the offset about
  // the anchor and the scale by the factor moves the whole plan the same way.
  return {
    ...background,
    transform: {
      offsetX: about(background.transform.offsetX, anchor.x),
      offsetY: about(background.transform.offsetY, anchor.y),
      scale: background.transform.scale * factor,
    },
  };
}

/**
 * A point-like entity (manifold, distribution box, deflector) has no polygon to
 * contribute its own extent, so on its own it would collapse the bounds to a single
 * point — and framing a zero-size box zooms in close to infinitely. Padding it out to a
 * small square keeps `fitViewToContent` sane even when it's the only thing in the
 * drawing, which a fresh ventilation-only (or manifold-only) project often is.
 */
const POINT_ENTITY_BOUNDS_PADDING_MM = 1000;

/** Screen px kept free each side of the drawing when fitting the view, for the room callouts. */
const ROOM_CALLOUT_ROOM_PX = 300;

function pushPointEntityBounds(points: Point[], position: Point): void {
  points.push(
    { x: position.x - POINT_ENTITY_BOUNDS_PADDING_MM, y: position.y - POINT_ENTITY_BOUNDS_PADDING_MM },
    { x: position.x + POINT_ENTITY_BOUNDS_PADDING_MM, y: position.y + POINT_ENTITY_BOUNDS_PADDING_MM },
  );
}

/**
 * Extent of everything drawn, in mm — zones, the manifold and the imported plan — for
 * framing the view. Null when the drawing is empty and there's nothing to frame.
 */
function getDrawingBoundsMm(
  state: Pick<
    StoreState,
    | 'zones'
    | 'manifolds'
    | 'background'
    | 'distributionBoxes'
    | 'deflectors'
    | 'ventZones'
    | 'waterSources'
    | 'sewerConnections'
    | 'fixtures'
    | 'ceilingZones'
  >,
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  const points: Point[] = [];

  for (const zone of state.zones) points.push(...zone.polygon.points);
  for (const manifold of state.manifolds) pushPointEntityBounds(points, manifold.position);
  for (const box of state.distributionBoxes) pushPointEntityBounds(points, box.position);
  for (const deflector of state.deflectors) pushPointEntityBounds(points, deflector.position);
  for (const ventZone of state.ventZones) points.push(...ventZone.polygon.points);
  for (const source of state.waterSources) pushPointEntityBounds(points, source.position);
  for (const connection of state.sewerConnections) pushPointEntityBounds(points, connection.position);
  for (const fixture of state.fixtures) pushPointEntityBounds(points, fixture.position);
  for (const ceilingZone of state.ceilingZones) points.push(...ceilingZone.polygon.points);

  const { background } = state;
  if (background?.kind === 'image') {
    points.push({ x: background.x, y: background.y });
    points.push({
      x: background.x + background.naturalWidth * background.mmPerPixel,
      y: background.y + background.naturalHeight * background.mmPerPixel,
    });
  } else if (background?.kind === 'dxf') {
    const bounds = dxfBoundingBox(background.entities);
    if (bounds) {
      const { offsetX, offsetY, scale } = background.transform;
      // DXF y grows upward and the drawing's grows down, so the box flips as it lands.
      points.push({ x: bounds.minX * scale + offsetX, y: offsetY - bounds.maxY * scale });
      points.push({ x: bounds.maxX * scale + offsetX, y: offsetY - bounds.minY * scale });
    }
  }

  if (points.length === 0) return null;

  return {
    minX: Math.min(...points.map((point) => point.x)),
    minY: Math.min(...points.map((point) => point.y)),
    maxX: Math.max(...points.map((point) => point.x)),
    maxY: Math.max(...points.map((point) => point.y)),
  };
}

/** Clear a zone's manual leader routing (and chosen manifold/outlet) — used whenever the manifold or spiral geometry moves, or the manifold it was connected to is deleted. */
function clearZoneLeaderRouting(zone: Zone): Zone {
  if (
    zone.leaderWaypoints === null &&
    zone.manifoldPortOffsetMm === null &&
    zone.manifoldId === null &&
    zone.mergedIntoZoneId === null &&
    zone.leaderLengthMm === 0
  ) {
    return zone;
  }
  return {
    ...zone,
    leaderWaypoints: null,
    manifoldPortOffsetMm: null,
    manifoldId: null,
    mergedIntoZoneId: null,
    leaderLengthMm: 0,
  };
}

/** The leader path's fixed ends: between the spiral's two stub ends, and between the zone's two manifold ports. */
function resolveLeaderAnchorTarget(
  zone: Zone,
  manifold: Manifold,
): { anchor: Point; target: Point } | null {
  const stubs = zone.spiral ? getSpiralStubs(zone.spiral) : null;
  if (!stubs) return null;
  const pair = getZoneManifoldPorts(manifold, zone);
  if (!pair) return null;
  return { anchor: midpoint(stubs.start, stubs.end), target: midpoint(pair.supplyPort, pair.returnPort) };
}

/**
 * Within this of the manifold's port, leaders may come together: the ports are far closer
 * than a leader pair is wide, so the last stretch into them can't keep its spacing.
 */
const LEADER_CONVERGE_RADIUS_MM = 1200;
/** The gap kept between two leaders running side by side, mm, besides their own widths. */
const LEADER_SIDE_GAP_MM = 20;

/** The centre line of a zone's finished leader, or null when it has none. */
function finishedLeaderPath(zone: Zone, manifolds: readonly Manifold[]): Point[] | null {
  if (!zone.spiral || !zone.leaderWaypoints) return null;
  const stubs = getSpiralStubs(zone.spiral);
  if (!stubs) return null;
  const anchor = midpoint(stubs.start, stubs.end);
  const manifold = zone.manifoldId ? manifolds.find((candidate) => candidate.id === zone.manifoldId) : undefined;
  const anchorTarget = manifold ? resolveLeaderAnchorTarget(zone, manifold) : null;
  return anchorTarget
    ? assembleLeaderPath(anchor, zone.leaderWaypoints, anchorTarget.target)
    : [anchor, ...zone.leaderWaypoints];
}

/**
 * The drawn leader elbows with every stretch that would run through a wall, or into
 * another zone's leader, replaced by a square route through the doors and alongside or
 * around the other leaders. The user's own elbows are kept; only the legs between them that
 * hit something are rerouted — the derived approach into the manifold included. Where there
 * is no way round, the elbows come back unchanged.
 */
function leaderPointsAvoidingObstacles(
  zone: Zone,
  manifold: Manifold,
  points: Point[],
  walls: readonly Wall[],
  openings: readonly Opening[],
  zones: readonly Zone[],
  manifolds: readonly Manifold[],
): Point[] {
  if (!zone.spiral) return points;
  const anchorTarget = resolveLeaderAnchorTarget(zone, manifold);
  if (!anchorTarget) return points;
  const { anchor, target } = anchorTarget;
  const ownHalfWidthMm = leaderPairPitchMm(zone.spacingMm) / 2;
  // Clear of the wall by the pair's own half-width and a little more, so neither pipe touches it.
  const clearanceMm = ownHalfWidthMm + 60;
  // Clear of another leader by both pairs' half-widths and a gap between them.
  const keepOuts: RouteKeepOut[] = zones.flatMap((other) => {
    if (other.id === zone.id || other.mergedIntoZoneId) return [];
    const path = finishedLeaderPath(other, manifolds);
    return path ? [{ path, clearanceMm: ownHalfWidthMm + leaderPairPitchMm(other.spacingMm) / 2 + LEADER_SIDE_GAP_MM }] : [];
  });
  if (walls.length === 0 && keepOuts.length === 0) return points;

  const blocked = (path: Point[]) =>
    pathCrossesWalls(path, walls, openings) || pathHitsKeepOuts(path, keepOuts, target, LEADER_CONVERGE_RADIUS_MM);
  const route = (from: Point, heading: Point, to: Point) =>
    routeAroundWalls(from, heading, to, walls, openings, clearanceMm, keepOuts, LEADER_CONVERGE_RADIUS_MM);

  const result: Point[] = [];
  let from = anchor;
  let heading = getStubExitDirection(zone.spiral, 'start');
  const advance = (to: Point) => {
    const routed = blocked([from, to]) ? route(from, heading, to) : null;
    for (const point of routed ?? [to]) {
      heading = unitDelta(from, point);
      result.push(point);
      from = point;
    }
  };
  points.forEach(advance);

  // The approach into the manifold isn't stored, so when it would hit something the route's
  // corners up to it become elbows, and the approach is left a straight run into the port.
  const approach = assembleLeaderPath(anchor, result, target).slice(result.length);
  if (blocked([from, ...approach])) {
    const routed = route(from, heading, target);
    if (routed) result.push(...routed.slice(0, -1));
  }
  return result;
}

/**
 * Commit a new set of user-drawn leader waypoints onto a zone. The approach into the
 * manifold is never stored — it's rebuilt from the waypoints on every render — so only
 * the drawn part is repaired when `reflow` is set (on drag release), and the recorded
 * length is measured against the assembled path including that approach.
 *
 * Returns null when the zone has no spiral or manifold connection to route between.
 */
function withLeaderWaypoints(
  zone: Zone,
  manifold: Manifold,
  waypoints: Point[],
  reflow: boolean,
): Zone | null {
  const anchorTarget = resolveLeaderAnchorTarget(zone, manifold);
  if (!anchorTarget) return null;

  const repaired = reflow ? reflowLeaderWaypoints(anchorTarget.anchor, waypoints) : waypoints;
  const fullPath = assembleLeaderPath(anchorTarget.anchor, repaired, anchorTarget.target);

  return {
    ...zone,
    leaderWaypoints: repaired,
    // One drawn path represents the supply+return pair, so it accounts for two pipe runs.
    leaderLengthMm: pathLengthMm(fullPath) * 2,
  };
}

/**
 * Commit a new set of waypoints onto a zone whose leader was finished without a manifold
 * (see `finishRoutingAtPoint`) — the manifold-less counterpart to `withLeaderWaypoints`.
 * There's no target to assemble an approach toward, so the path is just the anchor followed
 * by the (optionally reflowed) waypoints.
 *
 * Returns null when the zone has no spiral to anchor against.
 */
function withOpenLeaderWaypoints(zone: Zone, waypoints: Point[], reflow: boolean): Zone | null {
  const stubs = zone.spiral ? getSpiralStubs(zone.spiral) : null;
  if (!stubs) return null;
  const anchor = midpoint(stubs.start, stubs.end);

  const repaired = reflow ? reflowLeaderWaypoints(anchor, waypoints) : waypoints;
  return { ...zone, leaderWaypoints: repaired, leaderLengthMm: openLeaderLengthMm(anchor, repaired) };
}

function getZoneBounds(zone: Zone) {
  const xs = zone.polygon.points.map((point) => point.x);
  const ys = zone.polygon.points.map((point) => point.y);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

type ZoneEdge = 'top' | 'bottom' | 'left' | 'right';

/**
 * Resolve which manifold edge the spiral connects to, plus whether the
 * canonical spiral must be mirrored so its open ends land at the requested
 * corner.
 *
 * Each corner touches two edges: a horizontal one (start direction `vertical`)
 * and a vertical one (start direction `horizontal`). The mirror flag keeps the
 * open ends pinned to the corner while switching between those two edges.
 */
function getConnectionEdgeAndMirror(
  corner: ZoneConnectionCorner,
  direction: SpiralStartDirection,
): { edge: ZoneEdge; mirror: boolean } {
  const vertical = direction === 'vertical';

  switch (corner) {
    case 'bottom-left':
      return vertical ? { edge: 'bottom', mirror: false } : { edge: 'left', mirror: true };
    case 'bottom-right':
      return vertical ? { edge: 'bottom', mirror: true } : { edge: 'right', mirror: false };
    case 'top-left':
      return vertical ? { edge: 'top', mirror: true } : { edge: 'left', mirror: false };
    case 'top-right':
      return vertical ? { edge: 'top', mirror: false } : { edge: 'right', mirror: true };
  }
}

function getZoneConnection(
  zone: Zone,
  manifold: Manifold | null,
): { hint: Point | undefined; mirror: boolean } {
  if (zone.polygon.points.length < 3) {
    return { hint: manifold?.position, mirror: false };
  }

  const bounds = getZoneBounds(zone);
  const insetY = (bounds.minY + bounds.maxY) / 2;
  const insetX = (bounds.minX + bounds.maxX) / 2;
  const far = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, 1000) * 4;

  const { edge, mirror } = getConnectionEdgeAndMirror(
    zone.connectionCorner,
    getZoneStartDirection(zone),
  );

  switch (edge) {
    case 'left':
      return { hint: { x: bounds.minX - far, y: insetY }, mirror };
    case 'right':
      return { hint: { x: bounds.maxX + far, y: insetY }, mirror };
    case 'top':
      return { hint: { x: insetX, y: bounds.minY - far }, mirror };
    case 'bottom':
      return { hint: { x: insetX, y: bounds.maxY + far }, mirror };
  }
}

function getZonePaddingMm(zone: Partial<Pick<Zone, 'paddingMm'>>): number {
  if (!Number.isFinite(zone.paddingMm)) {
    return DEFAULT_ZONE_PADDING_MM;
  }

  return Math.max(0, zone.paddingMm ?? DEFAULT_ZONE_PADDING_MM);
}

/**
 * `fallback` carries forward a pre-per-zone-flow-rate save's single global rate, so upgrading
 * an old project keeps every zone's flow exactly as it was rather than snapping to the
 * hard-coded default.
 */
function getZoneFlowLpmPer100m(zone: Partial<Pick<Zone, 'flowLpmPer100m'>>, fallback: number): number {
  if (!Number.isFinite(zone.flowLpmPer100m) || (zone.flowLpmPer100m as number) <= 0) {
    return fallback;
  }

  return zone.flowLpmPer100m as number;
}

function getZoneConnectionCorner(
  zone: Partial<Pick<Zone, 'connectionCorner'>>,
): ZoneConnectionCorner {
  const corner = zone.connectionCorner;
  if (
    corner === 'top-left' ||
    corner === 'top-right' ||
    corner === 'bottom-left' ||
    corner === 'bottom-right'
  ) {
    return corner;
  }

  return DEFAULT_ZONE_CONNECTION_CORNER;
}

function getZoneStartDirection(
  zone: Partial<Pick<Zone, 'startDirection' | 'connectionCorner'>>,
): SpiralStartDirection {
  if (zone.startDirection === 'horizontal' || zone.startDirection === 'vertical') {
    return zone.startDirection;
  }

  return getDefaultStartDirection(getZoneConnectionCorner(zone));
}

function toPersistedZone(zone: Zone): PersistedZone {
  return {
    id: zone.id,
    name: zone.name,
    color: zone.color,
    polygon: zone.polygon,
    floorElevationMm: zone.floorElevationMm,
    ceilingHeightMm: zone.ceilingHeightMm,
    spacingMm: zone.spacingMm,
    paddingMm: zone.paddingMm,
    flowLpmPer100m: zone.flowLpmPer100m,
    targetRoomTempC: zone.targetRoomTempC,
    heatLossWeight: zone.heatLossWeight,
    connectionCorner: zone.connectionCorner,
    startDirection: zone.startDirection,
    spiralOverride: zone.spiralOverride,
    leaderWaypoints: zone.leaderWaypoints,
    manifoldPortOffsetMm: zone.manifoldPortOffsetMm,
    manifoldId: zone.manifoldId,
    mergedIntoZoneId: zone.mergedIntoZoneId,
  };
}

/**
 * Shared by every zone-like type (heating `Zone`, `VentZone`, `TileZone`) — they all carry
 * the same floor/ceiling elevation pair with the same defaults and validation.
 */
function getZoneElevation(zone: {
  floorElevationMm?: unknown;
  ceilingHeightMm?: unknown;
}): { floorElevationMm: number; ceilingHeightMm: number } {
  return {
    floorElevationMm: Number.isFinite(zone.floorElevationMm)
      ? (zone.floorElevationMm as number)
      : DEFAULT_FLOOR_ELEVATION_MM,
    ceilingHeightMm:
      Number.isFinite(zone.ceilingHeightMm) && (zone.ceilingHeightMm as number) > 0
        ? (zone.ceilingHeightMm as number)
        : DEFAULT_CEILING_HEIGHT_MM,
  };
}

function hydrateZone(
  zone: Partial<PersistedZone> & Pick<Zone, 'id' | 'name' | 'color' | 'polygon' | 'spacingMm'>,
  legacyFlowLpmPer100m: number,
): Zone {
  return {
    id: zone.id,
    name: zone.name,
    color: zone.color,
    polygon: zone.polygon,
    ...getZoneElevation(zone),
    paddingMm: getZonePaddingMm(zone),
    flowLpmPer100m: getZoneFlowLpmPer100m(zone, legacyFlowLpmPer100m),
    targetRoomTempC: Number.isFinite(zone.targetRoomTempC)
      ? (zone.targetRoomTempC as number)
      : DEFAULT_TARGET_ROOM_TEMP_C,
    heatLossWeight:
      Number.isFinite(zone.heatLossWeight) && (zone.heatLossWeight as number) >= 0
        ? (zone.heatLossWeight as number)
        : DEFAULT_HEAT_LOSS_WEIGHT,
    connectionCorner: getZoneConnectionCorner(zone),
    startDirection: getZoneStartDirection(zone),
    spacingMm: zone.spacingMm,
    spiral: null,
    spiralOverride: Array.isArray(zone.spiralOverride) ? zone.spiralOverride : null,
    spiralLengthMm: 0,
    leaderLengthMm: 0,
    areaMm2: 0,
    leaderWaypoints: Array.isArray(zone.leaderWaypoints) ? zone.leaderWaypoints : null,
    manifoldPortOffsetMm: Number.isFinite(zone.manifoldPortOffsetMm) ? (zone.manifoldPortOffsetMm as number) : null,
    manifoldId: typeof zone.manifoldId === 'string' ? zone.manifoldId : null,
    mergedIntoZoneId: typeof zone.mergedIntoZoneId === 'string' ? zone.mergedIntoZoneId : null,
  };
}

function toPersistedDeflector(deflector: VentDeflector): PersistedDeflector {
  return {
    id: deflector.id,
    name: deflector.name,
    position: deflector.position,
    ductType: deflector.ductType,
    airflowM3h: deflector.airflowM3h,
    airflowLabelPosition: deflector.airflowLabelPosition,
    distributionBoxId: deflector.distributionBoxId,
    ductWaypoints: deflector.ductWaypoints,
  };
}

const AIRFLOW_LABEL_POSITIONS: AirflowLabelPosition[] = ['top', 'bottom', 'left', 'right'];
const DEFAULT_AIRFLOW_LABEL_POSITION: AirflowLabelPosition = 'right';

function getAirflowLabelPosition(value: unknown): AirflowLabelPosition {
  return AIRFLOW_LABEL_POSITIONS.includes(value as AirflowLabelPosition)
    ? (value as AirflowLabelPosition)
    : DEFAULT_AIRFLOW_LABEL_POSITION;
}

function hydrateDeflector(
  deflector: Partial<PersistedDeflector> & Pick<VentDeflector, 'id' | 'name' | 'position'>,
): VentDeflector {
  return {
    id: deflector.id,
    name: deflector.name,
    position: deflector.position,
    ductType: deflector.ductType === 'extract' ? 'extract' : 'supply',
    airflowM3h:
      Number.isFinite(deflector.airflowM3h) && (deflector.airflowM3h as number) > 0
        ? (deflector.airflowM3h as number)
        : DEFAULT_DEFLECTOR_AIRFLOW_M3H,
    airflowLabelPosition: getAirflowLabelPosition(deflector.airflowLabelPosition),
    distributionBoxId: typeof deflector.distributionBoxId === 'string' ? deflector.distributionBoxId : null,
    ductWaypoints: Array.isArray(deflector.ductWaypoints) ? deflector.ductWaypoints : null,
    ductLengthMm: 0,
  };
}

function getNextZoneCounter(zones: Zone[]): number {
  const highestAutoZoneNumber = zones.reduce((highest, zone) => {
    const match = zone.name.match(/^Zone (\d+)$/);
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 0);

  return Math.max(zones.length + 1, highestAutoZoneNumber + 1, 1);
}

function getNextManifoldCounter(manifolds: Manifold[]): number {
  const highestAutoManifoldNumber = manifolds.reduce((highest, manifold) => {
    const match = manifold.name.match(/^Manifold (\d+)$/);
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 0);

  return Math.max(manifolds.length + 1, highestAutoManifoldNumber + 1, 1);
}

function getNextDistributionBoxCounter(boxes: VentDistributionBox[]): number {
  const highestAutoBoxNumber = boxes.reduce((highest, box) => {
    const match = box.name.match(/^Distribution Box (\d+)$/);
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 0);

  return Math.max(boxes.length + 1, highestAutoBoxNumber + 1, 1);
}

function getNextDeflectorCounter(deflectors: VentDeflector[]): number {
  const highestAutoDeflectorNumber = deflectors.reduce((highest, deflector) => {
    const match = deflector.name.match(/^Deflector (\d+)$/);
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 0);

  return Math.max(deflectors.length + 1, highestAutoDeflectorNumber + 1, 1);
}

function normalizeRotation(rotationDeg: number): number {
  const wrapped = rotationDeg % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

/**
 * Normalize a persisted manifold, filling in `id`/`name` if it predates them (index-based,
 * since these only ever come from an array being hydrated in order).
 */
function hydrateManifold(manifold: Partial<Manifold> & { position: Point }, index: number): Manifold {
  return {
    id: typeof manifold.id === 'string' ? manifold.id : `manifold-${index + 1}`,
    name: typeof manifold.name === 'string' ? manifold.name : `Manifold ${index + 1}`,
    position: manifold.position,
    rotationDeg: normalizeRotation(manifold.rotationDeg ?? 0),
  };
}

/** Normalize a persisted distribution box — the ventilation counterpart of `hydrateManifold`. */
function hydrateDistributionBox(
  box: Partial<VentDistributionBox> & { position: Point },
  index: number,
): VentDistributionBox {
  return {
    id: typeof box.id === 'string' ? box.id : `distribution-box-${index + 1}`,
    name: typeof box.name === 'string' ? box.name : `Distribution Box ${index + 1}`,
    position: box.position,
    rotationDeg: normalizeRotation(box.rotationDeg ?? 0),
  };
}

function getNextVentZoneCounter(ventZones: VentZone[]): number {
  const highestAutoVentZoneNumber = ventZones.reduce((highest, zone) => {
    const match = zone.name.match(/^Zone (\d+)$/);
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 0);

  return Math.max(ventZones.length + 1, highestAutoVentZoneNumber + 1, 1);
}

/** Normalize a persisted vent zone — has no derived fields, so there's nothing to recompute, only ids/names to fill in. */
function hydrateVentZone(zone: Partial<VentZone> & { polygon: Polygon }, index: number): VentZone {
  return {
    id: typeof zone.id === 'string' ? zone.id : `vent-zone-${index + 1}`,
    name: typeof zone.name === 'string' ? zone.name : `Zone ${index + 1}`,
    color: typeof zone.color === 'string' ? zone.color : ZONE_COLORS[index % ZONE_COLORS.length],
    polygon: zone.polygon,
    ...getZoneElevation(zone),
  };
}

function getNextWaterSourceCounter(sources: WaterSource[]): number {
  const highestAutoNumber = sources.reduce((highest, source) => {
    const match = source.name.match(/^Water Source (\d+)$/);
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 0);

  return Math.max(sources.length + 1, highestAutoNumber + 1, 1);
}

function getNextSewerConnectionCounter(connections: SewerConnection[]): number {
  const highestAutoNumber = connections.reduce((highest, connection) => {
    const match = connection.name.match(/^Sewer Connection (\d+)$/);
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 0);

  return Math.max(connections.length + 1, highestAutoNumber + 1, 1);
}

function getNextFixtureCounter(fixtures: PlumbingFixture[]): number {
  const highestAutoNumber = fixtures.reduce((highest, fixture) => {
    const match = fixture.name.match(/^Fixture (\d+)$/);
    return match ? Math.max(highest, Number(match[1])) : highest;
  }, 0);

  return Math.max(fixtures.length + 1, highestAutoNumber + 1, 1);
}

/** Normalize a persisted water source — the plumbing counterpart of `hydrateManifold`/`hydrateDistributionBox`. */
function hydrateWaterSource(source: Partial<WaterSource> & { position: Point }, index: number): WaterSource {
  return {
    id: typeof source.id === 'string' ? source.id : `water-source-${index + 1}`,
    name: typeof source.name === 'string' ? source.name : `Water Source ${index + 1}`,
    position: source.position,
    rotationDeg: normalizeRotation(source.rotationDeg ?? 0),
  };
}

/** Normalize a persisted sewer connection — the plumbing counterpart of `hydrateDistributionBox`. */
function hydrateSewerConnection(
  connection: Partial<SewerConnection> & { position: Point },
  index: number,
): SewerConnection {
  return {
    id: typeof connection.id === 'string' ? connection.id : `sewer-connection-${index + 1}`,
    name: typeof connection.name === 'string' ? connection.name : `Sewer Connection ${index + 1}`,
    position: connection.position,
    rotationDeg: normalizeRotation(connection.rotationDeg ?? 0),
  };
}

/** Validate a persisted line target, discarding anything malformed rather than trusting the file blindly. */
function hydratePlumbingConnectionTarget(value: unknown): PlumbingConnectionTarget | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<PlumbingConnectionTarget & { fixtureId: unknown; lineType: unknown; point: unknown }>;

  if (candidate.kind === 'waterSource' || candidate.kind === 'sewerConnection' || candidate.kind === 'fixture') {
    return typeof candidate.id === 'string' ? { kind: candidate.kind, id: candidate.id } : null;
  }
  if (candidate.kind === 'pipe') {
    const point = candidate.point as Partial<Point> | undefined;
    const lineTypeIsValid =
      candidate.lineType === 'cold' ||
      candidate.lineType === 'hot' ||
      candidate.lineType === 'hotReturn' ||
      candidate.lineType === 'drain';
    if (
      typeof candidate.fixtureId === 'string' &&
      lineTypeIsValid &&
      point &&
      Number.isFinite(point.x) &&
      Number.isFinite(point.y)
    ) {
      return {
        kind: 'pipe',
        fixtureId: candidate.fixtureId,
        lineType: candidate.lineType as PlumbingLineType,
        point: { x: point.x as number, y: point.y as number },
      };
    }
  }
  return null;
}

function toPersistedFixture(fixture: PlumbingFixture): PersistedFixture {
  return {
    id: fixture.id,
    name: fixture.name,
    position: fixture.position,
    coldDiameterMm: fixture.coldDiameterMm,
    hotDiameterMm: fixture.hotDiameterMm,
    hotReturnDiameterMm: fixture.hotReturnDiameterMm,
    drainDiameterMm: fixture.drainDiameterMm,
    coldWaypoints: fixture.coldWaypoints,
    coldTarget: fixture.coldTarget,
    hotWaypoints: fixture.hotWaypoints,
    hotTarget: fixture.hotTarget,
    hotReturnWaypoints: fixture.hotReturnWaypoints,
    hotReturnTarget: fixture.hotReturnTarget,
    drainWaypoints: fixture.drainWaypoints,
    drainTarget: fixture.drainTarget,
  };
}

function hydrateFixture(
  fixture: Partial<PersistedFixture> & Pick<PlumbingFixture, 'id' | 'name' | 'position'>,
): PlumbingFixture {
  return {
    id: fixture.id,
    name: fixture.name,
    position: fixture.position,
    coldDiameterMm:
      Number.isFinite(fixture.coldDiameterMm) && (fixture.coldDiameterMm as number) > 0
        ? (fixture.coldDiameterMm as number)
        : DEFAULT_SUPPLY_DIAMETER_MM,
    hotDiameterMm:
      Number.isFinite(fixture.hotDiameterMm) && (fixture.hotDiameterMm as number) > 0
        ? (fixture.hotDiameterMm as number)
        : DEFAULT_SUPPLY_DIAMETER_MM,
    hotReturnDiameterMm:
      Number.isFinite(fixture.hotReturnDiameterMm) && (fixture.hotReturnDiameterMm as number) > 0
        ? (fixture.hotReturnDiameterMm as number)
        : DEFAULT_HOT_RETURN_DIAMETER_MM,
    drainDiameterMm:
      Number.isFinite(fixture.drainDiameterMm) && (fixture.drainDiameterMm as number) > 0
        ? (fixture.drainDiameterMm as number)
        : DEFAULT_DRAIN_DIAMETER_MM,
    coldWaypoints: Array.isArray(fixture.coldWaypoints) ? fixture.coldWaypoints : null,
    coldTarget: hydratePlumbingConnectionTarget(fixture.coldTarget),
    hotWaypoints: Array.isArray(fixture.hotWaypoints) ? fixture.hotWaypoints : null,
    hotTarget: hydratePlumbingConnectionTarget(fixture.hotTarget),
    hotReturnWaypoints: Array.isArray(fixture.hotReturnWaypoints) ? fixture.hotReturnWaypoints : null,
    hotReturnTarget: hydratePlumbingConnectionTarget(fixture.hotReturnTarget),
    drainWaypoints: Array.isArray(fixture.drainWaypoints) ? fixture.drainWaypoints : null,
    drainTarget: hydratePlumbingConnectionTarget(fixture.drainTarget),
    coldLengthMm: 0,
    hotLengthMm: 0,
    hotReturnLengthMm: 0,
    drainLengthMm: 0,
  };
}

function getNextElectricalDeviceCounter(devices: ElectricalDevice[]): number {
  const highest = devices.reduce((max, d) => {
    const m = d.name.match(/^(Light|Switch|Socket|Main Unit) (\d+)$/);
    return m ? Math.max(max, Number(m[2])) : max;
  }, 0);
  return Math.max(devices.length + 1, highest + 1, 1);
}

function getNextElectricalCircuitCounter(circuits: ElectricalCircuit[]): number {
  const highest = circuits.reduce((max, c) => {
    const m = c.name.match(/^Circuit (\d+)$/);
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0);
  return Math.max(circuits.length + 1, highest + 1, 1);
}

function hydrateElectricalDevice(device: Partial<ElectricalDevice> & { position: Point }, index: number): ElectricalDevice {
  const kind: ElectricalDeviceKind =
    device.kind === 'light' || device.kind === 'switch' || device.kind === 'socket' || device.kind === 'mainUnit'
      ? device.kind
      : 'light';
  return {
    id: typeof device.id === 'string' ? device.id : `electrical-device-${index + 1}`,
    name: typeof device.name === 'string' ? device.name : `Device ${index + 1}`,
    kind,
    position: device.position,
    rotationDeg: normalizeRotation(device.rotationDeg ?? 0),
    circuitId: typeof device.circuitId === 'string' ? device.circuitId : null,
    controlledBySwitchId: typeof device.controlledBySwitchId === 'string' ? device.controlledBySwitchId : null,
    socketCount: kind === 'socket' ? (typeof device.socketCount === 'number' ? device.socketCount : 1) : undefined,
    roomName: (kind === 'light' || kind === 'socket') && typeof device.roomName === 'string' ? device.roomName : undefined,
    switchType: kind === 'switch' ? (device.switchType === 'slave' ? 'slave' : 'master') : undefined,
    masterSwitchId: kind === 'switch' ? (typeof device.masterSwitchId === 'string' ? device.masterSwitchId : null) : undefined,
    heightFromFloorMm:
      typeof device.heightFromFloorMm === 'number' ? device.heightFromFloorMm : FACTORY_DEFAULT_DEVICE_HEIGHT_MM[kind],
  };
}

function hydrateElectricalCircuit(circuit: Partial<ElectricalCircuit>, index: number): ElectricalCircuit {
  return {
    id: typeof circuit.id === 'string' ? circuit.id : `electrical-circuit-${index + 1}`,
    name: typeof circuit.name === 'string' ? circuit.name : `Circuit ${index + 1}`,
    color: typeof circuit.color === 'string' ? circuit.color : ZONE_COLORS[index % ZONE_COLORS.length],
    wires: Array.isArray(circuit.wires)
      ? circuit.wires.map((wire) => ({
          id: typeof wire.id === 'string' ? wire.id : `wire-${Math.random().toString(36).slice(2)}`,
          points: Array.isArray(wire.points) ? wire.points : [],
          fromDeviceId: typeof wire.fromDeviceId === 'string' ? wire.fromDeviceId : null,
          toDeviceId: typeof wire.toDeviceId === 'string' ? wire.toDeviceId : null,
        }))
      : [],
  };
}

function getNextTileZoneCounter(zones: TileZone[]): number {
  const highest = zones.reduce((max, z) => {
    const m = z.name.match(/^Zone (\d+)$/);
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0);
  return Math.max(zones.length + 1, highest + 1, 1);
}

function hydrateTileZone(zone: Partial<TileZone> & { polygon: Polygon }, index: number): TileZone {
  return {
    id: typeof zone.id === 'string' ? zone.id : `tile-zone-${index + 1}`,
    name: typeof zone.name === 'string' ? zone.name : `Zone ${index + 1}`,
    color: typeof zone.color === 'string' ? zone.color : ZONE_COLORS[index % ZONE_COLORS.length],
    polygon: zone.polygon,
    tileWidthMm: typeof zone.tileWidthMm === 'number' ? zone.tileWidthMm : 600,
    tileLengthMm: typeof zone.tileLengthMm === 'number' ? zone.tileLengthMm : 600,
    groutMm: typeof zone.groutMm === 'number' ? zone.groutMm : 3,
    gridRotationDeg: normalizeRotation(zone.gridRotationDeg ?? 0),
    gridOffsetXMm: typeof zone.gridOffsetXMm === 'number' ? zone.gridOffsetXMm : 0,
    gridOffsetYMm: typeof zone.gridOffsetYMm === 'number' ? zone.gridOffsetYMm : 0,
    layout: zone.layout === 'brick' ? 'brick' : 'grid',
    brickOffsetPercent: typeof zone.brickOffsetPercent === 'number' ? zone.brickOffsetPercent : 50,
    ...getZoneElevation(zone),
  };
}

const CW_SIZES: CwProfileSize[] = [50, 75, 100];

function positiveOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

/** Defaults for a new ceiling zone drawn as `polygon` — Knauf D112 standard spacings, 12.5 mm board. */
function createCeilingZone(polygon: Polygon, index: number, counter: number): CeilingZone {
  const battenSpacingMm = 500;
  return {
    id: `ceiling-zone-${Date.now()}-${counter}`,
    name: `Ceiling ${counter}`,
    color: ZONE_COLORS[index % ZONE_COLORS.length],
    polygon,
    system: 'cd-ud',
    battenSpacingMm,
    mainProfileSpacingMm: 1000,
    hangerSpacingMm: 900,
    cwSize: 75,
    cwDoubled: false,
    boardLengthMm: 2000,
    boardWidthMm: 1250,
    boardThicknessMm: 12.5,
    boardType: 'GKB',
    jointStaggerMm: defaultJointStaggerMm(battenSpacingMm),
    gridRotationDeg: defaultGridRotationDeg(polygon.points),
    floorElevationMm: DEFAULT_FLOOR_ELEVATION_MM,
    ceilingHeightMm: DEFAULT_CEILING_HEIGHT_MM,
  };
}

/** Clamp/validate whichever ceiling-zone fields are present — shared by hydration and edits. */
function sanitizeCeilingPatch(patch: Record<string, unknown>, current: CeilingZone): CeilingZone {
  const system: CeilingSystem =
    patch.system === 'cw-uw' || patch.system === 'cd-ud' || patch.system === 'cd-single' ? patch.system : current.system;
  const cwSize = CW_SIZES.includes(patch.cwSize as CwProfileSize) ? (patch.cwSize as CwProfileSize) : current.cwSize;
  return {
    ...current,
    name: typeof patch.name === 'string' ? patch.name : current.name,
    color: typeof patch.color === 'string' ? patch.color : current.color,
    system,
    battenSpacingMm: positiveOr(patch.battenSpacingMm, current.battenSpacingMm),
    mainProfileSpacingMm: positiveOr(patch.mainProfileSpacingMm, current.mainProfileSpacingMm),
    hangerSpacingMm: positiveOr(patch.hangerSpacingMm, current.hangerSpacingMm),
    cwSize,
    cwDoubled: typeof patch.cwDoubled === 'boolean' ? patch.cwDoubled : current.cwDoubled,
    boardLengthMm: positiveOr(patch.boardLengthMm, current.boardLengthMm),
    boardWidthMm: positiveOr(patch.boardWidthMm, current.boardWidthMm),
    boardThicknessMm: positiveOr(patch.boardThicknessMm, current.boardThicknessMm),
    boardType: patch.boardType === 'GKBI' || patch.boardType === 'GKB' ? patch.boardType : current.boardType,
    jointStaggerMm:
      typeof patch.jointStaggerMm === 'number' && Number.isFinite(patch.jointStaggerMm) && patch.jointStaggerMm >= 0
        ? patch.jointStaggerMm
        : current.jointStaggerMm,
    gridRotationDeg:
      typeof patch.gridRotationDeg === 'number' && Number.isFinite(patch.gridRotationDeg)
        ? normalizeRotation(patch.gridRotationDeg)
        : current.gridRotationDeg,
    floorElevationMm:
      typeof patch.floorElevationMm === 'number' && Number.isFinite(patch.floorElevationMm)
        ? patch.floorElevationMm
        : current.floorElevationMm,
    ceilingHeightMm: positiveOr(patch.ceilingHeightMm, current.ceilingHeightMm),
  };
}

function hydrateCeilingZone(zone: Partial<CeilingZone> & { polygon: Polygon }, index: number): CeilingZone {
  const base = createCeilingZone(zone.polygon, index, index + 1);
  return sanitizeCeilingPatch(zone as Record<string, unknown>, {
    ...base,
    id: typeof zone.id === 'string' ? zone.id : `ceiling-zone-${index + 1}`,
  });
}

function getNextCeilingZoneCounter(zones: CeilingZone[]): number {
  const highest = zones.reduce((max, z) => {
    const m = z.name.match(/^Ceiling (\d+)$/);
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0);
  return Math.max(zones.length + 1, highest + 1, 1);
}

export type DrawingSheetPatch = Partial<Omit<DrawingSheetSettings, 'titleBlock'>> & {
  titleBlock?: Partial<TitleBlockFields>;
};

const TITLE_BLOCK_KEYS: (keyof TitleBlockFields)[] = ['drawnBy', 'checkedBy', 'investor', 'project', 'jobNumber', 'drawingNumber', 'copyNumber'];

export const DEFAULT_DRAWING_SHEET: DrawingSheetSettings = {
  titleBlock: { drawnBy: '', checkedBy: '', investor: '', project: '', jobNumber: '', drawingNumber: '', copyNumber: '' },
  paper: 'A3',
  scale: 'auto',
  color: false,
};

const DEFAULT_SKYLIGHT_NAME = 'Roof window';

/** A Uw that can be stored: a positive number up to 10 W/(m²·K). */
export function isValidUw(uw: unknown): uw is number {
  return typeof uw === 'number' && Number.isFinite(uw) && uw > 0 && uw <= 10;
}

/** A room temperature that can be stored: 5 to 35 °C. */
export function isValidRoomTemperature(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 5 && value <= 35;
}

function hydrateRoomDefinitions(raw: unknown): RoomDefinition[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry): RoomDefinition[] => {
    if (!entry || typeof entry !== 'object') return [];
    const value = entry as Partial<Record<keyof RoomDefinition, unknown>>;
    const anchor = value.anchor as Partial<Point> | undefined;
    if (typeof value.id !== 'string' || !anchor || typeof anchor.x !== 'number' || typeof anchor.y !== 'number' || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) return [];
    return [
      {
        id: value.id,
        name: typeof value.name === 'string' ? value.name.slice(0, ROOM_NAME_MAX) : '',
        temperatureC: isValidRoomTemperature(value.temperatureC) ? value.temperatureC : null,
        ...(isRoomKind(value.kind) ? { kind: value.kind } : {}),
        ...(isValidRoomAirflow(value.requiredSupplyM3h) ? { requiredSupplyM3h: value.requiredSupplyM3h } : {}),
        ...(isValidRoomAirflow(value.requiredExtractM3h) ? { requiredExtractM3h: value.requiredExtractM3h } : {}),
        anchor: { x: anchor.x, y: anchor.y },
      },
    ];
  });
}

function hydrateSkylights(raw: unknown): Skylight[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry): Skylight[] => {
    if (!entry || typeof entry !== 'object') return [];
    const value = entry as Partial<Record<keyof Skylight, unknown>>;
    const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
    if (typeof value.id !== 'string' || !positive(value.widthMm) || !positive(value.heightMm)) return [];
    const position = value.position as Partial<Point> | undefined;
    const placed = position && typeof position.x === 'number' && Number.isFinite(position.x) && typeof position.y === 'number' && Number.isFinite(position.y);
    return [
      {
        id: value.id,
        name: typeof value.name === 'string' ? value.name : '',
        widthMm: value.widthMm,
        heightMm: value.heightMm,
        ...(isValidUw(value.uw) ? { uw: value.uw } : {}),
        ...(placed ? { position: { x: position.x as number, y: position.y as number } } : {}),
      },
    ];
  });
}

function hydrateDrawingSheet(raw: unknown): DrawingSheetSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_DRAWING_SHEET;
  const value = raw as Partial<Record<keyof DrawingSheetSettings, unknown>>;
  const rawTitle = value.titleBlock && typeof value.titleBlock === 'object' ? (value.titleBlock as Record<string, unknown>) : {};
  const titleBlock = { ...DEFAULT_DRAWING_SHEET.titleBlock };
  for (const key of TITLE_BLOCK_KEYS) {
    if (typeof rawTitle[key] === 'string') titleBlock[key] = rawTitle[key] as string;
  }
  return {
    titleBlock,
    paper: value.paper === 'A4' || value.paper === 'A3' ? value.paper : DEFAULT_DRAWING_SHEET.paper,
    scale: value.scale === 'auto' || (typeof value.scale === 'number' && value.scale > 0) ? value.scale : DEFAULT_DRAWING_SHEET.scale,
    color: typeof value.color === 'boolean' ? value.color : DEFAULT_DRAWING_SHEET.color,
  };
}

function hydrateProfileStock(raw: unknown): Partial<Record<ProfileKey, ProfileStockChoice>> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Partial<Record<ProfileKey, ProfileStockChoice>> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(key in PROFILE_CATALOG) || !value || typeof value !== 'object') continue;
    const choice = value as Partial<ProfileStockChoice>;
    const enabledLengthsMm = Array.isArray(choice.enabledLengthsMm)
      ? choice.enabledLengthsMm.filter((l): l is number => typeof l === 'number' && l > 0)
      : [...PROFILE_CATALOG[key as ProfileKey].stockLengthsMm];
    let manualQuantities: Record<string, number> | null = null;
    if (choice.manualQuantities && typeof choice.manualQuantities === 'object') {
      manualQuantities = {};
      for (const [length, qty] of Object.entries(choice.manualQuantities)) {
        if (typeof qty === 'number' && qty >= 0) manualQuantities[length] = Math.floor(qty);
      }
    }
    result[key as ProfileKey] = { enabledLengthsMm, manualQuantities };
  }
  return result;
}

/**
 * Recompute a zone's spiral. Leader routing is manual, so any geometry change
 * that could move the spiral's stubs invalidates the previously-drawn leader
 * paths — unless `preserveLeaderRouting` is set (used only when hydrating
 * from storage, where the saved routes should survive a reload).
 *
 * A manually-edited `spiralOverride` is dropped by default — any call here means
 * something the fill actually depends on has changed, so the hand-edit no longer
 * applies and the fill is regenerated from scratch. `preserveSpiralOverride` is set
 * only when hydrating from storage or re-anchoring after something unrelated moved
 * (the manifold), where the saved edit should survive untouched.
 */
function recomputeSpiral(
  zone: Zone,
  manifold: Manifold | null,
  options: { preserveLeaderRouting?: boolean; preserveSpiralOverride?: boolean } = {},
): Zone {
  const areaMm2 = polygonArea(zone.polygon.points);

  if (options.preserveSpiralOverride && zone.spiralOverride) {
    const spiral = zone.spiralOverride;
    const spiralLengthMm = pathLengthMm(spiral);
    return options.preserveLeaderRouting
      ? { ...zone, spiral, spiralLengthMm, areaMm2 }
      : {
          ...zone,
          spiral,
          spiralLengthMm,
          areaMm2,
          leaderWaypoints: null,
          manifoldPortOffsetMm: null,
          leaderLengthMm: 0,
        };
  }

  // Spacing and padding are authored in mm and the drawing is in mm, so they go straight
  // in — no conversion, which is the point of keeping one unit throughout.
  const { hint, mirror } = getZoneConnection(zone, manifold);
  const spiral = generateSerpentine(zone.polygon, zone.spacingMm, hint, zone.paddingMm, mirror);
  const spiralLengthMm = pathLengthMm(spiral);

  if (options.preserveLeaderRouting) {
    return { ...zone, spiral, spiralLengthMm, areaMm2, spiralOverride: null };
  }

  return {
    ...zone,
    spiral,
    spiralLengthMm,
    areaMm2,
    spiralOverride: null,
    leaderWaypoints: null,
    manifoldPortOffsetMm: null,
    leaderLengthMm: 0,
  };
}

/**
 * Apply an edited polygon (a vertex moved, or a new one inserted) to a zone: regenerate
 * the spiral fill, then decide whether the existing leader routing still makes sense —
 * kept and repaired if the spiral's connection stubs barely moved, dropped otherwise.
 * Shared by `updateZoneVertex` and `insertZoneVertex`, which differ only in how they
 * compute the new `points` array.
 */
function applyZonePolygonPoints(zone: Zone, manifold: Manifold | null, points: Point[]): Zone {
  const previousStubs = zone.spiral ? getSpiralStubs(zone.spiral) : null;
  const recomputed = recomputeSpiral({ ...zone, polygon: { points } }, manifold, {
    preserveLeaderRouting: true,
  });

  if (!zone.leaderWaypoints || !previousStubs || !recomputed.spiral) {
    // Nothing routed yet, or no spiral to compare against — nothing to preserve.
    return {
      ...recomputed,
      leaderWaypoints: null,
      manifoldPortOffsetMm: null,
      manifoldId: null,
      leaderLengthMm: 0,
    };
  }

  const newStubs = getSpiralStubs(recomputed.spiral);
  const anchorShiftMm = newStubs
    ? distanceMm(midpoint(previousStubs.start, previousStubs.end), midpoint(newStubs.start, newStubs.end))
    : Infinity;

  if (anchorShiftMm > ZONE_RESIZE_ROUTING_TOLERANCE_MM) {
    // The connection point moved enough that the old routing no longer makes sense.
    return {
      ...recomputed,
      leaderWaypoints: null,
      manifoldPortOffsetMm: null,
      manifoldId: null,
      leaderLengthMm: 0,
    };
  }

  // Barely moved — keep the routing, just repair the first segment against the new anchor.
  // A leader finished without a manifold (see `finishRoutingAtPoint`) has no target to
  // repair against, so it's reflowed against its own anchor instead.
  return manifold
    ? withLeaderWaypoints(recomputed, manifold, zone.leaderWaypoints, true) ?? recomputed
    : withOpenLeaderWaypoints(recomputed, zone.leaderWaypoints, true) ?? recomputed;
}

/** Build a rectangular polygon from two opposite corners */
function rectPolygon(a: Point, b: Point) {
  return {
    points: [
      { x: a.x, y: a.y },
      { x: b.x, y: a.y },
      { x: b.x, y: b.y },
      { x: a.x, y: b.y },
    ],
  };
}


/**
 * Version 1 stored every coordinate in screen pixels, with a `pixelsPerMeter` factor
 * recording what those pixels meant. Version 2 moved to millimetres outright. Version 3
 * replaced the single `manifold` field with a `manifolds` array. Version 4 added the
 * ventilation system (`distributionBoxes`, `deflectors`, `totalVentAirflowM3h`). Version 5
 * added `ventZones`. Version 6 added the plumbing system (`waterSources`,
 * `sewerConnections`, `fixtures`, and the four default-diameter settings). Version 7
 * replaced each fixture line's `...WaterSourceId`/`drainSewerConnectionId` with a single
 * `...Target` (so a line can connect to another fixture, not only to hardware) — a file
 * that predates it simply loses those specific connections on load (the drawn waypoints
 * survive; the line just opens up, the same as if its old target had been deleted).
 */
export const CURRENT_SCHEMA_VERSION = 8;

/** Fields present only in files saved before the current schema. */
interface LegacyPixelState {
  pixelsPerMeter?: number;
  zones?: Array<Record<string, unknown>>;
  background?: Record<string, unknown> | null;
  /** Pre-v3 single-manifold field, folded into `manifolds` by `migrateToMultiManifold`. */
  manifold?: { position: Point; rotationDeg?: number } | null;
  /** Pre-per-zone-flow-rate global field, folded onto each zone by `hydrateZone`. */
  flowLpmPer100m?: number;
}

function scalePoint(point: Point, factor: number): Point {
  return { x: point.x * factor, y: point.y * factor };
}

/**
 * Bring a pre-millimetre project forward. Everything positional was in pixels, so one
 * factor — millimetres per pixel, read off the file's own calibration — converts the lot.
 * A project already in millimetres (any schema version — the only real discriminator is
 * whether it carries a pixel calibration at all) passes through untouched.
 */
function migrateToMillimetres(
  persisted: Partial<PersistedStoreState> & LegacyPixelState,
): Partial<PersistedStoreState> & LegacyPixelState {
  const { pixelsPerMeter, ...rest } = persisted;

  if (!Number.isFinite(pixelsPerMeter) || !pixelsPerMeter || pixelsPerMeter <= 0) {
    // No calibration to convert with: the coordinates are unrecoverable as real lengths,
    // so keep the design and let the user recalibrate rather than silently mis-scaling it.
    return rest;
  }

  const mmPerPx = 1000 / pixelsPerMeter;
  const legacyZones = Array.isArray(persisted.zones) ? persisted.zones : [];
  const legacyBackground = persisted.background as Record<string, unknown> | null | undefined;

  return {
    ...rest,
    zones: legacyZones.map((zone) => {
      const polygon = zone.polygon as { points?: Point[] } | undefined;
      const waypoints = zone.leaderWaypoints as Point[] | null | undefined;
      const offsetPx = (zone as Record<string, unknown>).manifoldPortOffsetPx as
        | number
        | null
        | undefined;
      return {
        ...zone,
        polygon: { points: (polygon?.points ?? []).map((point) => scalePoint(point, mmPerPx)) },
        leaderWaypoints: Array.isArray(waypoints)
          ? waypoints.map((point) => scalePoint(point, mmPerPx))
          : null,
        manifoldPortOffsetMm: Number.isFinite(offsetPx) ? (offsetPx as number) * mmPerPx : null,
      };
    }) as PersistedStoreState['zones'],
    manifold: persisted.manifold
      ? { ...persisted.manifold, position: scalePoint(persisted.manifold.position, mmPerPx) }
      : (persisted.manifold ?? null),
    background: migrateBackgroundToMillimetres(legacyBackground, mmPerPx),
  };
}

/**
 * Fold a pre-v3 project's single `manifold` into the `manifolds` array, and stamp
 * `manifoldId` onto every zone that was actually routed under the old single-manifold
 * model — exactly the zones that had a non-null `manifoldPortOffsetMm`. A project that
 * already has a `manifolds` array passes through untouched.
 */
function migrateToMultiManifold(
  persisted: Partial<PersistedStoreState> & LegacyPixelState,
): Partial<PersistedStoreState> {
  const { manifold: legacyManifold, ...rest } = persisted;
  if (Array.isArray(rest.manifolds)) return rest as Partial<PersistedStoreState>;

  if (!legacyManifold) {
    return { ...(rest as Partial<PersistedStoreState>), manifolds: [] };
  }

  const manifold: Manifold = {
    id: 'manifold-1',
    name: 'Manifold 1',
    position: legacyManifold.position,
    rotationDeg: legacyManifold.rotationDeg,
  };
  const legacyZones = Array.isArray(rest.zones) ? (rest.zones as Array<Record<string, unknown>>) : [];

  return {
    ...(rest as Partial<PersistedStoreState>),
    manifolds: [manifold],
    zones: legacyZones.map((zone) => ({
      ...zone,
      manifoldId: zone.manifoldPortOffsetMm != null ? 'manifold-1' : null,
    })) as PersistedStoreState['zones'],
  };
}

function migrateBackgroundToMillimetres(
  background: Record<string, unknown> | null | undefined,
  mmPerPx: number,
): Background | null {
  if (!background) return null;

  if (background.kind === 'image') {
    return {
      kind: 'image',
      src: background.src as string,
      naturalWidth: background.naturalWidth as number,
      naturalHeight: background.naturalHeight as number,
      x: (background.fitX as number) * mmPerPx,
      y: (background.fitY as number) * mmPerPx,
      // Was image-pixels-to-screen-pixels; screen pixels are now millimetres.
      mmPerPixel: (background.fitScale as number) * mmPerPx,
    };
  }

  const transform = background.transform as { offsetX: number; offsetY: number; scale: number };
  return {
    kind: 'dxf',
    entities: background.entities as Background extends { kind: 'dxf'; entities: infer E }
      ? E
      : never,
    transform: {
      offsetX: transform.offsetX * mmPerPx,
      offsetY: transform.offsetY * mmPerPx,
      scale: transform.scale * mmPerPx,
    },
  };
}

export function partializeStoreState(state: StoreState): PersistedStoreState {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    maxCircuitLengthM: state.maxCircuitLengthM,
    defaultSpacingMm: state.defaultSpacingMm,
    supplyTempC: state.supplyTempC,
    returnTempC: state.returnTempC,
    outdoorDesignTempC: state.outdoorDesignTempC,
    houseHeatLossW: state.houseHeatLossW,
    designIndoorTempC: state.designIndoorTempC,
    floorHeatingSharePct: state.floorHeatingSharePct,
    defaultFlowLpmPer100m: state.defaultFlowLpmPer100m,
    pipeOuterDiameterMm: state.pipeOuterDiameterMm,
    background: state.background,
    zones: state.zones.map(toPersistedZone),
    manifolds: state.manifolds,
    totalVentAirflowM3h: state.totalVentAirflowM3h,
    ductDiameterMm: state.ductDiameterMm,
    distributionBoxes: state.distributionBoxes,
    deflectors: state.deflectors.map(toPersistedDeflector),
    ventZones: state.ventZones,
    waterSources: state.waterSources,
    sewerConnections: state.sewerConnections,
    fixtures: state.fixtures.map(toPersistedFixture),
    defaultColdDiameterMm: state.defaultColdDiameterMm,
    defaultHotDiameterMm: state.defaultHotDiameterMm,
    defaultHotReturnDiameterMm: state.defaultHotReturnDiameterMm,
    defaultDrainDiameterMm: state.defaultDrainDiameterMm,
    electricalDevices: state.electricalDevices,
    electricalCircuits: state.electricalCircuits,
    defaultDeviceHeightMm: state.defaultDeviceHeightMm,
    tileZones: state.tileZones,
    ceilingZones: state.ceilingZones,
    profileStock: state.profileStock,
    walls: state.walls,
    openings: state.openings,
    drawingSheet: state.drawingSheet,
    construction: state.construction,
    skylights: state.skylights,
    roomDefinitions: state.roomDefinitions,
    wallOrthoSnap: state.wallOrthoSnap,
    furniture: state.furniture,
    showFurniture: state.showFurniture,
    showGrid: state.showGrid,
    showRoomOverlay: state.showRoomOverlay,
    floors: state.floors,
    activeFloorId: state.activeFloorId,
    otherFloorData: state.otherFloorData,
  };
}

function hydrateFloorState(persisted: Partial<PersistedStoreState>): Pick<StoreState, 'floors' | 'activeFloorId' | 'otherFloorData'> {
  const floors = hydrateFloors(persisted.floors);
  const activeFloorId = floors.some((floor) => floor.id === persisted.activeFloorId)
    ? (persisted.activeFloorId as string)
    : (floors.find((floor) => floor.level === 0) ?? floors[0]).id;
  return { floors, activeFloorId, otherFloorData: hydrateOtherFloorData(persisted.otherFloorData, floors, activeFloorId) };
}

export function mergePersistedStoreState(
  persistedState: unknown,
  currentState: StoreState,
): StoreState {
  const millimetres = migrateToMillimetres(
    persistedState && typeof persistedState === 'object'
      ? (persistedState as Partial<PersistedStoreState> & LegacyPixelState)
      : {},
  );
  const persisted = migrateToMultiManifold(millimetres);
  const legacyFlowLpmPer100m =
    typeof millimetres.flowLpmPer100m === 'number' && millimetres.flowLpmPer100m > 0
      ? millimetres.flowLpmPer100m
      : DEFAULT_ZONE_FLOW_LPM_PER_100M;
  const hydratedZones = Array.isArray(persisted.zones)
    ? persisted.zones.map((zone) =>
        hydrateZone(
          zone as Partial<PersistedZone> & Pick<Zone, 'id' | 'name' | 'color' | 'polygon' | 'spacingMm'>,
          legacyFlowLpmPer100m,
        ),
      )
    : currentState.zones;
  const hydratedManifolds = Array.isArray(persisted.manifolds)
    ? persisted.manifolds.map((manifold, index) => hydrateManifold(manifold, index))
    : currentState.manifolds;
  const hydratedDistributionBoxes = Array.isArray(persisted.distributionBoxes)
    ? persisted.distributionBoxes.map((box, index) => hydrateDistributionBox(box, index))
    : currentState.distributionBoxes;
  const hydratedDeflectors = Array.isArray(persisted.deflectors)
    ? persisted.deflectors.map((deflector) => hydrateDeflector(deflector))
    : currentState.deflectors;
  const hydratedVentZones = Array.isArray(persisted.ventZones)
    ? persisted.ventZones.map((zone, index) => hydrateVentZone(zone, index))
    : currentState.ventZones;
  const hydratedWaterSources = Array.isArray(persisted.waterSources)
    ? persisted.waterSources.map((source, index) => hydrateWaterSource(source, index))
    : currentState.waterSources;
  const hydratedSewerConnections = Array.isArray(persisted.sewerConnections)
    ? persisted.sewerConnections.map((connection, index) => hydrateSewerConnection(connection, index))
    : currentState.sewerConnections;
  const hydratedFixtures = Array.isArray(persisted.fixtures)
    ? persisted.fixtures.map((fixture) => hydrateFixture(fixture))
    : currentState.fixtures;
  const hydratedElectricalDevices = Array.isArray(persisted.electricalDevices)
    ? persisted.electricalDevices.map((device, index) => hydrateElectricalDevice(device, index))
    : currentState.electricalDevices;
  const hydratedElectricalCircuits = Array.isArray(persisted.electricalCircuits)
    ? persisted.electricalCircuits.map((circuit, index) => hydrateElectricalCircuit(circuit, index))
    : currentState.electricalCircuits;
  const hydratedTileZones = Array.isArray(persisted.tileZones)
    ? persisted.tileZones.map((zone, index) => hydrateTileZone(zone, index))
    : currentState.tileZones;
  const hydratedCeilingZones = Array.isArray(persisted.ceilingZones)
    ? persisted.ceilingZones
        .filter((zone) => zone && Array.isArray(zone.polygon?.points))
        .map((zone, index) => hydrateCeilingZone(zone, index))
    : currentState.ceilingZones;
  const hydratedWalls = Array.isArray(persisted.walls) ? persisted.walls : currentState.walls;
  const hydratedOpenings = Array.isArray(persisted.openings) ? persisted.openings : currentState.openings;
  const merged = {
    ...currentState,
    ...persisted,
    // Drawings saved before pipe size was a setting predate 18x2 tube, so they get 16x2.
    pipeOuterDiameterMm:
      typeof persisted.pipeOuterDiameterMm === 'number' && persisted.pipeOuterDiameterMm > 0
        ? persisted.pipeOuterDiameterMm
        : DEFAULT_PIPE_OUTER_DIAMETER_MM,
    // Drawings saved before ventilation existed predate this setting entirely.
    totalVentAirflowM3h:
      typeof persisted.totalVentAirflowM3h === 'number' && persisted.totalVentAirflowM3h >= 0
        ? persisted.totalVentAirflowM3h
        : DEFAULT_TOTAL_VENT_AIRFLOW_M3H,
    // Drawings saved before duct diameter was a setting predate DN90, so they get DN90.
    ductDiameterMm:
      typeof persisted.ductDiameterMm === 'number' && persisted.ductDiameterMm > 0
        ? persisted.ductDiameterMm
        : DEFAULT_DUCT_DIAMETER_MM,
    // Drawings saved before plumbing existed predate these settings entirely.
    defaultColdDiameterMm:
      typeof persisted.defaultColdDiameterMm === 'number' && persisted.defaultColdDiameterMm > 0
        ? persisted.defaultColdDiameterMm
        : DEFAULT_SUPPLY_DIAMETER_MM,
    defaultHotDiameterMm:
      typeof persisted.defaultHotDiameterMm === 'number' && persisted.defaultHotDiameterMm > 0
        ? persisted.defaultHotDiameterMm
        : DEFAULT_SUPPLY_DIAMETER_MM,
    defaultHotReturnDiameterMm:
      typeof persisted.defaultHotReturnDiameterMm === 'number' && persisted.defaultHotReturnDiameterMm > 0
        ? persisted.defaultHotReturnDiameterMm
        : DEFAULT_HOT_RETURN_DIAMETER_MM,
    defaultDrainDiameterMm:
      typeof persisted.defaultDrainDiameterMm === 'number' && persisted.defaultDrainDiameterMm > 0
        ? persisted.defaultDrainDiameterMm
        : DEFAULT_DRAIN_DIAMETER_MM,
    manifolds: hydratedManifolds,
    zones: hydratedZones,
    distributionBoxes: hydratedDistributionBoxes,
    deflectors: hydratedDeflectors,
    ventZones: hydratedVentZones,
    waterSources: hydratedWaterSources,
    sewerConnections: hydratedSewerConnections,
    fixtures: hydratedFixtures,
    electricalDevices: hydratedElectricalDevices,
    electricalCircuits: hydratedElectricalCircuits,
    defaultDeviceHeightMm: getDefaultDeviceHeightMm(persisted.defaultDeviceHeightMm),
    tileZones: hydratedTileZones,
    ceilingZones: hydratedCeilingZones,
    profileStock: hydrateProfileStock(persisted.profileStock),
    walls: hydratedWalls,
    openings: hydratedOpenings,
    drawingSheet: hydrateDrawingSheet(persisted.drawingSheet),
    construction: hydrateConstruction(persisted.construction),
    skylights: hydrateSkylights(persisted.skylights),
    roomDefinitions: hydrateRoomDefinitions(persisted.roomDefinitions),
    wallOrthoSnap: typeof persisted.wallOrthoSnap === 'boolean' ? persisted.wallOrthoSnap : true,
    furniture: hydrateFurniture(persisted.furniture),
    showFurniture: typeof persisted.showFurniture === 'boolean' ? persisted.showFurniture : true,
    showGrid: typeof persisted.showGrid === 'boolean' ? persisted.showGrid : false,
    showRoomOverlay: typeof persisted.showRoomOverlay === 'boolean' ? persisted.showRoomOverlay : true,
    ...hydrateFloorState(persisted),
  };
  const zones = recomputeZones(merged.zones, merged.manifolds);
  const deflectors = recomputeDeflectors(merged.deflectors, merged.distributionBoxes);
  const fixtures = recomputeFixtures(merged.fixtures, merged.waterSources, merged.sewerConnections);

  zoneCounter = getNextZoneCounter(zones);
  manifoldCounter = getNextManifoldCounter(hydratedManifolds);
  distributionBoxCounter = getNextDistributionBoxCounter(hydratedDistributionBoxes);
  deflectorCounter = getNextDeflectorCounter(deflectors);
  ventZoneCounter = getNextVentZoneCounter(hydratedVentZones);
  waterSourceCounter = getNextWaterSourceCounter(hydratedWaterSources);
  sewerConnectionCounter = getNextSewerConnectionCounter(hydratedSewerConnections);
  fixtureCounter = getNextFixtureCounter(fixtures);
  electricalDeviceCounter = getNextElectricalDeviceCounter(hydratedElectricalDevices);
  electricalCircuitCounter = getNextElectricalCircuitCounter(hydratedElectricalCircuits);
  tileZoneCounter = getNextTileZoneCounter(hydratedTileZones);
  ceilingZoneCounter = getNextCeilingZoneCounter(hydratedCeilingZones);

  return {
    ...merged,
    zones,
    deflectors,
    fixtures,
    electricalDevices: hydratedElectricalDevices,
    electricalCircuits: hydratedElectricalCircuits,
    ...createTransientState(),
  };
}

const createStoreState: StateCreator<StoreState, [], []> = (rawSet, get) => {
  /**
   * Every update goes through here so merged zones' taps stay glued to the leader they
   * join — whatever moved it (a dragged waypoint, a slid manifold port, an edited room,
   * a deleted zone). Running it once here beats threading it through every action.
   */
  const set: typeof rawSet = (...args: Parameters<typeof rawSet>) => {
    (rawSet as (...a: Parameters<typeof rawSet>) => void)(...args);
    const { zones, manifolds } = get();
    const reattached = reattachMergedLeaders(zones, manifolds);
    if (reattached !== zones) rawSet({ zones: reattached });
  };

  /**
   * Commit the in-progress route against whichever manifold the user clicked — resolved by
   * `addRoutePoint` before calling this, since it's the one place that knows which manifold
   * (of possibly several) the click landed on. Not part of the public store API: nothing
   * outside `addRoutePoint` needs to finish a route against an arbitrary manifold directly.
   */
  const finishRoutingOnManifold = (manifold: Manifold, clickPos: Point) => {
    const { routing, zones } = get();
    if (!routing) return;
    const zone = zones.find((candidate) => candidate.id === routing.zoneId);
    if (!zone || !zone.spiral) return;

    // The user picks the outlet by clicking it directly; it can be slid afterward.
    const manifoldZones = zones.filter((candidate) => candidate.manifoldId === manifold.id);
    const rawOffsetMm = projectPointOntoManifold(manifold, clickPos);
    const manifoldPortOffsetMm = clampManifoldOffset(manifold, manifoldZones, rawOffsetMm);

    // Only the drawn elbows are stored — the run from the last elbow into the manifold is
    // derived, so it can cut diagonally or grow a bend as the geometry changes.
    const connected = { ...zone, manifoldPortOffsetMm, manifoldId: manifold.id };
    const updatedZone = withLeaderWaypoints(
      connected,
      manifold,
      leaderPointsAvoidingObstacles(connected, manifold, routing.points, get().walls, get().openings, zones, get().manifolds),
      false,
    );
    if (!updatedZone) return;
    const updatedZones = zones.map((candidate) => (candidate.id === zone.id ? updatedZone : candidate));

    set({ zones: updatedZones, routing: null });
  };

  /**
   * Find another zone's leader under a routing click — the zone being routed can merge into
   * it. Zones already downstream of the one being routed are skipped, since joining them
   * would close a loop.
   */
  const findMergeTarget = (zoneId: string, clickPos: Point): { target: Zone; junction: Point } | null => {
    const { zones, manifolds } = get();
    let best: { target: Zone; junction: Point; distanceMm: number } | null = null;
    for (const candidate of zones) {
      if (candidate.id === zoneId || wouldCreateMergeCycle(zoneId, candidate.id, zones)) continue;
      const centerline = getLeaderCenterline(candidate, manifolds);
      const hit = centerline ? closestPointOnPath(clickPos, centerline) : null;
      if (!hit) continue;
      const reachMm = candidate.spacingMm / 2 + LEADER_MERGE_CLICK_MARGIN_MM;
      if (hit.distanceMm <= reachMm && (!best || hit.distanceMm < best.distanceMm)) {
        best = { target: candidate, junction: hit.point, distanceMm: hit.distanceMm };
      }
    }
    return best;
  };

  /**
   * Commit the in-progress route as a tap into `target`'s leader: the drawn elbows, then
   * the same squared-off approach a manifold connection gets, ending on the junction.
   */
  const finishRoutingOnZone = (target: Zone, junction: Point) => {
    const { routing, zones } = get();
    if (!routing) return;
    const zone = zones.find((candidate) => candidate.id === routing.zoneId);
    if (!zone || !zone.spiral) return;
    const stubs = getSpiralStubs(zone.spiral);
    if (!stubs) return;

    const anchor = midpoint(stubs.start, stubs.end);
    const from = routing.points.length > 0 ? routing.points[routing.points.length - 1] : anchor;
    const incoming = getIncomingLegDirection(getStubExitDirection(zone.spiral, 'start'), routing.points);
    const waypoints = [
      ...routing.points,
      ...manifoldApproachPoints(incoming, from, junction, MAX_DIAGONAL_APPROACH_MM),
    ];

    const updatedZone: Zone = {
      ...zone,
      leaderWaypoints: waypoints,
      manifoldId: null,
      manifoldPortOffsetMm: null,
      mergedIntoZoneId: target.id,
      leaderLengthMm: openLeaderLengthMm(anchor, waypoints),
    };
    set({
      zones: zones.map((candidate) => (candidate.id === zone.id ? updatedZone : candidate)),
      routing: null,
    });
  };

  return {
  pxPerMm: DEFAULT_PX_PER_MM,
  maxCircuitLengthM: 100,
  defaultSpacingMm: 150,
  supplyTempC: 40,
  returnTempC: 35,
  outdoorDesignTempC: DEFAULT_OUTDOOR_DESIGN_TEMP_C,
  houseHeatLossW: 0,
  designIndoorTempC: DEFAULT_DESIGN_INDOOR_TEMP_C,
  floorHeatingSharePct: DEFAULT_FLOOR_HEATING_SHARE_PCT,
  defaultFlowLpmPer100m: DEFAULT_ZONE_FLOW_LPM_PER_100M,
  pipeOuterDiameterMm: DEFAULT_PIPE_OUTER_DIAMETER_MM,
  background: null,
  zones: [],
  manifolds: [],
  totalVentAirflowM3h: DEFAULT_TOTAL_VENT_AIRFLOW_M3H,
  ductDiameterMm: DEFAULT_DUCT_DIAMETER_MM,
  distributionBoxes: [],
  deflectors: [],
  ventZones: [],
  waterSources: [],
  sewerConnections: [],
  fixtures: [],
  electricalDevices: [],
  electricalCircuits: [],
  showElectricalWires: true,
  defaultDeviceHeightMm: { ...FACTORY_DEFAULT_DEVICE_HEIGHT_MM },
  tileZones: [],
  ceilingZones: [],
  profileStock: {},
  showCeilingBoards: true,
  showCeilingGrid: true,
  toggleCeilingBoards: () => set((state) => ({ showCeilingBoards: !state.showCeilingBoards })),
  toggleCeilingGrid: () => set((state) => ({ showCeilingGrid: !state.showCeilingGrid })),
  walls: [],
  openings: [],
  drawingSheet: DEFAULT_DRAWING_SHEET,
  construction: DEFAULT_CONSTRUCTION,
  skylights: [],
  roomDefinitions: [],
  wallOrthoSnap: true,
  furniture: [],
  showFurniture: true,
  showGrid: false,
  showRoomOverlay: true,
  floors: DEFAULT_FLOORS,
  activeFloorId: GROUND_FLOOR_ID,
  otherFloorData: {},
  defaultColdDiameterMm: DEFAULT_SUPPLY_DIAMETER_MM,
  defaultHotDiameterMm: DEFAULT_SUPPLY_DIAMETER_MM,
  defaultHotReturnDiameterMm: DEFAULT_HOT_RETURN_DIAMETER_MM,
  defaultDrainDiameterMm: DEFAULT_DRAIN_DIAMETER_MM,
  stageX: 0,
  stageY: 0,
  ...createTransientState(),

  setBackground: (bg) => set({ background: bg }),

  moveBackground: (deltaX, deltaY) => {
    const { background } = get();
    if (!background) return;
    if (!Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return;

    set({
      background:
        background.kind === 'image'
          ? { ...background, x: background.x + deltaX, y: background.y + deltaY }
          : {
              ...background,
              transform: {
                ...background.transform,
                offsetX: background.transform.offsetX + deltaX,
                offsetY: background.transform.offsetY + deltaY,
              },
            },
    });
  },

  setToolMode: (mode) =>
    set({
      toolMode: mode,
      drawingPoints: [],
      drawRectStart: null,
      drawWallStart: null,
      routing: null,
      ductRouting: null,
      plumbingRouting: null,
    }),

  setDesignMode: (mode) =>
    set({
      designMode: mode,
      toolMode: 'select',
      drawingPoints: [],
      drawRectStart: null,
      drawWallStart: null,
      routing: null,
      ductRouting: null,
      plumbingRouting: null,
      selectedZoneId: null,
      highlightedRoomId: null,
      selectedManifoldId: null,
      selectedDistributionBoxId: null,
      selectedDeflectorId: null,
      selectedVentZoneId: null,
      selectedWaterSourceId: null,
      selectedSewerConnectionId: null,
      selectedFixtureId: null,
      selectedElectricalDeviceId: null,
      selectedElectricalCircuitId: null,
      selectedTileZoneId: null,
      selectedCeilingZoneId: null,
      selectedFurnitureId: null,
    }),

  placeManifoldAt: (pt) => {
    const { manifolds } = get();
    // A counter as well as the time: two manifolds placed in the same millisecond would otherwise share an id.
    const id = `manifold-${Date.now()}-${manifoldCounter}`;
    const manifold: Manifold = { id, name: `Manifold ${manifoldCounter++}`, position: pt, rotationDeg: 0 };
    set({
      manifolds: [...manifolds, manifold],
      selectedManifoldId: id,
      selectedZoneId: null,
      toolMode: 'select',
    });
  },

  deleteManifold: (id) => {
    const { manifolds, zones, selectedManifoldId } = get();
    const nextZones = zones.map((zone) => (zone.manifoldId === id ? clearZoneLeaderRouting(zone) : zone));
    set({
      manifolds: manifolds.filter((manifold) => manifold.id !== id),
      zones: nextZones,
      selectedManifoldId: selectedManifoldId === id ? null : selectedManifoldId,
    });
  },

  selectManifold: (id) => set({ selectedManifoldId: id, ...(id ? { selectedZoneId: null } : {}) }),

  updateManifoldName: (id, name) =>
    set((state) => ({
      manifolds: state.manifolds.map((manifold) => (manifold.id === id ? { ...manifold, name } : manifold)),
    })),

  updateManifoldPosition: (id, pos) => {
    const { manifolds, zones } = get();
    /*
     * Moving a manifold keeps every routed leader. A zone's connection is stored as an
     * offset along the manifold's own length, and the spiral's shape depends on the zone's
     * connection corner rather than on where the manifold sits — so the ports travel with
     * the manifold, the drawn waypoints stay where they were put, and the run between them
     * re-aims itself. Only the recorded lengths need redoing.
     */
    const nextManifolds = manifolds.map((manifold) => (manifold.id === id ? { ...manifold, position: pos } : manifold));
    set({ manifolds: nextManifolds, routing: null, zones: recomputeZones(zones, nextManifolds) });
  },

  setManifoldRotation: (id, rotationDeg) => {
    const { manifolds, zones } = get();
    // Rotating swings the ports around the manifold's centre; as with moving it, the
    // leaders follow rather than being thrown away.
    const nextManifolds = manifolds.map((manifold) =>
      manifold.id === id ? { ...manifold, rotationDeg: normalizeRotation(rotationDeg) } : manifold,
    );
    set({ manifolds: nextManifolds, routing: null, zones: recomputeZones(zones, nextManifolds) });
  },

  setTotalVentAirflowM3h: (m3h) => set({ totalVentAirflowM3h: Math.max(0, m3h) }),

  setDuctDiameterMm: (mm) => set({ ductDiameterMm: mm }),

  setDefaultColdDiameterMm: (mm) => set({ defaultColdDiameterMm: mm }),

  setDefaultHotDiameterMm: (mm) => set({ defaultHotDiameterMm: mm }),

  setDefaultHotReturnDiameterMm: (mm) => set({ defaultHotReturnDiameterMm: mm }),

  setDefaultDrainDiameterMm: (mm) => set({ defaultDrainDiameterMm: mm }),

  placeDistributionBoxAt: (pt) => {
    const { distributionBoxes } = get();
    // The counter (also used for the display name) guarantees a unique id even when two
    // boxes are added within the same millisecond, which a bare `Date.now()` can't.
    const id = `distribution-box-${Date.now()}-${distributionBoxCounter}`;
    const box: VentDistributionBox = {
      id,
      name: `Distribution Box ${distributionBoxCounter++}`,
      position: pt,
      rotationDeg: 0,
    };
    set({
      distributionBoxes: [...distributionBoxes, box],
      selectedDistributionBoxId: id,
      selectedDeflectorId: null,
      toolMode: 'select',
    });
  },

  deleteDistributionBox: (id) => {
    const { distributionBoxes, deflectors, selectedDistributionBoxId } = get();
    const nextDeflectors = deflectors.map((deflector) =>
      deflector.distributionBoxId === id ? clearDeflectorDuctRouting(deflector) : deflector,
    );
    set({
      distributionBoxes: distributionBoxes.filter((box) => box.id !== id),
      deflectors: nextDeflectors,
      selectedDistributionBoxId: selectedDistributionBoxId === id ? null : selectedDistributionBoxId,
    });
  },

  selectDistributionBox: (id) =>
    set({
      selectedDistributionBoxId: id,
      ...(id ? { selectedDeflectorId: null, selectedVentZoneId: null } : {}),
    }),

  updateDistributionBoxName: (id, name) =>
    set((state) => ({
      distributionBoxes: state.distributionBoxes.map((box) => (box.id === id ? { ...box, name } : box)),
    })),

  updateDistributionBoxPosition: (id, pos) => {
    const { distributionBoxes, deflectors } = get();
    // Ducts follow the box the same way leaders follow a moved manifold: the attach
    // point is derived from the box's current position, so only the lengths need redoing.
    const nextBoxes = distributionBoxes.map((box) => (box.id === id ? { ...box, position: pos } : box));
    set({ distributionBoxes: nextBoxes, ductRouting: null, deflectors: recomputeDeflectors(deflectors, nextBoxes) });
  },

  setDistributionBoxRotation: (id, rotationDeg) => {
    const { distributionBoxes, deflectors } = get();
    const nextBoxes = distributionBoxes.map((box) =>
      box.id === id ? { ...box, rotationDeg: normalizeRotation(rotationDeg) } : box,
    );
    set({ distributionBoxes: nextBoxes, ductRouting: null, deflectors: recomputeDeflectors(deflectors, nextBoxes) });
  },

  placeDeflectorAt: (pt, ductType) => {
    const { deflectors } = get();
    // Placing several deflectors in a row (the whole point of staying in the tool) can
    // land two clicks in the same millisecond, so the counter carries the uniqueness.
    const id = `deflector-${Date.now()}-${deflectorCounter}`;
    const deflector: VentDeflector = {
      id,
      name: `Deflector ${deflectorCounter++}`,
      position: pt,
      ductType,
      airflowM3h: DEFAULT_DEFLECTOR_AIRFLOW_M3H,
      airflowLabelPosition: DEFAULT_AIRFLOW_LABEL_POSITION,
      distributionBoxId: null,
      ductWaypoints: null,
      ductLengthMm: 0,
    };
    // Stays in the placing tool (unlike closing a zone or finishing a rect) — a real
    // floor plan usually needs several deflectors placed one after another.
    set({ deflectors: [...deflectors, deflector], selectedDeflectorId: id, selectedDistributionBoxId: null });
  },

  deleteDeflector: (id) =>
    set((state) => ({
      deflectors: state.deflectors.filter((deflector) => deflector.id !== id),
      selectedDeflectorId: state.selectedDeflectorId === id ? null : state.selectedDeflectorId,
    })),

  selectDeflector: (id) =>
    set((state) => ({
      selectedDeflectorId: id,
      // Bumped even when `id` repeats the current selection, so the panel still scrolls
      // to it if the user switched tabs away and clicked it again.
      deflectorFocusNonce: id ? state.deflectorFocusNonce + 1 : state.deflectorFocusNonce,
      ...(id ? { selectedDistributionBoxId: null, selectedVentZoneId: null } : {}),
    })),

  updateDeflectorName: (id, name) =>
    set((state) => ({
      deflectors: state.deflectors.map((deflector) => (deflector.id === id ? { ...deflector, name } : deflector)),
    })),

  updateDeflectorAirflowM3h: (id, m3h) => {
    const normalizedM3h = Math.max(0, m3h);
    set((state) => ({
      deflectors: state.deflectors.map((deflector) =>
        deflector.id === id ? { ...deflector, airflowM3h: normalizedM3h } : deflector,
      ),
    }));
  },

  updateDeflectorDuctType: (id, ductType) =>
    set((state) => ({
      deflectors: state.deflectors.map((deflector) => (deflector.id === id ? { ...deflector, ductType } : deflector)),
    })),

  updateDeflectorAirflowLabelPosition: (id, position) =>
    set((state) => ({
      deflectors: state.deflectors.map((deflector) =>
        deflector.id === id ? { ...deflector, airflowLabelPosition: position } : deflector,
      ),
    })),

  updateDeflectorPosition: (id, pt) => {
    const { deflectors, distributionBoxes } = get();
    const updated = deflectors.map((deflector) => (deflector.id === id ? { ...deflector, position: pt } : deflector));
    set({ deflectors: recomputeDeflectors(updated, distributionBoxes) });
  },

  startRouteDuct: (deflectorId) => {
    const deflector = get().deflectors.find((candidate) => candidate.id === deflectorId);
    if (!deflector) return;

    const deflectors = get().deflectors.map((candidate) =>
      candidate.id === deflectorId ? clearDeflectorDuctRouting(candidate) : candidate,
    );
    set((state) => ({
      deflectors,
      ductRouting: { deflectorId, points: [] },
      selectedDeflectorId: deflectorId,
      deflectorFocusNonce: state.deflectorFocusNonce + 1,
    }));
  },

  addDuctRoutePoint: (rawPt) => {
    const { ductRouting, deflectors, distributionBoxes } = get();
    if (!ductRouting) return;
    const deflector = deflectors.find((candidate) => candidate.id === ductRouting.deflectorId);
    if (!deflector) return;

    const hitBox = distributionBoxes.find((box) =>
      isPointOnDistributionBox(rawPt, box, DISTRIBUTION_BOX_CLICK_MARGIN_MM),
    );
    if (hitBox) {
      const updatedDeflector: VentDeflector = {
        ...deflector,
        distributionBoxId: hitBox.id,
        ductWaypoints: ductRouting.points,
      };
      set({
        deflectors: deflectors.map((candidate) =>
          candidate.id === deflector.id
            ? { ...updatedDeflector, ductLengthMm: computeDuctLengthMm(updatedDeflector, distributionBoxes) }
            : candidate,
        ),
        ductRouting: null,
      });
      return;
    }

    const anchor = deflector.position;
    const points = ductRouting.points;
    const snapped =
      points.length === 0
        ? snapFirstDuctPoint(anchor, rawPt, MIN_DUCT_SEGMENT_MM)
        : snapElbowPoint(points[points.length - 1], rawPt, getDuctIncomingDirection(anchor, points), MIN_DUCT_SEGMENT_MM);

    set({ ductRouting: { ...ductRouting, points: [...points, snapped] } });
  },

  finishDuctRoutingAtPoint: () => {
    const { ductRouting, deflectors } = get();
    if (!ductRouting || ductRouting.points.length === 0) return;
    const deflector = deflectors.find((candidate) => candidate.id === ductRouting.deflectorId);
    if (!deflector) return;

    const updatedDeflector: VentDeflector = {
      ...deflector,
      distributionBoxId: null,
      ductWaypoints: ductRouting.points,
      ductLengthMm: pathLengthMm([deflector.position, ...ductRouting.points]),
    };
    set({
      deflectors: deflectors.map((candidate) => (candidate.id === deflector.id ? updatedDeflector : candidate)),
      ductRouting: null,
    });
  },

  cancelDuctRouting: () => set({ ductRouting: null }),

  updateDuctWaypoint: (deflectorId, waypointIndex, pt, reflow) => {
    const { deflectors, distributionBoxes } = get();
    const deflector = deflectors.find((candidate) => candidate.id === deflectorId);
    if (!deflector || !deflector.ductWaypoints) return;

    const updatedWaypoints = deflector.ductWaypoints.map((point, i) => (i === waypointIndex ? pt : point));
    // Same drag-move-vs-drag-end split as the leader's equivalent: only restructure the
    // array (insert/drop bend points) on drag-end, so the dragged handle's index stays
    // valid for the rest of the gesture.
    const repaired = reflow ? reflowLeaderWaypoints(deflector.position, updatedWaypoints) : updatedWaypoints;
    const updatedDeflector = { ...deflector, ductWaypoints: repaired };
    set({
      deflectors: deflectors.map((candidate) =>
        candidate.id === deflectorId
          ? { ...updatedDeflector, ductLengthMm: computeDuctLengthMm(updatedDeflector, distributionBoxes) }
          : candidate,
      ),
    });
  },

  updateDuctSegment: (deflectorId, waypointIndexA, waypointIndexB, axis, value, reflow) => {
    const { deflectors, distributionBoxes } = get();
    const deflector = deflectors.find((candidate) => candidate.id === deflectorId);
    if (!deflector || !deflector.ductWaypoints) return;

    const updatedWaypoints = deflector.ductWaypoints.map((point, i) => {
      if (i !== waypointIndexA && i !== waypointIndexB) return point;
      return axis === 'x' ? { x: value, y: point.y } : { x: point.x, y: value };
    });
    const repaired = reflow ? reflowLeaderWaypoints(deflector.position, updatedWaypoints) : updatedWaypoints;
    const updatedDeflector = { ...deflector, ductWaypoints: repaired };
    set({
      deflectors: deflectors.map((candidate) =>
        candidate.id === deflectorId
          ? { ...updatedDeflector, ductLengthMm: computeDuctLengthMm(updatedDeflector, distributionBoxes) }
          : candidate,
      ),
    });
  },

  addDrawingPoint: (pt) => set((state) => ({ drawingPoints: [...state.drawingPoints, pt] })),

  closeZone: () => {
    const { drawingPoints, zones, defaultSpacingMm, defaultFlowLpmPer100m } = get();
    if (drawingPoints.length < 3) {
      set({ drawingPoints: [] });
      return;
    }

    const colorIdx = zones.length % ZONE_COLORS.length;
    // A counter as well as the time: zones made in the same millisecond (as a generated project's are) would otherwise share an id.
    const id = `zone-${Date.now()}-${zoneCounter}`;
    const newZone: Zone = {
      id,
      name: `Zone ${zoneCounter++}`,
      color: ZONE_COLORS[colorIdx],
      polygon: { points: drawingPoints },
      floorElevationMm: DEFAULT_FLOOR_ELEVATION_MM,
      ceilingHeightMm: DEFAULT_CEILING_HEIGHT_MM,
      spacingMm: defaultSpacingMm,
      paddingMm: NEW_ZONE_PADDING_MM,
      flowLpmPer100m: defaultFlowLpmPer100m,
      targetRoomTempC: DEFAULT_TARGET_ROOM_TEMP_C,
      heatLossWeight: DEFAULT_HEAT_LOSS_WEIGHT,
      connectionCorner: DEFAULT_ZONE_CONNECTION_CORNER,
      startDirection: DEFAULT_ZONE_START_DIRECTION,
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

    const computed = recomputeSpiral(newZone, null);
    set({
      zones: [...zones, computed],
      drawingPoints: [],
      toolMode: 'select',
      selectedZoneId: id,
    });
  },

  cancelDrawing: () => set({ drawingPoints: [], drawWallStart: null, toolMode: 'select' }),

  startDrawRect: (pt) => set({ drawRectStart: pt }),

  finishDrawRect: (pt) => {
    const { drawRectStart, zones, defaultSpacingMm, defaultFlowLpmPer100m } = get();
    if (!drawRectStart) return;

    // Need at least a minimal area (avoid degenerate rects)
    if (Math.abs(pt.x - drawRectStart.x) < 2 || Math.abs(pt.y - drawRectStart.y) < 2) {
      set({ drawRectStart: null, toolMode: 'select' });
      return;
    }

    const colorIdx = zones.length % ZONE_COLORS.length;
    // A counter as well as the time: zones made in the same millisecond (as a generated project's are) would otherwise share an id.
    const id = `zone-${Date.now()}-${zoneCounter}`;
    const newZone: Zone = {
      id,
      name: `Zone ${zoneCounter++}`,
      color: ZONE_COLORS[colorIdx],
      polygon: rectPolygon(drawRectStart, pt),
      floorElevationMm: DEFAULT_FLOOR_ELEVATION_MM,
      ceilingHeightMm: DEFAULT_CEILING_HEIGHT_MM,
      spacingMm: defaultSpacingMm,
      paddingMm: NEW_ZONE_PADDING_MM,
      flowLpmPer100m: defaultFlowLpmPer100m,
      targetRoomTempC: DEFAULT_TARGET_ROOM_TEMP_C,
      heatLossWeight: DEFAULT_HEAT_LOSS_WEIGHT,
      connectionCorner: DEFAULT_ZONE_CONNECTION_CORNER,
      startDirection: DEFAULT_ZONE_START_DIRECTION,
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

    const computed = recomputeSpiral(newZone, null);
    set({
      zones: [...zones, computed],
      drawRectStart: null,
      toolMode: 'select',
      selectedZoneId: id,
    });
  },

  cancelDrawRect: () => set({ drawRectStart: null, toolMode: 'select' }),

  deleteZone: (id) =>
    set((state) => ({
      zones: state.zones.filter((zone) => zone.id !== id),
      selectedZoneId: state.selectedZoneId === id ? null : state.selectedZoneId,
    })),

  setHighlightedRoomId: (id) => set({ highlightedRoomId: id }),

  selectZone: (id) => set({ selectedZoneId: id, ...(id ? { selectedManifoldId: null } : {}) }),

  updateZoneSpacing: (id, spacingMm) => {
    const { zones, manifolds } = get();
    const updated = zones.map((zone) =>
      zone.id === id
        ? recomputeSpiral({ ...zone, spacingMm }, manifolds.find((m) => m.id === zone.manifoldId) ?? null)
        : zone,
    );
    set({ zones: updated });
  },

  updateZonePadding: (id, paddingMm) => {
    const { zones, manifolds } = get();
    const normalizedPaddingMm = Math.max(0, paddingMm);
    const updated = zones.map((zone) =>
      zone.id === id
        ? recomputeSpiral(
            { ...zone, paddingMm: normalizedPaddingMm },
            manifolds.find((m) => m.id === zone.manifoldId) ?? null,
          )
        : zone,
    );
    set({ zones: updated });
  },

  updateZoneFlowLpmPer100m: (id, lpm) => {
    const normalizedLpm = Math.max(0.1, lpm);
    set((state) => ({
      zones: state.zones.map((zone) =>
        zone.id === id ? { ...zone, flowLpmPer100m: normalizedLpm } : zone,
      ),
    }));
  },

  updateZoneHeatDemand: (id, patch) =>
    set((state) => ({
      zones: state.zones.map((zone) =>
        zone.id === id
          ? {
              ...zone,
              ...(patch.targetRoomTempC !== undefined && Number.isFinite(patch.targetRoomTempC)
                ? { targetRoomTempC: patch.targetRoomTempC }
                : {}),
              ...(patch.heatLossWeight !== undefined && Number.isFinite(patch.heatLossWeight)
                ? { heatLossWeight: Math.max(0, patch.heatLossWeight) }
                : {}),
            }
          : zone,
      ),
    })),

  applyRequiredFlow: (ids) =>
    set((state) => {
      // The demand is worked out for *all* zones (from the rooms' heat loss, or the house figure shared out), not just the ones being applied.
      const drawings = floorDrawings(state);
      // The floor can only pass the heat on to a room cooler than the water; the flow is sized for that too.
      const roomTempsC = zoneRoomTempsC(state);
      const temps = { supplyTempC: state.supplyTempC, returnTempC: state.returnTempC };
      const demand = zoneHeatDemand({
        ...state,
        zoneMaxOutputW: state.zones.map((zone, index) => zoneMaxPracticalOutputW(zone, temps, roomTempsC[index])),
        floorContext: floorContextFor(drawings, state.activeFloorId, state.designIndoorTempC),
        otherFloorsZoneWeightM2: otherFloorsZoneWeightM2(state),
      });
      const required = demand.requiredW;
      return {
      zones: state.zones.map((zone, index) => {
        if (ids && !ids.includes(zone.id)) return zone;
        const requiredW = required[index];
        if (requiredW <= 0) return zone;
        const rate = requiredFlowLpmPer100m(
          requiredW,
          (zone.spiralLengthMm + zone.leaderLengthMm) / 1000,
          state.supplyTempC,
          state.returnTempC,
          zoneFloor(zone, roomTempsC[index]),
        );
        // A zone that can't cover its room at any practical flow runs at the highest practical flow: with
        // rooms as the demand worked it out, without them when the floor can't pass on what it's asked.
        const pipeM = (zone.spiralLengthMm + zone.leaderLengthMm) / 1000;
        const limited =
          state.supplyTempC > state.returnTempC &&
          pipeM > 0 &&
          (demand.mode === 'rooms'
            ? demand.limited[index]
            : requiredW >
              floorOutputAtFlowW(zoneFloor(zone, roomTempsC[index]), zoneFlowLpm(pipeM, MAX_PRACTICAL_FLOW_LPM_PER_100M), state.supplyTempC) + 0.5);
        if (limited) return { ...zone, flowLpmPer100m: MAX_PRACTICAL_FLOW_LPM_PER_100M };
        if (rate === null) return zone;
        return { ...zone, flowLpmPer100m: Math.max(0.1, Math.round(rate * 100) / 100) };
      }),
      };
    }),

  updateZoneConnectionCorner: (id, corner) =>
    set((state) => {
      const updated = state.zones.map((zone) => {
        if (zone.id !== id) return zone;
        return recomputeSpiral(
          { ...zone, connectionCorner: corner },
          state.manifolds.find((m) => m.id === zone.manifoldId) ?? null,
        );
      });
      return { zones: updated };
    }),

  updateZoneStartDirection: (id, direction) =>
    set((state) => {
      const updated = state.zones.map((zone) => {
        if (zone.id !== id) return zone;
        return recomputeSpiral(
          { ...zone, startDirection: direction },
          state.manifolds.find((m) => m.id === zone.manifoldId) ?? null,
        );
      });
      return { zones: updated };
    }),

  updateZoneName: (id, name) =>
    set((state) => ({
      zones: state.zones.map((zone) => (zone.id === id ? { ...zone, name } : zone)),
    })),

  updateZoneElevation: (id, elevation) =>
    set((state) => ({
      zones: state.zones.map((zone) => {
        if (zone.id !== id) return zone;
        return {
          ...zone,
          floorElevationMm: elevation.floorElevationMm !== undefined ? elevation.floorElevationMm : zone.floorElevationMm,
          ceilingHeightMm:
            elevation.ceilingHeightMm !== undefined ? Math.max(1, elevation.ceilingHeightMm) : zone.ceilingHeightMm,
        };
      }),
    })),

  updateZoneVertex: (zoneId, vertexIdx, pt) => {
    const { zones, manifolds } = get();
    const updated = zones.map((zone) => {
      if (zone.id !== zoneId) return zone;
      const manifold = manifolds.find((m) => m.id === zone.manifoldId) ?? null;
      const originalPoints = zone.polygon.points;
      const points = isAxisAlignedRect(originalPoints)
        ? resizeRectFromCorner(originalPoints, vertexIdx, pt)
        : originalPoints.map((point, i) => (i === vertexIdx ? pt : point));
      return applyZonePolygonPoints(zone, manifold, points);
    });
    set({ zones: updated });
  },

  insertZoneVertex: (zoneId, afterIndex, pt) => {
    const { zones, manifolds } = get();
    const updated = zones.map((zone) => {
      if (zone.id !== zoneId) return zone;
      const manifold = manifolds.find((m) => m.id === zone.manifoldId) ?? null;
      const points = [...zone.polygon.points];
      points.splice(afterIndex + 1, 0, pt);
      return applyZonePolygonPoints(zone, manifold, points);
    });
    set({ zones: updated });
  },

  startRouteZone: (zoneId) => {
    const zone = get().zones.find((candidate) => candidate.id === zoneId);
    if (!zone || !zone.spiral || zone.spiral.length < 2) return;

    const zones = get().zones.map((candidate) =>
      candidate.id === zoneId ? clearZoneLeaderRouting(candidate) : candidate,
    );
    set({
      zones,
      routing: { zoneId, points: [] },
      selectedZoneId: zoneId,
    });
  },

  addRoutePoint: (rawPt) => {
    const { routing, zones, manifolds } = get();
    if (!routing) return;
    const zone = zones.find((candidate) => candidate.id === routing.zoneId);
    if (!zone || !zone.spiral) return;

    const hitManifold = manifolds.find((manifold) => {
      const manifoldZones = zones.filter((candidate) => candidate.manifoldId === manifold.id);
      const layout = getManifoldLayout(manifold, manifoldZones);
      return isPointOnManifold(rawPt, manifold, layout, MANIFOLD_CLICK_MARGIN_MM);
    });
    if (hitManifold) {
      finishRoutingOnManifold(hitManifold, rawPt);
      return;
    }

    const mergeHit = findMergeTarget(zone.id, rawPt);
    if (mergeHit) {
      finishRoutingOnZone(mergeHit.target, mergeHit.junction);
      return;
    }

    const stubs = getSpiralStubs(zone.spiral);
    if (!stubs) return;

    const anchor = midpoint(stubs.start, stubs.end);
    const exitDir = getStubExitDirection(zone.spiral, 'start');
    const snapped =
      routing.points.length === 0
        ? snapFirstLegPoint(anchor, exitDir, rawPt, MIN_LEADER_SEGMENT_MM)
        : snapElbowPoint(
            routing.points[routing.points.length - 1],
            rawPt,
            getIncomingLegDirection(exitDir, routing.points),
          );

    set({ routing: { ...routing, points: [...routing.points, snapped] } });
  },

  finishRoutingAtPoint: () => {
    const { routing, zones } = get();
    if (!routing || routing.points.length === 0) return;
    const zone = zones.find((candidate) => candidate.id === routing.zoneId);
    if (!zone || !zone.spiral) return;
    const stubs = getSpiralStubs(zone.spiral);
    if (!stubs) return;

    const anchor = midpoint(stubs.start, stubs.end);
    const updatedZone: Zone = {
      ...zone,
      leaderWaypoints: routing.points,
      manifoldId: null,
      manifoldPortOffsetMm: null,
      leaderLengthMm: openLeaderLengthMm(anchor, routing.points),
    };
    set({
      zones: zones.map((candidate) => (candidate.id === zone.id ? updatedZone : candidate)),
      routing: null,
    });
  },

  cancelRouting: () => set({ routing: null }),

  unmergeZone: (zoneId) => {
    const { zones } = get();
    set({
      zones: zones.map((zone) => (zone.id === zoneId && zone.mergedIntoZoneId ? { ...zone, mergedIntoZoneId: null } : zone)),
    });
  },

  updateLeaderWaypoint: (zoneId, waypointIndex, pt, reflow) => {
    const { zones, manifolds } = get();
    const zone = zones.find((candidate) => candidate.id === zoneId);
    if (!zone || !zone.leaderWaypoints) return;
    const manifold = manifolds.find((candidate) => candidate.id === zone.manifoldId);
    if (zone.manifoldId && !manifold) return;

    const updatedWaypoints = zone.leaderWaypoints.map((point, i) => (i === waypointIndex ? pt : point));
    // Only restructure the array (insert/drop bend points) on drag-end. Doing it on every
    // live drag-move would change the array's length mid-gesture, invalidating the dragged
    // circle's waypointIndex (captured when the drag started) for subsequent move events.
    const updatedZone = manifold
      ? withLeaderWaypoints(zone, manifold, updatedWaypoints, reflow)
      : withOpenLeaderWaypoints(zone, updatedWaypoints, reflow);
    if (!updatedZone) return;
    set({ zones: zones.map((candidate) => (candidate.id === zoneId ? updatedZone : candidate)) });
  },

  updateLeaderSegment: (zoneId, waypointIndexA, waypointIndexB, axis, value, reflow) => {
    const { zones, manifolds } = get();
    const zone = zones.find((candidate) => candidate.id === zoneId);
    if (!zone || !zone.leaderWaypoints) return;
    const manifold = manifolds.find((candidate) => candidate.id === zone.manifoldId);
    if (zone.manifoldId && !manifold) return;

    const updatedWaypoints = zone.leaderWaypoints.map((point, i) => {
      if (i !== waypointIndexA && i !== waypointIndexB) return point;
      return axis === 'x' ? { x: value, y: point.y } : { x: point.x, y: value };
    });
    // Same drag-move-vs-drag-end split as updateLeaderWaypoint: keep the array shape stable
    // (both waypointIndexA/B still valid) while dragging, only restructuring at the end.
    const updatedZone = manifold
      ? withLeaderWaypoints(zone, manifold, updatedWaypoints, reflow)
      : withOpenLeaderWaypoints(zone, updatedWaypoints, reflow);
    if (!updatedZone) return;
    set({ zones: zones.map((candidate) => (candidate.id === zoneId ? updatedZone : candidate)) });
  },

  updateLeaderManifoldSegment: (zoneId, waypointIndex, axis, value, reflow) => {
    const { zones, manifolds } = get();
    const zone = zones.find((candidate) => candidate.id === zoneId);
    if (!zone || !zone.leaderWaypoints || zone.leaderWaypoints.length === 0) return;
    const manifold = manifolds.find((candidate) => candidate.id === zone.manifoldId);
    if (!manifold) return;

    const pair = getZoneManifoldPorts(manifold, zone);
    if (!pair) return;
    const currentTarget = midpoint(pair.supplyPort, pair.returnPort);
    // Slide the manifold connection to wherever the segment's far end lands, by projecting
    // that proposed point onto the manifold's tangent — robust to any manifold rotation,
    // not just axis-aligned ones.
    const proposedTarget = axis === 'x' ? { x: value, y: currentTarget.y } : { x: currentTarget.x, y: value };
    const manifoldZones = zones.filter((candidate) => candidate.manifoldId === manifold.id);
    const clampedOffsetMm = clampManifoldOffset(
      manifold,
      manifoldZones,
      projectPointOntoManifold(manifold, proposedTarget),
    );

    const updatedWaypoints = zone.leaderWaypoints.map((point, i) => {
      if (i !== waypointIndex) return point;
      return axis === 'x' ? { x: value, y: point.y } : { x: point.x, y: value };
    });

    // Same drag-move-vs-drag-end split as updateLeaderWaypoint: the drawn waypoints are
    // only re-bent once, on release, not on every live-drag tick.
    const updatedZone = withLeaderWaypoints(
      { ...zone, manifoldPortOffsetMm: clampedOffsetMm },
      manifold,
      updatedWaypoints,
      reflow,
    );
    if (!updatedZone) return;
    set({ zones: zones.map((candidate) => (candidate.id === zoneId ? updatedZone : candidate)) });
  },

  slideZoneManifoldPort: (zoneId, pt) => {
    const { zones, manifolds } = get();
    const zone = zones.find((candidate) => candidate.id === zoneId);
    if (!zone || !zone.leaderWaypoints) return;
    const manifold = manifolds.find((candidate) => candidate.id === zone.manifoldId);
    if (!manifold) return;

    const manifoldZones = zones.filter((candidate) => candidate.manifoldId === manifold.id);
    const clampedOffsetMm = clampManifoldOffset(
      manifold,
      manifoldZones,
      projectPointOntoManifold(manifold, pt),
    );

    // The drawn waypoints don't move at all: the approach into the manifold is derived, so
    // it just re-aims at the new port — cutting across diagonally, or growing a bend once
    // that diagonal would run past its limit.
    const updatedZone = withLeaderWaypoints(
      { ...zone, manifoldPortOffsetMm: clampedOffsetMm },
      manifold,
      zone.leaderWaypoints,
      false,
    );
    if (!updatedZone) return;
    set({ zones: zones.map((candidate) => (candidate.id === zoneId ? updatedZone : candidate)) });
  },

  updateSpiralCorner: (zoneId, corner, value, commit) => {
    const { zones, manifolds } = get();
    const zone = zones.find((candidate) => candidate.id === zoneId);
    if (!zone || !zone.spiral) return;

    // The first edit starts from the fill currently on screen; later edits build on the
    // override already in progress, so earlier nudges of other corners aren't lost.
    const basePath = zone.spiralOverride ?? zone.spiral;
    if (corner.laneA.endIndex >= basePath.length || corner.laneB.endIndex >= basePath.length) return;

    const previousStubs = getSpiralStubs(basePath);
    const nextPath = setSpiralCorner(basePath, corner, value);

    let updatedZone: Zone = {
      ...zone,
      spiral: nextPath,
      spiralOverride: nextPath,
      spiralLengthMm: pathLengthMm(nextPath),
    };

    // The leader anchors to the spiral's two open ends, so only reconcile it once the
    // gesture commits — dragging a lane that happens to include a stub end can move them.
    if (commit && zone.leaderWaypoints) {
      const manifold = manifolds.find((candidate) => candidate.id === zone.manifoldId) ?? null;
      const newStubs = getSpiralStubs(nextPath);
      const anchorShiftMm =
        previousStubs && newStubs
          ? distanceMm(midpoint(previousStubs.start, previousStubs.end), midpoint(newStubs.start, newStubs.end))
          : Infinity;

      updatedZone =
        anchorShiftMm > ZONE_RESIZE_ROUTING_TOLERANCE_MM
          ? clearZoneLeaderRouting(updatedZone)
          : manifold
            ? withLeaderWaypoints(updatedZone, manifold, zone.leaderWaypoints, true) ?? updatedZone
            : withOpenLeaderWaypoints(updatedZone, zone.leaderWaypoints, true) ?? updatedZone;
    }

    set({ zones: zones.map((candidate) => (candidate.id === zoneId ? updatedZone : candidate)) });
  },

  resetSpiralOverride: (zoneId) => {
    const { zones, manifolds } = get();
    const updated = zones.map((zone) => {
      if (zone.id !== zoneId || !zone.spiralOverride) return zone;
      const manifold = manifolds.find((candidate) => candidate.id === zone.manifoldId) ?? null;
      return recomputeSpiral({ ...zone, spiralOverride: null }, manifold);
    });
    set({ zones: updated });
  },

  rescaleBackground: (factor, anchor) => {
    if (!Number.isFinite(factor) || factor <= 0 || factor === 1) return;
    const { background } = get();
    if (!background) return;

    /*
     * Only the plan resizes. Zones, the manifold and every routed leader are authored in
     * real millimetres — a room drawn 4 000 mm wide is 4 000 mm wide — so they are already
     * correct and must not be touched. What calibration discovers is that the *imported
     * plan* came in at the wrong size, and that is the one thing it corrects.
     *
     * The scaling is anchored on the first point clicked, so the feature the user
     * measured from stays under the cursor and the plan grows or shrinks away from it,
     * rather than sliding off as it would if it scaled about the drawing origin.
     */
    set({ background: scaleBackgroundAbout(background, factor, anchor) });
  },

  setMaxCircuitLength: (m) => set({ maxCircuitLengthM: m }),

  setDefaultSpacing: (mm) => set({ defaultSpacingMm: mm }),

  setSupplyTempC: (celsius) => set({ supplyTempC: celsius }),

  setReturnTempC: (celsius) => set({ returnTempC: celsius }),

  setOutdoorDesignTempC: (celsius) => set({ outdoorDesignTempC: celsius }),

  setHouseHeatLossW: (watts) => set({ houseHeatLossW: Math.max(0, watts) }),

  setDesignIndoorTempC: (celsius) => set({ designIndoorTempC: celsius }),

  setFloorHeatingSharePct: (pct) => set({ floorHeatingSharePct: Math.min(100, Math.max(0, pct)) }),

  setDefaultFlowLpmPer100m: (lpm) => set({ defaultFlowLpmPer100m: lpm }),

  setPipeOuterDiameter: (mm) => set({ pipeOuterDiameterMm: mm }),

  addMeasurePoint: (pt) => {
    const { measurement } = get();
    // A completed reading is replaced rather than extended, so measuring twice in a row
    // is just click-click, click-click.
    const startFresh = !measurement.start || measurement.end;
    set({ measurement: startFresh ? { start: pt, end: null } : { ...measurement, end: pt } });
  },

  clearMeasurement: () => set({ measurement: { start: null, end: null } }),

  startCalibration: () => set({ calibration: { active: true, point1: null, point2: null } }),

  addCalibrationPoint: (pt) => {
    const { calibration } = get();
    if (!calibration.point1) {
      set({ calibration: { ...calibration, point1: pt } });
      return;
    }

    if (!calibration.point2) {
      set({ calibration: { ...calibration, point2: pt } });
    }
  },

  finishCalibration: (realDistanceMm) => {
    const { calibration } = get();
    if (!calibration.point1 || !calibration.point2) return;

    // The span the user just clicked, as the plan currently claims it to be. The ratio
    // against what they say it really is, is how wrong the plan's own scale is.
    const measuredMm = distanceMm(calibration.point1, calibration.point2);
    if (measuredMm > 0 && realDistanceMm > 0) {
      get().rescaleBackground(realDistanceMm / measuredMm, calibration.point1);
    }

    set({ calibration: { active: false, point1: null, point2: null } });
  },

  cancelCalibration: () => set({ calibration: { active: false, point1: null, point2: null } }),

  setStageTransform: (pxPerMm, x, y) => set({ pxPerMm, stageX: x, stageY: y }),

  fitViewToContent: (viewportWidth, viewportHeight) => {
    const bounds = getDrawingBoundsMm(get());
    if (!bounds || viewportWidth <= 0 || viewportHeight <= 0) {
      set({ pxPerMm: DEFAULT_PX_PER_MM, stageX: 0, stageY: 0 });
      return;
    }

    const widthMm = Math.max(bounds.maxX - bounds.minX, 1);
    const heightMm = Math.max(bounds.maxY - bounds.minY, 1);
    const marginPx = 40;
    // The room callouts stand beside the building in the heating and ventilation plans: leave them room.
    const { designMode, showRoomOverlay, walls } = get();
    const sideMarginPx =
      showRoomOverlay && walls.length > 0 && (designMode === 'heating' || designMode === 'ventilation')
        ? ROOM_CALLOUT_ROOM_PX
        : marginPx;
    const pxPerMm = Math.min(
      (viewportWidth - sideMarginPx * 2) / widthMm,
      (viewportHeight - marginPx * 2) / heightMm,
    );

    // Centre the content: the stage offset is in screen pixels, so the drawing's mm
    // centre is scaled before being subtracted from the viewport's centre.
    set({
      pxPerMm,
      stageX: viewportWidth / 2 - ((bounds.minX + bounds.maxX) / 2) * pxPerMm,
      stageY: viewportHeight / 2 - ((bounds.minY + bounds.maxY) / 2) * pxPerMm,
    });
  },

  recomputeZoneSpiral: (zoneId) => {
    const { zones, manifolds } = get();
    const updated = zones.map((zone) =>
      zone.id === zoneId
        ? recomputeSpiral(zone, manifolds.find((m) => m.id === zone.manifoldId) ?? null)
        : zone,
    );
    set({ zones: updated });
  },

  closeVentZone: () => {
    const { drawingPoints, ventZones } = get();
    if (drawingPoints.length < 3) {
      set({ drawingPoints: [] });
      return;
    }

    const colorIdx = ventZones.length % ZONE_COLORS.length;
    const id = `vent-zone-${Date.now()}-${ventZoneCounter}`;
    const newZone: VentZone = {
      id,
      name: `Zone ${ventZoneCounter++}`,
      color: ZONE_COLORS[colorIdx],
      polygon: { points: drawingPoints },
      floorElevationMm: DEFAULT_FLOOR_ELEVATION_MM,
      ceilingHeightMm: DEFAULT_CEILING_HEIGHT_MM,
    };
    set({
      ventZones: [...ventZones, newZone],
      drawingPoints: [],
      toolMode: 'select',
      selectedVentZoneId: id,
      selectedDeflectorId: null,
      selectedDistributionBoxId: null,
    });
  },

  finishDrawVentRect: (pt) => {
    const { drawRectStart, ventZones } = get();
    if (!drawRectStart) return;

    // Need at least a minimal area (avoid degenerate rects)
    if (Math.abs(pt.x - drawRectStart.x) < 2 || Math.abs(pt.y - drawRectStart.y) < 2) {
      set({ drawRectStart: null, toolMode: 'select' });
      return;
    }

    const colorIdx = ventZones.length % ZONE_COLORS.length;
    const id = `vent-zone-${Date.now()}-${ventZoneCounter}`;
    const newZone: VentZone = {
      id,
      name: `Zone ${ventZoneCounter++}`,
      color: ZONE_COLORS[colorIdx],
      polygon: rectPolygon(drawRectStart, pt),
      floorElevationMm: DEFAULT_FLOOR_ELEVATION_MM,
      ceilingHeightMm: DEFAULT_CEILING_HEIGHT_MM,
    };
    set({
      ventZones: [...ventZones, newZone],
      drawRectStart: null,
      toolMode: 'select',
      selectedVentZoneId: id,
      selectedDeflectorId: null,
      selectedDistributionBoxId: null,
    });
  },

  deleteVentZone: (id) =>
    set((state) => ({
      ventZones: state.ventZones.filter((zone) => zone.id !== id),
      selectedVentZoneId: state.selectedVentZoneId === id ? null : state.selectedVentZoneId,
    })),

  selectVentZone: (id) =>
    set((state) => ({
      selectedVentZoneId: id,
      // Same reasoning as `deflectorFocusNonce`: bumped even on a repeat selection, so
      // the panel scrolls back to it after the user switches tabs away and clicks it again.
      ventZoneFocusNonce: id ? state.ventZoneFocusNonce + 1 : state.ventZoneFocusNonce,
      ...(id ? { selectedDeflectorId: null, selectedDistributionBoxId: null } : {}),
    })),

  updateVentZoneName: (id, name) =>
    set((state) => ({
      ventZones: state.ventZones.map((zone) => (zone.id === id ? { ...zone, name } : zone)),
    })),

  updateVentZoneElevation: (id, elevation) =>
    set((state) => ({
      ventZones: state.ventZones.map((zone) => {
        if (zone.id !== id) return zone;
        return {
          ...zone,
          floorElevationMm: elevation.floorElevationMm !== undefined ? elevation.floorElevationMm : zone.floorElevationMm,
          ceilingHeightMm:
            elevation.ceilingHeightMm !== undefined ? Math.max(1, elevation.ceilingHeightMm) : zone.ceilingHeightMm,
        };
      }),
    })),

  updateVentZoneVertex: (zoneId, vertexIdx, pt) => {
    const { ventZones } = get();
    const updated = ventZones.map((zone) => {
      if (zone.id !== zoneId) return zone;
      const originalPoints = zone.polygon.points;
      const points = isAxisAlignedRect(originalPoints)
        ? resizeRectFromCorner(originalPoints, vertexIdx, pt)
        : originalPoints.map((point, i) => (i === vertexIdx ? pt : point));
      return { ...zone, polygon: { points } };
    });
    set({ ventZones: updated });
  },

  insertVentZoneVertex: (zoneId, afterIndex, pt) => {
    const { ventZones } = get();
    const updated = ventZones.map((zone) => {
      if (zone.id !== zoneId) return zone;
      const points = [...zone.polygon.points];
      points.splice(afterIndex + 1, 0, pt);
      return { ...zone, polygon: { points } };
    });
    set({ ventZones: updated });
  },

  placeWaterSourceAt: (pt) => {
    const { waterSources } = get();
    const id = `water-source-${Date.now()}-${waterSourceCounter}`;
    const source: WaterSource = { id, name: `Water Source ${waterSourceCounter++}`, position: pt, rotationDeg: 0 };
    set({
      waterSources: [...waterSources, source],
      selectedWaterSourceId: id,
      selectedFixtureId: null,
      toolMode: 'select',
    });
  },

  deleteWaterSource: (id) => {
    const { waterSources, fixtures, sewerConnections, selectedWaterSourceId } = get();
    const nextFixtures = recomputeFixtures(
      fixtures.map((fixture) =>
        clearFixtureLinesMatching(fixture, (target) => target.kind === 'waterSource' && target.id === id),
      ),
      waterSources,
      sewerConnections,
    );
    set({
      waterSources: waterSources.filter((source) => source.id !== id),
      fixtures: nextFixtures,
      selectedWaterSourceId: selectedWaterSourceId === id ? null : selectedWaterSourceId,
    });
  },

  selectWaterSource: (id) =>
    set({
      selectedWaterSourceId: id,
      ...(id ? { selectedFixtureId: null, selectedSewerConnectionId: null } : {}),
    }),

  updateWaterSourceName: (id, name) =>
    set((state) => ({
      waterSources: state.waterSources.map((source) => (source.id === id ? { ...source, name } : source)),
    })),

  updateWaterSourcePosition: (id, pos) => {
    const { waterSources, fixtures, sewerConnections } = get();
    // Lines follow a moved source the same way ducts follow a moved distribution box: the
    // attach point is derived from the source's current position, so only lengths change.
    const nextSources = waterSources.map((source) => (source.id === id ? { ...source, position: pos } : source));
    set({
      waterSources: nextSources,
      plumbingRouting: null,
      fixtures: recomputeFixtures(fixtures, nextSources, sewerConnections),
    });
  },

  setWaterSourceRotation: (id, rotationDeg) => {
    const { waterSources, fixtures, sewerConnections } = get();
    const nextSources = waterSources.map((source) =>
      source.id === id ? { ...source, rotationDeg: normalizeRotation(rotationDeg) } : source,
    );
    set({
      waterSources: nextSources,
      plumbingRouting: null,
      fixtures: recomputeFixtures(fixtures, nextSources, sewerConnections),
    });
  },

  placeSewerConnectionAt: (pt) => {
    const { sewerConnections } = get();
    const id = `sewer-connection-${Date.now()}-${sewerConnectionCounter}`;
    const connection: SewerConnection = {
      id,
      name: `Sewer Connection ${sewerConnectionCounter++}`,
      position: pt,
      rotationDeg: 0,
    };
    set({
      sewerConnections: [...sewerConnections, connection],
      selectedSewerConnectionId: id,
      selectedFixtureId: null,
      toolMode: 'select',
    });
  },

  deleteSewerConnection: (id) => {
    const { sewerConnections, fixtures, waterSources, selectedSewerConnectionId } = get();
    const nextFixtures = recomputeFixtures(
      fixtures.map((fixture) =>
        clearFixtureLinesMatching(fixture, (target) => target.kind === 'sewerConnection' && target.id === id),
      ),
      waterSources,
      sewerConnections,
    );
    set({
      sewerConnections: sewerConnections.filter((connection) => connection.id !== id),
      fixtures: nextFixtures,
      selectedSewerConnectionId: selectedSewerConnectionId === id ? null : selectedSewerConnectionId,
    });
  },

  selectSewerConnection: (id) =>
    set({
      selectedSewerConnectionId: id,
      ...(id ? { selectedFixtureId: null, selectedWaterSourceId: null } : {}),
    }),

  updateSewerConnectionName: (id, name) =>
    set((state) => ({
      sewerConnections: state.sewerConnections.map((connection) =>
        connection.id === id ? { ...connection, name } : connection,
      ),
    })),

  updateSewerConnectionPosition: (id, pos) => {
    const { sewerConnections, fixtures, waterSources } = get();
    const nextConnections = sewerConnections.map((connection) =>
      connection.id === id ? { ...connection, position: pos } : connection,
    );
    set({
      sewerConnections: nextConnections,
      plumbingRouting: null,
      fixtures: recomputeFixtures(fixtures, waterSources, nextConnections),
    });
  },

  setSewerConnectionRotation: (id, rotationDeg) => {
    const { sewerConnections, fixtures, waterSources } = get();
    const nextConnections = sewerConnections.map((connection) =>
      connection.id === id ? { ...connection, rotationDeg: normalizeRotation(rotationDeg) } : connection,
    );
    set({
      sewerConnections: nextConnections,
      plumbingRouting: null,
      fixtures: recomputeFixtures(fixtures, waterSources, nextConnections),
    });
  },

  placeFixtureAt: (pt) => {
    const { fixtures, defaultColdDiameterMm, defaultHotDiameterMm, defaultHotReturnDiameterMm, defaultDrainDiameterMm } =
      get();
    // Placing several fixtures in a row (the whole point of staying in the tool) can land
    // two clicks in the same millisecond, so the counter carries the uniqueness.
    const id = `fixture-${Date.now()}-${fixtureCounter}`;
    const fixture: PlumbingFixture = {
      id,
      name: `Fixture ${fixtureCounter++}`,
      position: pt,
      coldDiameterMm: defaultColdDiameterMm,
      hotDiameterMm: defaultHotDiameterMm,
      hotReturnDiameterMm: defaultHotReturnDiameterMm,
      drainDiameterMm: defaultDrainDiameterMm,
      coldWaypoints: null,
      coldTarget: null,
      hotWaypoints: null,
      hotTarget: null,
      hotReturnWaypoints: null,
      hotReturnTarget: null,
      drainWaypoints: null,
      drainTarget: null,
      coldLengthMm: 0,
      hotLengthMm: 0,
      hotReturnLengthMm: 0,
      drainLengthMm: 0,
    };
    set({ fixtures: [...fixtures, fixture], selectedFixtureId: id, selectedWaterSourceId: null, selectedSewerConnectionId: null });
  },

  deleteFixture: (id) => {
    const { fixtures, waterSources, sewerConnections, selectedFixtureId } = get();
    // Other fixtures may have routed a line onto this one (see `addPlumbingRoutePoint`) —
    // open those lines up rather than leaving them pointing at a fixture that no longer exists.
    const remaining = fixtures.filter((fixture) => fixture.id !== id);
    const nextFixtures = recomputeFixtures(
      remaining.map((fixture) => clearFixtureLinesMatching(fixture, (target) => target.kind === 'fixture' && target.id === id)),
      waterSources,
      sewerConnections,
    );
    set({
      fixtures: nextFixtures,
      selectedFixtureId: selectedFixtureId === id ? null : selectedFixtureId,
    });
  },

  selectFixture: (id) =>
    set((state) => ({
      selectedFixtureId: id,
      // Bumped even when `id` repeats the current selection, so the panel still scrolls
      // to it if the user switched tabs away and clicked it again.
      fixtureFocusNonce: id ? state.fixtureFocusNonce + 1 : state.fixtureFocusNonce,
      ...(id ? { selectedWaterSourceId: null, selectedSewerConnectionId: null } : {}),
    })),

  updateFixtureName: (id, name) =>
    set((state) => ({
      fixtures: state.fixtures.map((fixture) => (fixture.id === id ? { ...fixture, name } : fixture)),
    })),

  updateFixtureDiameter: (id, lineType, mm) => {
    const normalizedMm = Math.max(1, mm);
    set((state) => ({
      fixtures: state.fixtures.map((fixture) => {
        if (fixture.id !== id) return fixture;
        switch (lineType) {
          case 'cold':
            return { ...fixture, coldDiameterMm: normalizedMm };
          case 'hot':
            return { ...fixture, hotDiameterMm: normalizedMm };
          case 'hotReturn':
            return { ...fixture, hotReturnDiameterMm: normalizedMm };
          case 'drain':
            return { ...fixture, drainDiameterMm: normalizedMm };
        }
      }),
    }));
  },

  updateFixturePosition: (id, pt) => {
    const { fixtures, waterSources, sewerConnections } = get();
    const updated = fixtures.map((fixture) => (fixture.id === id ? { ...fixture, position: pt } : fixture));
    set({ fixtures: recomputeFixtures(updated, waterSources, sewerConnections) });
  },

  startRoutePlumbingPipe: (fixtureId, lineType) => {
    const fixture = get().fixtures.find((candidate) => candidate.id === fixtureId);
    if (!fixture) return;

    const fixtures = get().fixtures.map((candidate) =>
      candidate.id === fixtureId ? clearFixtureLine(candidate, lineType) : candidate,
    );
    set((state) => ({
      fixtures,
      plumbingRouting: { fixtureId, lineType, points: [] },
      selectedFixtureId: fixtureId,
      fixtureFocusNonce: state.fixtureFocusNonce + 1,
    }));
  },

  addPlumbingRoutePoint: (rawPt, lockToAngle = false) => {
    const { plumbingRouting, fixtures, waterSources, sewerConnections, pxPerMm } = get();
    if (!plumbingRouting) return;
    const fixture = fixtures.find((candidate) => candidate.id === plumbingRouting.fixtureId);
    if (!fixture) return;

    const { lineType, points } = plumbingRouting;
    const anchor = fixture.position;
    const isDrain = lineType === 'drain';
    // A line can finish onto hardware, another fixture's own dot, or tee into the middle of
    // another fixture's already-drawn line of the same type — letting several fixtures share
    // a branch back to the hardware instead of each routing there independently. `from` is
    // the segment's own start, so a tee can be caught by crossing the target pipe, not just
    // by landing the click precisely on its centreline.
    const from = points.length > 0 ? points[points.length - 1] : anchor;
    const hit = findPlumbingConnectionHit(from, rawPt, lineType, fixture.id, fixtures, waterSources, sewerConnections, pxPerMm);

    if (hit) {
      // The click that connects onto the target also fixes the last elbow's outgoing
      // direction, so a drain's final corner gets its 45°/45° chamfer here too.
      const finalPoints = isDrain ? chamferLastDrainElbow(anchor, points, rawPt) : points;
      const target: PlumbingConnectionTarget = hit.target;
      const lineUpdate: Partial<PlumbingFixture> =
        lineType === 'cold'
          ? { coldWaypoints: finalPoints, coldTarget: target }
          : lineType === 'hot'
            ? { hotWaypoints: finalPoints, hotTarget: target }
            : lineType === 'hotReturn'
              ? { hotReturnWaypoints: finalPoints, hotReturnTarget: target }
              : { drainWaypoints: finalPoints, drainTarget: target };

      const updatedFixtures = fixtures.map((candidate) =>
        candidate.id === fixture.id ? { ...candidate, ...lineUpdate } : candidate,
      );
      set({
        fixtures: recomputeFixtures(updatedFixtures, waterSources, sewerConnections),
        plumbingRouting: null,
      });
      return;
    }

    // Routing is free-angle by default — the click lands exactly where placed — but
    // holding Shift (`lockToAngle`) snaps the new point onto a horizontal/vertical line
    // from the previous one instead, the same snap a duct's or leader's click always gets.
    let nextPoint: Point;
    if (lockToAngle) {
      nextPoint =
        points.length === 0
          ? snapFirstDuctPoint(anchor, rawPt)
          : snapElbowPoint(points[points.length - 1], rawPt, getDuctIncomingDirection(anchor, points));
    } else {
      // Free placement is only guarded against landing on top of the last point.
      const from = points.length > 0 ? points[points.length - 1] : anchor;
      if (distanceMm(from, rawPt) < MIN_PLUMBING_CLICK_DISTANCE_MM) return;
      nextPoint = rawPt;
    }

    // A drain's corners are never left as a square 90° — chamfer the elbow that was just
    // resolved (now that `nextPoint` fixes its outgoing direction) into two 45° bends. Any
    // other angle (the common case when not locked) passes through untouched.
    const priorPoints = isDrain ? chamferLastDrainElbow(anchor, points, nextPoint) : points;

    set({ plumbingRouting: { ...plumbingRouting, points: [...priorPoints, nextPoint] } });
  },

  finishPlumbingRoutingAtPoint: () => {
    const { plumbingRouting, fixtures, waterSources, sewerConnections } = get();
    if (!plumbingRouting || plumbingRouting.points.length === 0) return;
    const fixture = fixtures.find((candidate) => candidate.id === plumbingRouting.fixtureId);
    if (!fixture) return;

    const { lineType, points } = plumbingRouting;
    const lineUpdate: Partial<PlumbingFixture> =
      lineType === 'cold'
        ? { coldWaypoints: points }
        : lineType === 'hot'
          ? { hotWaypoints: points }
          : lineType === 'hotReturn'
            ? { hotReturnWaypoints: points }
            : { drainWaypoints: points };

    const updatedFixtures = fixtures.map((candidate) =>
      candidate.id === fixture.id ? { ...candidate, ...lineUpdate } : candidate,
    );
    set({
      fixtures: recomputeFixtures(updatedFixtures, waterSources, sewerConnections),
      plumbingRouting: null,
    });
  },

  cancelPlumbingRouting: () => set({ plumbingRouting: null }),

  updateFixtureWaypoint: (fixtureId, lineType, waypointIndex, pt) => {
    const { fixtures, waterSources, sewerConnections } = get();
    const fixture = fixtures.find((candidate) => candidate.id === fixtureId);
    if (!fixture) return;

    const currentWaypoints =
      lineType === 'cold'
        ? fixture.coldWaypoints
        : lineType === 'hot'
          ? fixture.hotWaypoints
          : lineType === 'hotReturn'
            ? fixture.hotReturnWaypoints
            : fixture.drainWaypoints;
    if (!currentWaypoints) return;

    // Free-angle routing: the dragged point just moves — there's no orthogonal alignment
    // to repair, so (unlike the leader's/duct's equivalent) this needs no reflow step.
    const updatedWaypoints = currentWaypoints.map((point, i) => (i === waypointIndex ? pt : point));
    const lineUpdate: Partial<PlumbingFixture> =
      lineType === 'cold'
        ? { coldWaypoints: updatedWaypoints }
        : lineType === 'hot'
          ? { hotWaypoints: updatedWaypoints }
          : lineType === 'hotReturn'
            ? { hotReturnWaypoints: updatedWaypoints }
            : { drainWaypoints: updatedWaypoints };

    const updatedFixtures = fixtures.map((candidate) =>
      candidate.id === fixtureId ? { ...candidate, ...lineUpdate } : candidate,
    );
    set({ fixtures: recomputeFixtures(updatedFixtures, waterSources, sewerConnections) });
  },

  updateFixtureSegment: (fixtureId, lineType, waypointIndexA, waypointIndexB, axis, value) => {
    const { fixtures, waterSources, sewerConnections } = get();
    const fixture = fixtures.find((candidate) => candidate.id === fixtureId);
    if (!fixture) return;

    const currentWaypoints =
      lineType === 'cold'
        ? fixture.coldWaypoints
        : lineType === 'hot'
          ? fixture.hotWaypoints
          : lineType === 'hotReturn'
            ? fixture.hotReturnWaypoints
            : fixture.drainWaypoints;
    if (!currentWaypoints) return;

    const updatedWaypoints = currentWaypoints.map((point, i) => {
      if (i !== waypointIndexA && i !== waypointIndexB) return point;
      return axis === 'x' ? { x: value, y: point.y } : { x: point.x, y: value };
    });
    const lineUpdate: Partial<PlumbingFixture> =
      lineType === 'cold'
        ? { coldWaypoints: updatedWaypoints }
        : lineType === 'hot'
          ? { hotWaypoints: updatedWaypoints }
          : lineType === 'hotReturn'
            ? { hotReturnWaypoints: updatedWaypoints }
            : { drainWaypoints: updatedWaypoints };

    const updatedFixtures = fixtures.map((candidate) =>
      candidate.id === fixtureId ? { ...candidate, ...lineUpdate } : candidate,
    );
    set({ fixtures: recomputeFixtures(updatedFixtures, waterSources, sewerConnections) });
  },

  placeElectricalDeviceAt: (pt, kind) => {
    const { electricalDevices, defaultDeviceHeightMm } = get();
    const kindLabel =
      kind === 'light' ? 'Light' : kind === 'switch' ? 'Switch' : kind === 'socket' ? 'Socket' : 'Main Unit';
    const id = `electrical-device-${Date.now()}-${electricalDeviceCounter}`;
    const device: ElectricalDevice = {
      id,
      name: `${kindLabel} ${electricalDeviceCounter++}`,
      kind,
      position: pt,
      rotationDeg: 0,
      circuitId: null,
      controlledBySwitchId: null,
      socketCount: kind === 'socket' ? 1 : undefined,
      switchType: kind === 'switch' ? 'master' : undefined,
      masterSwitchId: kind === 'switch' ? null : undefined,
      heightFromFloorMm: defaultDeviceHeightMm[kind],
    };
    set({ electricalDevices: [...electricalDevices, device], selectedElectricalDeviceId: id });
  },

  deleteElectricalDevice: (id) => {
    const { electricalDevices, selectedElectricalDeviceId } = get();
    set({
      electricalDevices: electricalDevices.filter((d) => d.id !== id),
      selectedElectricalDeviceId: selectedElectricalDeviceId === id ? null : selectedElectricalDeviceId,
    });
  },

  selectElectricalDevice: (id) => {
    set({ selectedElectricalDeviceId: id, selectedElectricalCircuitId: null, electricalDeviceFocusNonce: get().electricalDeviceFocusNonce + 1 });
  },

  updateElectricalDeviceName: (id, name) => {
    const { electricalDevices } = get();
    set({ electricalDevices: electricalDevices.map((d) => (d.id === id ? { ...d, name } : d)) });
  },

  updateElectricalDeviceRoom: (id, roomName) => {
    const { electricalDevices } = get();
    set({
      electricalDevices: electricalDevices.map((d) =>
        d.id === id ? { ...d, roomName: roomName.trim() === '' ? undefined : roomName } : d,
      ),
    });
  },

  updateElectricalDevicePosition: (id, position) => {
    const { electricalDevices } = get();
    set({ electricalDevices: electricalDevices.map((d) => (d.id === id ? { ...d, position } : d)) });
  },

  updateElectricalDeviceRotation: (id, rotationDeg) => {
    const { electricalDevices } = get();
    set({
      electricalDevices: electricalDevices.map((d) =>
        d.id === id ? { ...d, rotationDeg: normalizeRotation(rotationDeg) } : d,
      ),
    });
  },

  updateElectricalDeviceHeight: (id, heightFromFloorMm) => {
    const { electricalDevices } = get();
    set({
      electricalDevices: electricalDevices.map((d) =>
        d.id === id ? { ...d, heightFromFloorMm: Math.max(0, heightFromFloorMm) } : d,
      ),
    });
  },

  setDefaultDeviceHeight: (kind, heightMm) => {
    const { defaultDeviceHeightMm } = get();
    set({
      defaultDeviceHeightMm: { ...defaultDeviceHeightMm, [kind]: Math.max(0, heightMm) },
    });
  },

  resetElectricalDeviceHeights: () => {
    const { electricalDevices, defaultDeviceHeightMm } = get();
    set({
      electricalDevices: electricalDevices.map((d) => ({
        ...d,
        heightFromFloorMm: defaultDeviceHeightMm[d.kind],
      })),
    });
  },

  assignDeviceToCircuit: (deviceId, circuitId) => {
    const { electricalDevices } = get();
    set({
      electricalDevices: electricalDevices.map((d) => (d.id === deviceId ? { ...d, circuitId } : d)),
    });
  },

  setLightControllingSwitch: (lightId, switchId) => {
    const { electricalDevices } = get();
    const updates: Partial<ElectricalDevice> = { controlledBySwitchId: switchId };
    // Auto-set the light's circuit to match the switch's circuit.
    if (switchId) {
      const switchDevice = electricalDevices.find((d) => d.id === switchId);
      if (switchDevice?.circuitId) {
        updates.circuitId = switchDevice.circuitId;
      }
    }
    set({
      electricalDevices: electricalDevices.map((d) =>
        d.id === lightId ? { ...d, ...updates } : d,
      ),
    });
  },

  updateSocketCount: (deviceId, count) => {
    const { electricalDevices } = get();
    set({
      electricalDevices: electricalDevices.map((d) =>
        d.id === deviceId ? { ...d, socketCount: Math.max(1, count) } : d,
      ),
    });
  },

  updateSwitchType: (deviceId, switchType) => {
    const { electricalDevices } = get();
    set({
      electricalDevices: electricalDevices.map((d) =>
        d.id === deviceId ? { ...d, switchType, masterSwitchId: switchType === 'master' ? null : d.masterSwitchId } : d,
      ),
    });
  },

  setMasterSwitch: (slaveSwitchId, masterSwitchId) => {
    const { electricalDevices } = get();
    const updates: Partial<ElectricalDevice> = { masterSwitchId };
    // Auto-set the slave switch's circuit to match the master's circuit.
    if (masterSwitchId) {
      const masterDevice = electricalDevices.find((d) => d.id === masterSwitchId);
      if (masterDevice?.circuitId) {
        updates.circuitId = masterDevice.circuitId;
      }
    }
    set({
      electricalDevices: electricalDevices.map((d) =>
        d.id === slaveSwitchId ? { ...d, ...updates } : d,
      ),
    });
  },

  addElectricalCircuit: () => {
    const { electricalCircuits } = get();
    const id = `electrical-circuit-${Date.now()}-${electricalCircuitCounter}`;
    const circuit: ElectricalCircuit = {
      id,
      name: `Circuit ${electricalCircuitCounter++}`,
      color: ZONE_COLORS[(electricalCircuits.length) % ZONE_COLORS.length],
      wires: [],
    };
    set({ electricalCircuits: [...electricalCircuits, circuit], selectedElectricalCircuitId: id });
  },

  deleteElectricalCircuit: (id: string) => {
    const { electricalCircuits, electricalDevices, selectedElectricalCircuitId } = get();
    // Unassign all devices that belonged to this circuit.
    const updatedDevices = electricalDevices.map((d: ElectricalDevice) => (d.circuitId === id ? { ...d, circuitId: null } : d));
    set({
      electricalCircuits: electricalCircuits.filter((c: ElectricalCircuit) => c.id !== id),
      electricalDevices: updatedDevices,
      selectedElectricalCircuitId: selectedElectricalCircuitId === id ? null : selectedElectricalCircuitId,
    });
  },

  selectElectricalCircuit: (id: string | null) => {
    set({ selectedElectricalCircuitId: id, selectedElectricalDeviceId: null });
  },

  updateElectricalCircuitName: (id: string, name: string) => {
    const { electricalCircuits } = get();
    set({ electricalCircuits: electricalCircuits.map((c: ElectricalCircuit) => (c.id === id ? { ...c, name } : c)) });
  },

  updateElectricalCircuitColor: (id: string, color: string) => {
    const { electricalCircuits } = get();
    set({ electricalCircuits: electricalCircuits.map((c: ElectricalCircuit) => (c.id === id ? { ...c, color } : c)) });
  },

  deleteElectricalWire: (circuitId: string, wireId: string) => {
    const { electricalCircuits } = get();
    set({
      electricalCircuits: electricalCircuits.map((c: ElectricalCircuit) =>
        c.id === circuitId ? { ...c, wires: c.wires.filter((w: ElectricalWire) => w.id !== wireId) } : c,
      ),
    });
  },

  toggleElectricalWires: () => {
    set({ showElectricalWires: !get().showElectricalWires });
  },

  autoWireElectricalCircuits: () => {
    const { electricalDevices, electricalCircuits } = get();
    let wireCounter = 1;

    // A single 90-degree elbow between two points — straight if they already share an
    // axis, otherwise bent at the point that keeps the run out of the longer leg first.
    const orthogonalPoints = (from: Point, to: Point): Point[] => {
      if (from.x === to.x || from.y === to.y) return [from, to];
      const bend: Point =
        Math.abs(to.x - from.x) >= Math.abs(to.y - from.y)
          ? { x: to.x, y: from.y }
          : { x: from.x, y: to.y };
      return [from, bend, to];
    };

    const makeWire = (from: Point, to: Point, fromDeviceId: string | null, toDeviceId: string | null): ElectricalWire => ({
      id: `electrical-wire-${Date.now()}-${wireCounter++}`,
      points: orthogonalPoints(from, to),
      fromDeviceId,
      toDeviceId,
    });

    // Order devices into a nearest-neighbour chain starting from `first`, so a run of
    // wires can be drawn head -> next -> next -> ... instead of a star of separate legs.
    const chainFrom = (first: ElectricalDevice, rest: ElectricalDevice[]): ElectricalDevice[] => {
      const remaining = [...rest];
      const chain = [first];
      while (remaining.length > 0) {
        const last = chain[chain.length - 1];
        let nearestIndex = 0;
        let nearestDistSq = Infinity;
        remaining.forEach((candidate, index) => {
          const dx = candidate.position.x - last.position.x;
          const dy = candidate.position.y - last.position.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < nearestDistSq) {
            nearestDistSq = distSq;
            nearestIndex = index;
          }
        });
        chain.push(remaining.splice(nearestIndex, 1)[0]);
      }
      return chain;
    };

    const wireChain = (chain: ElectricalDevice[], wires: ElectricalWire[]) => {
      for (let i = 0; i < chain.length - 1; i++) {
        wires.push(makeWire(chain[i].position, chain[i + 1].position, chain[i].id, chain[i + 1].id));
      }
    };

    const updatedCircuits = electricalCircuits.map((circuit) => {
      const members = electricalDevices.filter((d) => d.circuitId === circuit.id);
      const switches = members.filter((d) => d.kind === 'switch');
      const sockets = members.filter((d) => d.kind === 'socket');
      const lights = members.filter((d) => d.kind === 'light');

      const wires: ElectricalWire[] = [];

      // Switch -> its lights, chained sequentially (switch -> light 1 -> light 2 -> ...)
      // rather than a separate leg from the switch to every light.
      switches.forEach((sw) => {
        const controlledLights = lights.filter((light) => light.controlledBySwitchId === sw.id);
        if (controlledLights.length === 0) return;
        wireChain(chainFrom(sw, controlledLights), wires);
      });

      // Master switch -> each slave switch it controls.
      switches.forEach((slave) => {
        if (slave.switchType !== 'slave' || !slave.masterSwitchId) return;
        const master = switches.find((s) => s.id === slave.masterSwitchId);
        if (!master) return;
        wires.push(makeWire(master.position, slave.position, master.id, slave.id));
      });

      // Sockets on the same circuit, daisy-chained nearest-neighbour.
      if (sockets.length > 1) {
        wireChain(chainFrom(sockets[0], sockets.slice(1)), wires);
      }

      return { ...circuit, wires };
    });

    set({ electricalCircuits: updatedCircuits });
  },

  closeTileZone: () => {
    const { drawingPoints, tileZones } = get();
    if (drawingPoints.length < 3) {
      set({ drawingPoints: [] });
      return;
    }

    const bounds = polygonBoundsMm(drawingPoints);
    const id = `tile-zone-${Date.now()}-${tileZoneCounter}`;
    const newZone: TileZone = {
      id,
      name: `Zone ${tileZoneCounter++}`,
      color: ZONE_COLORS[tileZones.length % ZONE_COLORS.length],
      polygon: { points: drawingPoints },
      tileWidthMm: 600,
      tileLengthMm: 600,
      groutMm: 3,
      gridRotationDeg: 0,
      gridOffsetXMm: bounds.minX,
      gridOffsetYMm: bounds.minY,
      layout: 'grid',
      brickOffsetPercent: 50,
      floorElevationMm: DEFAULT_FLOOR_ELEVATION_MM,
      ceilingHeightMm: DEFAULT_CEILING_HEIGHT_MM,
    };
    set({
      tileZones: [...tileZones, newZone],
      drawingPoints: [],
      toolMode: 'select',
      selectedTileZoneId: id,
    });
  },

  finishDrawTileRect: (pt) => {
    const { drawRectStart, tileZones } = get();
    if (!drawRectStart) return;

    if (Math.abs(pt.x - drawRectStart.x) < 2 || Math.abs(pt.y - drawRectStart.y) < 2) {
      set({ drawRectStart: null, toolMode: 'select' });
      return;
    }

    const polygon = rectPolygon(drawRectStart, pt);
    const bounds = polygonBoundsMm(polygon.points);
    const id = `tile-zone-${Date.now()}-${tileZoneCounter}`;
    const newZone: TileZone = {
      id,
      name: `Zone ${tileZoneCounter++}`,
      color: ZONE_COLORS[tileZones.length % ZONE_COLORS.length],
      polygon,
      tileWidthMm: 600,
      tileLengthMm: 600,
      groutMm: 3,
      gridRotationDeg: 0,
      gridOffsetXMm: bounds.minX,
      gridOffsetYMm: bounds.minY,
      layout: 'grid',
      brickOffsetPercent: 50,
      floorElevationMm: DEFAULT_FLOOR_ELEVATION_MM,
      ceilingHeightMm: DEFAULT_CEILING_HEIGHT_MM,
    };
    set({
      tileZones: [...tileZones, newZone],
      drawRectStart: null,
      toolMode: 'select',
      selectedTileZoneId: id,
    });
  },

  deleteTileZone: (id) =>
    set((state) => ({
      tileZones: state.tileZones.filter((zone) => zone.id !== id),
      selectedTileZoneId: state.selectedTileZoneId === id ? null : state.selectedTileZoneId,
    })),

  selectTileZone: (id) =>
    set((state) => ({
      selectedTileZoneId: id,
      tileZoneFocusNonce: id ? state.tileZoneFocusNonce + 1 : state.tileZoneFocusNonce,
    })),

  updateTileZoneName: (id, name) =>
    set((state) => ({
      tileZones: state.tileZones.map((zone) => (zone.id === id ? { ...zone, name } : zone)),
    })),

  updateTileZoneElevation: (id, elevation) =>
    set((state) => ({
      tileZones: state.tileZones.map((zone) => {
        if (zone.id !== id) return zone;
        return {
          ...zone,
          floorElevationMm: elevation.floorElevationMm !== undefined ? elevation.floorElevationMm : zone.floorElevationMm,
          ceilingHeightMm:
            elevation.ceilingHeightMm !== undefined ? Math.max(1, elevation.ceilingHeightMm) : zone.ceilingHeightMm,
        };
      }),
    })),

  updateTileZoneVertex: (zoneId, vertexIdx, pt) => {
    const { tileZones } = get();
    const updated = tileZones.map((zone) => {
      if (zone.id !== zoneId) return zone;
      const originalPoints = zone.polygon.points;
      const points = isAxisAlignedRect(originalPoints)
        ? resizeRectFromCorner(originalPoints, vertexIdx, pt)
        : originalPoints.map((point, i) => (i === vertexIdx ? pt : point));
      return { ...zone, polygon: { points } };
    });
    set({ tileZones: updated });
  },

  insertTileZoneVertex: (zoneId, afterIndex, pt) => {
    const { tileZones } = get();
    const updated = tileZones.map((zone) => {
      if (zone.id !== zoneId) return zone;
      const points = [...zone.polygon.points];
      points.splice(afterIndex + 1, 0, pt);
      return { ...zone, polygon: { points } };
    });
    set({ tileZones: updated });
  },

  updateTileGrid: (id, grid) => {
    const { tileZones } = get();
    set({
      tileZones: tileZones.map((zone) => {
        if (zone.id !== id) return zone;
        return {
          ...zone,
          tileWidthMm: grid.tileWidthMm !== undefined ? Math.max(1, grid.tileWidthMm) : zone.tileWidthMm,
          tileLengthMm: grid.tileLengthMm !== undefined ? Math.max(1, grid.tileLengthMm) : zone.tileLengthMm,
          groutMm: grid.groutMm !== undefined ? Math.max(0, grid.groutMm) : zone.groutMm,
          brickOffsetPercent:
            grid.brickOffsetPercent !== undefined
              ? Math.max(0, Math.min(100, grid.brickOffsetPercent))
              : zone.brickOffsetPercent,
        };
      }),
    });
  },

  updateTileLayout: (id, layout) => {
    const { tileZones } = get();
    set({
      tileZones: tileZones.map((zone) => (zone.id === id ? { ...zone, layout } : zone)),
    });
  },

  setTileGridOffset: (id, offset) => {
    const { tileZones } = get();
    set({
      tileZones: tileZones.map((zone) =>
        zone.id === id ? { ...zone, gridOffsetXMm: offset.x, gridOffsetYMm: offset.y } : zone,
      ),
    });
  },

  setTileGridRotation: (id, rotationDeg) => {
    const { tileZones } = get();
    set({
      tileZones: tileZones.map((zone) =>
        zone.id === id ? { ...zone, gridRotationDeg: normalizeRotation(rotationDeg) } : zone,
      ),
    });
  },

  closeCeilingZone: () => {
    const { drawingPoints, ceilingZones } = get();
    if (drawingPoints.length < 3) {
      set({ drawingPoints: [] });
      return;
    }
    const zone = createCeilingZone({ points: drawingPoints }, ceilingZones.length, ceilingZoneCounter++);
    set({
      ceilingZones: [...ceilingZones, zone],
      drawingPoints: [],
      toolMode: 'select',
      selectedCeilingZoneId: zone.id,
    });
  },

  finishDrawCeilingRect: (pt) => {
    const { drawRectStart, ceilingZones } = get();
    if (!drawRectStart) return;
    if (Math.abs(pt.x - drawRectStart.x) < 2 || Math.abs(pt.y - drawRectStart.y) < 2) {
      set({ drawRectStart: null, toolMode: 'select' });
      return;
    }
    const zone = createCeilingZone(rectPolygon(drawRectStart, pt), ceilingZones.length, ceilingZoneCounter++);
    set({
      ceilingZones: [...ceilingZones, zone],
      drawRectStart: null,
      toolMode: 'select',
      selectedCeilingZoneId: zone.id,
    });
  },

  deleteCeilingZone: (id) =>
    set((state) => ({
      ceilingZones: state.ceilingZones.filter((zone) => zone.id !== id),
      selectedCeilingZoneId: state.selectedCeilingZoneId === id ? null : state.selectedCeilingZoneId,
    })),

  selectCeilingZone: (id) =>
    set((state) => ({
      selectedCeilingZoneId: id,
      ceilingZoneFocusNonce: id ? state.ceilingZoneFocusNonce + 1 : state.ceilingZoneFocusNonce,
    })),

  updateCeilingZone: (id, patch) =>
    set((state) => ({
      ceilingZones: state.ceilingZones.map((zone) =>
        zone.id === id ? sanitizeCeilingPatch(patch as Record<string, unknown>, zone) : zone,
      ),
    })),

  updateCeilingZoneVertex: (zoneId, vertexIdx, pt) =>
    set((state) => ({
      ceilingZones: state.ceilingZones.map((zone) => {
        if (zone.id !== zoneId) return zone;
        const originalPoints = zone.polygon.points;
        const points = isAxisAlignedRect(originalPoints)
          ? resizeRectFromCorner(originalPoints, vertexIdx, pt)
          : originalPoints.map((point, i) => (i === vertexIdx ? pt : point));
        return { ...zone, polygon: { points } };
      }),
    })),

  insertCeilingZoneVertex: (zoneId, afterIndex, pt) =>
    set((state) => ({
      ceilingZones: state.ceilingZones.map((zone) => {
        if (zone.id !== zoneId) return zone;
        const points = [...zone.polygon.points];
        points.splice(afterIndex + 1, 0, pt);
        return { ...zone, polygon: { points } };
      }),
    })),

  toggleProfileStockLength: (key, lengthMm, enabled) =>
    set((state) => {
      const current = state.profileStock[key] ?? {
        enabledLengthsMm: [...PROFILE_CATALOG[key].stockLengthsMm],
        manualQuantities: null,
      };
      const without = current.enabledLengthsMm.filter((l) => l !== lengthMm);
      const enabledLengthsMm = enabled ? [...without, lengthMm].sort((a, b) => a - b) : without;
      // Never let the last length be switched off — there'd be nothing left to buy.
      if (enabledLengthsMm.length === 0) return {};
      return { profileStock: { ...state.profileStock, [key]: { ...current, enabledLengthsMm } } };
    }),

  setProfileStockQuantity: (key, lengthMm, quantity, seed) =>
    set((state) => {
      const current = state.profileStock[key] ?? {
        enabledLengthsMm: [...PROFILE_CATALOG[key].stockLengthsMm],
        manualQuantities: null,
      };
      const base: Record<string, number> =
        current.manualQuantities ??
        Object.fromEntries(Object.entries(seed).map(([length, qty]) => [String(length), qty]));
      const qty = Number.isFinite(quantity) ? Math.max(0, Math.floor(quantity)) : 0;
      return {
        profileStock: {
          ...state.profileStock,
          [key]: { ...current, manualQuantities: { ...base, [String(lengthMm)]: qty } },
        },
      };
    }),

  resetProfileStock: (key) =>
    set((state) => {
      const current = state.profileStock[key];
      if (!current) return {};
      return { profileStock: { ...state.profileStock, [key]: { ...current, manualQuantities: null } } };
    }),

  importExtractedFloorPlan: (raw) => {
    const { background } = get();
    if (!background || background.kind !== 'image') return;
    const { walls, openings } = convertExtractedFloorPlan(
      raw,
      { x: background.x, y: background.y },
      background.mmPerPixel,
    );
    set({ walls, openings, selectedWallIds: [], selectedOpeningId: null });
  },

  clearFloorPlanGeometry: () =>
    set({ walls: [], openings: [], selectedWallIds: [], selectedOpeningId: null }),

  addWall: (a, b) => {
    if (distanceMm(a, b) < MIN_WALL_LENGTH_MM) return;
    const { walls } = get();
    const id = `wall-manual-${Date.now()}-${manualWallCounter++}`;
    set({ walls: [...walls, { id, a, b, thicknessMm: 150 }], selectedWallIds: [id] });
  },

  deleteWall: (id) => get().deleteWalls([id]),

  deleteWalls: (ids) => {
    const { walls, openings, selectedWallIds } = get();
    const gone = new Set(ids);
    set({
      walls: walls.filter((wall) => !gone.has(wall.id)),
      openings: openings.filter((opening) => !gone.has(opening.wallId)),
      selectedWallIds: selectedWallIds.filter((id) => !gone.has(id)),
    });
  },

  selectWall: (id, additive = false) => {
    const { selectedWallIds } = get();
    if (id === null) {
      set({ selectedWallIds: [] });
    } else if (additive) {
      set({
        selectedWallIds: selectedWallIds.includes(id) ? selectedWallIds.filter((other) => other !== id) : [...selectedWallIds, id],
        selectedOpeningId: null,
      });
    } else {
      set({ selectedWallIds: [id], selectedOpeningId: null });
    }
  },

  selectAllWalls: () => set({ selectedWallIds: get().walls.map((wall) => wall.id), selectedOpeningId: null }),

  updateWallEndpoint: (id, end, pt) => {
    const { walls } = get();
    set({
      walls: walls.map((wall) => (wall.id === id ? { ...wall, [end]: pt } : wall)),
    });
  },

  updateWallThickness: (id, thicknessMm) => get().updateWallsThickness([id], thicknessMm),

  updateWallsThickness: (ids, thicknessMm) => {
    const { walls } = get();
    if (!Number.isFinite(thicknessMm) || thicknessMm <= 0) return;
    const chosen = new Set(ids);
    set({
      walls: walls.map((wall) => (chosen.has(wall.id) ? { ...wall, thicknessMm } : wall)),
    });
  },

  endDrawWall: () => set({ drawWallStart: null }),

  updateWallsMaterial: (ids, material) => {
    const chosen = new Set(ids);
    const nominal = material ? MASONRY[material].thicknessMm : undefined;
    set({
      walls: get().walls.map((wall) =>
        chosen.has(wall.id)
          ? { ...wall, material: material ?? undefined, lambda: undefined, ...(nominal ? { thicknessMm: nominal } : {}) }
          : wall,
      ),
    });
  },

  updateWallsLambda: (ids, lambda) => {
    if (lambda !== undefined && !isValidLambda(lambda)) return;
    const chosen = new Set(ids);
    set({ walls: get().walls.map((wall) => (chosen.has(wall.id) ? { ...wall, lambda } : wall)) });
  },

  addWallInsulationLayer: (wallIds, material, thicknessMm, lambda) => {
    if (!Number.isFinite(thicknessMm) || thicknessMm <= 0) return;
    if (lambda !== undefined && !isValidLambda(lambda)) return;
    const { walls } = get();
    const chosen = new Set(wallIds);
    set({
      walls: walls.map((wall) => {
        if (!chosen.has(wall.id)) return wall;
        const layer: InsulationLayer = { id: `ins-${Date.now()}-${insulationLayerCounter++}`, material, thicknessMm, ...(lambda !== undefined ? { lambda } : {}) };
        const side = wall.insulation?.side ?? outwardSide(wall, walls);
        return { ...wall, insulation: { side, layers: [...(wall.insulation?.layers ?? []), layer] } };
      }),
    });
  },

  updateWallInsulationLayer: (wallId, layerId, patch) => {
    if (patch.thicknessMm !== undefined && (!Number.isFinite(patch.thicknessMm) || patch.thicknessMm <= 0)) return;
    if (patch.lambda !== undefined && !isValidLambda(patch.lambda)) return;
    // Another material starts from its own typical λ, unless one is given along with it.
    const change = patch.material !== undefined && !('lambda' in patch) ? { ...patch, lambda: undefined } : patch;
    const { walls } = get();
    set({
      walls: walls.map((wall) =>
        wall.id === wallId && wall.insulation
          ? { ...wall, insulation: { ...wall.insulation, layers: wall.insulation.layers.map((layer) => (layer.id === layerId ? { ...layer, ...change } : layer)) } }
          : wall,
      ),
    });
  },

  moveWallInsulationLayer: (wallId, layerId, direction) => {
    const { walls } = get();
    set({
      walls: walls.map((wall) => {
        if (wall.id !== wallId || !wall.insulation) return wall;
        const layers = [...wall.insulation.layers];
        const from = layers.findIndex((layer) => layer.id === layerId);
        const to = from + direction;
        if (from < 0 || to < 0 || to >= layers.length) return wall;
        [layers[from], layers[to]] = [layers[to], layers[from]];
        return { ...wall, insulation: { ...wall.insulation, layers } };
      }),
    });
  },

  removeWallInsulationLayer: (wallId, layerId) => {
    const { walls } = get();
    set({
      walls: walls.map((wall) => {
        if (wall.id !== wallId || !wall.insulation) return wall;
        const layers = wall.insulation.layers.filter((layer) => layer.id !== layerId);
        return { ...wall, insulation: layers.length > 0 ? { ...wall.insulation, layers } : undefined };
      }),
    });
  },

  flipWallInsulationSide: (wallIds) => {
    const { walls } = get();
    const chosen = new Set(wallIds);
    set({
      walls: walls.map((wall) =>
        chosen.has(wall.id) && wall.insulation ? { ...wall, insulation: { ...wall.insulation, side: wall.insulation.side === 1 ? -1 : 1 } } : wall,
      ),
    });
  },

  clearWallInsulation: (wallIds) => {
    const { walls } = get();
    const chosen = new Set(wallIds);
    set({
      walls: walls.map((wall) => {
        if (!chosen.has(wall.id)) return wall;
        return { ...wall, insulation: undefined };
      }),
    });
  },

  startDrawWall: (pt) => set({ drawWallStart: pt }),

  finishDrawWall: (pt) => {
    const { drawWallStart, walls } = get();
    if (!drawWallStart) return;
    if (distanceMm(drawWallStart, pt) < MIN_WALL_LENGTH_MM) {
      set({ drawWallStart: null });
      return;
    }
    const id = `wall-manual-${Date.now()}-${manualWallCounter++}`;
    set({
      walls: [...walls, { id, a: drawWallStart, b: pt, thicknessMm: 150 }],
      // Chains onto the point just placed, so an outline of connected walls can be drawn
      // as one continuous click-click-click rather than re-arming the tool each segment.
      drawWallStart: pt,
      selectedWallIds: [id],
    });
  },

  updateConstruction: (patch) => set({ construction: applyConstructionPatch(get().construction, patch) }),

  updateDrawingSheet: (patch) => {
    const current = get().drawingSheet;
    set({
      drawingSheet: {
        ...current,
        ...patch,
        titleBlock: { ...current.titleBlock, ...patch.titleBlock },
      },
    });
  },

  addOpening: (wallId, kind, positionFraction = 0.5, swingSide) => {
    const { walls, openings } = get();
    if (!walls.some((wall) => wall.id === wallId)) return;
    const id = `opening-manual-${Date.now()}-${manualOpeningCounter++}`;
    const widthMm = DEFAULT_OPENING_WIDTH_MM[kind];
    set({
      openings: [
        ...openings,
        {
          id,
          kind,
          wallId,
          positionFraction: Number.isFinite(positionFraction) ? Math.max(0, Math.min(1, positionFraction)) : 0.5,
          widthMm,
          // A door opens toward the side it was placed from; a window has no swing.
          ...(kind === 'door' && swingSide ? { swingSide } : {}),
        },
      ],
      selectedOpeningId: id,
      selectedWallIds: [],
    });
  },

  deleteOpening: (id) => {
    const { openings, selectedOpeningId } = get();
    set({
      openings: openings.filter((opening) => opening.id !== id),
      selectedOpeningId: selectedOpeningId === id ? null : selectedOpeningId,
    });
  },

  selectOpening: (id) => set({ selectedOpeningId: id, selectedWallIds: id ? [] : get().selectedWallIds }),

  setCheckedOpeningIds: (ids) => set({ checkedOpeningIds: ids }),

  setShowRoomHeatLoss: (show) => set({ showRoomHeatLoss: show }),

  updateRoomDefinition: (anchor, patch, id) => {
    if (patch.temperatureC !== undefined && patch.temperatureC !== null && !isValidRoomTemperature(patch.temperatureC)) return;
    if (patch.kind !== undefined && patch.kind !== null && !isRoomKind(patch.kind)) return;
    for (const airflow of [patch.requiredSupplyM3h, patch.requiredExtractM3h]) {
      if (airflow !== undefined && airflow !== null && !isValidRoomAirflow(airflow)) return;
    }
    if (!Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) return;
    const clean = { ...patch, ...(patch.name !== undefined ? { name: patch.name.slice(0, ROOM_NAME_MAX) } : {}) };
    const { roomDefinitions } = get();
    if (id && roomDefinitions.some((definition) => definition.id === id)) {
      set({ roomDefinitions: roomDefinitions.map((definition) => (definition.id === id ? { ...definition, ...clean } : definition)) });
      return;
    }
    const created: RoomDefinition = { id: `room-${Date.now()}-${roomCounter++}`, name: '', temperatureC: null, ...clean, anchor: { x: anchor.x, y: anchor.y } };
    set({ roomDefinitions: [...roomDefinitions, created] });
  },

  deleteRoomDefinition: (id) => set({ roomDefinitions: get().roomDefinitions.filter((definition) => definition.id !== id) }),

  selectRoomAt: (point) => set({ selectedRoomPoint: point ? { x: point.x, y: point.y } : null }),

  setShowRooms: (show) => set({ showRooms: show }),
  setShowAxonometric: (show) => set({ showAxonometric: show }),
  setWallOrthoSnap: (on) => set({ wallOrthoSnap: on }),

  updateOpeningPosition: (id, positionFraction) => {
    const { openings } = get();
    const clamped = Math.max(0, Math.min(1, positionFraction));
    set({
      openings: openings.map((opening) => (opening.id === id ? { ...opening, positionFraction: clamped } : opening)),
    });
  },

  updateOpeningWidth: (id, widthMm) => {
    const { openings } = get();
    if (!Number.isFinite(widthMm) || widthMm <= 0) return;
    set({
      openings: openings.map((opening) => (opening.id === id ? { ...opening, widthMm } : opening)),
    });
  },

  updateOpeningKind: (id, kind) => {
    const { openings } = get();
    set({
      // The standard height and sill differ between a door and a window, so a change of kind
      // starts from the new kind's own; a window has no swing to keep.
      openings: openings.map((opening) =>
        opening.id === id && opening.kind !== kind
          ? { ...opening, kind, heightMm: undefined, sillMm: undefined, swingSide: undefined, hinge: undefined, doorType: undefined, exterior: undefined }
          : opening,
      ),
    });
  },

  updateOpeningDimensions: (id, patch) => {
    const heightOk = patch.heightMm === undefined || (Number.isFinite(patch.heightMm) && patch.heightMm > 0);
    const sillOk = patch.sillMm === undefined || (Number.isFinite(patch.sillMm) && patch.sillMm >= 0);
    if (!heightOk || !sillOk) return;
    const { openings } = get();
    set({ openings: openings.map((opening) => (opening.id === id ? { ...opening, ...patch } : opening)) });
  },

  updateOpeningsUw: (ids, uw) => {
    if (uw !== undefined && !isValidUw(uw)) return;
    const chosen = new Set(ids);
    set({ openings: get().openings.map((opening) => (chosen.has(opening.id) ? { ...opening, uw } : opening)) });
  },

  updateOpeningExterior: (id, exterior) => {
    set({ openings: get().openings.map((opening) => (opening.id === id && opening.kind === 'door' ? { ...opening, exterior } : opening)) });
  },

  addSkylight: (position) => {
    const { skylights } = get();
    const id = `skylight-${Date.now()}-${skylightCounter++}`;
    set({
      skylights: [...skylights, { id, name: `${DEFAULT_SKYLIGHT_NAME} ${skylights.length + 1}`, ...DEFAULT_SKYLIGHT_SIZE_MM, ...(position ? { position: { x: position.x, y: position.y } } : {}) }],
    });
  },

  updateSkylight: (id, patch) => {
    if (patch.widthMm !== undefined && !(Number.isFinite(patch.widthMm) && patch.widthMm > 0)) return;
    if (patch.heightMm !== undefined && !(Number.isFinite(patch.heightMm) && patch.heightMm > 0)) return;
    if (patch.position !== undefined && !(Number.isFinite(patch.position.x) && Number.isFinite(patch.position.y))) return;
    set({ skylights: get().skylights.map((skylight) => (skylight.id === id ? { ...skylight, ...patch } : skylight)) });
  },

  deleteSkylights: (ids) => {
    const gone = new Set(ids);
    set({ skylights: get().skylights.filter((skylight) => !gone.has(skylight.id)) });
  },

  updateSkylightsUw: (ids, uw) => {
    if (uw !== undefined && !isValidUw(uw)) return;
    const chosen = new Set(ids);
    set({ skylights: get().skylights.map((skylight) => (chosen.has(skylight.id) ? { ...skylight, uw } : skylight)) });
  },

  setShowFurniture: (show) => set({ showFurniture: show }),
  setShowRoomOverlay: (show) => set({ showRoomOverlay: show }),
  setShowGrid: (show) => set({ showGrid: show }),

  switchFloor: (floorId) => {
    const state = get();
    if (floorId === state.activeFloorId || !state.floors.some((floor) => floor.id === floorId)) return;
    const saved = partializeStoreState(state);
    const { [floorId]: incoming, ...others } = state.otherFloorData;
    // Load the other floor exactly as a saved project is loaded, so everything derived from
    // its drawing — spirals, lengths, routes — is rebuilt the same way.
    const loaded = mergePersistedStoreState(
      { ...saved, ...(incoming ?? emptyFloorData()), activeFloorId: floorId, otherFloorData: { ...others, [state.activeFloorId]: pickFloorData(saved as unknown as Record<string, unknown>) } },
      state,
    );
    set({ ...loaded, designMode: state.designMode, toolMode: 'select' });
  },

  addFloor: (where) => {
    const { floors } = get();
    const levels = floors.map((floor) => floor.level);
    const level = where === 'above' ? Math.max(...levels) + 1 : Math.min(...levels) - 1;
    const floor: Floor = { id: `floor-${Date.now()}-${floorCounter++}`, level };
    set({ floors: [...floors, floor].sort((a, b) => a.level - b.level) });
    get().switchFloor(floor.id);
  },

  renameFloor: (floorId, name) =>
    set({
      floors: get().floors.map((floor) => {
        if (floor.id !== floorId) return floor;
        const { name: _previous, ...rest } = floor;
        void _previous;
        return name.trim() ? { ...rest, name } : rest;
      }),
    }),

  setFloorHeated: (floorId, heated) =>
    set({ floors: get().floors.map((floor) => (floor.id === floorId ? { ...floor, heated } : floor)) }),

  deleteFloor: (floorId) => {
    const { floors, activeFloorId } = get();
    const doomed = floors.find((floor) => floor.id === floorId);
    if (!doomed || floors.length <= 1) return;
    if (floorId === activeFloorId) {
      // Step onto the nearest floor first, so there's always one being worked on.
      const nearest = floors
        .filter((floor) => floor.id !== floorId)
        .sort((a, b) => Math.abs(a.level - doomed.level) - Math.abs(b.level - doomed.level) || b.level - a.level)[0];
      get().switchFloor(nearest.id);
    }
    // Close the gap: the floors above it come down a level (or those below come up, for a basement).
    const remaining = get()
      .floors.filter((floor) => floor.id !== floorId)
      .map((floor) => {
        if (doomed.level >= 0 && floor.level > doomed.level) return { ...floor, level: floor.level - 1 };
        if (doomed.level < 0 && floor.level < doomed.level) return { ...floor, level: floor.level + 1 };
        return floor;
      });
    const { [floorId]: _gone, ...otherFloorData } = get().otherFloorData;
    void _gone;
    set({ floors: remaining, otherFloorData });
  },

  startPlacingFurniture: (kind) =>
    set({
      furnitureKindToPlace: kind,
      toolMode: 'placeFurniture',
      drawingPoints: [],
      drawRectStart: null,
      drawWallStart: null,
      routing: null,
      ductRouting: null,
      plumbingRouting: null,
    }),

  placeFurnitureAt: (position) => {
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) return;
    const { furniture, furnitureKindToPlace: kind, furnitureFocusNonce } = get();
    const id = `furniture-${Date.now()}-${furnitureCounter++}`;
    const item: FurnitureItem = {
      id,
      kind,
      name: '',
      position: { x: position.x, y: position.y },
      ...DEFAULT_FURNITURE_SIZE_MM[kind],
      rotationDeg: 0,
    };
    set({ furniture: [...furniture, item], selectedFurnitureId: id, furnitureFocusNonce: furnitureFocusNonce + 1 });
  },

  selectFurniture: (id) => set({ selectedFurnitureId: id, furnitureFocusNonce: get().furnitureFocusNonce + 1 }),

  updateFurniture: (id, patch) => {
    if (patch.position !== undefined && !(Number.isFinite(patch.position.x) && Number.isFinite(patch.position.y))) return;
    if (patch.widthMm !== undefined && !Number.isFinite(patch.widthMm)) return;
    if (patch.depthMm !== undefined && !Number.isFinite(patch.depthMm)) return;
    if (patch.rotationDeg !== undefined && !Number.isFinite(patch.rotationDeg)) return;
    const clean: Partial<FurnitureItem> = { ...patch };
    if (patch.widthMm !== undefined) clean.widthMm = clampFurnitureSize(patch.widthMm);
    if (patch.depthMm !== undefined) clean.depthMm = clampFurnitureSize(patch.depthMm);
    if (patch.rotationDeg !== undefined) clean.rotationDeg = normalizeRotationDeg(patch.rotationDeg);
    set({ furniture: get().furniture.map((item) => (item.id === id ? { ...item, ...clean } : item)) });
  },

  deleteFurniture: (id) => {
    const { furniture, selectedFurnitureId } = get();
    set({
      furniture: furniture.filter((item) => item.id !== id),
      selectedFurnitureId: selectedFurnitureId === id ? null : selectedFurnitureId,
    });
  },

  duplicateFurniture: (id) => {
    const { furniture, furnitureFocusNonce } = get();
    const source = furniture.find((item) => item.id === id);
    if (!source) return;
    const copyId = `furniture-${Date.now()}-${furnitureCounter++}`;
    // Offset diagonally so the copy is visibly separate and can be grabbed.
    const offset = Math.min(source.widthMm, source.depthMm) / 2 + 100;
    const copy: FurnitureItem = { ...source, id: copyId, position: { x: source.position.x + offset, y: source.position.y + offset } };
    set({ furniture: [...furniture, copy], selectedFurnitureId: copyId, furnitureFocusNonce: furnitureFocusNonce + 1 });
  },

  updateOpeningSwing: (id, patch) => {
    const { openings } = get();
    set({ openings: openings.map((opening) => (opening.id === id && opening.kind === 'door' ? { ...opening, ...patch } : opening)) });
  },

  updateOpeningDoorType: (id, doorType) => {
    if (!DOOR_TYPES.includes(doorType)) return;
    const { openings } = get();
    set({
      openings: openings.map((opening) =>
        opening.id === id && opening.kind === 'door' ? { ...opening, doorType: doorType === 'swing' ? undefined : doorType } : opening,
      ),
    });
  },
  };
};

const persistOptions: PersistOptions<StoreState, PersistedStoreState> = {
  name: UFH_STORE_STORAGE_KEY,
  storage: createJSONStorage(() => localStorage),
  partialize: partializeStoreState,
  merge: (persistedState, currentState) => mergePersistedStoreState(persistedState, currentState),
};

export const createUfhStore = () =>
  create<StoreState>()(persist<StoreState, [], [], PersistedStoreState>(createStoreState, persistOptions));

export const useStore = createUfhStore();
