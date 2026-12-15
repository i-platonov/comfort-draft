import type { StoreApi } from 'zustand';
import type { FurnitureKind, Point, SpiralStartDirection, ZoneConnectionCorner } from '../types';
import { placeOpeningOnWall } from '../geometry/openingPlacement';
import { getManifoldLayout } from '../geometry/manifoldRouting';
import { midpoint } from '../geometry/manualRouting';
import { getSpiralStubs } from '../geometry/spiral';
import type { StoreState } from './store';

/**
 * A sample single-storey house, 12 × 9 m, built through the same store actions the UI uses
 * so every derived thing (spirals, leader and duct lengths, rooms) comes out exactly as if
 * someone had drawn it by hand. Coordinates are wall centre lines, mm, +y down.
 *
 *   0        2500      7000      9500     12000
 *   ┌──────────────────┬──────────────────┐ 0
 *   │  Living + kitchen│     Bedroom      │
 *   │                  │                  │
 *   ├────────┬─────────┴──────────────────┤ 5000
 *   │ Entry  │           Hall             │
 *   │        ├─────────┬────────┬─────────┤ 6400
 *   │        │ Bedroom2│Bathroom│  Tech   │
 *   └────────┴─────────┴────────┴─────────┘ 9000
 */

/** Outside walls: Porotherm 30 Profi blocks, which are 300 mm, with 200 mm of grey EPS outside. */
const EXTERIOR_MM = 300;
const EXTERIOR_INSULATION_MM = 200;
const INTERIOR_MM = 150;
/**
 * How close a heating loop's outline comes to the walls: as close as the edge insulation
 * strip allows. A new loop has no padding of its own, so this is all there is.
 */
const LOOP_EDGE_MM = 50;
/**
 * Along the wall with the room's door the loop stays back further, leaving a strip for the
 * leaders to run in from the loop's outlet to the door: room for the first leg out of the
 * loop (the leader tool's minimum, 150 mm) and the leader pair beyond it.
 */
const LEADER_STRIP_MM = 300;
/** How far the kitchen units stand out from the wall; the floor under them isn't heated. */
const KITCHEN_UNIT_DEPTH_MM = 600;
/** The gap between two loops sharing a room. */
const LOOP_SPLIT_GAP_MM = 100;

type Rect = { x0: number; y0: number; x1: number; y1: number };

/** Every room, by its wall centre lines, with whether each side (left, top, right, bottom) is an outside wall. */
const ROOMS = {
  living: { name: 'Living room + kitchen', temperatureC: 20, rect: { x0: 0, y0: 0, x1: 7000, y1: 5000 }, outside: [true, true, false, false] },
  bedroom: { name: 'Bedroom', temperatureC: 20, rect: { x0: 7000, y0: 0, x1: 12000, y1: 5000 }, outside: [false, true, true, false] },
  entry: { name: 'Entry', temperatureC: 18, rect: { x0: 0, y0: 5000, x1: 2500, y1: 9000 }, outside: [true, false, false, true] },
  hall: { name: 'Hall', temperatureC: 20, rect: { x0: 2500, y0: 5000, x1: 12000, y1: 6400 }, outside: [false, false, true, false] },
  kidsRoom: { name: "Children's room", temperatureC: 20, rect: { x0: 2500, y0: 6400, x1: 7000, y1: 9000 }, outside: [false, false, false, true] },
  bathroom: { name: 'Bathroom', temperatureC: 24, rect: { x0: 7000, y0: 6400, x1: 9500, y1: 9000 }, outside: [false, false, false, true] },
  tech: { name: 'Technical room', temperatureC: 18, rect: { x0: 9500, y0: 6400, x1: 12000, y1: 9000 }, outside: [false, false, true, true] },
} as const satisfies Record<string, { name: string; temperatureC: number; rect: Rect; outside: readonly boolean[] }>;

type RoomKey = keyof typeof ROOMS;

