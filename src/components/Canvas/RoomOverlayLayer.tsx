import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Circle, Group, Layer, Line, Rect, Text } from 'react-konva';
import { useStore } from '../../state/store';
import { useRoomHeatOutputs } from '../../state/useRoomHeatOutputs';
import { detectRooms } from '../../geometry/rooms';
import { calculateRoomVentilation, isShort } from '../../geometry/roomVentilation';
import { layoutCallouts, type Bounds } from '../../geometry/callouts';
import { palette } from '../../theme';
import type { Point } from '../../types';

interface Props {
  pxPerMm: number;
  /** Whether to show the callouts; a room picked in the Heat tab is picked out in the plan either way. */
  showCallouts?: boolean;
}

/** Callout metrics, screen px: they keep their size at any zoom. */
const FONT_FAMILY = "Inter, system-ui, -apple-system, sans-serif";
const TITLE_PX = 12;
const VALUE_PX = 11;
const PAD_X = 10;
const PAD_Y = 7;
const DOT_PX = 6;
const DOT_GAP_PX = 6;
const BADGE_GAP_PX = 12;
const TITLE_LINE = 1.3;
const VALUE_LINE = 1.35;
const ROW_GAP_PX = 2;
/** How far the callouts stand clear of the building, and from each other. */
const MARGIN_PX = 56;
const GAP_PX = 8;

type Status = 'ok' | 'short' | 'missing' | 'neutral';
type Tone = Status | 'muted';

const STATUS_COLOUR: Record<Status, string> = {
  ok: palette.emerald600,
  short: palette.red600,
  missing: palette.amber600,
  neutral: palette.slate400,
};

const TONE_COLOUR: Record<Tone, string> = { ...STATUS_COLOUR, ok: palette.slate500, neutral: palette.slate500, muted: palette.slate500 };

interface RoomCallout {
  key: string;
  at: Point;
  title: string;
  /** A short figure set right of the title, in the status colour. */
  badge?: string;
  lines: { text: string; tone: Tone }[];
  status: Status;
}

let measureContext: CanvasRenderingContext2D | null | undefined;

/** A text's width in screen px, measured as the canvas will draw it. */
function textWidth(text: string, sizePx: number, weight: number): number {
  if (measureContext === undefined) measureContext = document.createElement('canvas').getContext('2d');
  if (!measureContext) return text.length * sizePx * 0.58;
  measureContext.font = `${weight} ${sizePx}px ${FONT_FAMILY}`;
  return measureContext.measureText(text).width;
}

/**
 * The rooms of the Construction workspace in the heating and ventilation plans: their shapes
 * faintly under the zones (`RoomOutlinesLayer`), and for each a callout outside the building, led
 * to the room by a thin curve, with what the room needs against what it gets — heat from its
 * floor-heating zones (`HeatRoomLabelsLayer`) or air from its valves (`VentRoomLabelsLayer`). A dot
 * at each end of the leader says how it stands: green covered, red short, amber nothing serves it.
 * Callouts keep their screen size at any zoom and stay off the loops and valves. A room picked in
 * the Heat tab, or by clicking its callout, has its outline and its zones picked out in the plan.
 */
function RoomOutlinesLayerImpl() {
  const walls = useStore((state) => state.walls);
  const rooms = useMemo(() => detectRooms(walls), [walls]);
  return (
    <Layer listening={false}>
      {rooms.map((room) => (
        <Line
          key={room.number}
          points={room.polygon.flatMap((point) => [point.x, point.y])}
          closed
          fill="rgba(148, 163, 184, 0.10)"
          stroke={palette.slate400}
          strokeWidth={1}
          dash={[6, 4]}
          strokeScaleEnabled={false}
        />
      ))}
    </Layer>
  );
}

/** Whether two names say the same, ignoring case, accents and punctuation. */
function sameWords(a: string, b: string): boolean {
  const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return plain(a) === plain(b);
}

