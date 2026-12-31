// Battle camera rig (§2.4 aim model): the numbers that place the camera, and the pure geometry
// that follows from them. The camera sits `boom` behind the aim origin P0 on the one fixed aim
// line; P0 is `rise` above the robot's visual top (robotLayout.ts aimOriginAt; the sim casts every
// shot's aimed point from it). Pure: no three.js, no physics.

import { deg2rad, rad2deg } from './math';

/** What places the camera: boom (P0 → camera, m), P0's rise above the robot's top (m), vertical FOV (°). */
export interface RigGeometry {
  boom: number;
  rise: number;
  fovDeg: number;
}

/** The camera variants the owner can compare (`?cam=old|close` in an offline match; default `new`). */
export type CameraVariant = 'new' | 'old' | 'close';

/**
 * new   — framed like the original game: the robot's top just under the crosshair (0.55–0.57 of
 *         screen height), about 0.30 of the screen tall, its wheels clear of the HUD; P0 3.7–4.0 m
 *         above the ground.
 * close — closer and lower still (robot ~0.33 tall, P0 3.5–3.8 m); at level aim the rear wheels of
 *         the tallest builds reach the HUD's centre block.
 * old   — the camera before this change: boom 12, P0 2.52 m above the robot's top (5.4–5.7 m).
 */
export const CAMERA_RIGS: Readonly<Record<CameraVariant, Readonly<RigGeometry>>> = {
  new: { boom: 10, rise: 0.8, fovDeg: 62 },
  close: { boom: 8.6, rise: 0.6, fovDeg: 62 },
  old: { boom: 12, rise: 2.52, fovDeg: 62 },
};

/**
 * Where a robot `top` metres tall, standing under P0, falls on screen at aim pitch `pitch` (rad,
 * negative = down): its top and feet as fractions of screen height from the top edge. `depth`:
 * how far the bottom of the robot reaches toward the camera (the rear of the chassis), which
 * projects lower than the feet under P0. A point h below P0 and f along the aim projects at
 *   0.5 + 0.5 · (h·cos p + f·sin p) / ((B + f·cos p − h·sin p) · tan(fov/2)).
 */
export function robotOnScreen(rig: RigGeometry, pitch: number, top: number, depth = 0): { top: number; bottom: number } {
  const t = Math.tan((rig.fovDeg * Math.PI) / 360);
  const s = Math.sin(pitch);
  const c = Math.cos(pitch);
  const at = (h: number, f: number): number => 0.5 + (0.5 * (h * c + f * s)) / ((rig.boom + f * c - h * s) * t);
  return { top: at(rig.rise, 0), bottom: at(rig.rise + top, -depth) };
}

/** A wall in front of the robot and an enemy beyond it (metres; x along the aim, floor at 0). */
export interface CoverCase {
  /** Wall top above the robot's floor. */
  wallHeight: number;
  /** Robot centre → the wall's near face, and the wall's thickness. */
  wallDist: number;
  wallThick: number;
  /** Robot centre → the enemy's near side, and the enemy's top. */
  enemyDist: number;
  enemyTop: number;
  /** The robot's own visual top (sets P0's height). */
  ownTop: number;
}

/**
 * Does any part of the enemy show over the wall from the camera at aim pitch `pitch`? The camera
 * sits at P0 − boom·(cos p, sin p) with P0 = (0, ownTop + rise); the enemy's top is its highest
 * point, so it shows when the line to it clears the wall's top over both faces.
 */
export function seenOverWall(rig: RigGeometry, pitch: number, c: CoverCase): boolean {
  const cx = -rig.boom * Math.cos(pitch);
  const cy = c.ownTop + rig.rise - rig.boom * Math.sin(pitch);
  const lineAt = (x: number): number => cy + ((c.enemyTop - cy) * (x - cx)) / (c.enemyDist - cx);
  return lineAt(c.wallDist) > c.wallHeight && lineAt(c.wallDist + c.wallThick) > c.wallHeight;
}


/** Horizontal field of view (°) of a vertical one at an aspect ratio (width / height). */
export function horizontalFov(verticalDeg: number, aspect: number): number {
  return rad2deg(2 * Math.atan(Math.tan(deg2rad(verticalDeg) / 2) * aspect));
}

/** Vertical field of view (°) of a horizontal one at an aspect ratio (width / height). */
export function verticalFov(horizontalDeg: number, aspect: number): number {
  return rad2deg(2 * Math.atan(Math.tan(deg2rad(horizontalDeg) / 2) / aspect));
}

/**
 * Issue #76: the zoomed field of view at a player-chosen base FOV, keeping the zoom's
 * magnification (tan(base/2) / tan(zoom/2)) what it is at the default rig's FOV.
 */
export function zoomFovFor(zoomDeg: number, baseDeg: number, defaultDeg = CAMERA_RIGS.new.fovDeg): number {
  return rad2deg(2 * Math.atan((Math.tan(deg2rad(zoomDeg) / 2) * Math.tan(deg2rad(baseDeg) / 2)) / Math.tan(deg2rad(defaultDeg) / 2)));
}

/** The variant a `?cam=` value asks for (anything unknown: the default). */
export function cameraVariantFrom(param: string | null): CameraVariant {
  return param === 'old' || param === 'close' ? param : 'new';
}