/** A room's clear floor: its centre-line rectangle less half of each wall's thickness. */
function clearRect(key: RoomKey, inset = 0): Rect {
  const { rect, outside } = ROOMS[key];
  const half = (isOutside: boolean) => (isOutside ? EXTERIOR_MM : INTERIOR_MM) / 2 + inset;
  return { x0: rect.x0 + half(outside[0]), y0: rect.y0 + half(outside[1]), x1: rect.x1 - half(outside[2]), y1: rect.y1 - half(outside[3]) };
}


/** Matches the manifold's own end padding: a port can't sit closer to its end than this. */
const MANIFOLD_PORT_PADDING_MM = 120;

const centre = (rect: Rect): Point => ({ x: (rect.x0 + rect.x1) / 2, y: (rect.y0 + rect.y1) / 2 });

/** True when the project has nothing in it yet — a single floor, with no plan, walls or anything drawn in any workspace. */
export function isProjectEmpty(state: StoreState): boolean {
  return (
    state.floors.length === 1 &&
    state.background === null &&
    state.walls.length === 0 &&
    state.zones.length === 0 &&
    state.manifolds.length === 0 &&
    state.ventZones.length === 0 &&
    state.deflectors.length === 0 &&
    state.distributionBoxes.length === 0 &&
    state.fixtures.length === 0 &&
    state.waterSources.length === 0 &&
    state.sewerConnections.length === 0 &&
    state.electricalDevices.length === 0 &&
    state.electricalCircuits.length === 0 &&
    state.tileZones.length === 0 &&
    state.ceilingZones.length === 0 &&
    state.skylights.length === 0 &&
    state.furniture.length === 0
  );
}

/** Fills an empty project with the sample house. Does nothing to a project that has anything in it. */
export function generateSampleProject(store: Pick<StoreApi<StoreState>, 'getState'>): void {
  const s = () => store.getState();
  if (!isProjectEmpty(s())) return;

  buildWalls(s);
  buildOpenings(s);
  nameRooms(s);
  buildHeating(s);
  buildVentilation(s);
  buildElectrical(s);
  buildFurniture(s);

  // Leave it the way a freshly opened project is: nothing selected, the plan in view.
  s().setDesignMode('heating');
  s().setToolMode('select');
}

function buildWalls(s: () => StoreState) {
  const exterior: [Point, Point][] = [
    [{ x: 0, y: 0 }, { x: 12000, y: 0 }],
    [{ x: 12000, y: 0 }, { x: 12000, y: 9000 }],
    [{ x: 12000, y: 9000 }, { x: 0, y: 9000 }],
    [{ x: 0, y: 9000 }, { x: 0, y: 0 }],
  ];
  const interior: [Point, Point][] = [
    [{ x: 7000, y: 0 }, { x: 7000, y: 5000 }],
    [{ x: 0, y: 5000 }, { x: 12000, y: 5000 }],
    [{ x: 2500, y: 6400 }, { x: 12000, y: 6400 }],
    [{ x: 2500, y: 5000 }, { x: 2500, y: 9000 }],
    [{ x: 7000, y: 6400 }, { x: 7000, y: 9000 }],
    [{ x: 9500, y: 6400 }, { x: 9500, y: 9000 }],
  ];
  const add = (segments: [Point, Point][]) => {
    const before = new Set(s().walls.map((wall) => wall.id));
    segments.forEach(([a, b]) => s().addWall(a, b));
    return s().walls.filter((wall) => !before.has(wall.id)).map((wall) => wall.id);
  };
  const outside = add(exterior);
  s().updateWallsMaterial(outside, 'porotherm30');
  s().updateWallsThickness(outside, EXTERIOR_MM);
  s().addWallInsulationLayer(outside, 'greyEps', EXTERIOR_INSULATION_MM);
  s().updateWallsThickness(add(interior), INTERIOR_MM);
  s().selectWall(null);
}

/**
 * Doors and windows, each given by a point on its wall. A door's point is nudged into the
 * room it should open into, the same way a click on that side of the wall would place it.
 */
