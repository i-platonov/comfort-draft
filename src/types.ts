/**
 * A point in the drawing, in **millimetres**.
 *
 * Millimetres are this app's one internal unit: every stored coordinate, length and
 * offset is mm, because that's the unit pipework and every other building measurement
 * comes in. Pixels exist only at the edges — the Konva stage scale (`pxPerMm`) converts
 * mm to screen pixels at draw time, and image/DXF imports convert their own units to mm
 * once, on load. Nothing in between should know what a pixel is.
 */
export interface Point {
  /** Millimetres, +x to the right. */
  x: number;
  /** Millimetres, +y downward (screen convention, so no flip at draw time). */
  y: number;
}

export interface Polygon {
  points: Point[];
}

export type PipePath = Point[];

/**
 * One floor of the building. `level` counts from the ground floor (0): 1 is the floor above
 * it, -1 the basement. A floor without a `name` is called by its level.
 */
export interface Floor {
  id: string;
  level: number;
  name?: string;
  /** Whether the floor is heated; left out, floors from the ground up are and basements aren't. */
  heated?: boolean;
}

export type ZoneConnectionCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/**
 * Which axis the pipe runs along as it leaves the manifold connection.
 * - `vertical`: the spiral connects on a horizontal edge (top/bottom), so the
 *   first leg runs up/down.
 * - `horizontal`: the spiral connects on a vertical edge (left/right), so the
 *   first leg runs left/right.
 */
export type SpiralStartDirection = 'horizontal' | 'vertical';

export interface Zone {
  id: string;
  name: string;
  color: string;
  polygon: Polygon;
  /**
   * Height of this zone's floor above the building's reference datum, mm. Ground floor is
   * 0 by convention; a raised or sunken room (or an upper story, once the app models more
   * than one) gets a nonzero value. Groundwork for extruding zones into a 3D volume.
   */
  floorElevationMm: number;
  /** Floor-to-ceiling height of this zone, mm. Together with `floorElevationMm` this
   *  defines the zone's vertical extent for a future 3D model. */
  ceilingHeightMm: number;
  spacingMm: number;
  paddingMm: number;
  /** This zone's own loop flow rate, in L/min per 100m of pipe — scales its flow by its own circuit length. */
  flowLpmPer100m: number;
  /** Desired room air temperature for this zone, °C. Drives the required-flow suggestion in the Heat tab. */
  targetRoomTempC: number;
  /**
   * Relative heat loss per m² of this zone versus the average (1 = average). The
   * whole-house heat loss is shared out by area x weight, so a bathroom or a room with
   * lots of glazing gets >1 and an inner room <1.
   */
  heatLossWeight: number;
  connectionCorner: ZoneConnectionCorner;
  startDirection: SpiralStartDirection;
  spiral: PipePath | null;
  /**
   * The full spiral path after manually dragging one or more of its corners. When set,
   * `spiral` holds this path verbatim instead of the auto-generated fill. Discarded — and
   * `spiral` regenerated from scratch — the moment anything the fill actually depends on
   * changes: the polygon, spacing, padding, connection corner or start direction. `null`
   * means the spiral is untouched, auto-generated fill.
   */
  spiralOverride: PipePath | null;
  /** Pipe length of the spiral itself, mm. Derived — recomputed, never authored. */
  spiralLengthMm: number;
  /** Pipe length of the leader run (both supply and return), mm. Derived. */
  leaderLengthMm: number;
  /** Floor area enclosed by the polygon, mm². Derived. */
  areaMm2: number;
  /**
   * Manually-drawn leader waypoints (interior elbows only — not including the
   * anchor or manifold port, which are resolved dynamically at render/length-calc
   * time). A single path represents the supply+return pair as one trunk; they're
   * rendered as two parallel offset lines but always move and are edited together.
   * `null` means the zone hasn't been routed yet.
   */
  leaderWaypoints: Point[] | null;
  /**
   * Position along the manifold's tangent axis (offset in mm from the manifold's
   * centre) where this zone's supply/return pair connects — chosen by the user by
   * clicking the manifold while routing. `null` until routed.
   */
  manifoldPortOffsetMm: number | null;
  /**
   * Which manifold this zone's leader connects to. Set automatically to whichever
   * manifold the user clicks to finish routing — there's no separate picker. `null`
   * until routed.
   */
  manifoldId: string | null;
  /**
   * Set when this zone is merged into another zone's circuit: instead of running back to a
   * manifold, its leader ends on that zone's leader, so the two spirals form one loop on a
   * single manifold port. The junction is the last of `leaderWaypoints`, kept on the target's
   * centreline by `reattachMergedLeaders`. `null` for a zone with its own circuit.
   */
  mergedIntoZoneId: string | null;
}

