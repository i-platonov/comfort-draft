/** Shown to the agent when it connects: how to build a model that comes out right. */
export const SERVER_INSTRUCTIONS = instructions('local');

export type ServerMode = 'local' | 'hosted';

export function instructions(mode: ServerMode): string {
  const hosted = mode === 'hosted';
  const saving = hosted
    ? '- Every change is saved on the server under this session\'s project. project_link gives the link that opens the project in the web app: give it to the user when you are done, and say it is a draft to be checked by a qualified installer. Anyone with the link can open it.'
    : '${saving}';
  const start = hosted
    ? '1. project_overview, then project_new if you need an empty project (or project_resume with a link to continue one).'
    : '${start}';
  const render = hosted ? '' : '; drawing_render writes a print-ready SVG';
  return `
Comfort Draft designs a house's building services on a 2D plan: walls, doors and windows; underfloor heating loops and manifolds; ventilation ducts; plumbing; electrical circuits; floor tiles; drywall ceilings; furniture; over as many floors as the building has. It computes real lengths, quantities and the design heat loss. This server builds such a model.

CONVENTIONS
- Everything is in millimetres on a plan: +x to the right, +y DOWN. The origin is arbitrary: choose the building's top-left outer corner as (0,0) and use the same origin on every floor.
- Walls are centre lines. A room's clear floor is the room outline pulled in by half of each wall's thickness. Draw zones (heating, tiles, ceilings…) inside the clear floor, not on the centre lines.
- Tools work on the active floor. floor_add makes a new floor and activates it; every tool also accepts "floor" (id, name or level) to pick one.
${saving}

WORKFLOW (in this order, each step needs the one before)
${start}
2. Building shell: walls_add_outline for the outside walls (with masonry + insulation), walls_add for interior walls, openings_add for doors and windows, building_set for heights/insulation/thermal settings. Check rooms_list: every enclosed space must be listed; if one is missing the loop is not closed. Name rooms and give them temperatures with rooms_set.
3. Systems, in any order: heating (heating_manifolds_add, heating_zones_add, heating_zone_route), ventilation (vent_boxes_add, vent_deflectors_add), plumbing (plumbing_hardware_add, plumbing_fixtures_add), electrical (electrical_circuits_add, electrical_devices_add, electrical_autowire), tiles, ceilings, furniture.
4. Verify: design_check lists what is missing; heat_loss_report, heating_summary, vent_summary, plumbing_summary, electrical_summary give the numbers${render}.

RULES OF THUMB
- One heating loop per room, two or more in rooms whose loop would exceed ~100 m. Every zone must be routed to a manifold (heating_zone_route) or it is not part of the design.
- Heating leaders find their own way round walls, but ventilation ducts and plumbing pipes do not: give them "via" points through doorways/corridors or they cut straight through walls.
- Supply air to living rooms and bedrooms, extract from kitchen, bathrooms, WC and utility rooms; keep supply and extract totals balanced.
- Doors and windows go on walls: place by the point on the wall ("at"); for a door give "opensToward" a point inside the room it opens into.
- Bad input comes back as an error that says what to change. Tools that fail change nothing. project_undo reverts the last change.
`.trim();
}