function buildOpenings(s: () => StoreState) {
  const place = (kind: 'door' | 'window', onWall: Point, opensToward?: Point, widthMm?: number) => {
    const target = opensToward ?? onWall;
    const placement = placeOpeningOnWall(s().walls, target, widthMm ?? (kind === 'door' ? 900 : 1200), 400);
    if (!placement) return;
    s().addOpening(placement.wallId, kind, placement.positionFraction, placement.side);
    if (widthMm) s().updateOpeningWidth(s().openings[s().openings.length - 1].id, widthMm);
  };
  // Doors: the point on the wall, then a point just inside the room the leaf swings into.
  place('door', { x: 0, y: 7400 }, { x: 150, y: 7400 }); // front door, into the entry
  place('door', { x: 2500, y: 5700 }, { x: 2650, y: 5700 }); // entry → hall
  place('door', { x: 4400, y: 5000 }, { x: 4400, y: 4850 }); // hall → living room
  place('door', { x: 9500, y: 5000 }, { x: 9500, y: 4850 }); // hall → bedroom
  place('door', { x: 5600, y: 6400 }, { x: 5600, y: 6550 }); // hall → children's room
  place('door', { x: 8250, y: 6400 }, { x: 8250, y: 6550 }); // hall → bathroom
  place('door', { x: 10750, y: 6400 }, { x: 10750, y: 6550 }); // hall → technical room
  // Windows, each kept clear of the furniture along its wall (see `buildFurniture`): none
  // behind the TV or the bed's headboard, none behind a wardrobe or a tall unit.
  place('window', { x: 0, y: 1500 }); // living room, beside the TV wall
  place('window', { x: 5925, y: 0 }); // kitchen, over the sink
  place('window', { x: 12000, y: 2500 }); // bedroom, beside the bed
  place('window', { x: 4750, y: 9000 }); // children's room, beside the desk
  place('window', { x: 8600, y: 9000 }, undefined, 900); // bathroom, a narrow one clear of the shower
  place('window', { x: 1250, y: 9000 }); // entry
  s().selectOpening(null);
}

function nameRooms(s: () => StoreState) {
  (Object.keys(ROOMS) as RoomKey[]).forEach((key) => {
    const { name, temperatureC } = ROOMS[key];
    s().updateRoomDefinition(centre(clearRect(key)), { name, temperatureC });
  });
  s().selectRoomAt(null);
}

