import { memo } from 'react';
import Konva from 'konva';
import { Circle, Group, Layer, Line, Rect, Text } from 'react-konva';
import { ElectricalCircuit, ElectricalDevice, ElectricalDeviceKind, Point } from '../../types';
import { useStore } from '../../state/store';
import { canvas } from '../../theme';

interface Props {
  devices: ElectricalDevice[];
  circuits: ElectricalCircuit[];
  /** Screen pixels per millimetre — handles are sized in screen terms, not drawing ones. */
  pxPerMm: number;
}

const MAIN_UNIT_WIDTH_MM = 500;
const MAIN_UNIT_HEIGHT_MM = 300;
const LABEL_FONT_MM = 80;
const BODY_CORNER_RADIUS_MM = 20;
const HANDLE_RADIUS_PX = 5;
const HANDLE_OFFSET_PX = 18;
const SELECTED_STROKE_WIDTH = 5;
const UNSELECTED_STROKE_WIDTH = 2;
const DEVICE_RADIUS_PX = 7;
const WIRE_WIDTH_MM = 20;

function normalizeAngle(degrees: number): number {
  const wrapped = degrees % 360;
  return wrapped < 0 ? wrapped + 360 : wrapped;
}

function deviceFill(kind: ElectricalDeviceKind): string {
  switch (kind) {
    case 'light':
      return canvas.electricalLightFill;
    case 'switch':
      return canvas.electricalSwitchFill;
    case 'socket':
      return canvas.electricalSocketFill;
    case 'mainUnit':
      return canvas.electricalMainUnitFill;
  }
}