function useFormat() {
  const { t, i18n } = useTranslation();
  const fmt = (value: number) => new Intl.NumberFormat(i18n.resolvedLanguage ?? 'en', { maximumFractionDigits: 0 }).format(value);
  const roomName = (room: { name: string; named: boolean }) => (room.named ? room.name : t('heatLoss.roomNumber', { number: room.name }));
  return { t, fmt, roomName };
}

function HeatRoomLabelsLayerImpl({ pxPerMm, showCallouts = true }: Props) {
  const { t, fmt, roomName } = useFormat();
  const heat = useRoomHeatOutputs();
  const zones = useStore((state) => state.zones);
  const highlightedRoomId = useStore((state) => state.highlightedRoomId);
  const setHighlightedRoomId = useStore((state) => state.setHighlightedRoomId);
  const picked = heat.rooms.find((row) => row.room.id === highlightedRoomId);
  const highlight: Highlight | null = picked
    ? {
        key: picked.room.id,
        room: picked.room.polygon,
        zones: picked.zoneIndices.map((index) => zones[index]?.polygon.points).filter((points): points is Point[] => !!points),
      }
    : null;
  const callouts = heat.rooms.map(({ room, zoneIndices, deliveredW, requiredW, coveragePct }): RoomCallout => {
    const base = { key: room.id, at: room.labelPoint, title: roomName(room) };
    // A room with no zone of its own may still be warmed by leaders running through it.
    if (zoneIndices.length === 0 && deliveredW < 0.5) {
      return {
        ...base,
        lines: [{ text: `${t('roomOverlay.heatNeeded', { watts: fmt(requiredW) })} · ${t('roomOverlay.noFloorHeating')}`, tone: requiredW > 0 ? 'missing' : 'muted' }],
        status: requiredW > 0 ? 'missing' : 'neutral',
      };
    }
    const status: Status = requiredW <= 0 ? 'neutral' : isShort(deliveredW, requiredW) ? 'short' : 'ok';
    return {
      ...base,
      ...(coveragePct === null ? {} : { badge: `${fmt(coveragePct)} %` }),
      lines: [{
        text: requiredW > 0 ? t('roomOverlay.heatOf', { given: fmt(deliveredW), needed: fmt(requiredW) }) : t('roomOverlay.heatGivenOnly', { watts: fmt(deliveredW) }),
        tone: 'muted',
      }],
      status,
    };
  });
  return (
    <CalloutsLayer
      callouts={showCallouts ? callouts : []}
      pxPerMm={pxPerMm}
      highlight={highlight}
      onPick={(key) => setHighlightedRoomId(highlightedRoomId === key ? null : key)}
    />
  );
}

function VentRoomLabelsLayerImpl({ pxPerMm }: Props) {
  const { t, fmt, roomName } = useFormat();
  const walls = useStore((state) => state.walls);
  const deflectors = useStore((state) => state.deflectors);
  const roomDefinitions = useStore((state) => state.roomDefinitions);
  const zones = useStore((state) => state.zones);
  const ventZones = useStore((state) => state.ventZones);
  const indoorC = useStore((state) => state.designIndoorTempC);
  const rows = useMemo(
    () => calculateRoomVentilation({ walls, deflectors, roomDefinitions, zones, ventZones, indoorC }),
    [walls, deflectors, roomDefinitions, zones, ventZones, indoorC],
  );
  const callouts = rows.map((row): RoomCallout => {
    // The type only where it says something the name doesn't ("Children's room · Bedroom", not "Bedroom · Bedroom").
    const kindLabel = row.kind ? t(`roomKinds.${row.kind}`) : '';
    const title = kindLabel && !sameWords(roomName(row), kindLabel) ? `${roomName(row)} · ${kindLabel}` : roomName(row);
    const lines: RoomCallout['lines'] = [];
    const side = (given: number, needed: number): Tone => (given === 0 ? 'missing' : isShort(given, needed) ? 'short' : 'muted');
    if (row.needsSupply) lines.push({ text: t('roomOverlay.supply', { given: fmt(row.supplyM3h), needed: fmt(row.requiredSupplyM3h) }), tone: side(row.supplyM3h, row.requiredSupplyM3h) });
    if (row.needsExtract) lines.push({ text: t('roomOverlay.extract', { given: fmt(row.extractM3h), needed: fmt(row.requiredExtractM3h) }), tone: side(row.extractM3h, row.requiredExtractM3h) });
    // Valves in a room that needs none on that side are still worth seeing.
    if (!row.needsSupply && row.supplyM3h > 0) lines.push({ text: t('roomOverlay.supplyOnly', { given: fmt(row.supplyM3h) }), tone: 'muted' });
    if (!row.needsExtract && row.extractM3h > 0) lines.push({ text: t('roomOverlay.extractOnly', { given: fmt(row.extractM3h) }), tone: 'muted' });
    if (lines.length === 0) lines.push({ text: t(row.kind ? 'roomOverlay.noAirNeeded' : 'roomOverlay.setRoomType'), tone: 'muted' });
    const needs = row.needsSupply || row.needsExtract;
    const nothingGiven = (!row.needsSupply || row.supplyM3h === 0) && (!row.needsExtract || row.extractM3h === 0);
    const status: Status = !needs ? 'neutral' : nothingGiven ? 'missing' : row.short ? 'short' : 'ok';
    return { key: String(row.room.number), at: row.room.labelPoint, title, lines, status };
  });
  return <CalloutsLayer callouts={callouts} pxPerMm={pxPerMm} />;
}