/** One underfloor heating loop per room (two each in the big living room and bedroom), all fed from one manifold in the hall. */
function buildHeating(s: () => StoreState) {
  s().setDesignMode('heating');
  type Side = 'left' | 'top' | 'right' | 'bottom';
  /** A room's floor less the edge gap all round, and the leader strip along its door's wall. */
  const loopArea = (key: RoomKey, doorSide: Side): Rect => {
    const room = clearRect(key);
    const inset = (side: Side) => (side === doorSide ? LEADER_STRIP_MM : LOOP_EDGE_MM);
    return { x0: room.x0 + inset('left'), y0: room.y0 + inset('top'), x1: room.x1 - inset('right'), y1: room.y1 - inset('bottom') };
  };
  const loops: { key: RoomKey; name: string; rect: Rect; corner: ZoneConnectionCorner; startDirection?: SpiralStartDirection }[] = [];
  // Every loop's pipes leave it from the corner nearest its door, heading into the leader strip.
  const living = loopArea('living', 'bottom');
  // Split a little left of the middle, so the two loops come out about the same length: the
  // living room's leader to the manifold is the longer, and the kitchen loop stops at the
  // front of the worktop (no pipe goes under fitted units).
  const livingSplit = (living.x0 + living.x1) / 2 - 200;
  const kitchenFront = clearRect('living').y0 + KITCHEN_UNIT_DEPTH_MM;
  loops.push({ key: 'living', name: 'Living room', rect: { ...living, x1: livingSplit - LOOP_SPLIT_GAP_MM / 2 }, corner: 'bottom-right' });
  loops.push({ key: 'living', name: 'Kitchen', rect: { ...living, x0: livingSplit + LOOP_SPLIT_GAP_MM / 2, y0: kitchenFront }, corner: 'bottom-right' });
  // The bedroom is large too: two loops keep each under the usual 100 m circuit length. The
  // split is at the door, so both loops' outlets sit right by it.
  const bedroom = loopArea('bedroom', 'bottom');
  const bedroomSplit = 9500;
  loops.push({ key: 'bedroom', name: 'Bedroom (west)', rect: { ...bedroom, x1: bedroomSplit - LOOP_SPLIT_GAP_MM / 2 }, corner: 'bottom-right' });
  loops.push({ key: 'bedroom', name: 'Bedroom (east)', rect: { ...bedroom, x0: bedroomSplit + LOOP_SPLIT_GAP_MM / 2 }, corner: 'bottom-left' });
  // The entry's door to the hall is in its right-hand wall, so its pipes leave sideways.
  loops.push({ key: 'entry', name: ROOMS.entry.name, rect: loopArea('entry', 'right'), corner: 'top-right', startDirection: 'horizontal' });
  loops.push({ key: 'hall', name: ROOMS.hall.name, rect: loopArea('hall', 'bottom'), corner: 'bottom-left' });
  loops.push({ key: 'kidsRoom', name: ROOMS.kidsRoom.name, rect: loopArea('kidsRoom', 'top'), corner: 'top-right' });
  loops.push({ key: 'bathroom', name: ROOMS.bathroom.name, rect: loopArea('bathroom', 'top'), corner: 'top-left' });
  loops.push({ key: 'tech', name: ROOMS.tech.name, rect: loopArea('tech', 'top'), corner: 'top-left' });

  for (const loop of loops) {
    const before = new Set(s().zones.map((zone) => zone.id));
    s().setToolMode('drawRect');
    s().startDrawRect({ x: loop.rect.x0, y: loop.rect.y0 });
    s().finishDrawRect({ x: loop.rect.x1, y: loop.rect.y1 });
    const zone = s().zones.find((candidate) => !before.has(candidate.id));
    if (!zone) continue;
    s().updateZoneName(zone.id, loop.name);
    s().updateZoneHeatDemand(zone.id, { targetRoomTempC: ROOMS[loop.key].temperatureC });
    s().updateZoneConnectionCorner(zone.id, loop.corner);
    if (loop.startDirection) s().updateZoneStartDirection(zone.id, loop.startDirection);
  }
  s().setToolMode('select');

  // The manifold on the hall's top wall, midway along it, so the leaders split into two
  // bundles — one down each half of the hall — rather than all sharing one narrow corridor.
  const hall = clearRect('hall');
  s().placeManifoldAt({ x: 7200, y: hall.y0 });
  const manifold = s().manifolds[s().manifolds.length - 1];

  // Each loop's port and leader are planned the way a designer would, so no leader crosses
  // another: every leader runs down the hall in its own lane, and the lanes are stacked in
  // the same order as the ports — the lane nearest the manifold goes to the port at the
  // bundle's outer end. Loops entering the hall through the top wall's doors take the upper
  // lanes; those coming up from the rooms below, the lower ones.
  // The lanes start clear of the manifold's body (and of a click on it), one leader pair's
  // width and the gap between pairs apart.
  const LANE_PITCH_MM = 175;
  const lane = (index: number) => hall.y0 + 395 + index * LANE_PITCH_MM;
  const plans: { name: string; elbows: (outlet: Point, portX: number) => Point[] }[] = [
    // Left of the manifold, ports left to right = lanes top to bottom.
    { name: 'Kitchen', elbows: (o, x) => [{ x: o.x, y: o.y + 150 }, { x: 4700, y: o.y + 150 }, { x: 4700, y: lane(0) }, { x, y: lane(0) }] },
    { name: 'Living room', elbows: (o, x) => [{ x: o.x, y: o.y + 150 }, { x: 4100, y: o.y + 150 }, { x: 4100, y: lane(1) }, { x, y: lane(1) }] },
    { name: 'Entry', elbows: (o, x) => [{ x: o.x + 150, y: o.y }, { x: o.x + 150, y: lane(2) }, { x, y: lane(2) }] },
    { name: 'Hall', elbows: (o, x) => [{ x: o.x, y: o.y + 150 }, { x: o.x + 225, y: o.y + 150 }, { x: o.x + 225, y: lane(3) }, { x, y: lane(3) }] },
    { name: "Children's room", elbows: (o, x) => [{ x: o.x, y: o.y - 150 }, { x: 5900, y: o.y - 150 }, { x: 5900, y: lane(4) }, { x, y: lane(4) }] },
    // Right of the manifold, ports left to right = lanes bottom to top.
    { name: 'Bathroom', elbows: (o, x) => [{ x: o.x, y: o.y - 150 }, { x: 8000, y: o.y - 150 }, { x: 8000, y: lane(3) }, { x, y: lane(3) }] },
    { name: 'Technical room', elbows: (o, x) => [{ x: o.x, y: o.y - 150 }, { x: 10500, y: o.y - 150 }, { x: 10500, y: lane(2) }, { x, y: lane(2) }] },
    { name: 'Bedroom (east)', elbows: (o, x) => [{ x: o.x, y: lane(1) }, { x, y: lane(1) }] },
    { name: 'Bedroom (west)', elbows: (o, x) => [{ x: o.x, y: lane(0) }, { x, y: lane(0) }] },
  ];
  const halfSpan = Math.max(0, getManifoldLayout(manifold, s().zones).lengthMm / 2 - MANIFOLD_PORT_PADDING_MM);
  // Each bundle is drawn from its outer end inwards, so every elbow clicked next to the
  // manifold is clicked beside empty floor, not on a neighbour's leader (which would join it).
  const routeOrder = [8, 7, 6, 5, 0, 1, 2, 3, 4];
  routeOrder.forEach((index) => {
    const plan = plans[index];
    const zone = s().zones.find((candidate) => candidate.name === plan.name);
    if (!zone?.spiral) return;
    const stubs = getSpiralStubs(zone.spiral);
    if (!stubs) return;
    const portX = manifold.position.x - halfSpan + (2 * halfSpan * index) / (plans.length - 1);
    // With the leader tool: click each elbow, then the port on the manifold.
    s().startRouteZone(zone.id);
    plan.elbows(midpoint(stubs.start, stubs.end), portX).forEach((elbow) => s().addRoutePoint(elbow));
    s().addRoutePoint({ x: portX, y: manifold.position.y });
    if (s().routing) s().cancelRouting();
  });
  s().selectZone(null);
  s().selectManifold(null);
}