export interface Manifold {
  id: string;
  name: string;
  position: Point;
  rotationDeg?: number;
}

/** Which of the two independent duct networks a deflector/run belongs to. */
export type VentDuctType = 'supply' | 'extract';

/**
 * The ventilation unit's plenum — the ductwork counterpart of the heating `Manifold`,
 * but a separate entity since the two systems are physically different hardware and are
 * designed in separate workspaces (see `designMode` in the store).
 */
export interface VentDistributionBox {
  id: string;
  name: string;
  position: Point;
  rotationDeg?: number;
}

/** Which side of the deflector dot its airflow label is drawn on. */
export type AirflowLabelPosition = 'top' | 'bottom' | 'left' | 'right';

/**
 * A single air outlet/diffuser. Unlike a heating `Zone`, there's no polygon or fill to
 * generate — the deflector's own position doubles as the duct's anchor, the same way a
 * zone's spiral stub anchors its leader.
 */
export interface VentDeflector {
  id: string;
  name: string;
  position: Point;
  ductType: VentDuctType;
  /** Design airflow through this deflector, m³/h. */
  airflowM3h: number;
  /** Which side of the dot the airflow label is drawn on — user-adjustable to dodge nearby ducts or other labels. */
  airflowLabelPosition: AirflowLabelPosition;
  /** Which distribution box this deflector's duct connects to. `null` until routed. */
  distributionBoxId: string | null;
  /**
   * Manually-drawn duct waypoints (interior elbows only — not including the deflector
   * itself or the box connection, which are resolved dynamically), like a zone's
   * `leaderWaypoints`. A duct is a single line, not a supply+return pair.
   */
  ductWaypoints: Point[] | null;
  /** Duct length, mm. Derived — a single run, unlike `leaderLengthMm` which counts a pair. */
  ductLengthMm: number;
}

/**
 * A room outline for the ventilation workspace — the counterpart of a heating `Zone`,
 * but far simpler: there's no spiral fill or manifold connection to generate, since a
 * vent zone exists purely to group deflectors spatially. Its airflow is never stored —
 * see `computeVentZoneAirflow` — so there's nothing derived to keep in sync as
 * deflectors are added, moved, or retyped.
 */
export interface VentZone {
  id: string;
  name: string;
  color: string;
  polygon: Polygon;
  /** Height of this zone's floor above the building's reference datum, mm — see `Zone.floorElevationMm`. */
  floorElevationMm: number;
  /** Floor-to-ceiling height of this zone, mm — see `Zone.ceilingHeightMm`. */
  ceilingHeightMm: number;
}

export type ToolMode =
  | 'select'
  | 'drawZone'
  | 'drawRect'
  | 'editBoundary'
  | 'routeLeader'
  /** Click the canvas to place a manifold — armed by the "Add manifold" button. */
  | 'placeManifold'
  /** Drag a corner of a zone's spiral, sliding its two adjoining lanes to follow. */
  | 'editSpiral'
  /** Drag the imported floor plan under the drawing, leaving zones and manifold put. */
  | 'panBackground'
  /** Tape measure: click two points to read the distance between them. */
  | 'measure'
  /** Click the canvas to place a supply-air deflector. */
  | 'placeSupplyDeflector'
  /** Click the canvas to place an extract-air deflector. */
  | 'placeExtractDeflector'
  /** Draw a duct from a deflector to a distribution box — the ventilation counterpart of `routeLeader`. */
  | 'routeDuct'
  /** Draw a vent zone's room outline point by point — the ventilation counterpart of `drawZone`. */
  | 'drawVentZone'
  /** Draw a vent zone's room outline as a rectangle — the ventilation counterpart of `drawRect`. */
  | 'drawVentRect'
  /** Drag a vent zone's corners — the ventilation counterpart of `editBoundary`. */
  | 'editVentZoneBoundary'
  /** Click the canvas to place a distribution box — armed by the "Add distribution box" button. */
  | 'placeDistributionBox'
  /** Click the canvas to place a water fixture (sink, shower, toilet, ...). */
  | 'placeFixture'
  /** Click the canvas to place a water source — armed by the "Add water source" button. */
  | 'placeWaterSource'
  /** Click the canvas to place a sewer connection — armed by the "Add sewer connection" button. */
  | 'placeSewerConnection'
  /** Draw a fixture's cold-water supply pipe back to a water source. */
  | 'routeColdPipe'
  /** Draw a fixture's hot-water supply pipe back to a water source. */
  | 'routeHotPipe'
  /** Draw a fixture's hot-water circulation (recirculation) return pipe back to a water source. */
  | 'routeHotReturnPipe'
  /** Draw a fixture's drain/soil pipe back to the sewer connection. */
  | 'routeDrainPipe'
  /** Click the canvas to place a light fixture — armed by the "Add light" button. */
  | 'placeLight'
  /** Click the canvas to place a wall switch — armed by the "Add switch" button. */
  | 'placeSwitch'
  /** Click the canvas to place an electrical socket — armed by the "Add socket" button. */
  | 'placeSocket'
  /** Click the canvas to place the main electrical unit (breaker box). */
  | 'placeMainUnit'
  /** Draw a tile zone's boundary point by point — the tiling counterpart of `drawZone`. */
  | 'drawTileZone'
  /** Draw a tile zone's boundary as a rectangle — the tiling counterpart of `drawRect`. */
  | 'drawTileRect'
  /** Drag a tile zone's corners — the tiling counterpart of `editBoundary`. */
  | 'editTileZoneBoundary'
  /** Click two points to draw a wall segment — stays active so several can be drawn in a row. */
  | 'drawWall'
  /** Click a wall to put a door in it at the pointer — stays active so several can be placed in a row. */
  | 'placeDoor'
  /** Click a wall to put a window in it at the pointer — stays active. */
  | 'placeWindow'
  /** Click the plan to put a roof window there — stays active. */
  | 'placeSkylight'
  /** Draw a drywall ceiling zone's boundary point by point — the ceiling counterpart of `drawZone`. */
  | 'drawCeilingZone'
  /** Draw a drywall ceiling zone's boundary as a rectangle — the ceiling counterpart of `drawRect`. */
  | 'drawCeilingRect'
  /** Drag a drywall ceiling zone's corners — the ceiling counterpart of `editBoundary`. */
  | 'editCeilingZoneBoundary'
  /** Click the plan to put the furniture piece chosen in the Furniture tab there — stays active. */
  | 'placeFurniture';

