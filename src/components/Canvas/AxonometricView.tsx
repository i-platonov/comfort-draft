import { Camera, Layers, Maximize2, RotateCcw, RotateCw, Scissors } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useStore } from '../../state/store';
import type { Opening, Wall } from '../../types';
import { ISOMETRIC_AZIMUTH_DEG, ISOMETRIC_ELEVATION_DEG, projectedBounds, renderAxoSvg } from '../../export/drawing/axo';
import { buildingSolids, buildingView } from '../../export/drawing/buildingAxo';
import type { StackedFloorInput } from '../../export/drawing/buildingAxo';
import { createTheme } from '../../export/drawing/theme';

/** The drawing is laid out about this many paper mm across: it sets the line weights against the building's size. */
const PAPER_SPAN_MM = 260;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 12;
/** One click of a rotate button turns the building this far: from one corner of it to the next. */
const ROTATE_STEP_DEG = 90;
/** Shift-dragging turns the building this many degrees per pixel. */
const ORBIT_DEG_PER_PX = 0.4;
const ELEVATION_MIN_DEG = 5;
const ELEVATION_MAX_DEG = 85;

/** The angle in [0, 360). */
const wrapDeg = (deg: number) => ((deg % 360) + 360) % 360;

const list = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

interface ViewTransform {
  x: number;
  y: number;
  k: number;
}

const IDENTITY: ViewTransform = { x: 0, y: 0, k: 1 };

interface Orbit {
  azimuthDeg: number;
  elevationDeg: number;
}

const ISOMETRIC: Orbit = { azimuthDeg: ISOMETRIC_AZIMUTH_DEG, elevationDeg: ISOMETRIC_ELEVATION_DEG };

/**
 * The Construction viewport's view of the whole building: every floor's walls, insulation and
 * slabs stacked at their heights, drawn as solids in axonometric (or perspective). It only
 * shows the model — drawing happens on the plan. Wheel zooms, dragging pans, Shift-dragging
 * (or dragging with the right button) turns the building round and tilts it.
 */