function ElectricalLayer({ devices, circuits, pxPerMm }: Props) {
  const toolMode = useStore((state) => state.toolMode);
  const selectedDeviceId = useStore((state) => state.selectedElectricalDeviceId);
  const selectElectricalDevice = useStore((state) => state.selectElectricalDevice);
  const updateElectricalDevicePosition = useStore((state) => state.updateElectricalDevicePosition);
  const updateElectricalDeviceRotation = useStore((state) => state.updateElectricalDeviceRotation);
  const electricalRouting = useStore((state) => state.electricalRouting);
  const startElectricalRouting = useStore((state) => state.startElectricalRouting);
  const selectedCircuitId = useStore((state) => state.selectedElectricalCircuitId);
  const assignDeviceToCircuit = useStore((state) => state.assignDeviceToCircuit);

  const draggable = toolMode === 'select';
  const handleRadiusMm = HANDLE_RADIUS_PX / pxPerMm;
  const handleOffsetMm = HANDLE_OFFSET_PX / pxPerMm;
  const deviceRadiusMm = DEVICE_RADIUS_PX / pxPerMm;

  const circuitById = new Map(circuits.map((c) => [c.id, c]));

  function deviceCircuitColor(device: ElectricalDevice): string {
    if (!device.circuitId) return canvas.electricalUnassigned;
    return circuitById.get(device.circuitId)?.color ?? canvas.electricalUnassigned;
  }

  const mainUnits = devices.filter((d) => d.kind === 'mainUnit');
  const otherDevices = devices.filter((d) => d.kind !== 'mainUnit');
  const isRoutingArmed = toolMode === 'routeCircuitWire';

  return (
    <Layer>
      {/* Circuit wires — drawn beneath devices so devices overlay on top */}
      {circuits.map((circuit) =>
        circuit.wires.map((wire) => (
          <Line
            key={wire.id}
            points={wire.points.flatMap((p: Point) => [p.x, p.y])}
            stroke={circuit.color}
            strokeWidth={WIRE_WIDTH_MM}
            lineCap="round"
            lineJoin="round"
            opacity={0.85}
            listening={false}
          />
        )),
      )}

      {/* Main electrical units — rendered as dark hardware boxes, like manifold / water source */}
      {mainUnits.map((unit) => {
        const { x, y } = unit.position;
        const rotationDeg = unit.rotationDeg ?? 0;
        const isSelected = unit.id === selectedDeviceId;

        return (
          <Group
            key={unit.id}
            x={x}
            y={y}
            offsetX={MAIN_UNIT_WIDTH_MM / 2}
            offsetY={MAIN_UNIT_HEIGHT_MM / 2}
            rotation={rotationDeg}
            draggable={draggable}
            onClick={(event) => {
              if (isRoutingArmed) {
                // If no routing in progress yet, start from this main unit.
                if (!electricalRouting) {
                  // Use the selected circuit, or the unit's circuit.
                  const circuitId = selectedCircuitId || unit.circuitId;
                  if (circuitId) {
                    // Auto-assign to the circuit if not already assigned.
                    if (unit.circuitId !== circuitId) {
                      assignDeviceToCircuit(unit.id, circuitId);
                    }
                    startElectricalRouting(circuitId, unit.id);
                    event.cancelBubble = true;
                  }
                }
                // If routing already in progress, let the click bubble to Stage for waypoint/finish.
                return;
              }
              if (toolMode !== 'select') return;
              event.cancelBubble = true;
              selectElectricalDevice(unit.id);
            }}
            onDragEnd={(event) => {
              event.cancelBubble = true;
              updateElectricalDevicePosition(unit.id, { x: event.target.x(), y: event.target.y() });
            }}
          >
            <Rect
              width={MAIN_UNIT_WIDTH_MM}
              height={MAIN_UNIT_HEIGHT_MM}
              fill={canvas.electricalMainUnitFill}
              stroke={isSelected ? canvas.selectionDash : canvas.electricalMainUnitStroke}
              strokeWidth={isSelected ? SELECTED_STROKE_WIDTH : UNSELECTED_STROKE_WIDTH}
              strokeScaleEnabled={false}
              cornerRadius={BODY_CORNER_RADIUS_MM}
            />
            {isSelected && (
              <Circle
                x={MAIN_UNIT_WIDTH_MM / 2}
                y={-handleOffsetMm}
                radius={handleRadiusMm}
                fill={canvas.manifoldHandleFill}
                stroke={canvas.manifoldHandleStroke}
                strokeWidth={1}
                strokeScaleEnabled={false}
                draggable
                onDragMove={(event: Konva.KonvaEventObject<DragEvent>) => {
                  const pointer = event.target.position();
                  const dx = pointer.x - MAIN_UNIT_WIDTH_MM / 2;
                  const dy = pointer.y - MAIN_UNIT_HEIGHT_MM / 2;
                  const angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
                  updateElectricalDeviceRotation(unit.id, normalizeAngle(angle));
                  event.target.position({ x: MAIN_UNIT_WIDTH_MM / 2, y: -handleOffsetMm });
                }}
                onDragEnd={(event: Konva.KonvaEventObject<DragEvent>) => {
                  event.cancelBubble = true;
                  event.target.position({ x: MAIN_UNIT_WIDTH_MM / 2, y: -handleOffsetMm });
                }}
              />
            )}
            <Text
              text={unit.name}
              fontSize={LABEL_FONT_MM}
              fill={canvas.electricalMainUnitLabel}
              width={MAIN_UNIT_WIDTH_MM}
              height={MAIN_UNIT_HEIGHT_MM}
              align="center"
              verticalAlign="middle"
            />
          </Group>
        );
      })}

      {/* Lights, switches, sockets — rendered as coloured dots */}
      {otherDevices.map((device) => {
        const isSelected = device.id === selectedDeviceId;
        const circuitColor = deviceCircuitColor(device);

        return (
          <Circle
            key={device.id}
            x={device.position.x}
            y={device.position.y}
            radius={deviceRadiusMm}
            fill={deviceFill(device.kind)}
            stroke={isSelected ? canvas.selectionDash : circuitColor}
            strokeWidth={isSelected ? 2.5 : 1.5}
            strokeScaleEnabled={false}
            draggable={draggable}
            onClick={(event) => {
              if (isRoutingArmed) {
                // If no routing in progress yet, start from this device.
                if (!electricalRouting) {
                  // Use the selected circuit, or the device's circuit, or create one.
                  const circuitId = selectedCircuitId || device.circuitId;
                  if (circuitId) {
                    // Auto-assign to the circuit if not already assigned.
                    if (device.circuitId !== circuitId) {
                      assignDeviceToCircuit(device.id, circuitId);
                    }
                    startElectricalRouting(circuitId, device.id);
                    event.cancelBubble = true;
                  }
                }
                // If routing already in progress, let the click bubble to Stage for waypoint/finish.
                return;
              }
              event.cancelBubble = true;
              selectElectricalDevice(device.id);
            }}
            onDragMove={(event) => {
              updateElectricalDevicePosition(device.id, { x: event.target.x(), y: event.target.y() });
            }}
            onDragEnd={(event) => {
              event.cancelBubble = true;
              updateElectricalDevicePosition(device.id, { x: event.target.x(), y: event.target.y() });
            }}
          />
        );
      })}
    </Layer>
  );
}

export default memo(ElectricalLayer);