/** Which workspace is active: which system's geometry is shown and can be edited. */
export type DesignMode = 'heating' | 'ventilation' | 'plumbing' | 'electrical' | 'tiles' | 'ceiling' | 'construction' | 'furniture';

export const FURNITURE_KINDS = [
  'sofa',
  'sofaBed',
  'cornerSofa',
  'armchair',
  'tv',
  'tvStand',
  'coffeeTable',
  'diningTable',
  'chair',
  'bed',
  'singleBed',
  'nightstand',
  'wardrobe',
  'desk',
  'kitchenCounter',
  'kitchenSink',
  'oven',
  'fridge',
  'dishwasher',
  'washingMachine',
  'bathtub',
  'shower',
  'toilet',
  'urinal',
  'washbasin',
  'installationWall',
  'heatPumpIndoor',
  'heatPumpOutdoor',
  'mvhrUnit',
  'chimney',
  'pvBattery',
  'inverter',
  'distributionBoard',
  'rug',
] as const;
export type FurnitureKind = (typeof FURNITURE_KINDS)[number];

/**
 * A piece of furniture on the plan — context only, for laying out pipes, ducts and sockets
 * around it. Drawn semi-transparent underneath every system so it never hides them.
 */
export interface FurnitureItem {
  id: string;
  kind: FurnitureKind;
  name: string;
  /** Centre of the piece, mm. */
  position: Point;
  /** Size along the piece's own x axis (before rotation), mm. */
  widthMm: number;
  /** Size along the piece's own y axis (before rotation), mm: the front is at +y. */
  depthMm: number;
  /** Clockwise, degrees. */
  rotationDeg: number;
  /** Drawn mirrored left to right — which side a corner sofa's chaise or a sink's drainer is on. */
  mirrored?: boolean;
}

/**
 * In-progress manual leader routing session for a single zone. The user draws
 * one shared path (anchored between the spiral's two stub ends); it's rendered
 * as a doubled line representing the supply+return pair.
 */
export interface LeaderRoutingState {
  zoneId: string;
  /** Committed elbow points for the supply path currently being drawn. */
  points: Point[];
}

/**
 * In-progress manual duct routing session for a single deflector — the ventilation
 * counterpart of `LeaderRoutingState`. A duct is a single line (not a pair), so unlike
 * the leader's anchor (the midpoint between two spiral stubs), the anchor here is just
 * the deflector's own position.
 */
export interface DuctRoutingState {
  deflectorId: string;
  points: Point[];
}

export interface DxfEntity {
  type: string;
  points?: Point[];
  center?: Point;
  radius?: number;
  startAngle?: number;
  endAngle?: number;
  startPoint?: Point;
  endPoint?: Point;
  vertices?: Point[];
  closed?: boolean;
}

/** Places DXF geometry into the drawing: `drawingMm = dxfUnit * scale + offset`. */
export interface DxfTransform {
  /** Millimetres. */
  offsetX: number;
  /** Millimetres. */
  offsetY: number;
  /** Millimetres per DXF unit. */
  scale: number;
}

