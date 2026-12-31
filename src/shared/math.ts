import type { Vec3 } from './types';

export const DEG = Math.PI / 180;
export const deg2rad = (d: number): number => d * DEG;
export const rad2deg = (r: number): number => r / DEG;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** The value at or below which the share `p` (0–1) of the ascending `sorted` samples lie (nearest rank); 0 for none. */
export function percentile(sorted: readonly number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil(p * sorted.length))) - 1]!;
}

/** Wrap an angle to (-PI, PI]. */
export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

/** Shortest signed difference b - a in (-PI, PI]. */
export function angleDiff(a: number, b: number): number {
  return wrapAngle(b - a);
}

/** Move angle `from` toward `to` by at most `maxStep` radians. */
export function turnToward(from: number, to: number, maxStep: number): number {
  const d = angleDiff(from, to);
  if (Math.abs(d) <= maxStep) return wrapAngle(to);
  return wrapAngle(from + Math.sign(d) * maxStep);
}

export function lerpAngle(a: number, b: number, t: number): number {
  return a + angleDiff(a, b) * t;
}

// --- Yaw conventions -------------------------------------------------------------
// Yaw 0 faces +Z. Yaw increases counter-clockwise seen from above, so yaw = +90° faces +X.
// This equals a rotation about +Y by `yaw` (Three.js `object.rotation.y = yaw` with the
// model's front pointing +Z). In that rotated frame local +X is the robot's LEFT side.

export function yawForward(yaw: number): Vec3 {
  return [Math.sin(yaw), 0, Math.cos(yaw)];
}
export function yawRight(yaw: number): Vec3 {
  return [-Math.cos(yaw), 0, Math.sin(yaw)];
}
export function aimDir(yaw: number, pitch: number): Vec3 {
  const c = Math.cos(pitch);
  return [Math.sin(yaw) * c, Math.sin(pitch), Math.cos(yaw) * c];
}
export function dirToYawPitch(d: Vec3): { yaw: number; pitch: number } {
  const h = Math.hypot(d[0], d[2]);
  return { yaw: Math.atan2(d[0], d[2]), pitch: Math.atan2(d[1], h) };
}

/** Rotate a local offset (local +X = left, +Y up, +Z forward) by yaw into world space. */
export function rotateYaw(v: Vec3, yaw: number): Vec3 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/** Rotate local offset by yaw then pitch (pitch about the local X axis, positive = nose up). */
export function rotateYawPitch(v: Vec3, yaw: number, pitch: number): Vec3 {
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  // pitch about local X: +Z tilts toward +Y for positive pitch
  const y = v[1] * cp + v[2] * sp;
  const z = -v[1] * sp + v[2] * cp;
  return rotateYaw([v[0], y, z], yaw);
}

// --- Vec3 helpers (tuples, allocation-light enough for this game) -----------------
export const v3 = (x = 0, y = 0, z = 0): Vec3 => [x, y, z];
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const addScaled = (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const dist2D = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[2] - b[2]);
export function normalize(a: Vec3): Vec3 {
  const l = length(a);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}
export const lerpV = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const copyV = (a: Vec3): Vec3 => [a[0], a[1], a[2]];

export const round = (v: number, step: number): number => Math.round(v / step) * step;
