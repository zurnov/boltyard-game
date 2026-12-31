// Robot locomotion (§2.4): ONE scheme for every chassis type. WASD is relative to the aim
// (camera) yaw, the upper body turns to the aim at the shell's turn rate, and the chassis
// turns to face its direction of travel at the frame's turn rate. A chassis that still faces
// away from where it is going only reaches TYPE_ALIGN_MIN of its speed. Chassis types differ
// only through numbers (CHASSIS_FEEL below):
//  - wheeler: quickest, but cannot turn on the spot (turn rate grows with speed) and only
//    reaches 20% speed sideways, so it visibly swings round; brakes moderately.
//  - tracker: pivots in place at its full turn rate, brakes hard, steady.
//  - walker:  side-steps (60% speed while turning), brakes hardest, carries load best.
//  - hover:   no turning penalty, soft acceleration and very soft braking (slides),
//             ignores terrain slow.
// Weight matters even under the limit: acceleration and chassis turn rate drop with the load
// fraction (weight / limit; walkers feel it least). Over the limit the §2.2 penalty applies
// on top (RobotStats.weightMult). Sprint drains energy. No jump: height comes from ramps,
// jump pads (ballistic arc, no air control until landing) and elevators. No fall damage.
// Pure function of (robot, input, dt, world); the client may reuse it for prediction.

import {
  CAPSULE_RADIUS,
  CONTROLLER_OFFSET,
  GRAVITY,
  JURY_RIG_SPEED_MULT,
  MAX_CLIMB_GRADE,
  MAX_AIM_PITCH_DEG,
  SPRINT_ENERGY_PER_SEC,
  SPRINT_SPEED_MULT,
  TYPE_ALIGN_MIN,
} from '../shared/constants';
import type { FrameType } from '../shared/catalog';
import { angleDiff, clamp, deg2rad, turnToward, wrapAngle, yawForward, yawRight } from '../shared/math';
import type { InputFrame, Vec3 } from '../shared/types';
import type { Robot } from './Robot';
import { bakeTerrain, lowestGround } from '../shared/maps/terrain';
import { terrainSlowFor } from './terrain';
import { G_DEVICE_SOLID, G_MAP, type ColliderTag } from './physics';
import { planTerrainMove, settleTerrainMove } from './terrainContact';
import { JUMP_PAD_COOLDOWN, jumpPadAt, launchVelocity } from './traversal';
import type { World } from './World';

export const SPEED_PICKUP_MULT = 1.4;

export interface ChassisFeel {
  /** Braking (no input) as a multiple of acceleration. */
  brake: number;
  /** Fraction of acceleration lost at full load (weight = limit). */
  loadAccel: number;
  /** Fraction of chassis turn rate lost at full load. */
  loadTurn: number;
  /** Chassis turn rate multiplier when standing still (1 = pivots in place). */
  standTurn: number;
}

export const CHASSIS_FEEL: Record<FrameType, ChassisFeel> = {
  wheeler: { brake: 1.3, loadAccel: 0.3, loadTurn: 0.2, standTurn: 0.5 },
  tracker: { brake: 1.8, loadAccel: 0.25, loadTurn: 0.15, standTurn: 1 },
  walker: { brake: 2.2, loadAccel: 0.12, loadTurn: 0.08, standTurn: 1 },
  hover: { brake: 0.35, loadAccel: 0.25, loadTurn: 0.15, standTurn: 1 },
};

/** True when the chassis can move (intact, or destroyed but jury-rigged). */
export function canMove(r: Robot): boolean {
  return !r.modules.chassis.destroyed || r.juryRig <= 0;
}

/** Combined top-speed multiplier from chassis damage, sprint, effects and terrain. */
export function speedMultiplier(r: Robot): number {
  let m = 1;
  if (r.modules.chassis.destroyed) m *= r.juryRig > 0 ? 0 : JURY_RIG_SPEED_MULT;
  if (r.sprinting) m *= SPRINT_SPEED_MULT;
  if (r.effects.speedBoost > 0) m *= SPEED_PICKUP_MULT;
  if (r.effects.slowTime > 0) m *= r.effects.slowMult;
  m *= 1 - r.terrainSlow;
  const carry = r.modeData['carrySpeed'];
  if (typeof carry === 'number') m *= carry; // objective carrier (modes/objectives.setCarrying)
  return m;
}