export default function AxonometricView() {
  const { t } = useTranslation();
  const floors = useStore((state) => state.floors);
  const activeFloorId = useStore((state) => state.activeFloorId);
  const otherFloorData = useStore((state) => state.otherFloorData);
  const walls = useStore((state) => state.walls);
  const openings = useStore((state) => state.openings);
  const construction = useStore((state) => state.construction);

  const [perspective, setPerspective] = useState(false);
  const [cut, setCut] = useState(false);
  const [upToCurrent, setUpToCurrent] = useState(false);
  const [orbit, setOrbit] = useState<Orbit>(ISOMETRIC);

  const drawing = useMemo(() => {
    const inputs: StackedFloorInput[] = floors.map((floor) =>
      floor.id === activeFloorId
        ? { floor, walls, openings }
        : { floor, walls: list<Wall>(otherFloorData[floor.id]?.walls), openings: list<Opening>(otherFloorData[floor.id]?.openings) },
    );
    const options = { upToFloorId: upToCurrent ? activeFloorId : undefined };
    const whole = buildingSolids(inputs, construction, options);
    // The camera is placed from the whole building, so the cutaway doesn't move it.
    const { view, toward, frame } = buildingView(whole.boxes, { perspective, ...orbit });
    const shown = cut ? buildingSolids(inputs, construction, { ...options, cutaway: true, toward }) : whole;
    // The frame stays put as the building turns; without one, fit what is drawn.
    const bounds = frame ?? projectedBounds(shown.boxes, view);
    if (!bounds || shown.boxes.length === 0) return null;
    const scale = Math.max(1, Math.max(bounds.w, bounds.h) / PAPER_SPAN_MM);
    const svg = renderAxoSvg(shown.boxes, view, { theme: createTheme(true), scale, marginMm: 6, view: bounds });
    return { svg, skippedWalls: shown.skippedWalls };
  }, [floors, activeFloorId, otherFloorData, walls, openings, construction, perspective, cut, upToCurrent, orbit]);

  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!drawing) {
      setUrl(null);
      return undefined;
    }
    const next = URL.createObjectURL(new Blob([drawing.svg], { type: 'image/svg+xml' }));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [drawing]);

  const stageRef = useRef<HTMLDivElement>(null);
  const [transform, setTransform] = useState<ViewTransform>(IDENTITY);
  const drag = useRef<{ x: number; y: number; from: ViewTransform; orbit: Orbit | null } | null>(null);

  const onWheel = useCallback((event: ReactWheelEvent<HTMLDivElement>) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    // The pointer relative to the stage's centre, where the image's transform origin is.
    const px = event.clientX - rect.left - rect.width / 2;
    const py = event.clientY - rect.top - rect.height / 2;
    setTransform((current) => {
      const k = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, current.k * Math.exp(-event.deltaY * 0.0015)));
      const f = k / current.k;
      // Keep the point under the pointer where it is.
      return { k, x: px - f * (px - current.x), y: py - f * (py - current.y) };
    });
  }, []);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const orbiting = event.button === 2 || (event.button === 0 && event.shiftKey);
    if (event.button !== 0 && !orbiting) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, from: transform, orbit: orbiting ? orbit : null };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (start.orbit) {
      // Dragging right swings the near side to the right; dragging down looks from higher up.
      setOrbit({
        azimuthDeg: wrapDeg(start.orbit.azimuthDeg + dx * ORBIT_DEG_PER_PX),
        elevationDeg: Math.min(ELEVATION_MAX_DEG, Math.max(ELEVATION_MIN_DEG, start.orbit.elevationDeg + dy * ORBIT_DEG_PER_PX)),
      });
      return;
    }
    setTransform({ ...start.from, x: start.from.x + dx, y: start.from.y + dy });
  };
  /**
   * Turn the building a step, its near side to the right (1) or the left (-1) as dragging does,
   * landing on its corners (the isometric view's among them). Raising the azimuth moves the
   * near side right: checked on screen, as the model's axes (x east, y south, z up) are mirrored.
   */
  const rotate = (direction: 1 | -1) =>
    setOrbit((current) => {
      const offset = current.azimuthDeg - ISOMETRIC_AZIMUTH_DEG;
      const snapped = direction > 0 ? Math.floor(offset / ROTATE_STEP_DEG + 1e-6) + 1 : Math.ceil(offset / ROTATE_STEP_DEG - 1e-6) - 1;
      return { ...current, azimuthDeg: wrapDeg(ISOMETRIC_AZIMUTH_DEG + snapped * ROTATE_STEP_DEG) };
    });
  const resetView = () => {
    setTransform(IDENTITY);
    setOrbit(ISOMETRIC);
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  const toggle = (on: boolean, label: string, icon: JSX.Element, set: (on: boolean) => void) => (
    <button className={`btn icon-btn ${on ? 'active' : ''}`} onClick={() => set(!on)} title={label} aria-label={label} aria-pressed={on}>
      {icon}
    </button>
  );

  return (
    <div className="axo-view">
      <div
        ref={stageRef}
        className="axo-stage"
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={resetView}
        onContextMenu={(event) => event.preventDefault()}
        title={t('viewport.axo.hint')}
      >
        {url ? (
          <img
            className="axo-image"
            src={url}
            alt={t('viewport.axo.alt')}
            draggable={false}
            style={{ transform: `translate(${transform.x}px, ${transform.y}px) scale(${transform.k})` }}
          />
        ) : (
          <p className="axo-empty">{t('viewport.axo.empty')}</p>
        )}
      </div>
      {drawing && drawing.skippedWalls > 0 && <p className="axo-note">{t('viewport.axo.skipped', { count: drawing.skippedWalls })}</p>}
      <div className="viewport-tools" role="toolbar">
        {toggle(upToCurrent, t('viewport.axo.upToCurrent'), <Layers />, setUpToCurrent)}
        {toggle(cut, t('viewport.axo.cutaway'), <Scissors />, setCut)}
        {toggle(perspective, t('viewport.axo.perspective'), <Camera />, setPerspective)}
        <button className="btn icon-btn" onClick={() => rotate(-1)} title={t('viewport.axo.rotateLeft')} aria-label={t('viewport.axo.rotateLeft')}>
          <RotateCcw />
        </button>
        <button className="btn icon-btn" onClick={() => rotate(1)} title={t('viewport.axo.rotateRight')} aria-label={t('viewport.axo.rotateRight')}>
          <RotateCw />
        </button>
        <button className="btn icon-btn" onClick={resetView} title={t('viewport.axo.reset')} aria-label={t('viewport.axo.reset')}>
          <Maximize2 />
        </button>
      </div>
    </div>
  );
}
