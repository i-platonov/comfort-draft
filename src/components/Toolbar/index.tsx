import {
    BrickWall,
    Box,
    DoorOpen,
    Droplet,
    Flame,
    Lightbulb,
    Link2,
    MousePointer2,
    Plug,
    RectangleHorizontal,
    Sofa,
    Repeat,
    Snowflake,
    Sun,
    ToggleLeft,
    Waves,
    Wind,
    Waypoints,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../state/store';
import { ToolMode } from '../../types';

type ToolOption = { mode: ToolMode; labelKey: string; Icon: typeof MousePointer2 };

const HEATING_TOOL_OPTIONS: ToolOption[] = [
  { mode: 'select', labelKey: 'toolbar.select', Icon: MousePointer2 },
  { mode: 'drawZone', labelKey: 'toolbar.polygonZone', Icon: Waypoints },
  { mode: 'drawRect', labelKey: 'toolbar.rectZone', Icon: RectangleHorizontal },
  { mode: 'routeLeader', labelKey: 'toolbar.routeLeaders', Icon: Link2 },
];

const VENTILATION_TOOL_OPTIONS: ToolOption[] = [
  { mode: 'select', labelKey: 'toolbar.select', Icon: MousePointer2 },
  { mode: 'drawVentZone', labelKey: 'toolbar.polygonZone', Icon: Waypoints },
  { mode: 'drawVentRect', labelKey: 'toolbar.rectZone', Icon: RectangleHorizontal },
  { mode: 'placeSupplyDeflector', labelKey: 'toolbar.addSupplyDeflector', Icon: Wind },
  { mode: 'placeExtractDeflector', labelKey: 'toolbar.addExtractDeflector', Icon: Wind },
  { mode: 'routeDuct', labelKey: 'toolbar.routeDuct', Icon: Link2 },
];

const PLUMBING_TOOL_OPTIONS: ToolOption[] = [
  { mode: 'select', labelKey: 'toolbar.select', Icon: MousePointer2 },
  { mode: 'placeFixture', labelKey: 'toolbar.addFixture', Icon: Droplet },
  { mode: 'routeColdPipe', labelKey: 'toolbar.routeColdPipe', Icon: Snowflake },
  { mode: 'routeHotPipe', labelKey: 'toolbar.routeHotPipe', Icon: Flame },
  { mode: 'routeHotReturnPipe', labelKey: 'toolbar.routeHotReturnPipe', Icon: Repeat },
  { mode: 'routeDrainPipe', labelKey: 'toolbar.routeDrainPipe', Icon: Waves },
];

const ELECTRICAL_TOOL_OPTIONS: ToolOption[] = [
  { mode: 'select', labelKey: 'toolbar.select', Icon: MousePointer2 },
  { mode: 'placeLight', labelKey: 'toolbar.addLight', Icon: Lightbulb },
  { mode: 'placeSwitch', labelKey: 'toolbar.addSwitch', Icon: ToggleLeft },
  { mode: 'placeSocket', labelKey: 'toolbar.addSocket', Icon: Plug },
  { mode: 'placeMainUnit', labelKey: 'toolbar.addMainUnit', Icon: Box },
];

const TILE_TOOL_OPTIONS: ToolOption[] = [
  { mode: 'select', labelKey: 'toolbar.select', Icon: MousePointer2 },
  { mode: 'drawTileZone', labelKey: 'toolbar.polygonZone', Icon: Waypoints },
  { mode: 'drawTileRect', labelKey: 'toolbar.rectZone', Icon: RectangleHorizontal },
];

const CONSTRUCTION_TOOL_OPTIONS: ToolOption[] = [
  { mode: 'select', labelKey: 'toolbar.select', Icon: MousePointer2 },
  { mode: 'drawWall', labelKey: 'toolbar.drawWall', Icon: BrickWall },
  { mode: 'placeDoor', labelKey: 'toolbar.placeDoor', Icon: DoorOpen },
  { mode: 'placeWindow', labelKey: 'toolbar.placeWindow', Icon: RectangleHorizontal },
  { mode: 'placeSkylight', labelKey: 'toolbar.placeSkylight', Icon: Sun },
];

const CEILING_TOOL_OPTIONS: ToolOption[] = [
  { mode: 'select', labelKey: 'toolbar.select', Icon: MousePointer2 },
  { mode: 'drawCeilingZone', labelKey: 'toolbar.polygonZone', Icon: Waypoints },
  { mode: 'drawCeilingRect', labelKey: 'toolbar.rectZone', Icon: RectangleHorizontal },
];

const FURNITURE_TOOL_OPTIONS: ToolOption[] = [
  { mode: 'select', labelKey: 'toolbar.select', Icon: MousePointer2 },
  { mode: 'placeFurniture', labelKey: 'toolbar.placeFurniture', Icon: Sofa },
];

export default function Toolbar() {
  const { t } = useTranslation();
  const toolMode = useStore((state) => state.toolMode);
  const setToolMode = useStore((state) => state.setToolMode);
  const designMode = useStore((state) => state.designMode);
  const toolOptions =
    designMode === 'heating'
      ? HEATING_TOOL_OPTIONS
      : designMode === 'ventilation'
        ? VENTILATION_TOOL_OPTIONS
        : designMode === 'plumbing'
          ? PLUMBING_TOOL_OPTIONS
          : designMode === 'electrical'
            ? ELECTRICAL_TOOL_OPTIONS
            : designMode === 'ceiling'
              ? CEILING_TOOL_OPTIONS
              : designMode === 'construction'
                ? CONSTRUCTION_TOOL_OPTIONS
                : designMode === 'furniture'
                  ? FURNITURE_TOOL_OPTIONS
                  : TILE_TOOL_OPTIONS;

  return (
    <div className="top-toolbar-tools" role="toolbar">
      {toolOptions.map(({ mode, labelKey, Icon }) => (
        <button
          key={mode}
          className={`btn tool-btn icon-btn ${toolMode === mode ? 'active' : ''}`}
          onClick={() => setToolMode(mode)}
          title={t(labelKey)}
          aria-label={t(labelKey)}
          aria-pressed={toolMode === mode}
        >
          <Icon />
        </button>
      ))}
    </div>
  );
}