/** Supply air to the living rooms, extract from the kitchen, bathroom and technical room, all ducted to the unit in the technical room. */
function buildVentilation(s: () => StoreState) {
  s().setDesignMode('ventilation');
  const tech = clearRect('tech');
  s().placeDistributionBoxAt({ x: (tech.x0 + tech.x1) / 2, y: tech.y1 - 500 });
  const box = s().distributionBoxes[s().distributionBoxes.length - 1];

  const living = clearRect('living');
  const bedroom = clearRect('bedroom');
  const kids = clearRect('kidsRoom');
  const bath = clearRect('bathroom');
  const deflectors: { at: Point; type: 'supply' | 'extract'; name: string; m3h: number }[] = [
    { at: { x: living.x0 + 1700, y: living.y0 + 1500 }, type: 'supply', name: 'Living room', m3h: 60 },
    { at: { x: living.x1 - 1200, y: living.y0 + 1000 }, type: 'extract', name: 'Kitchen', m3h: 60 },
    { at: centre(bedroom), type: 'supply', name: 'Bedroom', m3h: 40 },
    { at: centre(kids), type: 'supply', name: "Children's room", m3h: 30 },
    { at: centre(bath), type: 'extract', name: 'Bathroom', m3h: 50 },
    { at: { x: tech.x0 + 500, y: tech.y0 + 500 }, type: 'extract', name: 'Technical room', m3h: 20 },
  ];

  const hall = clearRect('hall');
  // Supply and extract ducts run down the hall side by side, so they don't sit on top of each other.
  const runY = { supply: hall.y0 + 450, extract: hall.y1 - 450 };
  for (const spec of deflectors) {
    const before = new Set(s().deflectors.map((deflector) => deflector.id));
    s().placeDeflectorAt(spec.at, spec.type);
    const deflector = s().deflectors.find((candidate) => !before.has(candidate.id));
    if (!deflector) continue;
    s().updateDeflectorName(deflector.id, spec.name);
    s().updateDeflectorAirflowM3h(deflector.id, spec.m3h);

    s().startRouteDuct(deflector.id);
    const inTech = spec.at.x > tech.x0 && spec.at.y > tech.y0;
    if (!inTech) {
      s().addDuctRoutePoint({ x: spec.at.x, y: runY[spec.type] });
      s().addDuctRoutePoint({ x: box.position.x + (spec.type === 'supply' ? -150 : 150), y: runY[spec.type] });
    }
    // A click on the box connects the duct to it and ends the route.
    s().addDuctRoutePoint(box.position);
    if (s().ductRouting) s().finishDuctRoutingAtPoint();
  }
  s().setToolMode('select');
  s().selectDeflector(null);
  s().selectDistributionBox(null);
}

