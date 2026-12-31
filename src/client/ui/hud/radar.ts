// Radar geometry (HUD top right): the same layout Hud.drawRadar uses — square canvas, the
// viewer in the middle facing up, `range` metres drawn RADAR_EDGE px short of the edge, marks
// beyond the rim held RADAR_RIM px inside the edge in their direction.

import type { Vec3 } from '../../../shared/types';

/** Px between the canvas edge and the circle `range` metres away. */
export const RADAR_EDGE = 10;
/** Px between the canvas edge and where far marks are held. */
export const RADAR_RIM = 12;
/** Height difference (m) past which a mark gets an above / below arrow (the radar and the sound cues). */
export const HEIGHT_ARROW = 2.5;

/**
 * Canvas position of world point `p` on a radar `size` px square, for a viewer at `viewer`
 * facing `yaw` (sim convention: yaw 0 faces +z, + turns toward the robot's left = +x).
 * Height is ignored. `atRim`: the point lies past the rim and is held on it.
 */
export function radarPlace(viewer: Vec3, yaw: number, p: Vec3, range: number, size: number): { x: number; y: number; atRim: boolean } {
  const c = size / 2;
  const k = (c - RADAR_EDGE) / range;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const dx = p[0] - viewer[0];
  const dz = p[2] - viewer[2];
  // right of the screen = the robot's right = (-fz, fx) in world x/z
  const sx = (-dx * fz + dz * fx) * k;
  const sy = -(dx * fx + dz * fz) * k;
  const d = Math.hypot(sx, sy);
  const max = c - RADAR_RIM;
  if (d > max) return { x: c + (sx / d) * max, y: c + (sy / d) * max, atRim: true };
  return { x: c + sx, y: c + sy, atRim: false };
}
