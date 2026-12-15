import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Group, Label, Layer, Line, Tag, Text } from 'react-konva';
import { useStore } from '../../state/store';
import { detectRooms, resolveRoom, roomAt } from '../../geometry/rooms';
import { canvas, palette } from '../../theme';

interface Props {
  pxPerMm: number;
}

const FONT_PX = 12;
const LABEL_WIDTH_PX = 130;
const PADDING_PX = 4;

/** The rooms with their names and temperatures while the Rooms tab is open; the selected one is tinted. */
function RoomsLayer({ pxPerMm }: Props) {
  const { t, i18n } = useTranslation();
  const walls = useStore((state) => state.walls);
  const zones = useStore((state) => state.zones);
  const ventZones = useStore((state) => state.ventZones);
  const definitions = useStore((state) => state.roomDefinitions);
  const indoorC = useStore((state) => state.designIndoorTempC);
  const selectedPoint = useStore((state) => state.selectedRoomPoint);
  const rooms = useMemo(() => detectRooms(walls), [walls]);
  const selected = selectedPoint ? roomAt(rooms, selectedPoint) : undefined;
  const px = (screen: number) => screen / pxPerMm;
  const fmt = (value: number) =>
    new Intl.NumberFormat(i18n.resolvedLanguage ?? 'en', { maximumFractionDigits: 1 }).format(value);

  return (
    <Layer listening={false}>
      {rooms.map((room) => {
        const resolved = resolveRoom(room, definitions, zones, ventZones, indoorC);
        const isSelected = selected?.number === room.number;
        return (
          <Group key={room.number}>
            <Line
              points={room.polygon.flatMap((point) => [point.x, point.y])}
              closed
              fill={isSelected ? 'rgba(59, 130, 246, 0.22)' : 'rgba(148, 163, 184, 0.12)'}
              stroke={isSelected ? palette.brick500 : undefined}
              strokeWidth={isSelected ? 2 : 0}
              strokeScaleEnabled={false}
            />
            <Label
              x={room.labelPoint.x}
              y={room.labelPoint.y}
              offsetX={px(LABEL_WIDTH_PX) / 2}
              offsetY={px(FONT_PX * 1.25 * 2 + 2 * PADDING_PX) / 2}
            >
              <Tag
                fill="rgba(255, 255, 255, 0.92)"
                stroke={isSelected ? palette.brick500 : canvas.planLine}
                strokeWidth={1}
                strokeScaleEnabled={false}
                cornerRadius={px(4)}
              />
              <Text
                text={`${resolved.named ? resolved.name : t('heatLoss.roomNumber', { number: resolved.name })}\n${fmt(resolved.temperatureC)} °C`}
                width={px(LABEL_WIDTH_PX)}
                wrap="none"
                align="center"
                fontSize={px(FONT_PX)}
                lineHeight={1.25}
                padding={px(PADDING_PX)}
                fill={canvas.planLine}
              />
            </Label>
          </Group>
        );
      })}
    </Layer>
  );
}

export default memo(RoomsLayer);
