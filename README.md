<div align="center">

<!-- GitHub swaps these by the reader's theme. -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".github/banner-dark.png">
  <source media="(prefers-color-scheme: light)" srcset=".github/banner-light.png">
  <img alt="Comfort Draft — draw your rooms and ducts, get real pipe and duct routing" src=".github/banner-light.png">
</picture>

### [**Try it out**](https://co-draft.eu/app/)

[![Licence](https://img.shields.io/badge/licence-Apache%202.0-blue)](LICENSE)
[![Built with](https://img.shields.io/badge/React%20·%20TypeScript%20·%20Vite-black)](#tech-stack)

</div>

# Comfort Draft

Design a house's building services in the browser, in one tool: underfloor heating
loops, ventilation ducts, plumbing, electrical circuits, floor tiles and drywall
ceilings — on top of walls, doors and windows you draw yourself or trace from a floor
plan, over as many floors as the building has. Every system gives real lengths and
quantities you can build and order from, and the building's design heat loss is
worked out from its walls, openings and insulation.

**No install, no account** — open the designer at [co-draft.eu/app](https://co-draft.eu/app/). Your project
stays in your browser. Only two optional features send anything out: AI wall
extraction sends the floor-plan image to the model provider you pick, with your own API
key, and the climate lookup sends a place name to Open-Meteo.

Free and open source, built on top of [Arend Jan Kramer's Underfloor Heating
Designer](https://github.com/ArendJanKramer/underfloor-heating-designer) (see
[Origin](#origin) below).

## Screenshots

<table>
<tr>
<td width="50%">

<img src=".github/screenshot-heating.png" alt="Heating workspace: multiple manifolds, colour-coded per-zone pipe spirals, and per-zone heat output in the side panel">

**Heating** — place multiple manifolds, route each room's spiral back to whichever one
it belongs to, and read live length, flow, and heat-output-per-zone numbers as you draw.

</td>
<td width="50%">

<img src=".github/screenshot-ventilation.png" alt="Ventilation workspace: supply and extract ducts routed to distribution boxes, with per-deflector airflow labels">

**Ventilation** — route supply (red) and extract (blue) ducts from each deflector to a
distribution box, with per-deflector airflow shown right on the plan.

</td>
</tr>
</table>

## Getting a project going

- **Generate a sample project** — an empty project shows a button in the viewport that
  builds a complete single-storey house: insulated Porotherm walls, doors and windows,
  named rooms, heating loops routed to a manifold, ventilation, wired electrics and
  furniture. A quick way to see every workspace in use.
- **Start from scratch** (Project section) clears the current project.
- **Save / Load project** — the whole design, every floor included, to a JSON file and
  back. The project is also kept in the browser between visits.
- **Floor plan underlay** — import a raster image (PNG, JPG, WEBP, GIF) or a DXF,
  move it into place, and calibrate its scale by clicking two points a known distance
  apart.
- **AI wall extraction** (optional) — trace walls, doors and windows from an imported
  image with a vision model (Gemini Flash, Claude Haiku or GPT-4o mini) using your own
  API key, which stays in your browser.

## Floors

A project starts as a single storey with no basement. The floor switcher above the
workspace dropdown lists the building's floors top to bottom and adds a floor above
it or a basement below. Each floor has its own plan underlay, walls, rooms and every
system; settings, construction details and the drawing title block are shared.

- Floors are named by level (1st floor, 2nd floor…, Basement, Basement 2) unless you
  name them yourself, in the Floors section of the Setup tab.
- The walls of the floor below show faintly under the current one, to draw over.
- Each floor is heated or unheated (basements default to unheated), which the heat
  loss takes into account — see [Construction](#-construction).
- Deleting a floor closes the gap: the floors above it (or below, for a basement) move
  one level.

## Workspaces

The workspace dropdown at the top of the side panel switches between eight design
modes. Each has its own tools, side-panel tabs and totals; all of them share the walls
and the floor plan underneath.

### 🔥 Heating

- **Several manifolds** — a zone belongs to whichever one its leader is routed to.
- **Zones** — drawn as a polygon (click the corners, double-click to close) or a
  rectangle; drag their corners afterwards.
- **Per-zone settings** — pipe spacing, padding to the walls (0 by default), flow rate,
  which corner the supply and return connect at, and whether the spiral leaves running
  horizontally or vertically.
- **Counter-flow spirals**, generated inside each zone: supply winds inward, return
  winds back out between it, so warm and cool runs alternate. Runs stay horizontal and
  vertical and follow the room's real outline, notches and L-shapes included, with
  bends no tighter than the pipe allows. Zones with diagonal walls get a contour-
  following spiral instead. Individual spiral corners can be dragged, and reset.
- **Leader routing** — click from a zone's spiral to a manifold port. Leaders steer
  round walls (through door openings, never windows) and keep clear of other leaders;
  ending a leader on another zone's leader **merges** the two zones into one circuit on
  one manifold port.
- **Numbers per zone and in total** — loop and leader length with an over-length
  warning, flow, heat output (W and W/m²), water volume, pipe size (16/17/18/20 mm).
- **Required flow** — from each room's heat loss (or a whole-house figure spread over
  the zones), with a one-click "apply flow rate" per zone or for all.

### 🌬️ Ventilation

- **Vent zones** outline rooms; deflectors inside them are counted per room.
- **Supply and extract deflectors** with their own airflow (m³/h) and label position.
- **Distribution boxes** and **duct routing** from each deflector, drawn as flexible
  duct.
- **Balancing** against the ventilation unit's rated exchange, with warnings when the
  supply or extract total drifts; duct diameter 75 or 90 mm.

### 💧 Plumbing

- **Water sources** and **sewer connections**, placed and dragged on the plan.
- **Fixtures**, each with its own cold, hot, hot-return (circulation) and drain pipe,
  routed to a source or the sewer connection, with per-pipe diameters.
- Total length per pipe kind.

### ⚡ Electrical

- **Lights, switches, sockets** (single or multiple) and **distribution boards**, with
  mounting height, rotation and room name.
- **Circuits** grouping the devices; master/slave switches and which switch controls
  which light.
- **Auto-wire** connects switches to their lights, master switches to their slaves, and
  sockets on the same circuit; wires can be shown or hidden.
- **CSV export** of the circuits table: rooms, circuits, devices and sockets.

### 🔲 Tiles

- Tile zones drawn as polygon or rectangle, laid as a **grid** or **brick** pattern
  with tile size, grout width and brick offset.
- Drag the grid on the plan to move where the cuts fall.

### ⬜ Ceiling (drywall)

- Ceiling zones laid out after Knauf systems: **CD/UD on direct hangers** (D112),
  a **single CD grid**, or **self-supporting CW/UW** with free-span checks.
- Profile, hanger and board spacing, board size and type (GKB, or impregnated GKBI for
  wet rooms), joint stagger — with warnings past the manufacturer's limits.
- Plasterboard layout on the plan, with cut boards marked.
- **Shopping list**: profile bars picked from the stock lengths you allow (or your own
  quantities), joints, hangers, anchors, connectors, fixings, screws, and boards with
  offcuts reused.

### 🧱 Construction

- **Walls** — drawn by clicking, snapping to other walls' ends, with optional
  orthogonal snap; select several to change them together.
  - **Materials** (Porotherm 30/38/44, Heluz Family 30/38, Ytong 30, solid brick,
    sand-lime, concrete) with their λ and thickness, or your own λ.
  - **Insulation layers** (EPS, grey EPS, stone wool, glass wool), the first placed on
    the outer side automatically.
- **Doors and windows** in the walls, with width, height, sill, door type and swing
  side, and their **Uw**; **roof windows** placed on the plan.
- **Building** — wall and plinth height, plinth insulation, concrete ring beam with its
  own insulation, floor insulation, ceiling insulation and **ceiling slope** (a sloped
  ceiling's area is its plan area ÷ cos(slope)), and which way north is.
- **Rooms** — the spaces the walls enclose, detected automatically; give them a name
  and temperature, or let them take those of the heating zone inside.
- **Heat loss**, simplified after EN 12831:
  - **Transmission** through outside walls, plinth, ring beam, windows, doors, roof
    windows, floor and ceiling, plus a thermal-bridge allowance.
  - **Ventilation** loss: infiltration (n50), and natural air change or mechanical
    supply after heat recovery.
  - **Per room**, with heat passing between rooms at different temperatures, and shown
    on the plan.
  - **Over several floors**: only the lowest floor loses heat to the ground and only the
    top one to the roof space, except where a floor reaches past the one above or
    below it; nothing is lost to a heated floor except between rooms at different
    temperatures; an unheated floor (a cellar) takes half the temperature difference;
    basement walls lose heat to the ground.
  - **Whole-building total**, which can be handed to the heating design.
  - **Climate lookup** — search a place to fill in its design outdoor temperature and
    yearly mean from Open-Meteo data.

### 🛋️ Furniture

- A catalogue of 34 pieces — sofas, beds, tables, wardrobes, kitchen units and
  appliances, sanitary ware, installation walls, heat pumps, an MVHR unit, a chimney,
  PV battery and inverter, a rug — drawn to scale in grey.
- A ghost preview follows the cursor while placing; rotate, mirror, resize, rename or
  duplicate them.
- Optionally shown faintly in the other workspaces, to plan around.

## Around the canvas

- **Grid** under the plan, its spacing following the zoom.
- **Fit view** to frame the whole drawing; **tape measure** for one-off distances.
- **Drawing export** — print-ready sheets on A3 or A4 at a chosen scale, as SVG or
  through the browser's Print / PDF:
  - heating, ventilation and electrical plans;
  - an **axonometric** view, isometric or perspective, with an optional cutaway;
  - a **construction schedule**: openings, building data and the heat-loss table;
  - colour or black-and-white, with a title block saved in the project.
- **Languages** — English, German and Czech, switchable at any time.

## MCP server — let an AI agent build the model

Comfort Draft ships a [Model Context Protocol](https://modelcontextprotocol.io) server, so an
agent (Claude Code, Claude Desktop, or any MCP client) can design a building for you: walls,
doors and windows, underfloor heating, ventilation, plumbing, electrical, tiles, drywall
ceilings and furniture, over several floors. It drives the **same store the app uses**, so every
number — spiral and leader lengths, duct lengths, room detection, heat loss — is exactly what the
app would work out. The result is a project file you open in the app with **Load project**.

It runs on your machine and sends nothing anywhere.

```bash
npm install
# Claude Code — use the absolute path of this checkout:
claude mcp add comfort-draft -- node /path/to/comfort-draft/scripts/mcp.mjs --project /path/to/house.json
```

Or in any client's MCP config:

```json
{
  "mcpServers": {
    "comfort-draft": {
      "command": "node",
      "args": ["/path/to/comfort-draft/scripts/mcp.mjs", "--project", "/path/to/house.json"]
    }
  }
}
```

`scripts/mcp.mjs` works from any directory. (Don't point a client at `npm run mcp`: npm prints a
banner on stdout, which carries the protocol. `npm run --silent mcp` is fine, from the repository.)

With `--project` (or `COMFORT_DRAFT_PROJECT`) the file is opened if it exists and **rewritten after
every change**, so you can watch it grow and load it in the app at any point. Without it the
agent can still call `project_save`. `project_new` detaches the file instead of overwriting it.

Then ask the agent something like *"Design a 9 × 7 m single-storey house with a living room,
kitchen, two bedrooms and a bathroom: underfloor heating, MVHR, plumbing and electrics. Save it
to /path/to/house.json."*

**Tools** (everything is millimetres, +x right, +y down; each takes an optional `floor`):

| Area | Tools |
| --- | --- |
| Project and floors | `project_overview`, `project_new` (optionally the sample house), `project_open`, `project_save`, `project_undo`, `project_export_json`, `project_import_json`, `floor_list`, `floor_add`, `floor_update`, `floor_delete` |
| Construction | `walls_add`, `walls_add_outline`, `walls_update`, `openings_add`, `openings_update`, `rooms_list`, `rooms_set`, `skylights_add`, `building_set` |
| Heating | `heating_manifolds_add`, `heating_zones_add`, `heating_zone_update`, `heating_zone_route`, `heating_settings_set`, `heating_apply_required_flow`, `heating_summary` |
| Ventilation | `vent_zones_add`, `vent_boxes_add`, `vent_deflectors_add`, `vent_duct_route`, `vent_settings_set`, `vent_summary` |
| Plumbing | `plumbing_hardware_add`, `plumbing_fixtures_add`, `plumbing_route`, `plumbing_settings_set`, `plumbing_summary` |
| Electrical | `electrical_circuits_add`, `electrical_devices_add`, `electrical_assign`, `electrical_autowire`, `electrical_summary`, `electrical_circuits_csv` |
| Tiles, ceilings, furniture | `tile_zones_add`, `ceiling_zones_add`, `ceiling_zone_update`, `ceiling_materials`, `furniture_add` |
| Any element | `list_elements`, `delete_elements`, `move_element` |
| Results | `heat_loss_report`, `building_quantities`, `design_check`, `drawing_render` (SVG sheets), `drawing_titleblock_set` |

A call that fails changes nothing and says what to fix; `project_undo` steps back through the last
30 changes. Heating leaders find their own way round walls, but ventilation ducts and plumbing
pipes are drawn through the points the agent gives them. The server's built-in instructions tell
the agent the conventions and the order to work in.

## Tech Stack

- **Vite** + **React** + **TypeScript**
- **react-konva** / **konva** — Interactive 2D canvas
- **zustand** — State management, persisted to `localStorage`
- **i18next** / **react-i18next** — Translations (English, German, Czech)
- **dxf-parser** — DXF file parsing
- **clipper-lib** — Polygon offsetting and clipping
- **Vitest** — Unit tests
- **@modelcontextprotocol/sdk** + **zod** — The MCP server (`src/mcp/`)

## Getting Started

```bash
npm install
npm run dev      # Start development server: landing page at /, the app at /app/
npm run build    # Production build
npm test         # Run unit tests
npm run lint     # ESLint
```

## Usage

1. **Start** from the sample project, or import a floor plan and calibrate its scale.
2. **Draw the building** in **Construction**: walls, doors and windows (by hand or with
   AI extraction), then the building's heights and insulation. Add floors from the
   floor switcher.
3. **Design each system** in its workspace: draw zones, place hardware (manifolds,
   distribution boxes, water sources, boards), and route pipes, ducts and wires by
   clicking from the zone or device to the hardware.
4. **Check the heat loss** in Construction → Heat loss, hand the total to the heating
   design, and apply the required flow to the loops.
5. **Read the numbers** in each workspace's tabs, and **export drawings** or the
   circuits table.

## Floor plan import

- **Images** (PNG, JPG/JPEG, WEBP, GIF) are the primary workflow: auto-fitted to the
  viewport, movable, and calibrated to scale. They're also what AI extraction works on.
- **DXF** is supported for `LINE`, `LWPOLYLINE`, `POLYLINE`, `CIRCLE` and `ARC`
  entities. Some exporters produce other entity types or put all geometry at Y = 0; if a
  DXF renders nothing, export it as an image instead.

## Architecture

```text
index.html                — Landing page at / (static HTML, no JavaScript)
app/index.html            — The design app at /app/
public/                   — Served as-is: robots.txt, sitemap.xml, llms.txt, 404 page, images
deploy/Caddyfile          — The production web server
src/
  types.ts                — Core types (walls, openings, zones, manifolds, deflectors, fixtures, devices, floors…)
  i18n/                   — i18next setup and en/de/cs translations
  geometry/
    spiral.ts, contourSpiral.ts, spiralEditing.ts — Heating spirals and their editing
    manualRouting.ts, manifoldRouting.ts, zoneMerge.ts — Leaders, manifold ports, merged circuits
    wallAvoidance.ts      — Routing leaders round walls and other leaders
    ductRouting.ts, zigzag.ts, ventZones.ts — Ventilation
    plumbingRouting.ts    — Plumbing pipes
    tileGrid.ts           — Tile layouts
    drywallCeiling.ts     — Knauf ceiling grids, boards and shopping list
    rooms.ts, exteriorWalls.ts, wallSnap.ts, masonry.ts, wallInsulation.ts — Walls and rooms
    heatLoss.ts, roomHeatLoss.ts, floorStack.ts, zoneHeatDemand.ts, heat.ts — Heat loss and heat output
    furniture.ts, grid.ts, floorPlanExtraction.ts — Furniture, grid, AI extraction format
  llm/floorPlanVision.ts  — Calls to the vision model providers
  climate/openMeteo.ts    — Place search and climate data
  state/
    store.ts              — Zustand store: all state and actions, persisted to localStorage
    floors.ts             — Floors, switching between them, building-wide heat loss
    construction.ts, sampleProject.ts — Building parameters, the sample house
  export/
    drawing/              — Drawing sheets (plans, axonometry, schedule) as SVG
    electricalCircuitsTable.ts — Circuits CSV
  mcp/                    — MCP server (launched by scripts/mcp.mjs): session (project file, undo), tools per system, stdio entry (server.ts)
  components/
    Canvas/               — Konva stage and its layers, one per system
    SidePanel/            — Workspace and floor pickers, tabs and cards for every system
    TopToolbar/, Toolbar/ — Tools and hints
    ExportDrawingDialog/  — Drawing export
```

## Known Limitations

- **Heat loss** is a simplified EN 12831 estimate: slabs between floors and the ground
  use fixed build-ups, floor and ceiling insulation and the ceiling slope are one
  setting for the whole building, and ventilated volume assumes a flat ceiling.
- **Floors** aren't connected yet: no risers carry pipes, ducts or cables between
  them, and quantities and drawings cover one floor at a time.
- **Spirals**: padding insets the zone's bounding rectangle rather than each concave
  edge, and a room that a single pass would cross twice (an hourglass shape) has its
  isolated pocket skipped.
- **Large DXF files** may be slow to render.

## Origin

Comfort Draft started as a fork of [Underfloor Heating
Designer](https://github.com/ArendJanKramer/underfloor-heating-designer) by Arend Jan
Kramer, and builds on it with multi-manifold support, ventilation, plumbing, electrical, tile,
drywall-ceiling, construction and furniture workspaces, multiple floors, a heat-loss
calculation, drawing export, and English/German/Czech translations.

## License

Licensed under the [Apache License, Version 2.0](LICENSE).

```
Copyright 2026 Arend Jan Kramer

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```