/** The building's outer extent, mm: every wall's ends, out by half its thickness. */
function useBuildingBounds(): Bounds | null {
  const walls = useStore((state) => state.walls);
  return useMemo(() => {
    if (walls.length === 0) return null;
    const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const wall of walls) {
      const half = wall.thicknessMm / 2;
      for (const end of [wall.a, wall.b]) {
        bounds.minX = Math.min(bounds.minX, end.x - half);
        bounds.minY = Math.min(bounds.minY, end.y - half);
        bounds.maxX = Math.max(bounds.maxX, end.x + half);
        bounds.maxY = Math.max(bounds.maxY, end.y + half);
      }
    }
    return bounds;
  }, [walls]);
}

/** A room picked out in the plan: its outline, and its zones'. */
interface Highlight {
  key: string;
  room: Point[];
  zones: Point[][];
}

interface CalloutsLayerProps {
  callouts: RoomCallout[];
  pxPerMm: number;
  /** The room picked out, its callout's key; the other callouts fade back. */
  highlight?: Highlight | null;
  /** Clicking a callout (with the select tool) picks its room, by key. */
  onPick?: (key: string) => void;
}

function CalloutsLayer({ callouts, pxPerMm, highlight, onPick }: CalloutsLayerProps) {
  const bounds = useBuildingBounds();
  const toolMode = useStore((state) => state.toolMode);
  const pickable = !!onPick && toolMode === 'select';
  if (!bounds || (callouts.length === 0 && !highlight)) return null;
  const px = (screen: number) => screen / pxPerMm;
  const textLeftPx = PAD_X + DOT_PX + DOT_GAP_PX;
  const titleRowPx = TITLE_PX * TITLE_LINE;
  const valueRowPx = VALUE_PX * VALUE_LINE;

  const byKey = new Map(callouts.map((callout) => [callout.key, callout]));
  const placed = layoutCallouts(
    callouts.map((callout) => {
      const titleRow = textWidth(callout.title, TITLE_PX, 600) + (callout.badge ? BADGE_GAP_PX + textWidth(callout.badge, VALUE_PX, 600) : 0);
      const valueRows = callout.lines.map((line) => textWidth(line.text, VALUE_PX, 400));
      const widthPx = textLeftPx + Math.max(titleRow, ...valueRows) + PAD_X;
      const heightPx = 2 * PAD_Y + titleRowPx + ROW_GAP_PX + callout.lines.length * valueRowPx;
      return { key: callout.key, anchor: callout.at, width: px(Math.ceil(widthPx)), height: px(heightPx) };
    }),
    bounds,
    px(MARGIN_PX),
    px(GAP_PX),
  );

  const flat = (points: Point[]) => points.flatMap((point) => [point.x, point.y]);
  return (
    <Layer listening={pickable}>
      {highlight && (
        <Group listening={false}>
          <Line points={flat(highlight.room)} closed fill="rgba(185, 87, 58, 0.06)" stroke={palette.brick600} strokeWidth={1.5} dash={[8, 5]} strokeScaleEnabled={false} />
          {highlight.zones.map((points, index) => (
            <Line key={index} points={flat(points)} closed fill="rgba(185, 87, 58, 0.12)" stroke={palette.brick600} strokeWidth={2.5} strokeScaleEnabled={false} />
          ))}
        </Group>
      )}
      {placed.map(({ key, anchor, x, y, width, height, edge }) => {
        const callout = byKey.get(key)!;
        const colour = STATUS_COLOUR[callout.status];
        const bend = (edge.x - anchor.x) / 2;
        const picked = highlight?.key === key;
        return (
          <Group
            key={key}
            opacity={highlight && !picked ? 0.45 : 1}
            onClick={(event) => {
              if (!pickable || event.evt.button !== 0) return;
              event.cancelBubble = true;
              onPick!(key);
            }}
            onMouseEnter={(event) => {
              const container = event.target.getStage()?.container();
              if (pickable && container) container.style.cursor = 'pointer';
            }}
            onMouseLeave={(event) => {
              const container = event.target.getStage()?.container();
              if (container) container.style.cursor = '';
            }}
          >
            <Line
              points={[anchor.x, anchor.y, anchor.x + bend, anchor.y, edge.x - bend, edge.y, edge.x, edge.y]}
              bezier
              listening={false}
              stroke={picked ? palette.brick600 : palette.slate400}
              strokeWidth={picked ? 1.5 : 1}
              opacity={0.85}
              strokeScaleEnabled={false}
            />
            <Circle x={anchor.x} y={anchor.y} radius={px(4)} fill={colour} stroke="#ffffff" strokeWidth={1.5} strokeScaleEnabled={false} listening={false} />
            <Rect
              x={x}
              y={y}
              width={width}
              height={height}
              fill="#ffffff"
              cornerRadius={px(8)}
              stroke={picked ? palette.brick600 : palette.slate200}
              strokeWidth={picked ? 1.5 : 1}
              strokeScaleEnabled={false}
              shadowColor={palette.slate900}
              shadowOpacity={0.08}
              shadowBlur={px(10)}
              shadowOffsetY={px(2)}
            />
            <Circle x={x + px(PAD_X + DOT_PX / 2)} y={y + px(PAD_Y + titleRowPx / 2)} radius={px(DOT_PX / 2)} fill={colour} />
            <Text
              x={x + px(textLeftPx)}
              y={y + px(PAD_Y)}
              text={callout.title}
              fontFamily={FONT_FAMILY}
              fontSize={px(TITLE_PX)}
              fontStyle="600"
              lineHeight={TITLE_LINE}
              fill={palette.slate800}
              wrap="none"
            />
            {callout.badge && (
              <Text
                x={x}
                y={y + px(PAD_Y) + px((titleRowPx - VALUE_PX * TITLE_LINE) / 2)}
                width={width - px(PAD_X)}
                align="right"
                text={callout.badge}
                fontFamily={FONT_FAMILY}
                fontSize={px(VALUE_PX)}
                fontStyle="600"
                lineHeight={TITLE_LINE}
                fill={colour}
                wrap="none"
              />
            )}
            {callout.lines.map((line, index) => (
              <Text
                key={index}
                x={x + px(textLeftPx)}
                y={y + px(PAD_Y + titleRowPx + ROW_GAP_PX + index * valueRowPx)}
                text={line.text}
                fontFamily={FONT_FAMILY}
                fontSize={px(VALUE_PX)}
                lineHeight={VALUE_LINE}
                fill={TONE_COLOUR[line.tone]}
                wrap="none"
              />
            ))}
          </Group>
        );
      })}
    </Layer>
  );
}

export const RoomOutlinesLayer = memo(RoomOutlinesLayerImpl);
export const HeatRoomLabelsLayer = memo(HeatRoomLabelsLayerImpl);
export const VentRoomLabelsLayer = memo(VentRoomLabelsLayerImpl);