/**
 * A structural wall, extracted (by the vision-LLM floor-plan importer) or drawn by hand.
 * A straight segment between two points, in drawing millimetres, like everything else.
 */
/** Insulation boards a wall can be clad with. */
export const INSULATION_MATERIALS = ['eps', 'greyEps', 'stoneWool', 'glassWool'] as const;
export type InsulationMaterial = (typeof INSULATION_MATERIALS)[number];

/** One board layer of a wall's insulation; the layer nearest the wall comes first. */
export interface InsulationLayer {
  id: string;
  material: InsulationMaterial;
  thicknessMm: number;
  /** Thermal conductivity, W/(m·K), from the product's data sheet; unset takes the material's typical value. */
  lambda?: number;
}

/** Insulation on one face of a wall, layered outward from the masonry. */
export interface WallInsulation {
  /**
   * Which face: +1 is the side the wall's normal (a→b rotated a quarter turn, as in
   * `wallAxes`) points to, -1 the other. New insulation goes on the outer face of the building.
   */
  side: 1 | -1;
  layers: InsulationLayer[];
}

/** What a wall is built of, for its thermal conductivity. */
export const MASONRY_MATERIALS = [
  'porotherm30',
  'porotherm38',
  'porotherm44',
  'heluzFamily30',
  'heluzFamily38',
  'ytong30',
  'solidBrick',
  'sandLime',
  'concrete',
] as const;
export type MasonryMaterial = (typeof MASONRY_MATERIALS)[number];

export interface Wall {
  id: string;
  a: Point;
  b: Point;
  thicknessMm: number;
  insulation?: WallInsulation;
  /** What the wall is built of; unset takes the project's default masonry λ. */
  material?: MasonryMaterial;
  /** The masonry's λ, W/(m·K), from the data sheet; unset takes the material's typical value. */
  lambda?: number;
}

/** Which kind of opening is cut into a wall. */
export type OpeningKind = 'door' | 'window';

/**
 * A door or window opening. `wallId` links it to the wall it's cut into so dragging that
 * wall's endpoints can carry its openings along; `positionFraction` is where along the
 * wall (0 at `a`, 1 at `b`) the opening's centre sits, which stays correct however long
 * the wall is instead of drifting when it's resized.
 */
/** How a door opens: a hinged leaf, a leaf sliding along a wall face, one sliding into a pocket in the wall, or no door at all (a portal). */
export const DOOR_TYPES = ['swing', 'sliding', 'pocket', 'opening'] as const;
export type DoorType = (typeof DOOR_TYPES)[number];

export interface Opening {
  id: string;
  kind: OpeningKind;
  wallId: string;
  /** 0 (at the wall's `a` end) to 1 (at `b`) — the opening's centre. */
  positionFraction: number;
  widthMm: number;
  /** Height of the opening, mm; defaults to 2100 for a door and 1200 for a window. */
  heightMm?: number;
  /** How far the opening's lower edge is raised from the floor, mm; defaults to 0 for a door and 900 for a window. */
  sillMm?: number;
  /** Doors: the face the leaf swings toward, as the sign of the wall's normal (a→b turned a quarter turn); defaults to +1. */
  swingSide?: 1 | -1;
  /** Doors: which end of the opening the hinge is at, `'a'` being the wall's start; defaults to `'a'`. A sliding or pocket door slides open toward this end. */
  hinge?: 'a' | 'b';
  /** Doors: how it opens; defaults to `'swing'`. A sliding door runs on the `swingSide` face. */
  doorType?: DoorType;
  /** Thermal transmittance of the whole window or door, Uw in W/(m²·K). */
  uw?: number;
  /** Doors: whether it is an outside door. Unset, it is worked out from whether its wall is on the building's outline. */
  exterior?: boolean;
}

/** What a room is used as, which decides its ventilation: see `geometry/roomVentilation`. */
export const ROOM_KINDS = ['living', 'livingKitchen', 'bedroom', 'study', 'kitchen', 'bathroom', 'wc', 'utility', 'hall', 'storage', 'other'] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

/** A name and temperature given to a room, pinned to a point inside it (rooms themselves come from the walls). */
export interface RoomDefinition {
  id: string;
  /** Empty takes the heating zone's name, or the room's number. */
  name: string;
  /** °C; null takes the heating zone's target, or the indoor design temperature. */
  temperatureC: number | null;
  /** What the room is used as; null or left out, guessed from its name. */
  kind?: RoomKind | null;
  /** Fresh air the room needs, m³/h; null or left out, its type's default. */
  requiredSupplyM3h?: number | null;
  /** Stale air to take from the room, m³/h; null or left out, its type's default. */
  requiredExtractM3h?: number | null;
  /** A point inside the room, mm: the room the setting belongs to is the one this falls in. */
  anchor: Point;
}

