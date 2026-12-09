import type {
  ElectricalDevice,
  ElectricalDeviceKind,
  Point,
} from "../../../types";
import { buildCircuitTableRows } from "../../electricalCircuitsTable";
import type { DrawContext } from "../context";
import type { Material } from "../hatches";
import type { PlanSheet } from "../layout";
import { lineSwatch } from "../legend";
import { openPath, polygon } from "../primitives";
import {
  lightSymbol,
  panelSymbol,
  rotatedRect,
  socketSymbol,
  switchSymbol,
} from "../symbols";
import type { TableCell, TableSpec } from "../table";
import { modelStroke } from "../theme";
import type { Box, DrawingSource } from "../types";
import {
  boundsOf,
  renderCutWalls,
  renderOpeningSymbols,
  wallFootprint,
} from "../walls";
import type { Segment, TagLine } from "./common";
import {
  LegendBuilder,
  boxOnWall,
  byRightmost,
  offsetsAround,
  placeNote,
  planWalls,
  pointsAlong,
  roomTag,
  wrapList,
  planInsulation,
  planUnderlay,
} from "./common";

/** Symbol radius, paper mm. */
const SYMBOL_R_MM = 1.4;
/** The distribution board is drawn at its real size, like the canvas draws it. */
const MAIN_UNIT_WIDTH_MM = 500;
const MAIN_UNIT_HEIGHT_MM = 300;

const SYMBOL_KINDS: ElectricalDeviceKind[] = [
  "mainUnit",
  "light",
  "switch",
  "socket",
];

