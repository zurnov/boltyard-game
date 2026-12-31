// Issue #56: lag compensation for hitscan weapons (Valve-style rewind, PLAN §2.4 "trust the aim").
//
// An online player sees the other robots where they were INTERP ticks plus half a round trip ago,
// and aims there. When a world runs with `lagCompensation` (the server's), each tick's robot
// hitbox poses go into a short history, and while a robot fires a hitscan weapon the sim casts
// its rays against the OTHER robots' hitboxes as they were at the tick the shooter's frame says
// it was drawing (InputFrame.viewTick), capped at LAGCOMP_MAX_REWIND_TICKS. Only robot hitboxes
// are rewound: the map, props, devices, shields and projectiles stay where they are now.
//
// Determinism: the history is filled from the sim's own state at the end of every step and the
// view tick travels in the input frame, so the same input stream gives the same match. The
// Rapier colliders are never moved: the rewound hitboxes are tested by ray-against-box maths
// here, so nothing has to be put back and the broad phase is never stale. Offline worlds (no
// `lagCompensation`) and frames without a view tick never take this path.

import { LAGCOMP_HISTORY_TICKS, LAGCOMP_MAX_REWIND_TICKS } from '../shared/lagComp';
import { normalize, rotateYaw } from '../shared/math';
import { MODULE_BOXES } from '../shared/robotLayout';
import type { ModuleSlot, Vec3 } from '../shared/types';
import { MODULE_SLOTS } from '../shared/types';
import { G_PART, type ColliderTag, type RayHit } from './physics';
import type { Robot } from './Robot';
import type { ModuleBoxWorld, World } from './World';

/**
 * The tick a frame's shots are rewound to while the sim runs tick `now`: its view tick, at most
 * LAGCOMP_MAX_REWIND_TICKS back; null for no rewind (no view tick, or the present or future).
 */
export function rewindTarget(viewTick: number | undefined, now: number): number | null {
  if (viewTick === undefined || !(viewTick < now)) return null;
  return Math.max(viewTick, now - LAGCOMP_MAX_REWIND_TICKS);
}

/**
 * A ray (unit `dir`) against a module box (half extents `half` at `center`, turned `yaw` about +Y
 * as the Rapier cuboid of a robot module is): distance and outward normal of the first face hit
 * within `maxDist`, or null. A ray starting inside hits at distance 0 with a zero normal (as
 * Rapier's solid casts do).
 */
export function rayBox(origin: Vec3, dir: Vec3, maxDist: number, box: ModuleBoxWorld): { distance: number; normal: Vec3 } | null {
  const { center, half, yaw } = box;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  // into the box's frame: the inverse of shared/math rotateYaw (x' = x c + z s, z' = −x s + z c)
  const px = origin[0] - center[0];
  const pz = origin[2] - center[2];
  const o = [px * c - pz * s, origin[1] - center[1], px * s + pz * c];
  const d = [dir[0] * c - dir[2] * s, dir[1], dir[0] * s + dir[2] * c];
  let tMin = 0;
  let tMax = maxDist;
  let axis = -1;
  let sign = 0;
  for (let k = 0; k < 3; k++) {
    const h = half[k]!;
    if (Math.abs(d[k]!) < 1e-12) {
      if (o[k]! < -h || o[k]! > h) return null;
      continue;
    }
    const inv = 1 / d[k]!;
    let t1 = (-h - o[k]!) * inv;
    let t2 = (h - o[k]!) * inv;
    let n = -1; // the face entered at t1 is the −h face when the ray runs toward +k
    if (t1 > t2) {
      [t1, t2] = [t2, t1];
      n = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      axis = k;
      sign = n;
    }
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }
  if (axis < 0) return { distance: 0, normal: [0, 0, 0] }; // started inside
  const ln = [0, 0, 0];
  ln[axis] = sign;
  return { distance: tMin, normal: [ln[0]! * c + ln[2]! * s, ln[1]!, -ln[0]! * s + ln[2]! * c] };
}

/** Where a robot's hitboxes were at one tick: what World.moduleBox reads of a robot. */
export interface HitboxPose {
  pos: Vec3;
  hoverHeight: number;
  chassisYaw: number;
  upperYaw: number;
}

/** Between two recorded ticks a robot that moved farther than this (m) jumped: no blend. */
export const TELEPORT_DISTANCE = 4;

const STRIDE = 7; // tick, x, y, z, hover, chassisYaw, upperYaw

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}

/**
 * Ring buffer of robot hitbox poses, one row per tick for `capacity` ticks, one entry per robot
 * slot (World.robots index). Pure: no world, no physics.
 */