/** A window in the roof — no position, as the model has no roof geometry. */
export interface Skylight {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
  /** Thermal transmittance, Uw in W/(m²·K). */
  uw?: number;
  /** Where its centre is on the plan, mm; unset for one added before roof windows could be placed. */
  position?: Point;
}

/** Floor insulation is EPS or graphite EPS. */
export const FLOOR_INSULATION_MATERIALS = ['eps', 'greyEps'] as const;
export type FloorInsulationMaterial = (typeof FLOOR_INSULATION_MATERIALS)[number];

/** Plinth insulation is XPS or EPS. */
export const PLINTH_INSULATION_MATERIALS = ['xps', 'eps'] as const;
export type PlinthInsulationMaterial = (typeof PLINTH_INSULATION_MATERIALS)[number];

/** One layer of board insulation over a whole surface: a floor, a ceiling or the plinth. */
export interface InsulationBoard<M extends string = InsulationMaterial> {
  material: M;
  thicknessMm: number;
  /** Thermal conductivity, W/(m·K); unset takes the material's typical value. */
  lambda?: number;
}

/** The building's own parameters, apart from its walls: heights, floor and ceiling build-up, orientation. */
/** What the ring beam can be insulated with on its outer side. */
export const RING_BEAM_INSULATION_MATERIALS = ['eps', 'greyEps', 'xps', 'stoneWool'] as const;
export type RingBeamInsulationMaterial = (typeof RING_BEAM_INSULATION_MATERIALS)[number];

/** The concrete ring beam along the top of the outside walls, in the masonry's place there. */
export interface RingBeam {
  /** Its height, mm, measured down from the top of the wall. */
  heightMm: number;
  /** Insulation set into the wall's outer side in front of the concrete, taking that much of the wall's thickness; null for none. */
  insulation: InsulationBoard<RingBeamInsulationMaterial> | null;
}

export interface ConstructionSettings {
  /** Floor to ceiling height of the walls, mm. */
  wallHeightMm: number;
  /** Height of the plinth at the foot of the walls, mm; 0 for none. */
  soklHeightMm: number;
  /** Insulation on the plinth of the outside walls, in place of the wall insulation there, or null for none. */
  plinthInsulation: InsulationBoard<PlinthInsulationMaterial> | null;
  /** Insulation under the floor, or null for none. */
  floorInsulation: InsulationBoard<FloorInsulationMaterial> | null;
  /** The concrete ring beam at the top of the outside walls, or null for none. */
  ringBeam: RingBeam | null;
  ceiling: {
    /** Area of the ceiling, m²; null takes the floor area, enlarged by the slope. */
    areaSqM: number | null;
    /**
     * Pitch of the ceiling, degrees from level: 0 for a flat ceiling, more for one that follows
     * the roof. A sloped ceiling covers more than the floor under it: its plan area / cos(slope).
     */
    slopeDeg: number;
    /** Insulation on the ceiling, or null for none. */
    insulation: InsulationBoard | null;
  };
  /** Which way plan north lies: degrees clockwise from the top of the drawing, 0 to under 360. */
  northOffsetDeg: number;
  /** What the heat-loss calculation needs beyond the geometry. */
  thermal: ThermalSettings;
  /** Where the building is, if looked up, with the climate estimate taken from it. */
  location: BuildingLocation | null;
}

export interface BuildingLocation {
  /** As the place search showed it: name, region, country. */
  name: string;
  latitude: number;
  longitude: number;
  /** The temperatures estimated for it and the years they come from, kept to say where the figures came from. */
  climate?: { outdoorDesignC: number; meanAnnualC: number; fromYear: number; toYear: number };
}

/** How the building is ventilated, for the ventilation heat loss. */
export type VentilationKind = 'natural' | 'mechanical';

export interface ThermalSettings {
  /** Thermal conductivity of the wall masonry, W/(m·K). */
  masonryLambda: number;
  /** Thermal-bridge allowance added to every envelope element's U, W/(m²·K). */
  thermalBridgeU: number;
  /** Mean annual outdoor temperature, °C — sets how much the ground tempers the floor's loss. */
  meanAnnualTempC: number;
  /** Air changes per hour at 50 Pa from a blower-door test (n50). */
  n50: number;
  ventilation: VentilationKind;
  /** Natural ventilation: the minimum air change per hour. */
  airChangePerH: number;
  /** Mechanical ventilation: heat-recovery efficiency, %. */
  heatRecoveryPct: number;
  /** Mechanical ventilation: supply airflow, m³/h; null takes the supply valves' total from the ventilation design. */
  supplyAirflowM3h: number | null;
}

