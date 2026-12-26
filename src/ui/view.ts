/**
 * The camera: which part of space the canvas shows, and the frame it is
 * drawn in.
 *
 * The view looks down on the x–y plane (the ecliptic in the Solar System
 * scene), optionally tilted about the screen's horizontal axis. It is an
 * orthographic projection: sizes don't change with depth. In the follow
 * frame everything is drawn relative to one body; in the rotating frame the
 * picture also turns so that body stays on a fixed line from its primary,
 * which is how the Lagrange points stand still.
 */

export type FrameMode = 'inertial' | 'follow' | 'rotating';

export interface Camera {
  /** World point (au) at the centre of the canvas, in frame coordinates. */
  cx: number;
  cy: number;
  /** Pixels per au. */
  scale: number;
  /** Tilt in radians (0 = looking straight down). */
  tilt: number;
  width: number;
  height: number;
}

export interface Frame {
  /** Origin of the frame in world coordinates. */
  ox: number;
  oy: number;
  oz: number;
  /** Rotation angle (radians) of the frame about z. */
  angle: number;
}

export const IDENTITY_FRAME: Frame = { ox: 0, oy: 0, oz: 0, angle: 0 };

/** World → frame coordinates. */
export function toFrame(f: Frame, x: number, y: number, z: number): [number, number, number] {
  const dx = x - f.ox;
  const dy = y - f.oy;
  const c = Math.cos(f.angle);
  const s = Math.sin(f.angle);
  return [c * dx + s * dy, -s * dx + c * dy, z - f.oz];
}

/** Frame → world coordinates. */
export function fromFrame(f: Frame, x: number, y: number, z: number): [number, number, number] {
  const c = Math.cos(f.angle);
  const s = Math.sin(f.angle);
  return [f.ox + c * x - s * y, f.oy + s * x + c * y, f.oz + z];
}

/** Frame coordinates → screen pixels. */
export function project(cam: Camera, x: number, y: number, z: number): [number, number] {
  const ct = Math.cos(cam.tilt);
  const st = Math.sin(cam.tilt);
  const yy = (y - cam.cy) * ct + z * st;
  return [cam.width / 2 + (x - cam.cx) * cam.scale, cam.height / 2 - yy * cam.scale];
}

/** Screen pixels → frame coordinates on the z = 0 plane. */
export function unproject(cam: Camera, sx: number, sy: number): [number, number] {
  const ct = Math.cos(cam.tilt);
  const x = cam.cx + (sx - cam.width / 2) / cam.scale;
  const y = cam.cy + -(sy - cam.height / 2) / cam.scale / (ct === 0 ? 1e-9 : ct);
  return [x, y];
}

export const MIN_SCALE = 0.5; // px per au: about 2000 au across a 1000 px canvas
export const MAX_SCALE = 5e7; // px per au: about 3 km per pixel

/** Zooms by factor about a screen point, keeping that point fixed. */
export function zoomAt(cam: Camera, sx: number, sy: number, factor: number): Camera {
  const before = unproject(cam, sx, sy);
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, cam.scale * factor));
  const next = { ...cam, scale };
  const after = unproject(next, sx, sy);
  return { ...next, cx: cam.cx + before[0] - after[0], cy: cam.cy + before[1] - after[1] };
}

/** Moves the view by a screen-pixel drag. */
export function panBy(cam: Camera, dxPx: number, dyPx: number): Camera {
  const ct = Math.cos(cam.tilt) || 1e-9;
  return { ...cam, cx: cam.cx - dxPx / cam.scale, cy: cam.cy + dyPx / cam.scale / ct };
}

/** A scale bar length (au) that is a round number and about target pixels long. */
export function scaleBar(scale: number, targetPx = 120): { au: number; px: number } {
  const raw = targetPx / scale;
  const p = 10 ** Math.floor(Math.log10(raw));
  const steps = [1, 2, 5, 10];
  let au = p;
  for (const s of steps) if (s * p <= raw) au = Number((s * p).toPrecision(12));
  return { au, px: au * scale };
}