export class PoseHistory {
  private readonly data: Float64Array;

  constructor(
    readonly slots: number,
    readonly capacity: number,
  ) {
    this.data = new Float64Array(slots * capacity * STRIDE).fill(-1);
  }

  private at(tick: number, slot: number): number {
    return ((tick % this.capacity) * this.slots + slot) * STRIDE;
  }

  record(tick: number, slot: number, p: HitboxPose): void {
    const i = this.at(tick, slot);
    const d = this.data;
    d[i] = tick;
    d[i + 1] = p.pos[0];
    d[i + 2] = p.pos[1];
    d[i + 3] = p.pos[2];
    d[i + 4] = p.hoverHeight;
    d[i + 5] = p.chassisYaw;
    d[i + 6] = p.upperYaw;
  }

  /** Row index of `slot` at integer `tick`, or -1 when that tick is not (or no longer) kept. */
  private row(tick: number, slot: number): number {
    if (tick < 0) return -1;
    const i = this.at(tick, slot);
    return this.data[i] === tick ? i : -1;
  }

  /**
   * The pose of `slot` at a (fractional) tick, blended between the two recorded ticks around it;
   * null when either is not kept. Across a teleport the nearer sample is taken as it is.
   */
  sample(slot: number, tick: number): HitboxPose | null {
    const t0 = Math.floor(tick);
    const f = tick - t0;
    const a = this.row(t0, slot);
    if (a < 0) return null;
    if (f < 1e-9) return this.read(a);
    const b = this.row(t0 + 1, slot);
    if (b < 0) return null;
    const d = this.data;
    const jump = Math.hypot(d[b + 1]! - d[a + 1]!, d[b + 2]! - d[a + 2]!, d[b + 3]! - d[a + 3]!);
    if (jump > TELEPORT_DISTANCE) return this.read(f < 0.5 ? a : b);
    return {
      pos: [d[a + 1]! + (d[b + 1]! - d[a + 1]!) * f, d[a + 2]! + (d[b + 2]! - d[a + 2]!) * f, d[a + 3]! + (d[b + 3]! - d[a + 3]!) * f],
      hoverHeight: d[a + 4]! + (d[b + 4]! - d[a + 4]!) * f,
      chassisYaw: lerpAngle(d[a + 5]!, d[b + 5]!, f),
      upperYaw: lerpAngle(d[a + 6]!, d[b + 6]!, f),
    };
  }

  private read(i: number): HitboxPose {
    const d = this.data;
    return { pos: [d[i + 1]!, d[i + 2]!, d[i + 3]!], hoverHeight: d[i + 4]!, chassisYaw: d[i + 5]!, upperYaw: d[i + 6]! };
  }
}

// ---------------------------------------------------------------- the world's rewind

/** World-space hitbox of module `slot` for a pose (a Robot is one): World.moduleBox's maths. */
export function hitboxAt(p: HitboxPose, slot: ModuleSlot, half: Vec3): ModuleBoxWorld {
  const b = MODULE_BOXES[slot];
  const yaw = b.frame === 'chassis' ? p.chassisYaw : p.upperYaw;
  const o = rotateYaw(b.offset, yaw);
  return { center: [p.pos[0] + o[0], p.pos[1] + o[1] + p.hoverHeight, p.pos[2] + o[2]], half, yaw };
}

/**
 * A lag-compensated world's rewind state (World.lagComp): the pose history, filled at the end of
 * every step, and the tick the shot being fired is rewound to (`active`, null between shots;
 * set by the weapon loop around a rewound family's tick and fire, sim/weapons/index.ts).
 * The rewind moves hitboxes only: whether a robot is alive and which modules it still has are
 * as they are now (as in Source).
 */
export class LagComp {
  readonly history: PoseHistory;
  active: number | null = null;
  /** Per robot slot: module half extents, and the radius of a sphere round pos (+hover) holding every module. */
  private readonly halves: Record<ModuleSlot, Vec3>[];
  private readonly reach: number[];
  /** Per robot slot: the last tick it arrived by a jump of over TELEPORT_DISTANCE (a respawn, a reset). */
  private readonly jumpedAt: number[];

  constructor(world: World) {
    this.history = new PoseHistory(world.robots.length, LAGCOMP_HISTORY_TICKS);
    this.jumpedAt = world.robots.map(() => -Infinity);
    this.halves = world.robots.map((r) => {
      const h = {} as Record<ModuleSlot, Vec3>;
      for (const s of MODULE_SLOTS) h[s] = world.moduleHalfOf(r, s);
      return h;
    });
    this.reach = this.halves.map((h) => Math.max(...MODULE_SLOTS.map((s) => Math.hypot(...MODULE_BOXES[s].offset) + Math.hypot(...h[s]))));
  }