/** Load fraction 0..1 (weight / limit) used for the under-the-limit weight feel. */
export function loadFraction(r: Robot): number {
  return r.stats.weightLimit > 0 ? clamp(r.stats.weight / r.stats.weightLimit, 0, 1) : 1;
}

/** Effective acceleration (m/s²) including the load feel. */
export function effectiveAccel(r: Robot): number {
  return r.stats.accel * (1 - CHASSIS_FEEL[r.stats.frameType].loadAccel * loadFraction(r));
}

/** Effective chassis turn rate (deg/s) at a given ground speed. */
export function effectiveTurnRate(r: Robot, speed: number): number {
  const feel = CHASSIS_FEEL[r.stats.frameType];
  const moving = clamp(speed / Math.max(1, 0.5 * r.stats.topSpeed), 0, 1);
  const stand = feel.standTurn + (1 - feel.standTurn) * moving;
  return r.stats.turnRate * (1 - feel.loadTurn * loadFraction(r)) * stand;
}

/** Apply the head-destroyed control reversal (§2.5) to raw movement input. */
export function reversedMove(r: Robot, moveX: number, moveY: number): [number, number] {
  const rv = r.reversal;
  return [rv === 'strafe' || rv === 'both' ? -moveX : moveX, rv === 'forward' || rv === 'both' ? -moveY : moveY];
}

export function stepRobotMovement(r: Robot, input: InputFrame, dt: number, world: World): void {
  // --- aim + upper body
  r.aimYaw = wrapAngle(input.aimYaw);
  r.aimPitch = clamp(input.aimPitch, -deg2rad(MAX_AIM_PITCH_DEG), deg2rad(MAX_AIM_PITCH_DEG));
  r.upperYaw = turnToward(r.upperYaw, r.aimYaw, deg2rad(r.stats.upperTurnRate) * dt);
  if (r.padCooldown > 0) r.padCooldown = Math.max(0, r.padCooldown - dt);

  // --- jump pad flight: ballistic, no air control until landing
  if (r.launch) {
    r.launch.t += dt;
    r.sprinting = false;
    r.vel[1] -= GRAVITY * dt;
    move(r, world, dt);
    if ((r.grounded && r.launch.t > 0.15) || r.launch.t > r.launch.dur + 2) {
      // Stage 11: a pad with `stopOnLanding` (small roof targets) absorbs most of the flight's
      // horizontal speed on landing, so every chassis stops near the target (hovers brake
      // weakly and would skid off). Other pads keep the old landing.
      if (r.grounded && world.map.jumpPads?.[r.launch.pad]?.stopOnLanding) {
        r.vel[0] *= 0.2;
        r.vel[2] *= 0.2;
      }
      r.launch = null;
      r.padCooldown = JUMP_PAD_COOLDOWN;
    }
    return;
  }

  // --- wish direction (camera relative), with reversal
  const [mx, my] = reversedMove(r, input.moveX, input.moveY);
  const wish = strafeDir(mx, my, r.aimYaw);
  const wishLen = Math.hypot(wish[0], wish[2]);
  const mobile = canMove(r);

  // --- sprint (drains energy; regen is paused while sprinting)
  r.sprinting = false;
  if (input.sprint && mobile && wishLen > 0.1 && r.energy > 0) {
    r.sprinting = true;
    r.energy = Math.max(0, r.energy - SPRINT_ENERGY_PER_SEC * dt);
  }

  r.terrainSlow = terrainSlowFor(world, r);
  const top = r.stats.topSpeed * speedMultiplier(r);
  const speed = Math.hypot(r.vel[0], r.vel[2]);
  const feel = CHASSIS_FEEL[r.stats.frameType];
  const accel = effectiveAccel(r);

  // --- chassis heading follows the direction of travel
  let align = 1;
  if (wishLen > 0.1 && mobile) {
    const want = Math.atan2(wish[0], wish[2]);
    r.chassisYaw = turnToward(r.chassisYaw, want, deg2rad(effectiveTurnRate(r, speed)) * dt);
    const c = Math.cos(angleDiff(r.chassisYaw, want));
    const min = TYPE_ALIGN_MIN[r.stats.frameType];
    align = min + (1 - min) * Math.max(0, c);
  }

  // --- horizontal velocity toward the wish
  let vx = r.vel[0];
  let vz = r.vel[2];
  const tx = wish[0] * top * align;
  const tz = wish[2] * top * align;
  const dx = tx - vx;
  const dz = tz - vz;
  const dl = Math.hypot(dx, dz);
  let rate = accel;
  if (!mobile) rate = accel * 3;
  else if (wishLen <= 0.1) rate = accel * feel.brake;
  else if (vx * dx + vz * dz < 0) {
    // Counter-steering (the wish fights the current velocity): brake at least as hard as
    // letting go would, so reversing never feels slower than stopping (Stage 5 feel).
    rate = accel * Math.max(1, feel.brake);
  }
  const maxD = rate * dt;
  if (dl > maxD) {
    vx += (dx / dl) * maxD;
    vz += (dz / dl) * maxD;
  } else {
    vx = tx;
    vz = tz;
  }

  // --- vertical
  let vy = r.vel[1];
  // Grounded: let snap-to-ground keep us on the floor (pushing into the floor every tick
  // makes Rapier's controller occasionally refuse horizontal motion).
  if (r.grounded && vy <= 0) vy = 0;
  else vy -= GRAVITY * dt;
  r.vel = [vx, vy, vz];

  move(r, world, dt);

  // --- jump pads: a grounded robot on a pad is launched toward the pad's target
  if (r.grounded && r.padCooldown <= 0 && r.alive) {
    const pi = jumpPadAt(world, r.pos);
    if (pi >= 0) launchFromPad(world, r, pi);
  }
}

