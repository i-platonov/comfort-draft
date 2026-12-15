import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Group, Label, Layer, Line, Tag, Text } from 'react-konva';
import { useStore } from '../../state/store';
import { useFloorContext } from '../../state/useFloorContext';
import { calculateRoomHeatLoss } from '../../geometry/roomHeatLoss';
import { canvas } from '../../theme';

interface Props {
  pxPerMm: number;
}

const FONT_PX = 12;
const PADDING_PX = 4;
/** Label width, screen px: wide enough for a room name and the W/m² line. */
const LABEL_WIDTH_PX = 140;
const LINE_HEIGHT = 1.25;
const LINES = 3;

/** A room's fill by its loss per square metre: pale blue for a small loss through amber to red for a large one. */
function heatLossTint(perAreaWm2: number): string {
  if (perAreaWm2 < 25) return 'rgba(147, 197, 253, 0.28)';
  if (perAreaWm2 < 45) return 'rgba(253, 230, 138, 0.35)';
  if (perAreaWm2 < 70) return 'rgba(251, 146, 60, 0.32)';
  return 'rgba(239, 68, 68, 0.32)';
}

/**
 * Each room's design heat loss on the plan, while the Heat loss tab is open: the room tinted by
 * its loss per square metre and labelled with its name, its loss in watts, per square metre and
 * its temperature. Labels keep their screen size at any zoom.
 */
function RoomHeatLossLayer({ pxPerMm }: Props) {
  const { t, i18n } = useTranslation();
  const walls = useStore((state) => state.walls);
  const openings = useStore((state) => state.openings);
  const skylights = useStore((state) => state.skylights);
  const deflectors = useStore((state) => state.deflectors);
  const construction = useStore((state) => state.construction);
  const zones = useStore((state) => state.zones);
  const ventZones = useStore((state) => state.ventZones);
  const roomDefinitions = useStore((state) => state.roomDefinitions);
  const indoorC = useStore((state) => state.designIndoorTempC);
  const outdoorC = useStore((state) => state.outdoorDesignTempC);
  const floorContext = useFloorContext();
  const rooms = useMemo(
    () =>
      calculateRoomHeatLoss({
        walls,
        openings,
        skylights,
        deflectors,
        construction,
        indoorC,
        outdoorC,
        zones,
        ventZones,
        roomDefinitions,
        floorContext,
      }),
    [walls, openings, skylights, deflectors, construction, indoorC, outdoorC, zones, ventZones, roomDefinitions, floorContext],
  );
  const fmt = (value: number, digits: number) =>
    new Intl.NumberFormat(i18n.resolvedLanguage ?? 'en', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(value);
  const px = (screen: number) => screen / pxPerMm;

  return (
    <Layer listening={false}>
      {rooms.map((room) => (
        <Group key={room.id}>
          <Line
            points={room.polygon.flatMap((point) => [point.x, point.y])}
            closed
            fill={heatLossTint(room.perAreaWm2)}
          />
          <Label
            x={room.labelPoint.x}
            y={room.labelPoint.y}
            // Centred on the room's label point.
            offsetX={px(LABEL_WIDTH_PX) / 2}
            offsetY={px(FONT_PX * LINE_HEIGHT * LINES + 2 * PADDING_PX) / 2}
          >
            <Tag
              fill="rgba(255, 255, 255, 0.92)"
              stroke={canvas.planLine}
              strokeWidth={1}
              strokeScaleEnabled={false}
              cornerRadius={px(4)}
              pointerDirection="none"
            />
            <Text
              text={[
                room.named ? room.name : t('heatLoss.roomNumber', { number: room.name }),
                `${fmt(room.totalW, 0)} W`,
                `${fmt(room.perAreaWm2, 0)} W/m² · ${fmt(room.temperatureC, 0)} °C`,
              ].join('\n')}
              align="center"
              fontSize={px(FONT_PX)}
              width={px(LABEL_WIDTH_PX)}
              wrap="none"
              lineHeight={LINE_HEIGHT}
              padding={px(PADDING_PX)}
              fill={canvas.planLine}
            />
          </Label>
        </Group>
      ))}
    </Layer>
  );
}

export default memo(RoomHeatLossLayer);