/** A light and switch per room, sockets along the walls, all on circuits fed from the board in the technical room. */
function buildElectrical(s: () => StoreState) {
  s().setDesignMode('electrical');
  const tech = clearRect('tech');
  s().placeElectricalDeviceAt({ x: tech.x1 - 100, y: tech.y0 + 600 }, 'mainUnit');

  const newCircuit = (name: string) => {
    s().addElectricalCircuit();
    const circuit = s().electricalCircuits[s().electricalCircuits.length - 1];
    s().updateElectricalCircuitName(circuit.id, name);
    return circuit.id;
  };
  const lighting = newCircuit('Lighting');
  const socketsDay = newCircuit('Sockets – living area');
  const socketsNight = newCircuit('Sockets – bedrooms');
  const socketsWet = newCircuit('Sockets – bathroom & technical');

  const device = (at: Point, kind: 'light' | 'switch' | 'socket', circuitId: string, rotationDeg = 0) => {
    s().placeElectricalDeviceAt(at, kind);
    const placed = s().electricalDevices[s().electricalDevices.length - 1];
    s().assignDeviceToCircuit(placed.id, circuitId);
    if (rotationDeg) s().updateElectricalDeviceRotation(placed.id, rotationDeg);
    return placed.id;
  };
  /** A ceiling light in the middle of the room and its switch on the wall by the door. */
  const lightWithSwitch = (key: RoomKey, switchAt: Point) => {
    const light = device(centre(clearRect(key)), 'light', lighting);
    const switchId = device(switchAt, 'switch', lighting);
    s().setLightControllingSwitch(light, switchId);
  };

  const living = clearRect('living');
  const bedroom = clearRect('bedroom');
  const entry = clearRect('entry');
  const hall = clearRect('hall');
  const kids = clearRect('kidsRoom');
  const bath = clearRect('bathroom');

  lightWithSwitch('living', { x: 3800, y: living.y1 - 60 }); // by the doorway from the hall
  lightWithSwitch('bedroom', { x: 9000, y: bedroom.y1 - 60 });
  lightWithSwitch('entry', { x: entry.x0 + 60, y: 6700 });
  lightWithSwitch('hall', { x: hall.x0 + 60, y: 6100 });
  lightWithSwitch('kidsRoom', { x: 6100, y: kids.y0 + 60 });
  lightWithSwitch('bathroom', { x: 7700, y: hall.y1 - 60 });
  lightWithSwitch('tech', { x: 10200, y: hall.y1 - 60 });

  // Sockets: on the wall face, turned to face into the room, and never hidden behind
  // furniture — by the sofa's end, over the kitchen worktop, beside each bed.
  const bedMid = (bedroom.x0 + bedroom.x1) / 2;
  const sockets: { circuit: string; x: number; y: number; r: number; heightMm?: number }[] = [
    { circuit: socketsDay, x: living.x0 + 60, y: 1200, r: 90 },
    { circuit: socketsDay, x: living.x0 + 60, y: 2900, r: 90 },
    { circuit: socketsDay, x: 3300, y: living.y1 - 60, r: 0 },
    { circuit: socketsDay, x: 5000, y: living.y0 + 60, r: 180, heightMm: 1100 },
    { circuit: socketsDay, x: 6500, y: living.y0 + 60, r: 180, heightMm: 1100 },
    { circuit: socketsNight, x: bedMid - 1050, y: bedroom.y0 + 60, r: 180 },
    { circuit: socketsNight, x: bedMid + 1050, y: bedroom.y0 + 60, r: 180 },
    { circuit: socketsNight, x: bedroom.x1 - 60, y: 3800, r: 270 },
    { circuit: socketsNight, x: kids.x0 + 60, y: 7700, r: 90 },
    { circuit: socketsNight, x: kids.x1 - 60, y: 8300, r: 270 },
    { circuit: socketsWet, x: bath.x0 + 60, y: 7300, r: 90, heightMm: 1200 },
    { circuit: socketsWet, x: tech.x0 + 60, y: 7300, r: 90 },
  ];
  for (const socket of sockets) {
    const id = device({ x: socket.x, y: socket.y }, 'socket', socket.circuit, socket.r);
    if (socket.heightMm) s().updateElectricalDeviceHeight(id, socket.heightMm);
  }

  s().autoWireElectricalCircuits();
  s().selectElectricalDevice(null);
  s().selectElectricalCircuit(null);
}

