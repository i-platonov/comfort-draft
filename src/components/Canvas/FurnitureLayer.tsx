import { memo, useEffect, useMemo, useRef } from 'react';
import Konva from 'konva';
import { Circle, Ellipse, Group, Layer, Line, Rect, Text, Transformer } from 'react-konva';
import type { FurnitureItem, FurnitureKind, Point } from '../../types';
import { useStore } from '../../state/store';
import { DEFAULT_FURNITURE_SIZE_MM, MIN_FURNITURE_SIZE_MM, furnitureNodeId, hiddenFurnitureLabelIds, unfoldedExtraDepthMm } from '../../geometry/furniture';
import { palette } from '../../theme';

interface Props {
  furniture: FurnitureItem[];
  selectedId: string | null;
  /** Only in the furniture workspace: elsewhere it is drawn fainter and never takes a click. */
  interactive: boolean;
  /** Screen pixels per millimetre, to keep line weights and labels readable at any zoom. */
  pxPerMm: number;
  /** The text shown on each piece that has no name of its own. */
  kindLabels: Record<FurnitureKind, string>;
}

const LINE_PX = 1.25;
const LABEL_PX = 10;
/** A label is only drawn on a piece at least this many screen pixels wide, so small ones stay clean. */
const MIN_LABEL_WIDTH_PX = 36;
/** Opacity of a whole piece — low enough that walls, pipes and ducts drawn over it still read clearly. */
const OPACITY_ACTIVE = 0.7;
const OPACITY_PASSIVE = 0.35;
const ROTATION_SNAPS = [0, 45, 90, 135, 180, 225, 270, 315];

/** Neutral greys, so furniture reads as background context and never competes with the systems' colours. */
const FURNITURE_COLOR = { stroke: palette.slate500, fill: 'rgba(148, 163, 184, 0.25)' };
/** The selected piece: a darker grey, to stand out from the rest. */
const FURNITURE_SELECTED_COLOR = { stroke: palette.slate800, fill: 'rgba(71, 85, 105, 0.3)' };

interface SymbolProps {
  kind: FurnitureKind;
  w: number;
  d: number;
  stroke: string;
  fill: string;
}

/**
 * The usual plan symbol for each piece, drawn about its centre at its real size: width
 * along x, depth along y, with the front (the side you use it from) towards +y.
 */