/** Discriminated union for the background floor-plan layer */
export type Background =
  | { kind: 'dxf'; entities: DxfEntity[]; transform: DxfTransform }
  | {
      kind: 'image';
      src: string;
      /** The bitmap's own size, in image pixels — the one place pixels are meaningful. */
      naturalWidth: number;
      naturalHeight: number;
      /** Top-left corner of the placed image, in drawing millimetres. */
      x: number;
      y: number;
      /**
       * Millimetres per image pixel. Assumed on import (an image carries no scale) and
       * corrected by calibrating against a known distance.
       */
      mmPerPixel: number;
    };

/** Which of the four independent pipe networks a fixture's run belongs to. */
export type PlumbingLineType = 'cold' | 'hot' | 'hotReturn' | 'drain';

/**
 * The main house water connection — where cold water enters and (for this app's
 * purposes) where hot water is considered to originate, since there's no separate
 * water-heater hardware to place. The plumbing counterpart of the heating `Manifold`
 * and the ventilation `VentDistributionBox`.
 */
export interface WaterSource {
  id: string;
  name: string;
  position: Point;
  rotationDeg?: number;
}

/** Where every drain/soil pipe in the house ultimately connects — municipal sewer or septic. */
export interface SewerConnection {
  id: string;
  name: string;
  position: Point;
  rotationDeg?: number;
}

/**
 * What a fixture's pipe line ends at. A supply line (`cold`/`hot`/`hotReturn`) connects to
 * the main `waterSource`, another fixture's own point, or a tee onto another fixture's
 * *line* of the same type at whatever point along it was clicked; a `drain` connects the
 * same way to the `sewerConnection` instead of a water source. Both `fixture` and `pipe`
 * targets are what let several fixtures share a branch back to the hardware instead of
 * each one running its own dedicated line all the way there — `fixture` joins right at the
 * other fixture's own dot, `pipe` tees into the middle of a run it's already drawn.
 */
export type PlumbingConnectionTarget =
  | { kind: 'waterSource'; id: string }
  | { kind: 'sewerConnection'; id: string }
  | { kind: 'fixture'; id: string }
  /**
   * `point` is the tee's location, in the *other* line's own path at the moment the branch
   * was drawn — re-projected onto that path's current shape every time it's resolved, so a
   * later edit to the upstream run slides the tee along with it instead of leaving it
   * stranded in space.
   */
  | { kind: 'pipe'; fixtureId: string; lineType: PlumbingLineType; point: Point };

/**
 * A water outlet — sink, shower, toilet, washing machine, and so on. Up to four
 * independent pipe runs fan out from it: cold and hot supply, an optional hot-water
 * circulation return, and a drain. Each is manually routed and sized on its own, like a
 * deflector's `ductWaypoints`, so a fixture that doesn't need one (e.g. a toilet has no
 * hot line) simply leaves it `null`. Routing is entirely free-angle — waypoints are placed
 * exactly where clicked, with no horizontal/vertical snapping.
 */
export interface PlumbingFixture {
  id: string;
  name: string;
  position: Point;
  coldDiameterMm: number;
  hotDiameterMm: number;
  hotReturnDiameterMm: number;
  drainDiameterMm: number;
  /**
   * Manually-drawn interior elbows for each line — `null` means that line isn't routed
   * (or doesn't apply to this fixture). Each line carries its own target
   * (`coldTarget`, etc.) rather than sharing one fixture-level target, because a fixture
   * can have one line finished open (no target yet) while a sibling line is already
   * connected — a shared field couldn't tell those two states apart.
   */
  coldWaypoints: Point[] | null;
  coldTarget: PlumbingConnectionTarget | null;
  hotWaypoints: Point[] | null;
  hotTarget: PlumbingConnectionTarget | null;
  hotReturnWaypoints: Point[] | null;
  hotReturnTarget: PlumbingConnectionTarget | null;
  drainWaypoints: Point[] | null;
  drainTarget: PlumbingConnectionTarget | null;
  /** Derived lengths, mm — each a single run, recomputed whenever its line or target changes. */
  coldLengthMm: number;
  hotLengthMm: number;
  hotReturnLengthMm: number;
  drainLengthMm: number;
}

/**
 * In-progress manual routing session for one of a fixture's four pipe lines — the
 * plumbing counterpart of `DuctRoutingState`, generalised over which line is being drawn
 * since a fixture can route any of the four independently.
 */
export interface PlumbingRoutingState {
  fixtureId: string;
  lineType: PlumbingLineType;
  points: Point[];
}

export interface CalibrationState {
  active: boolean;
  point1: Point | null;
  point2: Point | null;
}