/** Enough furniture to make each room read as what it is. Positions are piece centres; the front faces +y before rotation. */
function buildFurniture(s: () => StoreState) {
  const living = clearRect('living');
  const bedroom = clearRect('bedroom');
  const kids = clearRect('kidsRoom');
  const bath = clearRect('bathroom');
  const tech = clearRect('tech');
  const entry = clearRect('entry');

  // Every piece's back is its top edge before rotation, so a piece backed onto the top wall
  // keeps 0°, the right wall 90°, the bottom wall 180° and the left wall 270°.
  const pieces: { kind: FurnitureKind; at: Point; rotationDeg?: number; widthMm?: number; mirrored?: boolean }[] = [
    // Living room: TV on its stand against the top wall, the corner sofa facing it from the
    // bottom wall, kept clear of the side window and of the doorway from the hall.
    { kind: 'tvStand', at: { x: living.x0 + 1500, y: living.y0 + 200 } },
    { kind: 'tv', at: { x: living.x0 + 1500, y: living.y0 + 200 } },
    { kind: 'rug', at: { x: living.x0 + 1500, y: living.y1 - 2400 } },
    { kind: 'coffeeTable', at: { x: living.x0 + 1500, y: living.y1 - 2500 } },
    { kind: 'cornerSofa', at: { x: living.x0 + 1500, y: living.y1 - 925 }, rotationDeg: 180 },
    // Kitchen along the top wall with the sink under the window and the fridge at the end.
    { kind: 'kitchenCounter', at: { x: living.x1 - 1500, y: living.y0 + 300 }, widthMm: 3000 },
    { kind: 'kitchenSink', at: { x: living.x1 - 1000, y: living.y0 + 300 } },
    { kind: 'oven', at: { x: living.x1 - 2300, y: living.y0 + 300 } },
    { kind: 'fridge', at: { x: living.x1 - 325, y: living.y0 + 1100 }, rotationDeg: 90 },
    // Dining table in front of the kitchen, two chairs either side facing it.
    { kind: 'diningTable', at: { x: 5000, y: 2700 } },
    { kind: 'chair', at: { x: 4600, y: 2000 } },
    { kind: 'chair', at: { x: 5400, y: 2000 } },
    { kind: 'chair', at: { x: 4600, y: 3400 }, rotationDeg: 180 },
    { kind: 'chair', at: { x: 5400, y: 3400 }, rotationDeg: 180 },
    // Bedroom: the bed's head against the top wall between nightstands, the wardrobe on the
    // windowless wall opposite the window.
    { kind: 'bed', at: { x: (bedroom.x0 + bedroom.x1) / 2, y: bedroom.y0 + 1050 } },
    { kind: 'nightstand', at: { x: (bedroom.x0 + bedroom.x1) / 2 - 1050, y: bedroom.y0 + 200 } },
    { kind: 'nightstand', at: { x: (bedroom.x0 + bedroom.x1) / 2 + 1050, y: bedroom.y0 + 200 } },
    { kind: 'wardrobe', at: { x: bedroom.x0 + 300, y: bedroom.y1 - 1325 }, rotationDeg: 270 },
    // Children's room: bed head to the left wall, desk on the bottom wall beside the window.
    { kind: 'singleBed', at: { x: kids.x0 + 1000, y: kids.y0 + 550 }, rotationDeg: 270 },
    { kind: 'desk', at: { x: kids.x1 - 750, y: kids.y1 - 350 }, rotationDeg: 180 },
    { kind: 'chair', at: { x: kids.x1 - 750, y: kids.y1 - 950 } },
    // Bathroom: wall-hung toilet on its installation wall, basin by the door, shower in the corner.
    { kind: 'installationWall', at: { x: bath.x1 - 100, y: 7600 }, rotationDeg: 90, widthMm: 1100 },
    { kind: 'toilet', at: { x: bath.x1 - 470, y: 7600 }, rotationDeg: 90 },
    { kind: 'washbasin', at: { x: bath.x0 + 225, y: bath.y0 + 700 }, rotationDeg: 270 },
    { kind: 'shower', at: { x: bath.x0 + 450, y: bath.y1 - 450 } },
    // Technical room: heat pump and MVHR unit along the outside wall, the washing machine on
    // the side wall clear of the door; the heat pump's outdoor unit outside.
    { kind: 'heatPumpIndoor', at: { x: tech.x0 + 300, y: tech.y1 - 340 }, rotationDeg: 180 },
    { kind: 'mvhrUnit', at: { x: tech.x0 + 1075, y: tech.y1 - 300 }, rotationDeg: 180 },
    { kind: 'washingMachine', at: { x: tech.x1 - 300, y: tech.y0 + 1225 }, rotationDeg: 90 },
    { kind: 'heatPumpOutdoor', at: { x: 12000 + EXTERIOR_MM / 2 + EXTERIOR_INSULATION_MM + 500, y: 7700 }, rotationDeg: 270 },
    // Entry: a coat wardrobe on the wall opposite the front door, clear of the hall door.
    { kind: 'wardrobe', at: { x: entry.x1 - 300, y: 6800 }, rotationDeg: 90, widthMm: 1200 },
  ];

  for (const piece of pieces) {
    s().startPlacingFurniture(piece.kind);
    s().placeFurnitureAt(piece.at);
    const placed = s().furniture[s().furniture.length - 1];
    s().updateFurniture(placed.id, {
      ...(piece.rotationDeg ? { rotationDeg: piece.rotationDeg } : {}),
      ...(piece.widthMm ? { widthMm: piece.widthMm } : {}),
      ...(piece.mirrored ? { mirrored: true } : {}),
    });
  }
  s().setToolMode('select');
  s().selectFurniture(null);
}
