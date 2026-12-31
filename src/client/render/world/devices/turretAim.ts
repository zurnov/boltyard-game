// Where a deployed turret's head points, as a pure function of the turret's floor position and
// its target (tests/turretAim.test.ts checks it against the sim's own shots).
//
// The sim (sim/devices/turret.ts) fires Pal and Torch from the head point TURRET_HEAD_Y above the
// floor, straight at the target's body centre. The model's pitch pivot sits on that point and the
// barrel's bore runs through it, so the drawn muzzle lies on the sim's shot line, `muzzle` metres
// out from the pivot. The Lob fires a rocket from LOB_LAUNCH_Y above the head on an arc: its pod
// pivots on the launch point and points along the launch velocity.

import { LOB_LAUNCH_Y, lobLaunchVelocityInto, TURRET_HEAD_Y } from '../../../../sim/devices/turret';
import type { Vec3 } from '../../../../shared/types';

export type TurretVariant = 'pal' | 'torch' | 'lob';

export interface TurretMount {
  /** Height of the pitch pivot above the turret's floor point (m). */
  pivotY: number;
  /** Distance from the pivot to the muzzle along the bore (m). */
  muzzle: number;
  /** Pitch limits of the mount (rad, + up). */
  minPitch: number;
  maxPitch: number;
}

const DEG = Math.PI / 180;

/**
 * `muzzle` = the model's barrel origin ahead of the pivot + the robot barrel's tip × its scale
 * (deviceModels.ts LOOK; tests/deviceModels.test.ts checks the drawn muzzle lands here). The sim has
 * no pitch limit, so these only keep the barrel off the yoke at near-vertical shots, which the
 * turrets' range and line of sight make rare.
 */
export const TURRET_MOUNTS: Record<TurretVariant, TurretMount> = {
  pal: { pivotY: TURRET_HEAD_Y, muzzle: 0.16 + 0.86, minPitch: -60 * DEG, maxPitch: 85 * DEG },
  torch: { pivotY: TURRET_HEAD_Y, muzzle: 0.16 + 0.86, minPitch: -60 * DEG, maxPitch: 85 * DEG },
  lob: { pivotY: TURRET_HEAD_Y + LOB_LAUNCH_Y, muzzle: -0.08 + 0.66 * 1.15, minPitch: -20 * DEG, maxPitch: 85 * DEG },
};

export interface TurretAngles {
  yaw: number;
  pitch: number;
}

export interface TurretAim extends TurretAngles {
  pivot: Vec3;
  muzzle: Vec3;
}

const ZERO: Vec3 = [0, 0, 0];
const scratchPivot: Vec3 = [0, 0, 0];
const scratchVel: Vec3 = [0, 0, 0];

/**
 * Head yaw and pitch of a turret standing at floor point `pos` aimed at `target` (the target robot's
 * body centre, as the sim aims), written into `out` without allocating (called every frame per
 * turret); `targetVel` is the target's velocity (the Lob leads it).
 */
export function turretAimAngles(out: TurretAngles, variant: TurretVariant, pos: Vec3, target: Vec3, targetVel: Vec3 = ZERO): TurretAngles {
  const m = TURRET_MOUNTS[variant];
  const pivot = scratchPivot;
  pivot[0] = pos[0];
  pivot[1] = pos[1] + m.pivotY;
  pivot[2] = pos[2];
  let dx: number;
  let dy: number;
  let dz: number;
  if (variant === 'lob') {
    // the Lob points along its rocket's launch velocity; the others straight at the target
    const v = lobLaunchVelocityInto(scratchVel, pivot, target, targetVel);
    dx = v[0];
    dy = v[1];
    dz = v[2];
  } else {
    dx = target[0] - pivot[0];
    dy = target[1] - pivot[1];
    dz = target[2] - pivot[2];
  }
  out.yaw = Math.atan2(dx, dz);
  out.pitch = Math.min(m.maxPitch, Math.max(m.minPitch, Math.atan2(dy, Math.hypot(dx, dz))));
  return out;
}

/** turretAimAngles plus the pivot and the drawn muzzle point (allocates: tests and one-off use). */
export function turretAim(variant: TurretVariant, pos: Vec3, target: Vec3, targetVel: Vec3 = ZERO): TurretAim {
  const m = TURRET_MOUNTS[variant];
  const { yaw, pitch } = turretAimAngles({ yaw: 0, pitch: 0 }, variant, pos, target, targetVel);
  const pivot: Vec3 = [pos[0], pos[1] + m.pivotY, pos[2]];
  const c = Math.cos(pitch);
  const muzzle: Vec3 = [pivot[0] + Math.sin(yaw) * c * m.muzzle, pivot[1] + Math.sin(pitch) * m.muzzle, pivot[2] + Math.cos(yaw) * c * m.muzzle];
  return { yaw, pitch, pivot, muzzle };
}

/**
 * Where a turret's shot visibly leaves the gun: the sim's fire point `from` moved `muzzle` metres
 * along the shot toward `toward` (the bore runs through the fire point). Null for non-turret ids.
 */
export function turretMuzzleAlong(id: string, from: Vec3, toward: Vec3): Vec3 | null {
  const m = TURRET_MOUNTS[id as TurretVariant];
  if (!m) return null;
  const d: Vec3 = [toward[0] - from[0], toward[1] - from[1], toward[2] - from[2]];
  const l = Math.hypot(d[0], d[1], d[2]);
  if (l < 1e-6) return [from[0], from[1], from[2]];
  const k = Math.min(m.muzzle, l) / l;
  return [from[0] + d[0] * k, from[1] + d[1] * k, from[2] + d[2] * k];
}
