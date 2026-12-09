import type { Axis, Projection, Vec3 } from './axo';
import type { Box } from './types';

/**
 * A pinhole camera: where it stands, what it looks at, and its lens.
 *
 * The image is returned in building mm *at the target's distance* — a length across the
 * target's plane keeps its size — so a perspective view sits on a sheet at a drawing
 * scale just like the isometric one. Perspective itself (how fast things shrink with
 * distance) comes from the position alone; the focal length sets the field of view, which
 * is the `frame` the lens covers, for use as the view's bounds.
 */

export interface CameraSpec {
  position: Vec3;
  target: Vec3;
  /** Of a lens on a 36 mm wide sensor: 24 is wide, 50 normal, 85 a short telephoto. */
  focalLengthMm: number;
  /** Which way is up on the image; defaults to +z. */
  up?: Vec3;
}

export interface PerspectiveCamera extends Projection {
  readonly fovDeg: number;
  /** What the lens covers on the image plane (3:2 landscape), centred on the target. */
  readonly frame: Box;
}

const SENSOR_WIDTH_MM = 36;
const SENSOR_HEIGHT_MM = 24;
/** Points closer than this along the view direction are behind, or inside, the lens. */
const NEAR_MM = 100;

function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x };
}

function unit(v: Vec3): Vec3 {
  const length = Math.hypot(v.x, v.y, v.z);
  return { x: v.x / length, y: v.y / length, z: v.z / length };
}

export function perspectiveCamera(spec: CameraSpec): PerspectiveCamera {
  const toTarget = sub(spec.target, spec.position);
  const distance = Math.hypot(toTarget.x, toTarget.y, toTarget.z);
  if (distance < 1) throw new Error('Camera position and target coincide');
  if (spec.focalLengthMm <= 0) throw new Error('Focal length must be positive');
  const forward = unit(toTarget);
  let up = spec.up ?? { x: 0, y: 0, z: 1 };
  // Looking straight along `up` leaves the roll undefined; fall back to the plan's north.
  if (Math.hypot(...Object.values(cross(forward, up))) < 1e-6) up = { x: 0, y: -1, z: 0 };
  // The model is x east, y south, z up — a left-handed frame — so right is `up × forward`.
  const right = unit(cross(up, forward));
  const down = cross(right, forward); // image y runs downward, like SVG's
  const depthOf = (p: Vec3) => dot(sub(p, spec.position), forward);

  const frameWidth = (SENSOR_WIDTH_MM / spec.focalLengthMm) * distance;
  const frameHeight = (SENSOR_HEIGHT_MM / spec.focalLengthMm) * distance;

  return {
    fovDeg: (2 * Math.atan(SENSOR_WIDTH_MM / 2 / spec.focalLengthMm) * 180) / Math.PI,
    frame: { x: -frameWidth / 2, y: -frameHeight / 2, w: frameWidth, h: frameHeight },
    project(point) {
      const rel = sub(point, spec.position);
      const z = Math.max(dot(rel, forward), 1e-6);
      return { x: (dot(rel, right) / z) * distance, y: (dot(rel, down) / z) * distance };
    },
    viewerSide(axis: Axis, at: number) {
      return spec.position[axis] >= at ? 1 : -1;
    },
    depth: (point) => -Math.hypot(point.x - spec.position.x, point.y - spec.position.y, point.z - spec.position.z),
    visible: (point) => depthOf(point) > NEAR_MM,
  };
}
