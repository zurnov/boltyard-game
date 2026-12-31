// A robot's pose as the match drivers hand it to the renderer (no three, no DOM: the drivers
// are also run in Node by the tests).
import type { Vec3 } from '../../shared/types';
import type { Robot } from '../../sim/Robot';

/** Kinematic state captured once per sim tick for interpolation. */
export interface RobotPose {
  pos: Vec3;
  chassisYaw: number;
  upperYaw: number;
  aimPitch: number;
  aimYaw?: number;
}

export function poseOf(r: Robot): RobotPose {
  return { pos: [r.pos[0], r.pos[1], r.pos[2]], chassisYaw: r.chassisYaw, upperYaw: r.upperYaw, aimPitch: r.aimPitch, aimYaw: r.aimYaw };
}