  /** Robots are World.robots[id − 1] for the whole match (World's constructor). */
  private static slot(r: Robot): number {
    return r.id - 1;
  }

  /** Note every robot's pose at the world's current tick (the state its snapshot shows). */
  record(world: World): void {
    for (const r of world.robots) {
      const slot = LagComp.slot(r);
      const before = this.history.sample(slot, world.tick - 1);
      if (before && Math.hypot(r.pos[0] - before.pos[0], r.pos[1] - before.pos[1], r.pos[2] - before.pos[2]) > TELEPORT_DISTANCE) this.jumpedAt[slot] = world.tick;
      this.history.record(world.tick, slot, r);
    }
  }

  /**
   * Where `r`'s hitboxes are for the running shot: rewound while one is; else, with no history
   * there, or when it has jumped since (a respawn: Source does not rewind across one either),
   * where it is.
   */
  poseOf(r: Robot): HitboxPose {
    const slot = LagComp.slot(r);
    if (this.active === null || this.jumpedAt[slot]! > this.active) return r;
    return this.history.sample(slot, this.active) ?? r;
  }

  /** Module box of `r` for the running shot. */
  moduleBox(r: Robot, slot: ModuleSlot): ModuleBoxWorld {
    return hitboxAt(this.poseOf(r), slot, this.halves[LagComp.slot(r)]![slot]);
  }

  /**
   * Physics.raycast with every robot module where the running shot sees it: Rapier for the rest
   * of the world (robot parts skipped), then each enabled, not-ignored module tested at its
   * rewound pose by rayBox; the nearest hit wins.
   */
  raycast(world: World, origin: Vec3, dir: Vec3, maxDist: number, mask: number, ignore?: (tag: ColliderTag) => boolean): RayHit | null {
    const d = normalize(dir);
    let best = world.physics.raycast(origin, d, maxDist, mask, (t) => t.kind === 'part' || (ignore ? ignore(t) : false));
    if ((mask & G_PART) === 0) return best;
    let far = best ? best.distance : maxDist;
    for (const r of world.robots) {
      const p = this.poseOf(r);
      // skip robots whose bounding sphere the ray misses
      const R = this.reach[LagComp.slot(r)]!;
      const cx = p.pos[0] - origin[0];
      const cy = p.pos[1] + p.hoverHeight - origin[1];
      const cz = p.pos[2] - origin[2];
      const t = Math.max(0, Math.min(far, cx * d[0] + cy * d[1] + cz * d[2]));
      if ((cx - d[0] * t) ** 2 + (cy - d[1] * t) ** 2 + (cz - d[2] * t) ** 2 > R * R) continue;
      const parts = world.collidersOf(r.id).parts;
      for (const s of MODULE_SLOTS) {
        const c = parts[s];
        if (!c.isEnabled()) continue;
        const tag = world.physics.tagOf(c);
        if (!tag || (ignore && ignore(tag))) continue;
        const h = rayBox(origin, d, far, hitboxAt(p, s, this.halves[LagComp.slot(r)]![s]));
        if (!h || h.distance >= far) continue;
        far = h.distance;
        best = { distance: h.distance, point: [origin[0] + d[0] * h.distance, origin[1] + d[1] * h.distance, origin[2] + d[2] * h.distance], normal: h.normal, tag, collider: c };
      }
    }
    return best;
  }
}

/** The world's rewind state while a lag-compensated shot runs, else null. */
function rewinding(world: World): LagComp | null {
  const lc = world.lagComp;
  return lc && lc.active !== null ? lc : null;
}

/** A shot's ray cast: against rewound robots while a lag-compensated shot runs, else Physics.raycast. */
export function shotRaycast(world: World, origin: Vec3, dir: Vec3, maxDist: number, mask: number, ignore?: (tag: ColliderTag) => boolean): RayHit | null {
  const lc = rewinding(world);
  return lc ? lc.raycast(world, origin, dir, maxDist, mask, ignore) : world.physics.raycast(origin, dir, maxDist, mask, ignore);
}

/** A robot module's box as the running shot sees it (rewound, or where it is): World.moduleBox for shots. */
export function shotModuleBox(world: World, r: Robot, slot: ModuleSlot): ModuleBoxWorld {
  const lc = rewinding(world);
  return lc ? lc.moduleBox(r, slot) : world.moduleBox(r, slot);
}