/** Launch a robot from jump pad `pi` on an arc that lands on the pad's target. */
export function launchFromPad(world: World, r: Robot, pi: number): void {
  const pad = world.map.jumpPads?.[pi];
  if (!pad) return;
  const from: Vec3 = [r.pos[0], r.pos[1], r.pos[2]];
  const { vel, time } = launchVelocity(from, pad.target, pad.apex);
  r.vel = vel;
  r.grounded = false;
  r.sprinting = false;
  r.launch = { pad: pi, t: 0, dur: time, target: [pad.target[0], pad.target[1], pad.target[2]] };
  // Face the flight direction (the chassis would anyway once it lands).
  if (Math.hypot(vel[0], vel[2]) > 0.1) r.chassisYaw = Math.atan2(vel[0], vel[2]);
  world.emit({ type: 'jumpPadLaunch', robotId: r.id, pad: pi, from, target: [...pad.target] as Vec3, flightTime: time });
}

/** How far above the floor a stalled move is tried again (m). */
const STALL_LIFT = 0.002;

/** Collide & slide with the character controller; updates pos, grounded and horizontal vel. */
function move(r: Robot, world: World, dt: number): void {
  const rc = world.collidersOf(r.id);
  const want: Vec3 = [r.vel[0] * dt, r.vel[1] * dt, r.vel[2] * dt];
  // Issue #156: the controller does not see the terrain; the move is shaped for it first
  // (slopes, steep banks as walls, slides) and put on it after (sim/terrainContact.ts).
  const terrain = world.map.terrain ? bakeTerrain(world.map.terrain) : null;
  const ask = terrain ? planTerrainMove(terrain, r.pos, want, r.grounded) : want;
  let res = world.physics.moveCapsule(rc, ask);
  // Sliding along a wall the capsule now and then touches wall and floor in the same instant,
  // and Rapier's controller then gives up the whole move: a dead stop, half a second to get
  // back to speed (and online the server and the prediction stopped at different moments).
  // Try that tick again a hair above the floor; snap-to-ground puts the robot back down.
  const wl0 = Math.hypot(ask[0], ask[2]);
  if (r.grounded && want[1] <= 0 && wl0 > 1e-5 && Math.hypot(res.moved[0], res.moved[2]) < wl0 * 0.3) {
    // (really blocked, the second try moves no farther and is dropped: nothing floats)
    const lifted = world.physics.moveCapsule(rc, [ask[0], ask[1] + STALL_LIFT, ask[2]]);
    const lh = Math.hypot(lifted.moved[0], lifted.moved[2]);
    // Issue #89: any upward part in a move lets Rapier's controller climb slopes steeper than its
    // limit (MAX_SLOPE_DEG). A retry that climbs (beyond the terrain climb asked for) more
    // steeply than the limit is a stall, not a slide along a wall. (Only on maps with terrain:
    // the maps without it keep their matches exactly as they were.)
    const tooSteep = !!terrain && lifted.moved[1] - Math.max(0, ask[1]) > MAX_CLIMB_GRADE * lh + STALL_LIFT;
    if (!tooSteep && lh > Math.hypot(res.moved[0], res.moved[2]) + wl0 * 0.1) res = lifted;
  }
  const wasUp = r.vel[1] > 0;
  const { moved, grounded } = terrain
    ? settleTerrainMove(terrain, r.pos, ask, res.moved, {
        wasGrounded: r.grounded,
        rising: wasUp,
        controllerGrounded: res.grounded,
        floorBelow: (depth) => builtFloorBelow(world, [r.pos[0] + res.moved[0], r.pos[1] + res.moved[1], r.pos[2] + res.moved[2]], depth),
      })
    : res;
  r.pos = [r.pos[0] + moved[0], r.pos[1] + moved[1], r.pos[2] + moved[2]];
  r.grounded = grounded && !(wasUp && moved[1] > 1e-4);
  if (r.grounded && r.vel[1] < 0) r.vel[1] = 0;
  // Bumped a ceiling while rising: stop going up.
  if (wasUp && moved[1] < want[1] * 0.5) r.vel[1] = Math.min(r.vel[1], 0);
  if (dt > 0 && !r.launch) {
    // Shortened but not deflected (climbing a ramp, stepping up a kerb): keep the commanded
    // velocity, otherwise the controller's small per-tick shortening compounds into a crawl.
    // Deflected or stopped (sliding along a wall, blocked): take what actually happened.
    const wl = Math.hypot(want[0], want[2]);
    const ml = Math.hypot(moved[0], moved[2]);
    const cos = wl > 1e-6 && ml > 1e-6 ? (want[0] * moved[0] + want[2] * moved[2]) / (wl * ml) : 0;
    if (!(cos > 0.98 && ml > wl * 0.3)) {
      r.vel[0] = moved[0] / dt;
      r.vel[2] = moved[2] / dt;
    }
  } else if (dt > 0 && r.launch) {
    // In flight keep the planned horizontal velocity unless something blocked it.
    const blocked = Math.hypot(moved[0], moved[2]) < Math.hypot(want[0], want[2]) * 0.5;
    if (blocked) {
      r.vel[0] = moved[0] / dt;
      r.vel[2] = moved[2] / dt;
    }
  }

  // Safety net: fell out of the world (below the lowest ground, issue #89)
  if (r.pos[1] < lowestGround(world.map) - 20) {
    const sp = world.spawnPointFor(r);
    r.pos = [...sp.pos];
    r.vel = [0, 0, 0];
    r.launch = null;
  }
  world.syncRobotColliders(r);
}