function FurnitureSymbol({ kind, w, d, stroke, fill }: SymbolProps) {
  const left = -w / 2;
  const top = -d / 2;
  const line = { stroke, strokeWidth: LINE_PX, strokeScaleEnabled: false, listening: false } as const;
  const small = Math.min(w, d);
  const outline = (cornerRadius = 0, dash?: number[]) => (
    <Rect x={left} y={top} width={w} height={d} fill={fill} stroke={stroke} strokeWidth={LINE_PX} strokeScaleEnabled={false} cornerRadius={cornerRadius} dash={dash} />
  );

  switch (kind) {
    case 'sofa':
    case 'sofaBed':
    case 'armchair': {
      const back = d * 0.25;
      const arm = Math.min(w * 0.14, 220);
      const seats = kind !== 'armchair' ? Math.max(1, Math.round((w - 2 * arm) / 700)) : 1;
      const seatWidth = (w - 2 * arm) / seats;
      return (
        <>
          {outline(Math.min(60, small * 0.08))}
          <Rect x={left} y={top} width={w} height={back} {...line} />
          <Rect x={left} y={top} width={arm} height={d} {...line} />
          <Rect x={w / 2 - arm} y={top} width={arm} height={d} {...line} />
          {Array.from({ length: seats - 1 }, (_, index) => {
            const x = left + arm + seatWidth * (index + 1);
            return <Line key={index} points={[x, top + back, x, d / 2]} {...line} />;
          })}
        </>
      );
    }
    case 'cornerSofa': {
      // An L: the main seat runs along the back (top), the chaise comes forward on the right.
      const mainDepth = Math.min(d * 0.6, Math.max(700, d * 0.5));
      const chaise = Math.min(w * 0.45, Math.max(700, mainDepth));
      const back = Math.min(250, mainDepth * 0.25);
      const arm = Math.min(w * 0.08, 220);
      const right = w / 2;
      const bottom = d / 2;
      const seatLeft = left + arm;
      const seatRight = right - back;
      const seats = Math.max(1, Math.round((seatRight - chaise + back - seatLeft) / 700));
      const seatWidth = (seatRight - chaise + back - seatLeft) / seats;
      return (
        <>
          <Line
            points={[left, top, right, top, right, bottom, right - chaise, bottom, right - chaise, top + mainDepth, left, top + mainDepth]}
            closed
            fill={fill}
            stroke={stroke}
            strokeWidth={LINE_PX}
            strokeScaleEnabled={false}
            lineJoin="round"
          />
          {/* Backrest along the back and down the outer side of the chaise. */}
          <Line points={[left, top + back, seatRight, top + back, seatRight, bottom]} {...line} />
          <Line points={[left + arm, top + back, left + arm, top + mainDepth]} {...line} />
          {Array.from({ length: seats }, (_, index) => {
            const x = seatLeft + seatWidth * (index + 1);
            return <Line key={index} points={[x, top + back, x, top + mainDepth]} {...line} />;
          })}
          <Line points={[right - chaise, top + mainDepth, seatRight, top + mainDepth]} {...line} />
        </>
      );
    }
    case 'tv': {
      const screen = Math.min(80, d * 0.3);
      return (
        <>
          {outline()}
          <Rect x={left + w * 0.04} y={top} width={w * 0.92} height={screen} fill={stroke} opacity={0.6} listening={false} />
        </>
      );
    }
    case 'tvStand': {
      // A low cabinet: its doors/drawers marked along the front, with the front edge set in.
      const compartments = Math.max(1, Math.round(w / 600));
      const edge = Math.min(40, d * 0.12);
      return (
        <>
          {outline(Math.min(20, small * 0.05))}
          <Line points={[left, d / 2 - edge, w / 2, d / 2 - edge]} {...line} />
          {Array.from({ length: compartments - 1 }, (_, index) => {
            const x = left + (w / compartments) * (index + 1);
            return <Line key={index} points={[x, top, x, d / 2]} {...line} />;
          })}
        </>
      );
    }
    case 'coffeeTable':
    case 'diningTable':
      return (
        <>
          {outline(Math.min(40, small * 0.1))}
          <Rect x={left + small * 0.08} y={top + small * 0.08} width={w - small * 0.16} height={d - small * 0.16} cornerRadius={Math.min(30, small * 0.08)} {...line} />
        </>
      );
    case 'desk':
      return (
        <>
          {outline()}
          <Line points={[left, d / 2 - d * 0.15, w / 2, d / 2 - d * 0.15]} {...line} dash={[8, 6]} />
        </>
      );
    case 'chair': {
      const back = d * 0.18;
      return (
        <>
          {outline(small * 0.1)}
          <Rect x={left} y={top} width={w} height={back} {...line} cornerRadius={small * 0.05} />
        </>
      );
    }
    case 'bed':
    case 'singleBed': {
      const pillowDepth = Math.min(350, d * 0.18);
      const gap = Math.min(80, w * 0.05);
      const pillows = w >= 1200 ? 2 : 1;
      const pillowWidth = (w - gap * (pillows + 1)) / pillows;
      const blanketTop = top + pillowDepth + gap * 2;
      return (
        <>
          {outline(Math.min(40, small * 0.04))}
          {Array.from({ length: pillows }, (_, index) => (
            <Rect key={index} x={left + gap + index * (pillowWidth + gap)} y={top + gap} width={pillowWidth} height={pillowDepth} cornerRadius={pillowDepth * 0.3} {...line} />
          ))}
          <Line points={[left, blanketTop, w / 2, blanketTop]} {...line} />
          <Line points={[left, blanketTop + (d / 2 - blanketTop) * 0.25, left + w * 0.25, blanketTop]} {...line} />
        </>
      );
    }
    case 'nightstand':
      return (
        <>
          {outline()}
          <Circle x={0} y={0} radius={small * 0.25} {...line} />
        </>
      );
    case 'wardrobe': {
      const doors = Math.max(1, Math.round(w / 500));
      return (
        <>
          {outline()}
          {Array.from({ length: doors - 1 }, (_, index) => {
            const x = left + (w / doors) * (index + 1);
            return <Line key={index} points={[x, top, x, d / 2]} {...line} />;
          })}
          <Line points={[left + w * 0.03, 0, w / 2 - w * 0.03, 0]} {...line} dash={[10, 8]} />
        </>
      );
    }
    case 'kitchenCounter': {
      const edge = Math.min(40, d * 0.08);
      return (
        <>
          {outline()}
          <Line points={[left, d / 2 - edge, w / 2, d / 2 - edge]} {...line} />
        </>
      );
    }
    case 'kitchenSink': {
      // A sink unit: the bowl on the left, the drainer grooves on the right, the tap at the back.
      const margin = Math.min(60, small * 0.1);
      const bowlWidth = Math.min(w * 0.5, Math.max(w - 2 * margin, 0) * 0.55);
      const bowlLeft = left + margin;
      const bowlTop = top + Math.min(120, d * 0.2);
      const bowlBottom = d / 2 - margin;
      const drainerLeft = bowlLeft + bowlWidth + margin;
      const drainerRight = w / 2 - margin;
      const grooves = 4;
      return (
        <>
          {outline()}
          <Rect x={bowlLeft} y={bowlTop} width={bowlWidth} height={bowlBottom - bowlTop} cornerRadius={Math.min(50, small * 0.1)} {...line} />
          <Circle x={bowlLeft + bowlWidth / 2} y={(bowlTop + bowlBottom) / 2} radius={Math.min(25, small * 0.04)} {...line} />
          <Circle x={bowlLeft + bowlWidth / 2} y={top + Math.min(60, d * 0.1)} radius={Math.min(25, small * 0.04)} {...line} fill={stroke} />
          {drainerRight > drainerLeft &&
            Array.from({ length: grooves }, (_, index) => {
              const y = bowlTop + ((bowlBottom - bowlTop) * (index + 1)) / (grooves + 1);
              return <Line key={index} points={[drainerLeft, y, drainerRight, y]} {...line} />;
            })}
        </>
      );
    }
    case 'oven': {
      const r = small * 0.15;
      const dx = w * 0.22;
      const dy = d * 0.22;
      return (
        <>
          {outline()}
          {[
            [-dx, -dy],
            [dx, -dy],
            [-dx, dy],
            [dx, dy],
          ].map(([x, y], index) => (
            <Circle key={index} x={x} y={y} radius={r} {...line} />
          ))}
        </>
      );
    }
    case 'fridge':
      return (
        <>
          {outline()}
          <Line points={[left, d / 2 - d * 0.12, w / 2, d / 2 - d * 0.12]} {...line} />
          <Line points={[left, top, w / 2, d / 2 - d * 0.12]} {...line} />
        </>
      );
    case 'dishwasher':
      return (
        <>
          {outline()}
          <Line points={[left, top, w / 2, d / 2]} {...line} />
          <Line points={[w / 2, top, left, d / 2]} {...line} />
        </>
      );
    case 'washingMachine':
      return (
        <>
          {outline()}
          <Circle x={0} y={0} radius={small * 0.32} {...line} />
          <Circle x={0} y={0} radius={small * 0.2} {...line} />
        </>
      );
    case 'bathtub': {
      const rim = Math.min(80, small * 0.1);
      return (
        <>
          {outline(Math.min(60, small * 0.08))}
          <Rect x={left + rim} y={top + rim} width={w - 2 * rim} height={d - 2 * rim} cornerRadius={Math.min(d, w) * 0.3} {...line} />
          <Circle x={left + rim + small * 0.18} y={0} radius={Math.min(30, small * 0.04)} {...line} />
        </>
      );
    }
    case 'shower':
      return (
        <>
          {outline()}
          <Line points={[left, top, w / 2, d / 2]} {...line} />
          <Line points={[w / 2, top, left, d / 2]} {...line} />
          <Circle x={0} y={0} radius={Math.min(40, small * 0.06)} {...line} fill={fill} />
        </>
      );
    case 'toilet': {
      // A wall-hung (European) toilet: no cistern, it is in the wall. Just the bowl — square
      // where it meets the wall at the back, rounded towards the front — and its seat opening.
      const backCorner = Math.min(40, small * 0.1);
      const frontCorner = w / 2;
      const rim = Math.min(50, small * 0.14);
      const openingTop = top + Math.min(110, d * 0.2);
      const openingBottom = d / 2 - rim;
      return (
        <>
          <Rect
            x={left}
            y={top}
            width={w}
            height={d}
            fill={fill}
            stroke={stroke}
            strokeWidth={LINE_PX}
            strokeScaleEnabled={false}
            cornerRadius={[backCorner, backCorner, frontCorner, frontCorner]}
          />
          <Ellipse
            x={0}
            y={(openingTop + openingBottom) / 2}
            radiusX={Math.max(w / 2 - rim, 0)}
            radiusY={Math.max((openingBottom - openingTop) / 2, 0)}
            {...line}
          />
        </>
      );
    }
    case 'installationWall': {
      // A drywall installation wall (předstěna / Vorwand) built out in front of a wall to hide
      // a cistern and pipes: a hatched stud cavity, with plasterboard on the room side (front).
      const board = Math.min(25, d * 0.2);
      const cavityBottom = d / 2 - board;
      const spacing = Math.max(60, d * 0.6);
      const hatch: number[][] = [];
      for (let x = left - (cavityBottom - top); x < w / 2; x += spacing) {
        hatch.push([x, cavityBottom, x + (cavityBottom - top), top]);
      }
      return (
        <>
          {outline()}
          <Group clipX={left} clipY={top} clipWidth={w} clipHeight={cavityBottom - top} listening={false}>
            {hatch.map((points, index) => (
              <Line key={index} points={points} {...line} opacity={0.6} />
            ))}
          </Group>
          <Rect x={left} y={cavityBottom} width={w} height={board} fill={stroke} opacity={0.35} listening={false} />
          <Line points={[left, cavityBottom, w / 2, cavityBottom]} {...line} />
        </>
      );
    }
    case 'heatPumpIndoor': {
      // Indoor unit (hydrobox) with its hot-water tank: the round tank, and the control panel on the front.
      const panel = Math.min(60, d * 0.12);
      return (
        <>
          {outline(Math.min(30, small * 0.05))}
          <Circle x={0} y={-panel / 2} radius={Math.max(small * 0.5 - panel, 0) * 0.85} {...line} />
          <Line points={[left, d / 2 - panel, w / 2, d / 2 - panel]} {...line} />
          <Rect x={-w * 0.15} y={d / 2 - panel * 0.8} width={w * 0.3} height={panel * 0.6} fill={stroke} opacity={0.5} listening={false} />
        </>
      );
    }
    case 'heatPumpOutdoor': {
      // Outdoor unit: the fan (with blades) on one side, the finned coil on the other.
      const fanRadius = Math.min(d * 0.42, w * 0.3);
      const fanX = left + Math.max(fanRadius + d * 0.08, w * 0.32);
      const finsLeft = fanX + fanRadius + d * 0.1;
      const fins = 6;
      const blades = [0, 120, 240].map((deg) => (deg * Math.PI) / 180);
      return (
        <>
          {outline(Math.min(20, small * 0.05))}
          <Circle x={fanX} y={0} radius={fanRadius} {...line} />
          <Circle x={fanX} y={0} radius={fanRadius * 0.15} {...line} fill={stroke} />
          {blades.map((angle, index) => (
            <Line
              key={index}
              points={[fanX, 0, fanX + Math.cos(angle) * fanRadius * 0.85, Math.sin(angle) * fanRadius * 0.85]}
              {...line}
            />
          ))}
          {finsLeft < w / 2 &&
            Array.from({ length: fins }, (_, index) => {
              const x = finsLeft + ((w / 2 - finsLeft) * (index + 0.5)) / fins;
              return <Line key={index} points={[x, top + d * 0.15, x, d / 2 - d * 0.15]} {...line} />;
            })}
        </>
      );
    }
    case 'mvhrUnit': {
      // Heat-recovery ventilation unit: four duct connections (outdoor air, exhaust, supply,
      // extract) along the back, and the cross-flow heat exchanger drawn as a diamond in the middle.
      const spigotRadius = Math.min(w / 10, d * 0.12);
      const spigotY = top + spigotRadius + Math.min(30, d * 0.05);
      const exchanger = Math.min(w, d) * 0.28;
      const exchangerY = spigotY + spigotRadius + (d / 2 - (spigotY + spigotRadius)) / 2;
      return (
        <>
          {outline(Math.min(30, small * 0.05))}
          {[1, 3, 5, 7].map((eighth) => (
            <Circle key={eighth} x={left + (w * eighth) / 8} y={spigotY} radius={spigotRadius} {...line} />
          ))}
          <Line
            points={[0, exchangerY - exchanger, exchanger, exchangerY, 0, exchangerY + exchanger, -exchanger, exchangerY]}
            closed
            {...line}
          />
          <Line points={[-exchanger, exchangerY, exchanger, exchangerY]} {...line} />
          <Line points={[0, exchangerY - exchanger, 0, exchangerY + exchanger]} {...line} />
        </>
      );
    }
    case 'urinal': {
      // A wall-hung urinal: flat against the wall at the back, a shallow rounded bowl to the
      // front, and the drain in the bowl.
      const backCorner = Math.min(20, small * 0.06);
      const rim = Math.min(40, small * 0.12);
      const bowlTop = top + Math.min(70, d * 0.22);
      const bowlBottom = d / 2 - rim;
      return (
        <>
          <Rect
            x={left}
            y={top}
            width={w}
            height={d}
            fill={fill}
            stroke={stroke}
            strokeWidth={LINE_PX}
            strokeScaleEnabled={false}
            cornerRadius={[backCorner, backCorner, Math.min(w / 2, d * 0.7), Math.min(w / 2, d * 0.7)]}
          />
          <Rect
            x={left + rim}
            y={bowlTop}
            width={Math.max(w - 2 * rim, 0)}
            height={Math.max(bowlBottom - bowlTop, 0)}
            cornerRadius={[backCorner, backCorner, Math.min((w - 2 * rim) / 2, d * 0.5), Math.min((w - 2 * rim) / 2, d * 0.5)]}
            {...line}
          />
          <Circle x={0} y={bowlTop + (bowlBottom - bowlTop) * 0.55} radius={Math.min(18, small * 0.05)} {...line} />
        </>
      );
    }
    case 'chimney': {
      // A system chimney in plan: the casing block (hatched), the insulation inside it, and
      // the round flue liner at the centre.
      const casing = Math.min(70, small * 0.16);
      const insulationSize = small - 2 * casing;
      const flueRadius = Math.max(insulationSize / 2 - Math.min(40, small * 0.09), 0);
      const spacing = Math.max(40, small * 0.12);
      const hatch: number[][] = [];
      for (let offset = -d; offset < w; offset += spacing) {
        hatch.push([left + offset, d / 2, left + offset + d, top]);
      }
      return (
        <>
          {outline()}
          <Group clipFunc={(context) => {
            // Only the casing ring is hatched: the outer rectangle minus the insulation square.
            context.rect(left, top, w, d);
            context.rect(insulationSize / 2, -insulationSize / 2, -insulationSize, insulationSize);
          }} listening={false}>
            {hatch.map((points, index) => (
              <Line key={index} points={points} {...line} opacity={0.6} />
            ))}
          </Group>
          <Rect x={-insulationSize / 2} y={-insulationSize / 2} width={insulationSize} height={insulationSize} {...line} />
          <Circle x={0} y={0} radius={flueRadius} {...line} fill="rgba(255, 255, 255, 0.6)" />
        </>
      );
    }
    case 'pvBattery': {
      // A home battery: the casing, and the usual battery mark — a cell with its terminal and
      // charge bars — so it reads at a glance among the other boxes on the wall.
      const margin = Math.min(w, d) * 0.22;
      const terminal = Math.min(w * 0.05, 30);
      const cellW = Math.max(w - 2 * margin - terminal, 0);
      const cellH = Math.max(d - 2 * margin, 0);
      const cellLeft = left + margin;
      const cellTop = top + margin;
      const bars = 3;
      const gap = cellW * 0.08;
      const barW = Math.max((cellW - gap * (bars + 1)) / bars, 0);
      return (
        <>
          {outline(Math.min(20, small * 0.08))}
          <Rect x={cellLeft} y={cellTop} width={cellW} height={cellH} cornerRadius={Math.min(10, cellH * 0.15)} {...line} />
          <Rect x={cellLeft + cellW} y={cellTop + cellH * 0.3} width={terminal} height={cellH * 0.4} {...line} />
          {Array.from({ length: bars }, (_, index) => (
            <Rect
              key={index}
              x={cellLeft + gap + index * (barW + gap)}
              y={cellTop + cellH * 0.2}
              width={barW}
              height={cellH * 0.6}
              fill={stroke}
              opacity={0.45}
              listening={false}
            />
          ))}
        </>
      );
    }
    case 'inverter': {
      // The standard inverter mark: a box split by a diagonal, DC (=) on one side, AC (~) on the other.
      const markW = Math.min(w, d * 2.2) * 0.22;
      const dcX = left + w * 0.28;
      const dcY = top + d * 0.3;
      const acX = w / 2 - w * 0.28;
      const acY = d / 2 - d * 0.3;
      const wave: number[] = [];
      for (let step = 0; step <= 16; step++) {
        const t = step / 16;
        wave.push(acX - markW / 2 + t * markW, acY - Math.sin(t * Math.PI * 2) * markW * 0.25);
      }
      return (
        <>
          {outline(Math.min(15, small * 0.06))}
          <Line points={[left, d / 2, w / 2, top]} {...line} />
          <Line points={[dcX - markW / 2, dcY - markW * 0.12, dcX + markW / 2, dcY - markW * 0.12]} {...line} />
          <Line points={[dcX - markW / 2, dcY + markW * 0.12, dcX + markW / 2, dcY + markW * 0.12]} {...line} dash={[markW / 5, markW / 10]} />
          <Line points={wave} {...line} tension={0.3} />
        </>
      );
    }
    case 'distributionBoard': {
      // A distribution board in plan: the enclosure, its door along the front, and the row of
      // breakers on the DIN rail inside.
      const door = Math.min(25, d * 0.18);
      const breakers = Math.max(3, Math.round(w / 60));
      const railTop = top + d * 0.2;
      const railBottom = d / 2 - door - d * 0.1;
      const pitch = (w - d * 0.4) / breakers;
      return (
        <>
          {outline(Math.min(10, small * 0.06))}
          <Line points={[left, d / 2 - door, w / 2, d / 2 - door]} {...line} />
          {Array.from({ length: breakers }, (_, index) => (
            <Rect
              key={index}
              x={left + d * 0.2 + index * pitch + pitch * 0.15}
              y={railTop}
              width={pitch * 0.7}
              height={Math.max(railBottom - railTop, 0)}
              fill={stroke}
              opacity={0.35}
              listening={false}
            />
          ))}
        </>
      );
    }
    case 'washbasin':
      return (
        <>
          {outline(Math.min(40, small * 0.08))}
          <Ellipse x={0} y={d * 0.08} radiusX={w * 0.36} radiusY={d * 0.32} {...line} />
        </>
      );
    case 'rug':
      return (
        <>
          {outline(0, [12, 8])}
          <Rect x={left + small * 0.06} y={top + small * 0.06} width={w - small * 0.12} height={d - small * 0.12} {...line} dash={[12, 8]} />
        </>
      );
    default:
      return outline();
  }
}

