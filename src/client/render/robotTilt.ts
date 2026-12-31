// Robots tilt on slopes (issue #90), visual only: the chassis follows the ground's normal under it,
// sampled over its footprint and eased over time, at most 35° (where robots stop climbing). Only
// the chassis turns: the upper body, the arms and their muzzles stay where the sim puts them, so
// the aim line, the crosshair and the camera are untouched (owner: the camera never tilts). The
// chassis turns about a point halfway up to the body socket and is then lowered so its foot lies
// on the slope, so it neither floats nor slides far from under the upper body.

import * as THREE from 'three';
import { terrainContains, terrainGradientAt, type BakedTerrain } from '../../shared/maps/terrain';
import { BODY_PIVOT_Y } from '../../shared/robotLayout';
import type { Vec3 } from '../../shared/types';

/** cos 35°: the steepest tilt drawn. */
export const MAX_TILT_COS = 0.8191520442889918;
/** Height (m) of the point the chassis turns about. */
const PIVOT_Y = BODY_PIVOT_Y / 2;
/** Where the ground is sampled, along the chassis' forward and right axes (m). */
const REACH = 1.1;
/** How fast the drawn tilt follows the ground (1/s). */
const EASE = 8;

/**
 * The ground normal under a robot at (x, z) facing `yaw`: the mean slope at its centre and 1.1 m
 * ahead, behind and to each side (the terrain's triangles, so it is the collider's slope). Null
 * when (x, z) is off the terrain.
 */
export function groundNormal(t: BakedTerrain, x: number, z: number, yaw: number): Vec3 | null {
  if (!terrainContains(t, x, z)) return null;
  const f: [number, number] = [Math.sin(yaw) * REACH, Math.cos(yaw) * REACH];
  let gx = 0;
  let gz = 0;
  for (const [dx, dz] of [[0, 0], f, [-f[0], -f[1]], [f[1], -f[0]], [-f[1], f[0]]] as [number, number][]) {
    const g = terrainGradientAt(t, x + dx, z + dz);
    gx += g[0] / 5;
    gz += g[1] / 5;
  }
  const l = Math.hypot(gx, 1, gz);
  return [-gx / l, 1 / l, -gz / l];
}

/** Ease the drawn normal `cur` toward `target` over `dt` seconds. */
export function smoothNormal(cur: Vec3, target: Vec3, dt: number): Vec3 {
  const k = 1 - Math.exp(-EASE * dt);
  const v: Vec3 = [cur[0] + (target[0] - cur[0]) * k, cur[1] + (target[1] - cur[1]) * k, cur[2] + (target[2] - cur[2]) * k];
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

export interface ChassisTilt {
  /** World rotation applied on top of the chassis' yaw (x, y, z, w). */
  quaternion: [number, number, number, number];
  /** Where the chassis' origin goes, relative to the robot's ground point. */
  offset: Vec3;
}

/** The chassis' tilt for a ground normal (at most 35°). */
export function chassisTilt(normal: Vec3): ChassisTilt {
  let [nx, ny, nz] = normal;
  const h = Math.hypot(nx, nz);
  if (ny >= 1 - 1e-9 || h < 1e-9) return { quaternion: [0, 0, 0, 1], offset: [0, 0, 0] };
  if (ny < MAX_TILT_COS) {
    const s = Math.sqrt(1 - MAX_TILT_COS * MAX_TILT_COS) / h;
    nx *= s;
    nz *= s;
    ny = MAX_TILT_COS;
  }
  // the shortest turn from straight up to the normal: about (nz, 0, −nx)
  const angle = Math.acos(Math.min(1, ny));
  const hs = Math.sin(angle / 2) / Math.hypot(nx, nz);
  const q: [number, number, number, number] = [nz * hs, 0, -nx * hs, Math.cos(angle / 2)];
  // turned about S = (0, PIVOT_Y, 0) the origin goes to S − R·S; it is then moved straight down
  // (or up) onto the slope plane through the ground point
  const [rx, , rz] = rotate(q, [0, PIVOT_Y, 0]);
  const plane = -(nx * -rx + nz * -rz) / ny;
  return { quaternion: q, offset: [-rx, plane, -rz] };
}

function rotate(q: readonly number[], v: Vec3): Vec3 {
  const [x, y, z, w] = q as [number, number, number, number];
  const ix = w * v[0] + y * v[2] - z * v[1];
  const iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0];
  const iw = -x * v[0] - y * v[1] - z * v[2];
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x];
}

const _q = new THREE.Quaternion();

/**
 * Pose a model's chassis pivot: its yaw and roll (RobotModel.setPose's yaw, a broken chassis'
 * sag), lowered by `drop`, then tilted onto the ground (RobotView, every frame).
 */
export function applyChassisTilt(pivot: THREE.Object3D, yaw: number, roll: number, drop: number, tilt: ChassisTilt): void {
  pivot.rotation.set(0, yaw, roll);
  pivot.quaternion.premultiply(_q.fromArray(tilt.quaternion));
  pivot.position.set(tilt.offset[0], drop + tilt.offset[1], tilt.offset[2]);
}
