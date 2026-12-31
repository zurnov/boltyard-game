// Traversal (§2.4, §2.9): jump pads and elevators from MapDef.jumpPads / MapDef.elevators.
//
// Jump pads: a grounded robot whose ground point enters a pad is launched on a ballistic arc
// that lands exactly on the pad's `target` (apex `apex` m above the higher end). Air control is
// disabled until it lands (robot.launch != null); there is no fall damage anywhere. The launch
// itself is applied in movement.ts (stepRobotMovement) using launchVelocity() below.
//
// Elevators: a kinematic platform moving on a fixed, time-driven cycle
//   dwell at the bottom → travel up (eased) → dwell at the top → travel down (eased)
// so it is deterministic from world.time and snapshots need no extra state. The collider is
// a solid COLUMN whose top is the platform surface and which reaches below the floor, so a
// robot can never get underneath the platform and be crushed. Robots standing on it are
// carried by exactly the platform's displacement each tick (no jitter); robots overlapping
// its sides while it rises are pushed out horizontally. Runs after robot movement, before
// the physics broad-phase refresh (World.step), so the next tick's character controller sees
// the platform and its riders at matching heights.
//
// Feature flag for nav/bots (agent M): TRAVERSAL_SUPPORTED.

import { CAPSULE_RADIUS, GRAVITY } from '../shared/constants';
import type { ElevatorDef, JumpPadDef } from '../shared/maps/types';
import { deg2rad, dist2D, rotateYaw, sub } from '../shared/math';
import type { Vec3 } from '../shared/types';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { World } from './World';

export const TRAVERSAL_SUPPORTED = true;

export const JUMP_PAD_DEFAULT_RADIUS = 1.6;
export const JUMP_PAD_DEFAULT_APEX = 4;
export const ELEVATOR_DEFAULT_TRAVEL = 3;
export const ELEVATOR_DEFAULT_DWELL = 3;
/** Seconds before the same robot can be launched again by a pad. */
export const JUMP_PAD_COOLDOWN = 0.6;
/** Column depth below the low stop (keeps the space under the platform solid). */
const COLUMN_EXTRA = 2;

// ---------------------------------------------------------------- jump pads

export interface LaunchState {
  /** MapDef.jumpPads index. */
  pad: number;
  /** Seconds since launch. */
  t: number;
  /** Planned flight time. */
  dur: number;
  target: Vec3;
}

/** Initial velocity that carries a body from `from` to `target` over an arc `apex` m above the higher end. */
export function launchVelocity(from: Vec3, target: Vec3, apex = JUMP_PAD_DEFAULT_APEX): { vel: Vec3; time: number } {
  const apexY = Math.max(from[1], target[1]) + Math.max(0.5, apex);
  const vy = Math.sqrt(2 * GRAVITY * (apexY - from[1]));
  const tUp = vy / GRAVITY;
  const tDown = Math.sqrt((2 * (apexY - target[1])) / GRAVITY);
  const time = tUp + tDown;
  return { vel: [(target[0] - from[0]) / time, vy, (target[2] - from[2]) / time], time };
}

/** Flight time of a pad launched from its centre. */
export function jumpPadFlightTime(def: JumpPadDef): number {
  return launchVelocity(def.pos, def.target, def.apex).time;
}

/** Index of the jump pad under a ground point, or -1. */
export function jumpPadAt(world: World, pos: Vec3, margin = 0): number {
  const pads = world.map.jumpPads ?? [];
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i]!;
    if (Math.abs(pos[1] - p.pos[1]) > 0.8) continue;
    if (dist2D(pos, p.pos) <= (p.radius ?? JUMP_PAD_DEFAULT_RADIUS) + margin) return i;
  }
  return -1;
}

// ---------------------------------------------------------------- elevators

export type ElevatorPhase = 'bottom' | 'up' | 'top' | 'down';

/** Plain JSON elevator state (world.elevators[i]); platform top y = def.pos[1] + offset. */
export interface ElevatorState {
  index: number;
  offset: number;
  phase: ElevatorPhase;
  /** Vertical speed, m/s (positive up). */
  vel: number;
}

const smooth = (s: number): number => s * s * (3 - 2 * s);

/** Elevator position at a sim time (deterministic cycle starting at the bottom). */
export function elevatorOffsetAt(def: ElevatorDef, time: number): { offset: number; phase: ElevatorPhase; vel: number } {
  const travel = Math.max(0.1, def.travelTime ?? ELEVATOR_DEFAULT_TRAVEL);
  const dwell = Math.max(0, def.dwell ?? ELEVATOR_DEFAULT_DWELL);
  const period = 2 * (travel + dwell);
  let t = time % period;
  if (t < 0) t += period;
  if (t < dwell) return { offset: 0, phase: 'bottom', vel: 0 };
  t -= dwell;
  if (t < travel) {
    const s = t / travel;
    return { offset: def.rise * smooth(s), phase: 'up', vel: (def.rise * 6 * s * (1 - s)) / travel };
  }
  t -= travel;
  if (t < dwell) return { offset: def.rise, phase: 'top', vel: 0 };
  t -= dwell;
  const s = t / travel;
  return { offset: def.rise * (1 - smooth(s)), phase: 'down', vel: (-def.rise * 6 * s * (1 - s)) / travel };
}

/** World y of elevator `index`'s platform top right now. */
export function elevatorTopY(world: World, index: number): number {
  const def = world.map.elevators?.[index];
  const st = world.elevators[index];
  return def ? def.pos[1] + (st?.offset ?? 0) : 0;
}

const columns = new WeakMap<World, RAPIER.Collider[]>();

