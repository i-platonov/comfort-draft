import { memo } from 'react';
import Konva from 'konva';
import { Circle, Group, Layer, Line, Rect, Text } from 'react-konva';
import { ElectricalCircuit, ElectricalDevice, Point } from '../../types';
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

  // Find all devices related to the selected device (for highlighting)
  function getRelatedDeviceIds(selectedDevice: ElectricalDevice | undefined): Set<string> {
    if (!selectedDevice) return new Set();
    
    const relatedIds = new Set<string>();
    
    if (selectedDevice.kind === 'light') {
      // Light: highlight its controlling switch
      if (selectedDevice.controlledBySwitchId) {
        relatedIds.add(selectedDevice.controlledBySwitchId);
      }
    } else if (selectedDevice.kind === 'switch') {
      // Switch: highlight all lights it controls
      devices.forEach(d => {
        if (d.kind === 'light' && d.controlledBySwitchId === selectedDevice.id) {
          relatedIds.add(d.id);
        }
      });
      
      // If master: highlight slave switches
      if (selectedDevice.switchType === 'master') {
        devices.forEach(d => {
          if (d.kind === 'switch' && d.masterSwitchId === selectedDevice.id) {
            relatedIds.add(d.id);
          }
        });
      }
      // If slave: highlight master switch
      else if (selectedDevice.switchType === 'slave' && selectedDevice.masterSwitchId) {
        relatedIds.add(selectedDevice.masterSwitchId);
      }
    }
    
    return relatedIds;
  }

  const selectedDevice = devices.find(d => d.id === selectedDeviceId);
  const relatedDeviceIds = getRelatedDeviceIds(selectedDevice);

  const mainUnits = devices.filter((d) => d.kind !== 'light' && d.kind !== 'switch' && d.kind !== 'socket');
  const otherDevices = devices.filter((d) => d.kind === 'light' || d.kind === 'switch' || d.kind === 'socket');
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

      {/* Lights, switches, sockets — rendered as distinct icons colored by circuit */}
      {otherDevices.map((device) => {
        const isSelected = device.id === selectedDeviceId;
        const isRelated = relatedDeviceIds.has(device.id);
        const circuitColor = deviceCircuitColor(device);
        const iconColor = circuitColor;
        const strokeColor = isSelected ? canvas.selectionDash : isRelated ? canvas.selectionDash : circuitColor;
        const strokeWidth = isSelected || isRelated ? 2.5 : 1.5;

        const handleClick = (event: Konva.KonvaEventObject<MouseEvent>) => {
          if (isRoutingArmed) {
            if (!electricalRouting) {
              const circuitId = selectedCircuitId || device.circuitId;
              if (circuitId) {
                if (device.circuitId !== circuitId) {
                  assignDeviceToCircuit(device.id, circuitId);
                }
                startElectricalRouting(circuitId, device.id);
                event.cancelBubble = true;
              }
            }
            return;
          }
          event.cancelBubble = true;
          selectElectricalDevice(device.id);
        };

        const handleDrag = (event: Konva.KonvaEventObject<DragEvent>) => {
          updateElectricalDevicePosition(device.id, { x: event.target.x(), y: event.target.y() });
        };

        const handleDragEnd = (event: Konva.KonvaEventObject<DragEvent>) => {
          event.cancelBubble = true;
          updateElectricalDevicePosition(device.id, { x: event.target.x(), y: event.target.y() });
        };

        // Render different icons based on device kind
        if (device.kind === 'light') {
          // Light: circle with radiating lines (sun/lightbulb style)
          const rayLength = deviceRadiusMm * 0.6;
          const rayOffset = deviceRadiusMm * 1.2;
          return (
            <Group
              key={device.id}
              x={device.position.x}
              y={device.position.y}
              draggable={draggable}
              onClick={handleClick}
              onDragMove={handleDrag}
              onDragEnd={handleDragEnd}
            >
              <Circle radius={deviceRadiusMm} fill={iconColor} stroke={strokeColor} strokeWidth={strokeWidth} strokeScaleEnabled={false} />
              {/* Radiating lines */}
              {[0, 90, 180, 270].map((angle) => {
                const rad = (angle * Math.PI) / 180;
                const x1 = Math.cos(rad) * rayOffset;
                const y1 = Math.sin(rad) * rayOffset;
                const x2 = Math.cos(rad) * (rayOffset + rayLength);
                const y2 = Math.sin(rad) * (rayOffset + rayLength);
                return <Line key={angle} points={[x1, y1, x2, y2]} stroke={iconColor} strokeWidth={2} strokeScaleEnabled={false} />;
              })}
            </Group>
          );
        }

        if (device.kind === 'switch') {
          // Switch: small rectangle (toggle switch representation)
          const width = deviceRadiusMm * 2;
          const height = deviceRadiusMm * 1.2;
          return (
            <Group
              key={device.id}
              x={device.position.x}
              y={device.position.y}
              draggable={draggable}
              onClick={handleClick}
              onDragMove={handleDrag}
              onDragEnd={handleDragEnd}
            >
              <Rect
                x={-width / 2}
                y={-height / 2}
                width={width}
                height={height}
                fill={iconColor}
                stroke={strokeColor}
                strokeWidth={strokeWidth}
                strokeScaleEnabled={false}
                cornerRadius={2}
              />
              {/* Toggle line */}
              <Line points={[0, -height / 2, 0, height / 2]} stroke={canvas.electricalMainUnitLabel} strokeWidth={2} strokeScaleEnabled={false} />
            </Group>
          );
        }

        // Socket: render single socket icon with counter badge
        const socketCount = device.socketCount ?? 1;
        const socketRadius = deviceRadiusMm;
        const holeRadius = socketRadius * 0.25;
        const holeOffset = socketRadius * 0.4;
        const rotationDeg = device.rotationDeg ?? 0;

        return (
          <Group
            key={device.id}
            x={device.position.x}
            y={device.position.y}
            rotation={rotationDeg}
            draggable={draggable}
            onClick={handleClick}
            onDragMove={handleDrag}
            onDragEnd={handleDragEnd}
          >
            {/* Single socket icon */}
            <Circle radius={socketRadius} fill={iconColor} stroke={strokeColor} strokeWidth={strokeWidth} strokeScaleEnabled={false} />
            <Circle x={-holeOffset} y={0} radius={holeRadius} fill={canvas.electricalMainUnitLabel} />
            <Circle x={holeOffset} y={0} radius={holeRadius} fill={canvas.electricalMainUnitLabel} />
            {/* Counter badge (only show if count > 1) */}
            {socketCount > 1 && (
              <Group x={socketRadius * 1.0} y={-socketRadius * 1.0}>
                <Circle radius={deviceRadiusMm * 1.0} fill={canvas.selectionDash} stroke={canvas.selectionDash} strokeWidth={1} strokeScaleEnabled={false} />
                <Text
                  text={String(socketCount)}
                  fontSize={deviceRadiusMm * 1.2}
                  fontStyle="bold"
                  fill={canvas.electricalMainUnitLabel}
                  align="center"
                  verticalAlign="middle"
                  width={deviceRadiusMm * 2.0}
                  height={deviceRadiusMm * 2.0}
                  offsetX={deviceRadiusMm * 1.0}
                  offsetY={deviceRadiusMm * 1.0}
                />
              </Group>
            )}
          </Group>
        );
      })}
    </Layer>
  );
}

export default memo(ElectricalLayer);
