import type { StoreState } from '../../state/store';
import { ToolError } from '../session';
import { added, idSet, requireArea } from './framework';
import type { AreaInput } from './framework';

export type AreaKind = 'heating' | 'vent' | 'tile' | 'ceiling';

const label: Record<AreaKind, string> = { heating: 'heating zone', vent: 'ventilation zone', tile: 'tile zone', ceiling: 'ceiling zone' };

const listOf = (s: StoreState, kind: AreaKind): Array<{ id: string }> =>
  kind === 'heating' ? s.zones : kind === 'vent' ? s.ventZones : kind === 'tile' ? s.tileZones : s.ceilingZones;

/**
 * Draws a zone the way the UI does, by feeding its drawing tool the corner clicks, and returns the
 * zone's id. The zone's own defaults apply (spacing, tiles, boards…); callers adjust it afterwards.
 */
export function drawZone(getState: () => StoreState, kind: AreaKind, areaInput: AreaInput): string {
  const area = requireArea(areaInput, label[kind]);
  const before = idSet(listOf(getState(), kind));
  const s = () => getState();
  s().setToolMode('select');
  if ('rect' in area) {
    const { x0, y0, x1, y1 } = area.rect;
    if (Math.abs(x1 - x0) < 2 || Math.abs(y1 - y0) < 2) throw new ToolError(`The ${label[kind]} rectangle is degenerate.`);
    s().startDrawRect({ x: x0, y: y0 });
    const end = { x: x1, y: y1 };
    if (kind === 'heating') s().finishDrawRect(end);
    else if (kind === 'vent') s().finishDrawVentRect(end);
    else if (kind === 'tile') s().finishDrawTileRect(end);
    else s().finishDrawCeilingRect(end);
  } else {
    area.polygon.forEach((p) => s().addDrawingPoint({ x: p.x, y: p.y }));
    if (kind === 'heating') s().closeZone();
    else if (kind === 'vent') s().closeVentZone();
    else if (kind === 'tile') s().closeTileZone();
    else s().closeCeilingZone();
  }
  const created = added(before, listOf(s(), kind));
  s().setToolMode('select');
  if (created.length !== 1) throw new ToolError(`The ${label[kind]} could not be drawn.`);
  return created[0].id;
}