export function buildElectricalPlan(
  ctx: DrawContext,
  source: DrawingSource,
): PlanSheet {
  const t = ctx.t;
  const theme = ctx.theme;
  const devices = source.electricalDevices;
  const circuits = source.electricalCircuits;
  const circuitById = new Map(circuits.map((circuit) => [circuit.id, circuit]));
  const colorOf = (device: ElectricalDevice) =>
    theme.color ? circuitById.get(device.circuitId ?? "")?.color : undefined;
  const panelCorners = (device: ElectricalDevice) =>
    rotatedRect(
      device.position,
      MAIN_UNIT_WIDTH_MM,
      MAIN_UNIT_HEIGHT_MM,
      device.rotationDeg ?? 0,
    );
  // Vent zones are room outlines (the hall too); heated zones are the fallback.
  const rooms = source.ventZones.length > 0 ? source.ventZones : source.zones;

  const walls = planWalls(
    source,
    rooms.flatMap((room) => room.polygon.points),
  );
  const wires = circuits.flatMap((circuit) =>
    circuit.wires.map((wire) => ({ circuit, points: wire.points })),
  );
  const underlay = planUnderlay(source, ctx.theme.color);
  const insulation = planInsulation(source);
  const allPoints: Point[] = [
    ...(underlay?.corners ?? []),
    ...insulation.corners,
    ...source.walls.flatMap(wallFootprint),
    ...rooms.flatMap((room) => room.polygon.points),
    ...devices.flatMap((device) =>
      device.kind === "mainUnit" ? panelCorners(device) : [device.position],
    ),
    ...wires.flatMap((wire) => wire.points),
  ];
  const bounds: Box = boundsOf(allPoints) ?? { x: 0, y: 0, w: 1000, h: 1000 };

  const drawSymbol = (
    device: ElectricalDevice,
    r: number,
    color?: string,
  ): string => {
    switch (device.kind) {
      case "light":
        return lightSymbol(device.position, r, color);
      case "switch":
        return switchSymbol(device.position, r, device.rotationDeg ?? 0, color);
      case "socket":
        return socketSymbol(
          device.position,
          r,
          device.socketCount ?? 1,
          device.rotationDeg ?? 0,
          color,
        );
      case "mainUnit":
        return panelSymbol(panelCorners(device), color);
    }
  };

  const legend = new LegendBuilder();
  legend.addWalls(t("drawing.electrical.legend.wall"), walls);
  legend.addInsulation(ctx, insulation);
  for (const kind of SYMBOL_KINDS) {
    const ofKind = devices.filter((device) => device.kind === kind);
    if (ofKind.length === 0) continue;
    legend.add(
      {
        description: t(`drawing.electrical.legend.${kind}`),
        swatch: (inner) => {
          const centre = {
            x: inner.x + inner.w / 2,
            y: inner.y + inner.h / 2 + (kind === "socket" ? inner.h * 0.12 : 0),
          };
          if (kind === "mainUnit")
            return panelSymbol(
              rotatedRect(centre, inner.w * 0.45, inner.h * 0.5),
            );
          return drawSymbol(
            { ...ofKind[0], position: centre, rotationDeg: 0, socketCount: 1 },
            inner.h * 0.3,
          );
        },
      },
      [
        byRightmost(
          ofKind.flatMap((device) =>
            kind === "mainUnit" ? panelCorners(device) : [device.position],
          ),
        ),
      ],
    );
  }
  if (wires.length > 0) {
    legend.add(
      {
        description: t("drawing.electrical.legend.wire"),
        swatch: lineSwatch("thin"),
      },
      // Mid-run, clear of the symbols at the ends.
      [
        byRightmost(
          wires
            .flatMap((wire) => pointsAlong(wire.points, 300).slice(2, -2))
            .filter((point) => !walls.inWall(point)),
        ),
      ],
    );
  }
  if (rooms.length > 0)
    legend.add({
      description: t("drawing.electrical.legend.roomBoundary"),
      swatch: lineSwatch("hidden"),
    });

  const drawGeometry = (drawCtx: DrawContext): string => {
    const parts: string[] = [];
    if (underlay) parts.push(underlay.svg);
    parts.push(insulation.draw(drawCtx.scale));
    for (const room of rooms)
      parts.push(polygon(room.polygon.points, { role: "hidden" }));
    parts.push(renderCutWalls(walls.regions, drawCtx.scale));
    parts.push(renderOpeningSymbols(source.walls, source.openings));
    for (const wire of wires)
      parts.push(
        openPath(wire.points, {
          role: "thin",
          style: modelStroke(theme, wire.circuit.color),
        }),
      );
    for (const device of devices)
      parts.push(drawSymbol(device, drawCtx.p(SYMBOL_R_MM), colorOf(device)));
    return parts.join("");
  };

  const obstacles = (obstacleCtx: DrawContext) => {
    const r = obstacleCtx.p(SYMBOL_R_MM * 1.3);
    return devices.flatMap((device) => {
      const extent =
        device.kind === "mainUnit"
          ? boundsOf(panelCorners(device))
          : {
              x: device.position.x - r,
              y: device.position.y - r,
              w: 2 * r,
              h: 2 * r,
            };
      return extent ? [{ box: extent, label: device.name }] : [];
    });
  };

  const drawLabels = (labelCtx: DrawContext, avoid: Segment[]): string => {
    const parts: string[] = [];
    // Each device's circuit, beside its symbol: the plan's link to the circuit schedule.
    devices.forEach((device, index) => {
      const circuit = circuitById.get(device.circuitId ?? "");
      if (!circuit || device.kind === "mainUnit") return;
      parts.push(
        placeNote(labelCtx, device.position, [circuit.name], {
          size: "tiny",
          kind: "value",
          group: `device-note-${index}`,
          offsetsMm: offsetsAround(SYMBOL_R_MM * 1.3, "right", 8, 2.6),
          avoid,
          blocked: (box) => boxOnWall(box, walls.inWall),
        }),
      );
    });
    // The board gets its name inside the room, next to it.
    devices.forEach((device, index) => {
      if (device.kind !== "mainUnit") return;
      const extent = boundsOf(panelCorners(device));
      if (!extent) return;
      const halfW = extent.w / 2 / labelCtx.scale;
      const halfH = extent.h / 2 / labelCtx.scale;
      parts.push(
        placeNote(labelCtx, device.position, [device.name], {
          size: "small",
          kind: "label",
          bold: true,
          group: `board-note-${index}`,
          offsetsMm: offsetsAround(Math.max(halfW, halfH), "right", 10, 3),
          avoid,
          blocked: (box) => boxOnWall(box, walls.inWall),
        }),
      );
    });
    rooms.forEach((room, index) => {
      const lines: TagLine[] = [{ text: room.name, kind: "label", bold: true }];
      parts.push(
        roomTag(
          labelCtx,
          room.polygon,
          lines,
          room.floorElevationMm,
          `room-${index}`,
          undefined,
          avoid,
        ),
      );
    });
    return parts.join("");
  };

  const schedules = (tableCtx: DrawContext, widthMm: number): TableSpec[] => {
    if (circuits.length === 0 && devices.length === 0) return [];
    // The board feeds every circuit, so it isn't an "unassigned" device.
    const rows = buildCircuitTableRows(
      circuits,
      devices.filter((device) => device.kind !== "mainUnit"),
      t("drawing.electrical.schedule.unassigned"),
    );
    const base = [26, 44, 14, 14, 14, 18];
    const total = base.reduce((sum, w) => sum + w, 0);
    const columnsMm = base.map((w) => (w * widthMm) / total);
    const pieces = t("drawing.electrical.schedule.pieces");
    const header = (key: string, unit?: string): TableCell => ({
      align: "middle",
      lines: [
        {
          text: t(`drawing.electrical.schedule.${key}`),
          size: "small",
          kind: "label",
          bold: true,
        },
        ...(unit
          ? [{ text: unit, size: "small" as const, kind: "value" as const }]
          : []),
      ],
    });
    const cell = (
      content: string,
      align: TableCell["align"] = "end",
    ): TableCell => ({
      align,
      lines: [{ text: content, size: "small", kind: "value" }],
    });
    const sum = (pick: (row: (typeof rows)[number]) => number) =>
      rows.reduce((acc, row) => acc + pick(row), 0);
    return [
      {
        columnsMm,
        rows: [
          {
            heightMm: 7,
            cells: [
              {
                span: 6,
                lines: [
                  {
                    text: t("drawing.electrical.schedule.title"),
                    size: "heading",
                    kind: "label",
                    bold: true,
                  },
                ],
              },
            ],
          },
          {
            heightMm: 8,
            cells: [
              header("circuit"),
              header("rooms"),
              header("lights", pieces),
              header("switches", pieces),
              header("sockets", pieces),
              header("wire", "m"),
            ],
          },
          ...rows.map((row) => {
            // Rooms are a free list: a second, smaller line before anything gets shortened.
            const roomsWidthMm = columnsMm[1] - 2;
            const oneLine = wrapList(
              tableCtx,
              row.rooms,
              roomsWidthMm,
              "small",
              1,
            );
            const rooms =
              tableCtx.textWidth(oneLine[0] ?? "", "small", false) /
                tableCtx.scale <=
              roomsWidthMm
                ? oneLine
                : wrapList(tableCtx, row.rooms, roomsWidthMm, "tiny");
            const roomSize =
              rooms.length > 1 ? ("tiny" as const) : ("small" as const);
            return {
              heightMm: rooms.length > 1 ? 6 : 5,
              cells: [
                {
                  align: "start" as const,
                  lines: [
                    {
                      text: row.circuit,
                      size: "small" as const,
                      kind: "value" as const,
                    },
                  ],
                },
                {
                  align: "start" as const,
                  lines: rooms.map((line) => ({
                    text: line,
                    size: roomSize,
                    kind: "value" as const,
                  })),
                },
                cell(tableCtx.fmt(row.lights, 0)),
                cell(tableCtx.fmt(row.switches, 0)),
                cell(tableCtx.fmt(row.sockets, 0)),
                cell(
                  row.wireLengthM > 0 ? tableCtx.fmt(row.wireLengthM, 1) : "–",
                ),
              ],
            };
          }),
          {
            heightMm: 5.5,
            cells: [
              {
                span: 2,
                lines: [
                  {
                    text: t("drawing.electrical.schedule.total"),
                    size: "small",
                    kind: "label",
                    bold: true,
                  },
                ],
              },
              cell(
                tableCtx.fmt(
                  sum((row) => row.lights),
                  0,
                ),
              ),
              cell(
                tableCtx.fmt(
                  sum((row) => row.switches),
                  0,
                ),
              ),
              cell(
                tableCtx.fmt(
                  sum((row) => row.sockets),
                  0,
                ),
              ),
              cell(
                tableCtx.fmt(
                  sum((row) => row.wireLengthM),
                  1,
                ),
              ),
            ],
          },
        ],
      },
    ];
  };

  const materials: Material[] = [...(walls.regions.length > 0 ? (["masonry"] as const) : []), ...insulation.materials];

  return {
    bounds,
    chains: walls.chains,
    materials,
    drawGeometry,
    drawLabels,
    callouts: legend.callouts,
    obstacles,
    legend: legend.items,
    schedules,
    scheduleWidthMm: 140,
    northOffsetDeg: source.construction.northOffsetDeg,
    viewTitle: t("drawing.electrical.viewTitle"),
    title: t("drawing.electrical.title"),
    subtitle: t("drawing.electrical.subtitle"),
  };
}