/**
 * A tape-measure reading. `end` is null while the second point is still being placed —
 * the canvas fills it in from the pointer so the distance updates as the mouse moves.
 */
export interface MeasurementState {
  start: Point | null;
  end: Point | null;
}

/** The kind of electrical device placed on the plan. */
export type ElectricalDeviceKind = 'light' | 'switch' | 'socket' | 'mainUnit';

/** The type of switch: master (controls lights directly) or slave (belongs to a master). */
export type SwitchType = 'master' | 'slave';

/**
 * A single electrical device placed on the plan — a light, wall switch, socket, or the
 * main breaker box. Analogous to `PlumbingFixture` but simpler: a device belongs to at
 * most one circuit and has no independent pipe routing; wires are owned by the circuit.
 */
export interface ElectricalDevice {
  id: string;
  name: string;
  kind: ElectricalDeviceKind;
  position: Point;
  rotationDeg?: number;
  /** Which circuit this device is part of. `null` means it hasn't been assigned yet. */
  circuitId: string | null;
  /** For lights: which switch controls this light. `null` means no switch assigned. */
  controlledBySwitchId: string | null;
  /** For sockets: how many socket units this device represents (e.g., double socket = 2). */
  socketCount?: number;
  /** For lights and sockets: free-text name of the room the device is in (e.g. "Kitchen"). */
  roomName?: string;
  /** For switches: whether this is a master or slave switch. Defaults to 'master'. */
  switchType?: SwitchType;
  /** For slave switches: which master switch this belongs to. */
  masterSwitchId?: string | null;
  /**
   * Mounting height above the floor, mm — e.g. a switch at 1200mm, a socket at 300mm, a
   * ceiling light at the room's ceiling height. Groundwork for placing devices correctly
   * on a future 3D model of the room (see `Zone.floorElevationMm`/`ceilingHeightMm`).
   */
  heightFromFloorMm: number;
}

/**
 * A single wire run within a circuit — a free-angle polyline drawn by the user, analogous
 * to a plumbing fixture's `coldWaypoints` but owned by the circuit rather than a device.
 * Optionally records which devices it connects (`fromDeviceId` / `toDeviceId`), so a circuit
 * can structurally represent "one circuit connects many sockets" rather than just grouping
 * devices by a shared ID.
 */
export interface ElectricalWire {
  id: string;
  /** The full path of this wire run, including start and end endpoints. */
  points: Point[];
  /** The device this wire starts from, if the user clicked a device to begin routing. */
  fromDeviceId: string | null;
  /** The device this wire ends at, if the user clicked a device to finish routing. */
  toDeviceId: string | null;
}

/**
 * One electrical circuit: groups any number of devices and holds their wiring geometry.
 * The electrical counterpart of a plumbing `WaterSource` (single origin, many endpoints).
 */
export interface ElectricalCircuit {
  id: string;
  name: string;
  color: string;
  wires: ElectricalWire[];
}

/**
 * How tiles line up row to row. `grid` stacks every row's seams directly on top of the
 * one above; `brick` (running bond) shifts alternating rows by `brickOffsetPercent` of a
 * tile width, like brickwork or a classic wood-floor stagger.
 */
export type TileLayout = 'grid' | 'brick';

/**
 * A tiled-floor zone: a drawn boundary (polygon or rectangle, same shape as a heating
 * `Zone`'s) plus an independent tile grid laid inside it. The grid's own position and
 * rotation are separate from the boundary, so it can be nudged and turned without
 * reshaping the room outline.
 */
export interface TileZone {
  id: string;
  name: string;
  color: string;
  polygon: Polygon;
  /** Tile width, mm, along the grid's own (unrotated) local x axis. */
  tileWidthMm: number;
  /** Tile length, mm, along the grid's own (unrotated) local y axis. */
  tileLengthMm: number;
  /** Grout/gap line thickness, mm — also the stroke width the grid lines are drawn at. */
  groutMm: number;
  /** Grid rotation, degrees, normalized to [0, 360). */
  gridRotationDeg: number;
  /** Grid origin, mm, in drawing coordinates — where the grid's local (0,0) sits. */
  gridOffsetXMm: number;
  gridOffsetYMm: number;
  /** Plain grid or a brick/running-bond stagger. */
  layout: TileLayout;
  /** For `layout: 'brick'`, how far alternating rows shift, as a percent of tile width (50 = classic half-brick). Unused for `layout: 'grid'`. */
  brickOffsetPercent: number;
  /** Height of this zone's floor above the building's reference datum, mm — see `Zone.floorElevationMm`. */
  floorElevationMm: number;
  /** Floor-to-ceiling height of this zone, mm — see `Zone.ceilingHeightMm`. */
  ceilingHeightMm: number;
}