/**
 * Furniture on the plan. Drawn under every system — and semi-transparent — so it is only
 * context and never hides a wall, pipe, duct or socket. In the furniture workspace a piece
 * can be dragged, and the selected one resized and rotated with its handles.
 */
function FurnitureLayer({ furniture, selectedId, interactive, pxPerMm, kindLabels }: Props) {
  const updateFurniture = useStore((state) => state.updateFurniture);
  const selectFurniture = useStore((state) => state.selectFurniture);
  const toolMode = useStore((state) => state.toolMode);
  // The opened-out outline of a sofa bed, kept outside the piece's own group so the resize box
  // matches the folded sofa; moved along with it live while it is dragged, resized or turned.
  const unfoldRefs = useRef(new Map<string, Konva.Group>());
  const syncUnfold = (id: string, node: Konva.Node) => {
    const ghost = unfoldRefs.current.get(id);
    if (!ghost) return;
    ghost.setAttrs({ x: node.x(), y: node.y(), rotation: node.rotation(), scaleX: node.scaleX(), scaleY: node.scaleY() });
  };
  const canEdit = interactive && toolMode === 'select';

  const labelFont = LABEL_PX / pxPerMm;
  const labelText = (item: FurnitureItem) => item.name.trim() || kindLabels[item.kind];
  const labelFits = (item: FurnitureItem) => item.widthMm * pxPerMm >= MIN_LABEL_WIDTH_PX && item.depthMm * pxPerMm >= LABEL_PX * 1.5;

  // Where labels would collide (a TV on its stand, a sink in a counter), only the top piece's is shown.
  const hiddenLabels = useMemo(
    () =>
      hiddenFurnitureLabelIds(
        furniture.filter(labelFits).map((item) => ({
          id: item.id,
          center: item.position,
          // Bold text runs about 0.6 em a character; the label is never wider than its piece.
          widthMm: Math.min(item.widthMm, labelText(item).length * labelFont * 0.6),
          heightMm: labelFont,
          rotationDeg: item.rotationDeg,
        })),
      ),
    // labelText/labelFits only read the values listed here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [furniture, kindLabels, pxPerMm, labelFont],
  );

  return (
    <Layer listening={interactive}>
      {furniture.map((item) => {
        const extra = unfoldedExtraDepthMm(item);
        if (extra <= 0) return null;
        const { stroke } = item.id === selectedId && interactive ? FURNITURE_SELECTED_COLOR : FURNITURE_COLOR;
        const left = -item.widthMm / 2;
        const front = item.depthMm / 2;
        const inset = Math.min(60, item.widthMm * 0.04);
        return (
          <Group
            key={`${item.id}-unfold`}
            ref={(node) => {
              if (node) unfoldRefs.current.set(item.id, node);
              else unfoldRefs.current.delete(item.id);
            }}
            x={item.position.x}
            y={item.position.y}
            rotation={item.rotationDeg}
            opacity={interactive ? OPACITY_ACTIVE : OPACITY_PASSIVE}
            listening={false}
          >
            <Group scaleX={item.mirrored ? -1 : 1}>
              <Rect x={left} y={front} width={item.widthMm} height={extra} stroke={stroke} strokeWidth={LINE_PX} strokeScaleEnabled={false} dash={[10, 6]} />
              <Rect x={left + inset} y={front} width={item.widthMm - 2 * inset} height={Math.max(extra - inset, 0)} stroke={stroke} strokeWidth={1} strokeScaleEnabled={false} dash={[4, 6]} cornerRadius={Math.min(40, inset)} />
            </Group>
          </Group>
        );
      })}
      {furniture.map((item) => {
        const isSelected = interactive && item.id === selectedId;
        const { stroke, fill } = isSelected ? FURNITURE_SELECTED_COLOR : FURNITURE_COLOR;
        const label = labelText(item);
        const showLabel = labelFits(item) && !hiddenLabels.has(item.id);
        return (
          <Group
            key={item.id}
            id={furnitureNodeId(item.id)}
            x={item.position.x}
            y={item.position.y}
            rotation={item.rotationDeg}
            opacity={interactive ? OPACITY_ACTIVE : OPACITY_PASSIVE}
            draggable={canEdit}
            onClick={(event) => {
              // With the place tool armed, a click on a piece places another one there instead.
              if (!canEdit) return;
              event.cancelBubble = true;
              selectFurniture(item.id);
            }}
            onTap={(event) => {
              if (!canEdit) return;
              event.cancelBubble = true;
              selectFurniture(item.id);
            }}
            onDragStart={() => {
              if (item.id !== selectedId) selectFurniture(item.id);
            }}
            onDragMove={(event) => syncUnfold(item.id, event.target)}
            onTransform={(event) => syncUnfold(item.id, event.target)}
            onDragEnd={(event) => {
              event.cancelBubble = true;
              updateFurniture(item.id, { position: { x: event.target.x(), y: event.target.y() } });
            }}
            onTransformEnd={(event) => {
              const node = event.target;
              const widthMm = item.widthMm * Math.abs(node.scaleX());
              const depthMm = item.depthMm * Math.abs(node.scaleY());
              // Bake the scale into the real size, so line weights and symbols stay true.
              node.scaleX(1);
              node.scaleY(1);
              syncUnfold(item.id, node);
              updateFurniture(item.id, {
                position: { x: node.x(), y: node.y() },
                widthMm,
                depthMm,
                rotationDeg: node.rotation(),
              });
            }}
          >
            <Group scaleX={item.mirrored ? -1 : 1}>
              <FurnitureSymbol kind={item.kind} w={item.widthMm} d={item.depthMm} stroke={stroke} fill={fill} />
            </Group>
            {isSelected && (
              <Rect
                x={-item.widthMm / 2}
                y={-item.depthMm / 2}
                width={item.widthMm}
                height={item.depthMm}
                stroke={stroke}
                strokeWidth={2.5}
                strokeScaleEnabled={false}
                listening={false}
              />
            )}
            {showLabel && (
              <Text
                text={label}
                width={item.widthMm}
                offsetX={item.widthMm / 2}
                offsetY={labelFont / 2}
                // Turned the right way up when the piece faces away, so it never reads upside down.
                rotation={item.rotationDeg > 90 && item.rotationDeg <= 270 ? 180 : 0}
                align="center"
                fontSize={labelFont}
                fontStyle="bold"
                fill={stroke}
                wrap="none"
                ellipsis
                listening={false}
              />
            )}
          </Group>
        );
      })}
    </Layer>
  );
}

