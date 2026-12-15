import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Opening, Wall } from '../../types';
import Konva from 'konva';
import { Arrow, Circle, Layer, Line, Rect, Stage, Text } from 'react-konva';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../state/store';
import { getSpiralStubs, roundPathCorners } from '../../geometry/spiral';
import { mm2ToSquareMeters } from '../../geometry/length';
import {
  leaderBendRadiusMm,
  leaderPairPitchMm,
  computeLeaderPreviewPath,
  getIncomingLegDirection,
  getStubExitDirection,
  midpoint,
  offsetPolyline,
  snapElbowPoint,
  snapFirstLegPoint,
} from '../../geometry/manualRouting';
import DxfLayer from './DxfLayer';
import ImageLayer from './ImageLayer';
import LeaderLayer from './LeaderLayer';
import ManifoldLayer from './ManifoldLayer';
import MeasureLayer from './MeasureLayer';
import ZoneLayer from './ZoneLayer';
import VentLayer from './VentLayer';
import VentZoneLayer from './VentZoneLayer';
import PlumbingLayer from './PlumbingLayer';
import ElectricalLayer from './ElectricalLayer';
import TileLayer from './TileLayer';
import CeilingLayer from './CeilingLayer';
import WallLayer from './WallLayer';
import FurnitureLayer, { FurnitureHandlesLayer } from './FurnitureLayer';
import GridLayer from './GridLayer';
import FloorBelowLayer from './FloorBelowLayer';
import { FURNITURE_KINDS, type FurnitureKind } from '../../types';
import { canvas } from '../../theme';
import { getDuctIncomingDirection, snapFirstDuctPoint } from '../../geometry/ductRouting';
import { WALL_SNAP_RADIUS_PX, wallEndPoint } from '../../geometry/wallSnap';
import { DEFAULT_OPENING_WIDTH_MM, DEFAULT_SKYLIGHT_SIZE_MM, placeOpeningOnWall } from '../../geometry/openingPlacement';
import SkylightLayer from './SkylightLayer';
import RoomHeatLossLayer from './RoomHeatLossLayer';
import RoomsLayer from './RoomsLayer';
import { HeatRoomLabelsLayer, RoomOutlinesLayer, VentRoomLabelsLayer } from './RoomOverlayLayer';
import { detectRooms, roomAt } from '../../geometry/rooms';
import { DUCT_CORNER_RADIUS_MM, generateZigzagPath } from '../../geometry/zigzag';
import { findPlumbingConnectionHit } from '../../geometry/plumbingRouting';

const PANEL_WIDTH = 320;
/** A wall point clicked within this many screen pixels of an existing wall end snaps onto it. */
/** A door or window is placed on a wall when the pointer is within this many screen pixels of it. */
const OPENING_PLACE_TOLERANCE_PX = 14;
const TOP_TOOLBAR_HEIGHT = 44;
const ZOOM_FACTOR = 1.15;