function columnHeight(def: ElevatorDef): number {
  return def.rise + Math.max(0.1, def.size[1]) + COLUMN_EXTRA;
}

function columnCenter(def: ElevatorDef, offset: number): { x: number; y: number; z: number } {
  return { x: def.pos[0], y: def.pos[1] + offset - columnHeight(def) / 2, z: def.pos[2] };
}

export function initElevators(world: World): ElevatorState[] {
  const defs = world.map.elevators ?? [];
  const cols: RAPIER.Collider[] = [];
  const states = defs.map((def, index) => {
    const s = elevatorOffsetAt(def, world.time);
    const c = columnCenter(def, s.offset);
    cols.push(
      world.physics.createMapBox([c.x, c.y, c.z], [def.size[0] / 2, columnHeight(def) / 2, def.size[2] / 2], deg2rad(def.rotY ?? 0), { kind: 'elevator', index }),
    );
    return { index, offset: s.offset, phase: s.phase, vel: s.vel };
  });
  columns.set(world, cols);
  return states;
}

/** Ground point in the elevator's local frame (x across, z along). */
function local(def: ElevatorDef, pos: Vec3): Vec3 {
  return rotateYaw(sub(pos, def.pos), -deg2rad(def.rotY ?? 0));
}

/** Index of the elevator whose footprint contains a ground point (any height), or -1. */
export function elevatorAt(world: World, pos: Vec3, margin = 0): number {
  const defs = world.map.elevators ?? [];
  for (let i = 0; i < defs.length; i++) {
    const def = defs[i]!;
    const l = local(def, pos);
    if (Math.abs(l[0]) <= def.size[0] / 2 + margin && Math.abs(l[2]) <= def.size[2] / 2 + margin && pos[1] >= def.pos[1] - 0.8 && pos[1] <= def.pos[1] + def.rise + 0.8) return i;
  }
  return -1;
}

/** Move platforms, carry riders, push robots out of rising columns. */
export function tickElevators(world: World): void {
  const defs = world.map.elevators ?? [];
  const cols = columns.get(world);
  if (!cols) return;
  for (let i = 0; i < defs.length; i++) {
    const def = defs[i]!;
    const st = world.elevators[i]!;
    const next = elevatorOffsetAt(def, world.time);
    const dy = next.offset - st.offset;
    if (next.phase !== st.phase && (next.phase === 'up' || next.phase === 'down')) {
      world.emit({ type: 'elevatorDeparted', index: i, dir: next.phase, pos: [def.pos[0], def.pos[1] + st.offset, def.pos[2]] });
    }
    const oldTop = def.pos[1] + st.offset;
    const newTop = def.pos[1] + next.offset;
    st.offset = next.offset;
    st.phase = next.phase;
    st.vel = next.vel;
    if (dy === 0) continue;
    cols[i]!.setTranslation(columnCenter(def, next.offset));
    const hx = def.size[0] / 2;
    const hz = def.size[2] / 2;
    for (const r of world.robots) {
      if (r.launch && r.vel[1] > 0) continue;
      const l = local(def, r.pos);
      const ax = Math.abs(l[0]);
      const az = Math.abs(l[2]);
      // Rider: ground point over the platform (edge riders included) and standing on its top.
      const onTop = ax <= hx + CAPSULE_RADIUS * 0.5 && az <= hz + CAPSULE_RADIUS * 0.5 && r.pos[1] >= oldTop - 0.35 && r.pos[1] <= oldTop + 0.5;
      if (onTop) {
        r.pos[1] += dy;
        if (dy > 0 && r.pos[1] < newTop) r.pos[1] = newTop;
        world.syncRobotColliders(r);
        continue;
      }
      // Beside the column, below its top: keep the capsule out of the rising column.
      if (dy > 0 && r.alive && r.pos[1] < newTop - 0.05 && r.pos[1] > newTop - columnHeight(def)) {
        const cx = Math.max(-hx, Math.min(hx, l[0]));
        const cz = Math.max(-hz, Math.min(hz, l[2]));
        const ox = l[0] - cx;
        const oz = l[2] - cz;
        const d = Math.hypot(ox, oz);
        if (d >= CAPSULE_RADIUS) continue;
        let push: Vec3;
        if (d > 1e-4) push = [(ox / d) * (CAPSULE_RADIUS + 0.02 - d), 0, (oz / d) * (CAPSULE_RADIUS + 0.02 - d)];
        else if (hx - ax < hz - az) push = [Math.sign(l[0] || 1) * (hx - ax + CAPSULE_RADIUS + 0.02), 0, 0];
        else push = [0, 0, Math.sign(l[2] || 1) * (hz - az + CAPSULE_RADIUS + 0.02)];
        const w = rotateYaw(push, deg2rad(def.rotY ?? 0));
        r.pos[0] += w[0];
        r.pos[2] += w[2];
        world.syncRobotColliders(r);
      }
    }
  }
}

/** Restore elevator state from a snapshot (moves the columns). */
export function applyElevatorsSnapshot(world: World, states: ElevatorState[] | undefined): void {
  if (!states) return;
  world.elevators = JSON.parse(JSON.stringify(states)) as ElevatorState[];
  const defs = world.map.elevators ?? [];
  const cols = columns.get(world);
  world.elevators.forEach((s, i) => {
    const def = defs[i];
    if (def) cols?.[i]?.setTranslation(columnCenter(def, s.offset));
  });
}

/** No deploying devices on jump pads or elevators (§2.6). */
export function onTraversal(world: World, pos: Vec3, margin = 0.6): boolean {
  return jumpPadAt(world, pos, margin) >= 0 || elevatorAt(world, pos, margin) >= 0;
}