export default memo(FurnitureLayer);

interface HandlesProps {
  selectedId: string | null;
  /** Whether the selected piece can be resized and turned now: furniture workspace, Select tool. */
  enabled: boolean;
  pxPerMm: number;
  /** Changes whenever the furniture does, so the handles re-attach to a re-drawn piece. */
  furniture: FurnitureItem[];
  /** With the place tool armed: the piece that a click would put down, under the pointer. */
  ghost: { kind: FurnitureKind; position: Point } | null;
}

/**
 * The resize and rotate handles of the selected piece. A layer of their own, drawn above the
 * walls — the furniture itself is drawn under them, which would otherwise hide the handles of
 * a piece standing against a wall.
 */
export const FurnitureHandlesLayer = memo(function FurnitureHandlesLayer({ selectedId, enabled, pxPerMm, furniture, ghost }: HandlesProps) {
  const transformerRef = useRef<Konva.Transformer>(null);

  useEffect(() => {
    const transformer = transformerRef.current;
    if (!transformer) return;
    const node = enabled && selectedId ? transformer.getStage()?.findOne(`#${furnitureNodeId(selectedId)}`) : undefined;
    transformer.nodes(node ? [node] : []);
    transformer.getLayer()?.batchDraw();
  }, [enabled, selectedId, furniture]);

  const ghostSize = ghost ? DEFAULT_FURNITURE_SIZE_MM[ghost.kind] : null;

  return (
    <Layer>
      {ghost && ghostSize && (
        // A see-through preview at the real size it will be placed at. Above the walls, so it
        // shows plainly when it would run into one. Never takes the click: that places the piece.
        <Group x={ghost.position.x} y={ghost.position.y} opacity={0.55} listening={false}>
          <FurnitureSymbol kind={ghost.kind} w={ghostSize.widthMm} d={ghostSize.depthMm} stroke={FURNITURE_SELECTED_COLOR.stroke} fill={FURNITURE_COLOR.fill} />
          <Rect
            x={-ghostSize.widthMm / 2}
            y={-ghostSize.depthMm / 2}
            width={ghostSize.widthMm}
            height={ghostSize.depthMm}
            stroke={palette.slate800}
            strokeWidth={1.5}
            strokeScaleEnabled={false}
            dash={[6, 4]}
          />
        </Group>
      )}
      <Transformer
        ref={transformerRef}
        rotateEnabled
        keepRatio={false}
        flipEnabled={false}
        rotationSnaps={ROTATION_SNAPS}
        rotationSnapTolerance={4}
        ignoreStroke
        anchorSize={8}
        borderStroke={palette.slate700}
        anchorStroke={palette.slate700}
        anchorFill={palette.white}
        boundBoxFunc={(oldBox, newBox) => {
          // Box sizes here are in screen pixels.
          const min = MIN_FURNITURE_SIZE_MM * pxPerMm;
          return Math.abs(newBox.width) < min || Math.abs(newBox.height) < min ? oldBox : newBox;
        }}
      />
    </Layer>
  );
});