/** How far above the feet a built-floor probe starts: the controller's skin, so it never starts inside the floor. */
const FLOOR_PROBE_UP = CONTROLLER_OFFSET;
/** The terrain's own collider (skipped: the snap is onto it). */
const isTerrain = (t: ColliderTag): boolean => t.kind === 'map' && !!t.terrain;

/**
 * Whether a built piece, a prop, a lift or a solid device lies within `depth` under feet `p`
 * (the terrain itself does not count): where settleTerrainMove's snap down onto the terrain
 * stops, as the controller's snap cast would (issue #156). Straight under the feet, or anywhere
 * under the capsule's bottom ball (issue #91): a robot whose ball already hangs over the end of a
 * deck, with lower ground beside it (the Gulch's bridge ends on their banks), is not pulled down
 * into the deck by the snap onto that ground.
 */
function builtFloorBelow(world: World, p: Vec3, depth: number): boolean {
  if (world.physics.raycast([p[0], p[1] + FLOOR_PROBE_UP, p[2]], [0, -1, 0], depth + FLOOR_PROBE_UP, G_MAP | G_DEVICE_SOLID, isTerrain) !== null) return true;
  return world.physics.nearSolid([p[0], p[1] - depth + CAPSULE_RADIUS, p[2]], CAPSULE_RADIUS, G_MAP | G_DEVICE_SOLID, isTerrain);
}

/** World-space movement wish (relative to the aim yaw): x strafe, y forward. */
export function strafeDir(moveX: number, moveY: number, aimYaw: number): Vec3 {
  const f = yawForward(aimYaw);
  const rt = yawRight(aimYaw);
  const mx = clamp(moveX, -1, 1);
  const my = clamp(moveY, -1, 1);
  const x = f[0] * my + rt[0] * mx;
  const z = f[2] * my + rt[2] * mx;
  const l = Math.hypot(x, z);
  return l > 1 ? [x / l, 0, z / l] : [x, 0, z];
}