/**
 * Which Knauf suspended-ceiling substructure a ceiling zone is built from.
 * - `cd-ud`: Knauf D112 — a two-level grid of CD 60/27 profiles (main/bearing profiles hung
 *   from the slab on direct hangers, battens clipped underneath with cross connectors),
 *   with a UD 28/27 perimeter track.
 * - `cd-single`: a single layer of CD 60/27 profiles hung straight from the slab on direct
 *   hangers, boards screwed to them — no main profiles above and no cross connectors.
 *   UD 28/27 perimeter track.
 * - `cw-uw`: Knauf D131-style self-supporting ceiling — CW profiles spanning wall to wall
 *   between UW tracks, with no hangers. Only practical for short spans (corridors, bathrooms).
 */
export type CeilingSystem = 'cd-ud' | 'cd-single' | 'cw-uw';

/**
 * Plasterboard type (EN 520 / DIN 18180 designations used by Knauf):
 * - `GKB`: standard board (type A).
 * - `GKBI`: impregnated, moisture-resistant board (type H2, green) — for wet rooms such as
 *   bathrooms and kitchens.
 */
export type BoardType = 'GKB' | 'GKBI';

/** Web depth of the CW/UW profiles used by a `cw-uw` ceiling, mm. */
export type CwProfileSize = 50 | 75 | 100;

/**
 * A drywall (plasterboard) ceiling zone: a drawn boundary plus the parameters its Knauf
 * substructure and board layout are generated from. The grid, hangers and board pieces are
 * never stored — they're derived from these fields on every render (see
 * `computeCeilingLayout` in `geometry/drywallCeiling.ts`).
 *
 * Naming follows Knauf: in the grid's local frame the *battens* (CD montážní profily, or
 * the CW profiles of a self-supporting ceiling — the ones the boards are screwed to) run
 * along local y; the *main* CD profiles run across them along local x.
 */
export interface CeilingZone {
  id: string;
  name: string;
  color: string;
  polygon: Polygon;
  system: CeilingSystem;
  /** Axis spacing of the battens / CW profiles the boards are screwed to, mm (Knauf "b"). */
  battenSpacingMm: number;
  /** Axis spacing of the main (bearing) CD profiles, mm (Knauf "c"). CD/UD only. */
  mainProfileSpacingMm: number;
  /** Spacing of the direct hangers along each hung profile, mm (Knauf "a") — the main profiles
   *  of a two-level grid, or the CD profiles themselves of a single grid. CD systems only. */
  hangerSpacingMm: number;
  /** CW/UW web depth. CW/UW only. */
  cwSize: CwProfileSize;
  /** Back-to-back doubled CW profiles, for a longer allowable span. CW/UW only. */
  cwDoubled: boolean;
  /**
   * Plasterboard length, mm. Boards always run across the battens (Knauf: ceilings must be
   * boarded transversely), so this is the dimension that spans them.
   */
  boardLengthMm: number;
  /** Plasterboard width, mm. */
  boardWidthMm: number;
  /** Plasterboard thickness, mm — drives the maximum batten spacing Knauf allows. */
  boardThicknessMm: number;
  /** Standard or impregnated (wet-room) board. */
  boardType: BoardType;
  /** How far each board row's end joints shift from the row before it, mm (Knauf: ≥ 400). */
  jointStaggerMm: number;
  /** Grid rotation, degrees, normalized to [0, 360). 0 = battens run along drawing y. */
  gridRotationDeg: number;
  /** Height of this zone's floor above the building's reference datum, mm — see `Zone.floorElevationMm`. */
  floorElevationMm: number;
  /** Floor-to-ceiling height of this zone, mm — see `Zone.ceilingHeightMm`. */
  ceilingHeightMm: number;
}

/**
 * Which stock lengths the user wants to buy for one profile type. `manualQuantities` is
 * null while the app picks the quantities itself (from `enabledLengthsMm`); once the user
 * types a quantity it holds the full hand-picked mix, keyed by length in mm.
 */
export interface ProfileStockChoice {
  enabledLengthsMm: number[];
  manualQuantities: Record<string, number> | null;
}

/** The title block ("razítko") fields of exported drawing sheets, saved with the project. */
export interface TitleBlockFields {
  drawnBy: string;
  checkedBy: string;
  investor: string;
  project: string;
  jobNumber: string;
  drawingNumber: string;
  copyNumber: string;
}

/** Drawing-sheet export settings, remembered with the project so a re-export matches the last one. */
export interface DrawingSheetSettings {
  titleBlock: TitleBlockFields;
  paper: 'A4' | 'A3';
  /** 1:N, or `'auto'` for the largest standard scale that fits. */
  scale: number | 'auto';
  color: boolean;
}