export default function Canvas() {
  const { t } = useTranslation();
  const stageRef = useRef<Konva.Stage>(null);
  const [viewport, setViewport] = useState({
    width: Math.max(window.innerWidth - PANEL_WIDTH, 320),
    height: window.innerHeight - TOP_TOOLBAR_HEIGHT,
  });
  // Live mouse position for rect-zone preview (in stage/world coords)
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);
  // Where the pointer was on the last background-pan tick (world coords), so each move
  // applies only its own increment; null whenever no pan drag is in progress.
  const backgroundPanFromRef = useRef<{ x: number; y: number } | null>(null);
  // Held while drawing a plumbing pipe (which is otherwise free-angle) to lock the next
  // point onto a horizontal/vertical line from the previous one, the same way a duct's or
  // leader's click always snaps. Tracked globally rather than off the click event itself,
  // so the live preview can lock too, not just the point that finally gets committed.
  const [isShiftHeld, setIsShiftHeld] = useState(false);
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Shift') setIsShiftHeld(true);
    };
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift') setIsShiftHeld(false);
    };
    // A window blur (e.g. Alt-Tab while Shift is held) never fires its own keyup, so the
    // lock would otherwise stick on until the next Shift press-and-release.
    const handleBlur = () => setIsShiftHeld(false);

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, []);

  const {
    background,
    zones,
    selectedZoneId,
    manifolds,
    designMode,
    distributionBoxes,
    deflectors,
    ventZones,
    selectedVentZoneId,
    ductDiameterMm,
    ductRouting,
    waterSources,
    sewerConnections,
    fixtures,
    plumbingRouting,
    electricalDevices,
    electricalCircuits,
    tileZones,
    selectedTileZoneId,
    ceilingZones,
    selectedCeilingZoneId,
    showCeilingBoards,
    showCeilingGrid,
    walls,
    openings,
    selectedWallIds,
    selectedOpeningId,
    checkedOpeningIds,
    drawWallStart,
    toolMode,
    drawingPoints,
    drawRectStart,
    routing,
    calibration,
    measurement,
    pxPerMm,
    stageX,
    stageY,
    addDrawingPoint,
    closeZone,
    closeVentZone,
    closeTileZone,
    closeCeilingZone,
    startDrawRect,
    finishDrawRect,
    finishDrawVentRect,
    finishDrawTileRect,
    finishDrawCeilingRect,
    startDrawWall,
    finishDrawWall,
    addRoutePoint,
    placeManifoldAt,
    placeDeflectorAt,
    addDuctRoutePoint,
    placeDistributionBoxAt,
    placeFixtureAt,
    placeWaterSourceAt,
    placeSewerConnectionAt,
    addPlumbingRoutePoint,
    placeElectricalDeviceAt,
    addCalibrationPoint,
    addMeasurePoint,
    setStageTransform,
    selectZone,
    selectManifold,
    selectDeflector,
    selectDistributionBox,
    selectVentZone,
    selectWaterSource,
    selectSewerConnection,
    selectFixture,
    setToolMode,
    moveBackground,
    skylights,
    addOpening,
    addSkylight,
    showRoomHeatLoss,
    showRooms,
    selectRoomAt,
    furniture,
    selectedFurnitureId,
    furnitureKindToPlace,
    showGrid,
    showRoomOverlay,
    showFurniture,
    placeFurnitureAt,
    selectFurniture,
    floors,
    activeFloorId,
    otherFloorData,
  } = useStore();

  // The walls of the floor directly below this one, shown faintly to draw over.
  const floorBelowWalls = useMemo(() => {
    const active = floors.find((floor) => floor.id === activeFloorId);
    const below = active ? floors.find((floor) => floor.level === active.level - 1) : undefined;
    const walls = below ? otherFloorData[below.id]?.walls : undefined;
    return Array.isArray(walls) ? (walls as Wall[]) : [];
  }, [floors, activeFloorId, otherFloorData]);

  const furnitureLabels = useMemo(
    () => Object.fromEntries(FURNITURE_KINDS.map((kind) => [kind, t(`furniture.kinds.${kind}`)])) as Record<FurnitureKind, string>,
    [t],
  );

  useEffect(() => {
    const handleResize = () => {
      setViewport({
        width: Math.max(window.innerWidth - PANEL_WIDTH, 320),
        height: window.innerHeight - TOP_TOOLBAR_HEIGHT,
      });
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // The view isn't part of the design, so a reloaded project arrives with no camera. Frame
  // whatever it contains once, on mount, rather than dropping the user at a fixed zoom
  // where a drawing measured in metres of millimetres could sit far off-screen.
  const fitViewToContent = useStore((state) => state.fitViewToContent);
  useEffect(() => {
    fitViewToContent(viewport.width, viewport.height);
    // Deliberately mount-only: refitting on every change would fight the user's own panning.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const getPointerPos = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return null;

    const position = stage.getPointerPosition();
    if (!position) return null;

    return {
      // Screen pixels back to drawing millimetres — the only direction this conversion
      // ever runs outside the Konva transform itself.
      x: (position.x - stageX) / pxPerMm,
      y: (position.y - stageY) / pxPerMm,
    };
  }, [pxPerMm, stageX, stageY]);

  // The rooms the walls enclose, for selecting one with a click.
  const rooms = useMemo(() => (designMode === 'construction' ? detectRooms(walls) : []), [designMode, walls]);

  // Where a door or window would go if clicked now, shown as a preview while its tool is active.
  const openingPreview = useMemo<Opening | null>(() => {
    if ((toolMode !== 'placeDoor' && toolMode !== 'placeWindow') || !mousePos) return null;
    const kind = toolMode === 'placeDoor' ? 'door' : 'window';
    const placement = placeOpeningOnWall(walls, mousePos, DEFAULT_OPENING_WIDTH_MM[kind], OPENING_PLACE_TOLERANCE_PX / pxPerMm);
    if (!placement) return null;
    return {
      id: 'preview',
      kind,
      wallId: placement.wallId,
      positionFraction: placement.positionFraction,
      widthMm: DEFAULT_OPENING_WIDTH_MM[kind],
      ...(kind === 'door' ? { swingSide: placement.side } : {}),
    };
  }, [toolMode, mousePos, walls, pxPerMm]);

  // Where the wall being drawn would end now: the pointer, or the wall end it would snap to.
  // Snapped to 90° unless that is switched off — or Shift is held, which draws at any angle meanwhile.
  const wallOrthoSnap = useStore((state) => state.wallOrthoSnap);
  const orthoWalls = wallOrthoSnap !== isShiftHeld;
  const wallPreviewEnd = mousePos
    ? wallEndPoint(drawWallStart, mousePos, walls, WALL_SNAP_RADIUS_PX / pxPerMm, orthoWalls)
    : { x: 0, y: 0 };

  // Panning with the middle mouse button, in any tool: the plan follows the pointer while the button is held.
  const viewRef = useRef({ pxPerMm, stageX, stageY });
  viewRef.current = { pxPerMm, stageX, stageY };
  const [middlePanning, setMiddlePanning] = useState(false);
  useEffect(() => {
    const container = stageRef.current?.container();
    if (!container) return;
    let from: { x: number; y: number; stageX: number; stageY: number } | null = null;
    const down = (event: PointerEvent) => {
      if (event.button !== 1) return;
      // No browser autoscroll, and no tool acting on the press.
      event.preventDefault();
      event.stopPropagation();
      from = { x: event.clientX, y: event.clientY, stageX: viewRef.current.stageX, stageY: viewRef.current.stageY };
      setMiddlePanning(true);
    };
    const move = (event: PointerEvent) => {
      if (!from) return;
      setStageTransform(viewRef.current.pxPerMm, from.stageX + event.clientX - from.x, from.stageY + event.clientY - from.y);
    };
    const up = (event: PointerEvent) => {
      if (!from || event.button !== 1) return;
      from = null;
      setMiddlePanning(false);
    };
    // A middle click on a page would otherwise start the browser's autoscroll (or open a link).
    const noAuxClick = (event: MouseEvent) => {
      if (event.button !== 1) return;
      event.preventDefault();
      event.stopPropagation();
    };
    container.addEventListener('pointerdown', down, { capture: true });
    container.addEventListener('mousedown', noAuxClick, { capture: true });
    container.addEventListener('auxclick', noAuxClick);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      container.removeEventListener('pointerdown', down, { capture: true });
      container.removeEventListener('mousedown', noAuxClick, { capture: true });
      container.removeEventListener('auxclick', noAuxClick);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [setStageTransform]);

  const handleStageClick = useCallback((event?: Konva.KonvaEventObject<MouseEvent>) => {
    // Only the main button acts with a tool; the middle one pans.
    if (event && event.evt.button !== 0) return;
    const position = getPointerPos();
    if (!position) return;

    if (
      toolMode === 'drawZone' ||
      toolMode === 'drawVentZone' ||
      toolMode === 'drawTileZone' ||
      toolMode === 'drawCeilingZone'
    ) {
      addDrawingPoint(position);
      return;
    }

    if (
      toolMode === 'drawRect' ||
      toolMode === 'drawVentRect' ||
      toolMode === 'drawTileRect' ||
      toolMode === 'drawCeilingRect'
    ) {
      if (!drawRectStart) {
        startDrawRect(position);
      } else if (toolMode === 'drawVentRect') {
        finishDrawVentRect(position);
        setMousePos(null);
      } else if (toolMode === 'drawTileRect') {
        finishDrawTileRect(position);
        setMousePos(null);
      } else if (toolMode === 'drawCeilingRect') {
        finishDrawCeilingRect(position);
        setMousePos(null);
      } else {
        finishDrawRect(position);
        setMousePos(null);
      }
      return;
    }

    if (toolMode === 'drawWall') {
      // A wall end close to an existing one snaps onto it, so corners are shared; snapped to 90°, the wall runs straight across or down.
      const point = wallEndPoint(drawWallStart, position, walls, WALL_SNAP_RADIUS_PX / pxPerMm, orthoWalls);
      if (!drawWallStart) {
        startDrawWall(point);
      } else {
        finishDrawWall(point);
      }
      return;
    }

    if (toolMode === 'placeDoor' || toolMode === 'placeWindow') {
      const kind = toolMode === 'placeDoor' ? 'door' : 'window';
      const placement = placeOpeningOnWall(walls, position, DEFAULT_OPENING_WIDTH_MM[kind], OPENING_PLACE_TOLERANCE_PX / pxPerMm);
      // A door opens toward the side of the wall the pointer was on.
      if (placement) addOpening(placement.wallId, kind, placement.positionFraction, placement.side);
      return;
    }

    if (toolMode === 'placeSkylight') {
      addSkylight(position);
      return;
    }

    if (toolMode === 'placeFurniture') {
      placeFurnitureAt(position);
      return;
    }

    // In the construction workspace a click on a room's floor selects the room (a click on a wall selects the wall instead).
    if (designMode === 'construction' && toolMode === 'select') {
      const room = roomAt(rooms, position);
      selectRoomAt(room ? position : null);
      return;
    }

    if (toolMode === 'placeManifold') {
      placeManifoldAt(position);
      return;
    }

    if (toolMode === 'routeLeader') {
      if (routing) {
        addRoutePoint(position);
      }
      return;
    }

    if (toolMode === 'placeSupplyDeflector') {
      placeDeflectorAt(position, 'supply');
      return;
    }

    if (toolMode === 'placeExtractDeflector') {
      placeDeflectorAt(position, 'extract');
      return;
    }

    if (toolMode === 'routeDuct') {
      if (ductRouting) {
        addDuctRoutePoint(position);
      }
      return;
    }

    if (toolMode === 'placeDistributionBox') {
      placeDistributionBoxAt(position);
      return;
    }

    if (toolMode === 'placeFixture') {
      placeFixtureAt(position);
      return;
    }

    if (toolMode === 'placeWaterSource') {
      placeWaterSourceAt(position);
      return;
    }

    if (toolMode === 'placeSewerConnection') {
      placeSewerConnectionAt(position);
      return;
    }

    if (
      toolMode === 'routeColdPipe' ||
      toolMode === 'routeHotPipe' ||
      toolMode === 'routeHotReturnPipe' ||
      toolMode === 'routeDrainPipe'
    ) {
      if (plumbingRouting) {
        addPlumbingRoutePoint(position, isShiftHeld);
      }
      return;
    }

    if (toolMode === 'placeLight') {
      placeElectricalDeviceAt(position, 'light');
      return;
    }

    if (toolMode === 'placeSwitch') {
      placeElectricalDeviceAt(position, 'switch');
      return;
    }

    if (toolMode === 'placeSocket') {
      placeElectricalDeviceAt(position, 'socket');
      return;
    }

    if (toolMode === 'placeMainUnit') {
      placeElectricalDeviceAt(position, 'mainUnit');
      return;
    }

    if (toolMode === 'measure') {
      addMeasurePoint(position);
      return;
    }

    if (calibration.active) {
      addCalibrationPoint(position);
      return;
    }

    // Clicked empty canvas: finalize any boundary/spiral edit and deselect.
    if (
      toolMode === 'select' ||
      toolMode === 'editBoundary' ||
      toolMode === 'editSpiral' ||
      toolMode === 'editVentZoneBoundary' ||
      toolMode === 'editTileZoneBoundary' ||
      toolMode === 'editCeilingZoneBoundary'
    ) {
      selectZone(null);
      selectManifold(null);
      selectDeflector(null);
      selectDistributionBox(null);
      selectVentZone(null);
      selectWaterSource(null);
      selectSewerConnection(null);
      selectFixture(null);
      selectFurniture(null);
      if (
        toolMode === 'editBoundary' ||
        toolMode === 'editSpiral' ||
        toolMode === 'editVentZoneBoundary' ||
        toolMode === 'editTileZoneBoundary' ||
        toolMode === 'editCeilingZoneBoundary'
      ) {
        setToolMode('select');
      }
    }
  }, [
    addCalibrationPoint,
    addDrawingPoint,
    addDuctRoutePoint,
    addMeasurePoint,
    addPlumbingRoutePoint,
    addRoutePoint,
    calibration.active,
    drawRectStart,
    drawWallStart,
    orthoWalls,
    pxPerMm,
    walls,
    addOpening,
    addSkylight,
    rooms,
    selectRoomAt,
    designMode,
    ductRouting,
    finishDrawRect,
    finishDrawVentRect,
    finishDrawTileRect,
    finishDrawCeilingRect,
    finishDrawWall,
    startDrawWall,
    getPointerPos,
    isShiftHeld,
    placeManifoldAt,
    placeDeflectorAt,
    placeDistributionBoxAt,
    placeFixtureAt,
    placeWaterSourceAt,
    placeSewerConnectionAt,
    placeElectricalDeviceAt,
    plumbingRouting,
    routing,
    selectZone,
    selectManifold,
    selectDeflector,
    selectDistributionBox,
    selectVentZone,
    selectWaterSource,
    selectSewerConnection,
    selectFixture,
    selectFurniture,
    placeFurnitureAt,
    setToolMode,
    startDrawRect,
    toolMode,
  ]);

  const handleStageDblClick = useCallback(() => {
    if (toolMode === 'drawZone') {
      closeZone();
    }
    if (toolMode === 'drawVentZone') {
      closeVentZone();
    }
    if (toolMode === 'drawTileZone') {
      closeTileZone();
    }
    if (toolMode === 'drawCeilingZone') {
      closeCeilingZone();
    }
  }, [closeCeilingZone, closeTileZone, closeVentZone, closeZone, toolMode]);

  // Background panning is a press-drag-release on the stage itself rather than a draggable
  // Konva node: a DXF's thin lines are near-impossible to grab, so the whole canvas is the
  // handle. Deltas are taken in world coords, so a pan tracks the pointer at any zoom.
  const handleMouseDown = useCallback(() => {
    if (toolMode !== 'panBackground' || !background) return;
    backgroundPanFromRef.current = getPointerPos();
  }, [background, getPointerPos, toolMode]);

  const endBackgroundPan = useCallback(() => {
    backgroundPanFromRef.current = null;
  }, []);

  const handleMouseMove = useCallback(() => {
    const panFrom = backgroundPanFromRef.current;
    if (panFrom) {
      const pos = getPointerPos();
      if (pos) {
        moveBackground(pos.x - panFrom.x, pos.y - panFrom.y);
        backgroundPanFromRef.current = pos;
      }
      return;
    }
    if (
      (toolMode === 'drawRect' ||
        toolMode === 'drawVentRect' ||
        toolMode === 'drawTileRect' ||
        toolMode === 'drawCeilingRect') &&
      drawRectStart
    ) {
      const pos = getPointerPos();
      if (pos) setMousePos(pos);
      return;
    }
    if (toolMode === 'drawWall' && drawWallStart) {
      const pos = getPointerPos();
      if (pos) setMousePos(pos);
      return;
    }
    if (toolMode === 'placeDoor' || toolMode === 'placeWindow' || toolMode === 'placeSkylight' || toolMode === 'placeFurniture') {
      const pos = getPointerPos();
      if (pos) setMousePos(pos);
      return;
    }
    if (toolMode === 'routeLeader' && routing) {
      const pos = getPointerPos();
      if (pos) setMousePos(pos);
      return;
    }
    if (toolMode === 'routeDuct' && ductRouting) {
      const pos = getPointerPos();
      if (pos) setMousePos(pos);
      return;
    }
    if (
      (toolMode === 'routeColdPipe' ||
        toolMode === 'routeHotPipe' ||
        toolMode === 'routeHotReturnPipe' ||
        toolMode === 'routeDrainPipe') &&
      plumbingRouting
    ) {
      const pos = getPointerPos();
      if (pos) setMousePos(pos);
      return;
    }
    // While the tape's far end is unplaced, follow the pointer so the reading is live.
    if (toolMode === 'measure' && measurement.start && !measurement.end) {
      const pos = getPointerPos();
      if (pos) setMousePos(pos);
    }
  }, [
    drawRectStart,
    drawWallStart,
    ductRouting,
    getPointerPos,
    measurement,
    moveBackground,
    plumbingRouting,
    routing,
    toolMode,
  ]);

  const handleWheel = useCallback(
    (event: Konva.KonvaEventObject<WheelEvent>) => {
      event.evt.preventDefault();
      const stage = stageRef.current;
      if (!stage) return;

      const pointer = stage.getPointerPosition();
      if (!pointer) return;

      const mousePointTo = {
        x: (pointer.x - stageX) / pxPerMm,
        y: (pointer.y - stageY) / pxPerMm,
      };

      const newScale =
        event.evt.deltaY > 0 ? pxPerMm / ZOOM_FACTOR : pxPerMm * ZOOM_FACTOR;

      setStageTransform(
        newScale,
        pointer.x - mousePointTo.x * newScale,
        pointer.y - mousePointTo.y * newScale,
      );
    },
    [setStageTransform, pxPerMm, stageX, stageY],
  );

  const drawingFlatPoints = drawingPoints.flatMap((point) => [point.x, point.y]);
  // The zone-drawing preview is UI chrome, not pipe/duct hardware, so it's sized in
  // screen pixels like the tape measure's furniture — otherwise its stroke width and
  // dot radius (authored in mm) shrink to near-invisible at the app's typical zoom.
  const screenPxToMm = (px: number) => px / pxPerMm;

  const cursor =
    calibration.active ||
    toolMode === 'drawZone' ||
    toolMode === 'drawRect' ||
    toolMode === 'placeManifold' ||
    toolMode === 'routeLeader' ||
    toolMode === 'measure' ||
    toolMode === 'placeSupplyDeflector' ||
    toolMode === 'placeExtractDeflector' ||
    toolMode === 'routeDuct' ||
    toolMode === 'drawVentZone' ||
    toolMode === 'drawVentRect' ||
    toolMode === 'placeDistributionBox' ||
    toolMode === 'placeFixture' ||
    toolMode === 'placeWaterSource' ||
    toolMode === 'placeSewerConnection' ||
    toolMode === 'routeColdPipe' ||
    toolMode === 'routeHotPipe' ||
    toolMode === 'routeHotReturnPipe' ||
    toolMode === 'routeDrainPipe' ||
    toolMode === 'placeLight' ||
    toolMode === 'placeSwitch' ||
    toolMode === 'placeSocket' ||
    toolMode === 'placeMainUnit' ||
    toolMode === 'drawTileZone' ||
    toolMode === 'drawTileRect' ||
    toolMode === 'drawCeilingZone' ||
    toolMode === 'drawCeilingRect' ||
    toolMode === 'drawWall' ||
    toolMode === 'placeFurniture'
      ? 'crosshair'
      : toolMode === 'panBackground'
        ? 'grab'
        : 'default';

  // Live preview of the leader path (rendered doubled) while routing.
  const routePreview = (() => {
    if (!routing || !mousePos) return null;
    const zone = zones.find((candidate) => candidate.id === routing.zoneId);
    if (!zone || !zone.spiral) return null;
    const stubs = getSpiralStubs(zone.spiral);
    if (!stubs) return null;

    const anchor = midpoint(stubs.start, stubs.end);
    const exitDir = getStubExitDirection(zone.spiral, 'start');
    const previewPoint =
      routing.points.length === 0
        ? snapFirstLegPoint(anchor, exitDir, mousePos)
        : snapElbowPoint(
            routing.points[routing.points.length - 1],
            mousePos,
            getIncomingLegDirection(exitDir, routing.points),
          );

    const drawn = computeLeaderPreviewPath(zone.spiral, [...routing.points, previewPoint]);
    if (!drawn) return null;

    // Filleted like the committed leader, so the preview shows the pipe that will be laid.
    const halfGapMm = leaderPairPitchMm(zone.spacingMm) / 2;
    const path = roundPathCorners(drawn, leaderBendRadiusMm(zone.spacingMm));

    return {
      path,
      lineA: offsetPolyline(path, halfGapMm),
      lineB: offsetPolyline(path, -halfGapMm),
      color: zone.color,
    };
  })();

  // Live preview of the duct path (rendered as a zigzag double line) while routing.
  const ductRoutePreview = (() => {
    if (!ductRouting || !mousePos) return null;
    const deflector = deflectors.find((candidate) => candidate.id === ductRouting.deflectorId);
    if (!deflector) return null;

    const anchor = deflector.position;
    const previewPoint =
      ductRouting.points.length === 0
        ? snapFirstDuctPoint(anchor, mousePos)
        : snapElbowPoint(
            ductRouting.points[ductRouting.points.length - 1],
            mousePos,
            getDuctIncomingDirection(anchor, ductRouting.points),
          );

    const drawn = [anchor, ...ductRouting.points, previewPoint];
    const rounded = roundPathCorners(drawn, DUCT_CORNER_RADIUS_MM);
    const zigzag = generateZigzagPath(rounded);

    return {
      path: drawn,
      zigzag,
      color: deflector.ductType === 'supply' ? canvas.ventSupply : canvas.ventExtract,
    };
  })();

  // Live preview of a plumbing pipe's path (a plain line, at true pipe scale) while routing.
  const plumbingRoutePreview = (() => {
    if (!plumbingRouting || !mousePos) return null;
    const fixture = fixtures.find((candidate) => candidate.id === plumbingRouting.fixtureId);
    if (!fixture) return null;

    const anchor = fixture.position;
    // Free-angle routing: the preview just follows the pointer, unless Shift is held to
    // lock the next segment onto a horizontal/vertical line from the previous point.
    const previewPoint = isShiftHeld
      ? plumbingRouting.points.length === 0
        ? snapFirstDuctPoint(anchor, mousePos)
        : snapElbowPoint(
            plumbingRouting.points[plumbingRouting.points.length - 1],
            mousePos,
            getDuctIncomingDirection(anchor, plumbingRouting.points),
          )
      : mousePos;
    const path = [anchor, ...plumbingRouting.points, previewPoint];
    const lineType = plumbingRouting.lineType;
    const color =
      lineType === 'cold'
        ? canvas.plumbingCold
        : lineType === 'hot'
          ? canvas.plumbingHot
          : lineType === 'hotReturn'
            ? canvas.plumbingHotReturn
            : canvas.plumbingDrain;
    const diameterMm =
      lineType === 'cold'
        ? fixture.coldDiameterMm
        : lineType === 'hot'
          ? fixture.hotDiameterMm
          : lineType === 'hotReturn'
            ? fixture.hotReturnDiameterMm
            : fixture.drainDiameterMm;

    return { path, color, diameterMm, dashed: lineType === 'hotReturn' };
  })();

  // Where the pointer would connect right now — hardware, another fixture's dot, or a tee
  // onto another pipe — shown as a "+" so the user can see the hit before clicking, rather
  // than guessing whether the click will register.
  const plumbingConnectionHint = (() => {
    if (!plumbingRouting || !mousePos) return null;
    const fixture = fixtures.find((candidate) => candidate.id === plumbingRouting.fixtureId);
    if (!fixture) return null;

    const from = plumbingRouting.points.length > 0 ? plumbingRouting.points[plumbingRouting.points.length - 1] : fixture.position;
    const hit = findPlumbingConnectionHit(
      from,
      mousePos,
      plumbingRouting.lineType,
      fixture.id,
      fixtures,
      waterSources,
      sewerConnections,
      pxPerMm,
    );
    return hit ? hit.point : null;
  })();

  // Rectangle preview while in drawRect (or its ventilation/tiling counterparts) mode
  const rectPreview =
    (toolMode === 'drawRect' ||
      toolMode === 'drawVentRect' ||
      toolMode === 'drawTileRect' ||
      toolMode === 'drawCeilingRect') &&
    drawRectStart &&
    mousePos
      ? {
          x: Math.min(drawRectStart.x, mousePos.x),
          y: Math.min(drawRectStart.y, mousePos.y),
          width: Math.abs(mousePos.x - drawRectStart.x),
          height: Math.abs(mousePos.y - drawRectStart.y),
        }
      : null;

  const rectPreviewAreaM2 = rectPreview
    ? mm2ToSquareMeters(rectPreview.width * rectPreview.height)
    : null;

  return (
    <Stage
      ref={stageRef}
      width={viewport.width}
      height={viewport.height}
      onClick={handleStageClick}
      onDblClick={handleStageDblClick}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={endBackgroundPan}
      onMouseLeave={() => {
        endBackgroundPan();
        // No ghost left behind where the pointer last was once it is off the plan.
        if (toolMode === 'placeFurniture') setMousePos(null);
      }}
      onWheel={handleWheel}
      draggable={toolMode === 'select' && !calibration.active}
      x={stageX}
      y={stageY}
      scaleX={pxPerMm}
      scaleY={pxPerMm}
      onDragEnd={(event) => {
        // Dragend bubbles up from any draggable descendant (vertex handles,
        // the manifold, ...) with event.target left as that node — only
        // react when the Stage itself was the thing being dragged (panning).
        if (event.target !== stageRef.current) return;
        setStageTransform(pxPerMm, event.target.x(), event.target.y());
      }}
      style={{ cursor: middlePanning ? 'grabbing' : cursor, background: canvas.background }}
    >
      {/* Background layer */}
      {background?.kind === 'dxf' && (
        <DxfLayer entities={background.entities} transform={background.transform} />
      )}
      {background?.kind === 'image' && (
        <ImageLayer
          src={background.src}
          x={background.x}
          y={background.y}
          mmPerPixel={background.mmPerPixel}
          naturalWidth={background.naturalWidth}
          naturalHeight={background.naturalHeight}
        />
      )}

      {floorBelowWalls.length > 0 && <FloorBelowLayer walls={floorBelowWalls} />}

      {showGrid && (
        <GridLayer pxPerMm={pxPerMm} stageX={stageX} stageY={stageY} width={viewport.width} height={viewport.height} />
      )}

      {/* Under every system, so a piece never hides a wall, pipe or duct drawn over it. */}
      {furniture.length > 0 && (designMode === 'furniture' || showFurniture) && (
        <FurnitureLayer
          furniture={furniture}
          selectedId={selectedFurnitureId}
          interactive={designMode === 'furniture'}
          pxPerMm={pxPerMm}
          kindLabels={furnitureLabels}
        />
      )}

      {/* The Construction workspace's rooms, faintly under the zones they are drawn against. */}
      {(designMode === 'heating' || designMode === 'ventilation') && showRoomOverlay && <RoomOutlinesLayer />}

      {designMode === 'heating' && (
        <>
          <ZoneLayer
            zones={zones}
            selectedZoneId={selectedZoneId}
            toolMode={toolMode}
            pxPerMm={pxPerMm}
          />
          <LeaderLayer zones={zones} manifolds={manifolds} pxPerMm={pxPerMm} />
          <ManifoldLayer manifolds={manifolds} zones={zones} pxPerMm={pxPerMm} />
        </>
      )}
      {designMode === 'ventilation' && (
        <>
          <VentZoneLayer
            ventZones={ventZones}
            selectedVentZoneId={selectedVentZoneId}
            toolMode={toolMode}
            pxPerMm={pxPerMm}
          />
          <VentLayer distributionBoxes={distributionBoxes} deflectors={deflectors} pxPerMm={pxPerMm} />
        </>
      )}
      {designMode === 'plumbing' && (
        <PlumbingLayer
          waterSources={waterSources}
          sewerConnections={sewerConnections}
          fixtures={fixtures}
          pxPerMm={pxPerMm}
        />
      )}
      {designMode === 'electrical' && (
        <ElectricalLayer
          devices={electricalDevices}
          circuits={electricalCircuits}
          pxPerMm={pxPerMm}
        />
      )}
      {designMode === 'tiles' && (
        <TileLayer
          zones={tileZones}
          selectedZoneId={selectedTileZoneId}
          toolMode={toolMode}
          pxPerMm={pxPerMm}
        />
      )}
      {designMode === 'ceiling' && (
        <CeilingLayer
          zones={ceilingZones}
          selectedZoneId={selectedCeilingZoneId}
          toolMode={toolMode}
          pxPerMm={pxPerMm}
          showBoards={showCeilingBoards}
          showGrid={showCeilingGrid}
        />
      )}
      {/*
        Rendered after every workspace layer (heating/vent/plumbing/electrical/tiles), not
        before: a zone's (or vent zone's, or tile zone's) polygon is deliberately given a
        `fill` — even a transparent one — so the whole shape stays clickable, and Konva hit-
        tests layers top to bottom. Underneath those, a wall's endpoint handle or opening
        marker sitting inside a zone's boundary (the common case — walls border rooms)
        would be shadowed by the zone's fill and never receive the click at all.
      */}
      {walls.length > 0 && (
        <WallLayer
          walls={walls}
          openings={openings}
          selectedWallIds={selectedWallIds}
          // Walls take clicks only with the select tool: while drawing or placing, a click on a wall belongs to the tool.
          interactive={designMode === 'construction' && toolMode === 'select'}
          selectedOpeningId={selectedOpeningId}
          highlightedOpeningIds={checkedOpeningIds}
          previewOpening={openingPreview}
          pxPerMm={pxPerMm}
        />
      )}

      {designMode === 'construction' && showRoomHeatLoss && <RoomHeatLossLayer pxPerMm={pxPerMm} />}
      {/* What each room needs against what it gets: over the walls and zones, so it is never hidden. */}
      {designMode === 'heating' && <HeatRoomLabelsLayer pxPerMm={pxPerMm} showCallouts={showRoomOverlay} />}
      {designMode === 'ventilation' && showRoomOverlay && <VentRoomLabelsLayer pxPerMm={pxPerMm} />}
      {designMode === 'construction' && showRooms && <RoomsLayer pxPerMm={pxPerMm} />}

      {designMode === 'construction' && (
        <SkylightLayer skylights={skylights} highlightedIds={checkedOpeningIds} interactive={toolMode === 'select'} pxPerMm={pxPerMm} />
      )}

      {/* Above the walls, so the handles of a piece standing against one can still be grabbed. */}
      {designMode === 'furniture' && (
        <FurnitureHandlesLayer
          selectedId={selectedFurnitureId}
          enabled={toolMode === 'select'}
          pxPerMm={pxPerMm}
          furniture={furniture}
          ghost={toolMode === 'placeFurniture' && mousePos ? { kind: furnitureKindToPlace, position: mousePos } : null}
        />
      )}

      <MeasureLayer measurement={measurement} pointer={mousePos} pxPerMm={pxPerMm} />

      <Layer>
        {/* Free-polygon drawing preview */}
        {(toolMode === 'drawZone' ||
          toolMode === 'drawVentZone' ||
          toolMode === 'drawTileZone' ||
          toolMode === 'drawCeilingZone') &&
          drawingPoints.length > 0 && (
          <>
            <Line
              points={drawingFlatPoints}
              stroke={canvas.drawPreview}
              strokeWidth={3}
              strokeScaleEnabled={false}
              dash={[8, 4]}
              lineJoin="round"
              listening={false}
            />
            {drawingPoints.map((point, index) => (
              <Circle
                key={index}
                x={point.x}
                y={point.y}
                radius={screenPxToMm(6)}
                fill={canvas.drawPreview}
                stroke={canvas.selectionDashAlt}
                strokeWidth={1.5}
                strokeScaleEnabled={false}
                listening={false}
              />
            ))}
          </>
        )}

        {/* Manual leader-routing preview: the single drawn path, rendered doubled */}
        {routePreview && (
          <>
            <Arrow
              points={routePreview.lineA.flatMap((point) => [point.x, point.y])}
              stroke={routePreview.color}
              strokeWidth={2}
              fill={routePreview.color}
              pointerLength={8}
              pointerWidth={6}
              opacity={0.9}
              dash={[6, 3]}
              listening={false}
            />
            <Arrow
              points={routePreview.lineB.flatMap((point) => [point.x, point.y])}
              stroke={routePreview.color}
              strokeWidth={2}
              fill={routePreview.color}
              pointerLength={8}
              pointerWidth={6}
              opacity={0.5}
              dash={[3, 3]}
              listening={false}
            />
            {routePreview.path.slice(0, -1).map((point, index) => (
              <Circle key={index} x={point.x} y={point.y} radius={3} fill={routePreview.color} listening={false} />
            ))}
          </>
        )}

        {/* Manual duct-routing preview: the single drawn path, at true DN90 pipe scale like the committed duct */}
        {ductRoutePreview && (
          <>
            <Arrow
              points={ductRoutePreview.zigzag.flatMap((point) => [point.x, point.y])}
              stroke={ductRoutePreview.color}
              strokeWidth={ductDiameterMm}
              fill={ductRoutePreview.color}
              lineCap="round"
              lineJoin="round"
              pointerLength={ductDiameterMm * 1.5}
              pointerWidth={ductDiameterMm}
              opacity={0.6}
              listening={false}
            />
            {ductRoutePreview.path.slice(0, -1).map((point, index) => (
              <Circle key={index} x={point.x} y={point.y} radius={ductDiameterMm / 4} fill={ductRoutePreview.color} listening={false} />
            ))}
          </>
        )}

        {/* Manual plumbing-pipe-routing preview: the single drawn path, at true pipe scale */}
        {plumbingRoutePreview && (
          <>
            <Arrow
              points={plumbingRoutePreview.path.flatMap((point) => [point.x, point.y])}
              stroke={plumbingRoutePreview.color}
              strokeWidth={plumbingRoutePreview.diameterMm}
              fill={plumbingRoutePreview.color}
              lineCap="round"
              lineJoin="round"
              dash={plumbingRoutePreview.dashed ? [plumbingRoutePreview.diameterMm * 4, plumbingRoutePreview.diameterMm * 2.5] : undefined}
              pointerLength={plumbingRoutePreview.diameterMm * 1.5}
              pointerWidth={plumbingRoutePreview.diameterMm}
              opacity={0.6}
              listening={false}
            />
            {plumbingRoutePreview.path.slice(0, -1).map((point, index) => (
              <Circle
                key={index}
                x={point.x}
                y={point.y}
                radius={plumbingRoutePreview.diameterMm / 4}
                fill={plumbingRoutePreview.color}
                listening={false}
              />
            ))}
          </>
        )}

        {/* "+" hint: shown at the point the pointer would connect onto right now, if it would */}
        {plumbingConnectionHint && (
          <>
            <Line
              points={[
                plumbingConnectionHint.x - screenPxToMm(6),
                plumbingConnectionHint.y,
                plumbingConnectionHint.x + screenPxToMm(6),
                plumbingConnectionHint.y,
              ]}
              stroke={canvas.drawPreview}
              strokeWidth={2}
              listening={false}
            />
            <Line
              points={[
                plumbingConnectionHint.x,
                plumbingConnectionHint.y - screenPxToMm(6),
                plumbingConnectionHint.x,
                plumbingConnectionHint.y + screenPxToMm(6),
              ]}
              stroke={canvas.drawPreview}
              strokeWidth={2}
              listening={false}
            />
          </>
        )}

        {/* Rectangle drawing preview */}
        {drawRectStart && (
          <Circle x={drawRectStart.x} y={drawRectStart.y} radius={5} fill={canvas.drawPreview} listening={false} />
        )}
        {rectPreview && (
          <>
            <Rect
              x={rectPreview.x}
              y={rectPreview.y}
              width={rectPreview.width}
              height={rectPreview.height}
              stroke={canvas.drawPreview}
              strokeWidth={2}
              dash={[6, 3]}
              fill="rgba(243,156,18,0.1)"
              listening={false}
            />
            {rectPreviewAreaM2 !== null && (
              <Text
                x={rectPreview.x + 6}
                y={rectPreview.y + 6}
                text={t('canvas.areaPreview', { value: rectPreviewAreaM2.toFixed(2) })}
                fill={canvas.drawPreview}
                fontSize={14}
                fontStyle="bold"
                listening={false}
              />
            )}
          </>
        )}

        {/* Roof window being placed: its outline follows the pointer */}
        {toolMode === 'placeSkylight' && mousePos && (
          <Rect
            x={mousePos.x - DEFAULT_SKYLIGHT_SIZE_MM.widthMm / 2}
            y={mousePos.y - DEFAULT_SKYLIGHT_SIZE_MM.heightMm / 2}
            width={DEFAULT_SKYLIGHT_SIZE_MM.widthMm}
            height={DEFAULT_SKYLIGHT_SIZE_MM.heightMm}
            fill="rgba(59, 130, 246, 0.25)"
            stroke={canvas.drawPreview}
            strokeWidth={2}
            strokeScaleEnabled={false}
            dash={[6, 3]}
            listening={false}
          />
        )}

        {/* Wall drawing preview */}
        {drawWallStart && (
          <Circle x={drawWallStart.x} y={drawWallStart.y} radius={5} fill={canvas.drawPreview} listening={false} />
        )}
        {drawWallStart && mousePos && (
          <Line
            points={[drawWallStart.x, drawWallStart.y, wallPreviewEnd.x, wallPreviewEnd.y]}
            stroke={canvas.drawPreview}
            strokeWidth={screenPxToMm(3)}
            dash={[screenPxToMm(6), screenPxToMm(3)]}
            listening={false}
          />
        )}

        {/* Calibration overlay */}
        {calibration.active && calibration.point1 && (
          <Circle x={calibration.point1.x} y={calibration.point1.y} radius={5} fill={canvas.calibration} />
        )}
        {calibration.active && calibration.point2 && (
          <Circle x={calibration.point2.x} y={calibration.point2.y} radius={5} fill={canvas.calibration} />
        )}
        {calibration.active && calibration.point1 && calibration.point2 && (
          <Line
            points={[
              calibration.point1.x,
              calibration.point1.y,
              calibration.point2.x,
              calibration.point2.y,
            ]}
            stroke={canvas.calibration}
            strokeWidth={2}
            dash={[5, 3]}
          />
        )}
      </Layer>
    </Stage>
  );
}
