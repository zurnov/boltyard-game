// Cone family (§2.5–2.6): spritz, furnace. Each shot (cone tick) hits EVERY enemy with a
// live module the cone reaches (any part of its hitbox inside range + half-angle, in line of
// sight), with certainty; the damage is split across the modules it reaches by how much of the
// cone lands on each — all of them at long range, only the ones it is pointed at up close.
// Nothing is rolled: a mechanism's spread modifier widens or narrows the cone instead (issue
// #140, resolveWeapon). A deployed shield, turret or mine counts as a single module (one share
// of the full damage), and so does a destructible prop. Enemy shields
// and map geometry block the cone (line of sight from the muzzle to the reached point of each module).

import { cross, deg2rad, dot, normalize, rotateYaw, sub } from '../../shared/math';
import type { ModuleSlot, Team, Vec3 } from '../../shared/types';
import { applyConeDamage, damageDevice } from '../damage';
import { worldMask } from '../physics';
import type { Robot } from '../Robot';
import type { World } from '../World';
import { canSeeProp, damageProp, propCenter } from '../props';
import { muzzlePos, shotDir } from './common';
import type { BarrelFamilyHandler, WeaponTickContext } from './registry';

/** Height of a device entity's centre above its ground point (bulkhead: half its height). */
export function deviceCenterHeight(e: { deviceId: string; data: { [k: string]: unknown } }): number {
  if (e.deviceId === 'bulkhead') return (typeof e.data['height'] === 'number' ? e.data['height'] : 3) / 2;
  return 0.5;
}

function devicePoints(e: { deviceId: string; pos: Vec3; yaw: number; data: { [k: string]: unknown } }): Vec3[] {
  const h = deviceCenterHeight(e);
  if (e.deviceId !== 'bulkhead') return [[e.pos[0], e.pos[1] + h, e.pos[2]]];
  const width = typeof e.data['width'] === 'number' ? e.data['width'] : 6;
  const out: Vec3[] = [];
  for (let i = 0; i <= 6; i++) {
    for (const y of [0.5, h, 2 * h - 0.3]) {
      const o = rotateYaw([-width / 2 + (width * i) / 6, 0, 0], e.yaw);
      out.push([e.pos[0] + o[0], e.pos[1] + y, e.pos[2] + o[2]]);
    }
  }
  return out;
}

function inCone(from: Vec3, dir: Vec3, p: Vec3, range: number, cosHalf: number): boolean {
  const v = sub(p, from);
  const d = Math.hypot(v[0], v[1], v[2]);
  if (d > range || d < 1e-3) return d < 1e-3;
  return dot(normalize(v), dir) >= cosHalf;
}

/** Number of rays a cone tick is sampled with (a fixed sunflower pattern over its disc). */
export const CONE_RAYS = 48;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * The cone's sample rays: CONE_RAYS directions spread evenly over the cone's cross-section
 * (equal area per ray), the first one on the axis.
 */
export function coneRays(dir: Vec3, halfAngleDeg: number): Vec3[] {
  const tanHalf = Math.tan(deg2rad(halfAngleDeg));
  const up: Vec3 = Math.abs(dir[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  const u = normalize(cross(dir, up));
  const v = cross(u, dir);
  const out: Vec3[] = [];
  for (let k = 0; k < CONE_RAYS; k++) {
    const r = tanHalf * Math.sqrt(k / (CONE_RAYS - 1));
    const a = k * GOLDEN_ANGLE;
    const c = Math.cos(a) * r;
    const sn = Math.sin(a) * r;
    out.push(normalize([dir[0] + u[0] * c + v[0] * sn, dir[1] + u[1] * c + v[1] * sn, dir[2] + u[2] * c + v[2] * sn]));
  }
  return out;
}

/** Distance along a ray to a yawed box (0 if the ray starts inside it), or null if it misses within maxT. */
export function rayBox(from: Vec3, d: Vec3, maxT: number, box: { center: Vec3; half: Vec3; yaw: number }): number | null {
  const o = rotateYaw(sub(from, box.center), -box.yaw);
  const l = rotateYaw(d, -box.yaw);
  let t0 = 0;
  let t1 = maxT;
  for (let k = 0; k < 3; k++) {
    const h = box.half[k]!;
    if (Math.abs(l[k]!) < 1e-9) {
      if (Math.abs(o[k]!) > h) return null;
      continue;
    }
    let ta = (-h - o[k]!) / l[k]!;
    let tb = (h - o[k]!) / l[k]!;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    if (t0 > t1) return null;
  }
  return t0;
}

/**
 * How one cone tick's damage divides over a robot's live modules: each sample ray gives its
 * share to the first live module hitbox it meets within range (it flies on through destroyed
 * modules), and modules the muzzle cannot see are dropped. Fractions sum to 1, or the list is
 * empty if no ray reaches the robot. A narrow flame up close lands almost all of it on the
 * module it is pointed at; at the end of its range it has widened over the whole robot and
 * every module takes a share in proportion to how much of the flame it catches. If every ray
 * slips past (a small module at long range) but a module centre is inside the cone and in
 * sight, those modules split it equally, so an enemy inside the cone is never missed.
 */
export function coneShares(world: World, t: Robot, from: Vec3, rays: readonly Vec3[], dir: Vec3, range: number, cosHalf: number, mask: number): [ModuleSlot, number][] {
  const live = t.liveModules();
  const boxes = live.map((slot) => world.moduleBox(t, slot));
  const count = new Array<number>(live.length).fill(0);
  const first: (Vec3 | null)[] = live.map(() => null);
  for (const d of rays) {
    let best = -1;
    let bestT = Infinity;
    for (let m = 0; m < boxes.length; m++) {
      const hit = rayBox(from, d, range, boxes[m]!);
      if (hit !== null && hit < bestT) {
        bestT = hit;
        best = m;
      }
    }
    if (best < 0) continue;
    count[best]!++;
    first[best] ??= [from[0] + d[0] * bestT, from[1] + d[1] * bestT, from[2] + d[2] * bestT];
  }
  let total = 0;
  for (let m = 0; m < live.length; m++) {
    if (count[m]! > 0 && !world.physics.lineOfSight(from, first[m]!, mask)) count[m] = 0;
    total += count[m]!;
  }
  if (total > 0) return live.flatMap((slot, m): [ModuleSlot, number][] => (count[m]! > 0 ? [[slot, count[m]! / total]] : []));
  const seen = live.filter((_, m) => inCone(from, dir, boxes[m]!.center, range, cosHalf) && world.physics.lineOfSight(from, boxes[m]!.center, mask));
  return seen.map((slot) => [slot, 1 / seen.length]);
}

/**
 * Where a cone fired from `from` along `dir` visibly ends: its range, or the first map wall,
 * solid device or enemy shield in the way. Drawn flames and sprays stop here.
 */
export function coneEnd(world: World, team: Team, from: Vec3, dir: Vec3, range: number): Vec3 {
  const hit = world.physics.raycast(from, dir, range, worldMask(team));
  const len = hit ? hit.distance : range;
  return [from[0] + dir[0] * len, from[1] + dir[1] * len, from[2] + dir[2] * len];
}

/** Shared by the cone barrel family and the Torch turret. Returns robots hit. */
export function fireCone(
  ctx: Pick<WeaponTickContext, 'world' | 'robot'> & { weapon: number | null },
  from: Vec3,
  dir: Vec3,
  range: number,
  halfAngleDeg: number,
  damage: number,
  weaponId: string,
): number {
  const { world, robot } = ctx;
  const cosHalf = Math.cos(deg2rad(halfAngleDeg));
  const mask = worldMask(robot.team);
  const src = { robotId: robot.id, weaponId };
  let targets = 0;
  const rays = coneRays(dir, halfAngleDeg);
  for (const t of world.robots) {
    if (!t.alive || t.team === robot.team) continue;
    const dx = t.pos[0] - from[0];
    const dz = t.pos[2] - from[2];
    if (dx * dx + dz * dz > (range + 4) * (range + 4)) continue;
    const shares = coneShares(world, t, from, rays, dir, range + 0.5, cosHalf, mask);
    if (shares.length === 0) continue;
    targets++;
    if (applyConeDamage(world, t, damage, src, shares) > 0) robot.shotsHit++;
  }
  for (const e of [...world.devices]) {
    if (e.team === robot.team) continue;
    // Sample points on the device (a wide wall is sampled across its face); it is hit if any
    // is inside the cone with line of sight that the device itself does not block.
    const seen = devicePoints(e).some((c) => {
      if (!inCone(from, dir, c, range + 0.5, cosHalf)) return false;
      const v = sub(c, from);
      const len = Math.hypot(v[0], v[1], v[2]);
      return len < 1e-3 || !world.physics.raycast(from, v, len, mask, (t) => t.kind === 'device' && t.entityId === e.id);
    });
    if (!seen) continue;
    damageDevice(world, e, damage, src);
  }
  for (const p of world.props) {
    if (p.destroyed || !inCone(from, dir, propCenter(p), range + 0.5 + Math.max(p.size[0], p.size[2]) / 2, cosHalf)) continue;
    if (!canSeeProp(world, from, p, mask)) continue;
    damageProp(world, p.index, damage, src);
  }
  const to = coneEnd(world, robot.team, from, dir, range);
  world.emit({ type: 'coneShot', robotId: robot.id, weapon: ctx.weapon, weaponId, from, to, targets });
  return targets;
}

export const coneFamily: BarrelFamilyHandler = {
  family: 'cone',
  tick(ctx) {
    const { state, stats, world, robot, index } = ctx;
    if (!ctx.trigger || !robot.weaponReady(index)) {
      state.beamEnd = null;
      return;
    }
    const from = muzzlePos(robot, index);
    const dir = shotDir(world, robot, index);
    state.beamEnd = coneEnd(world, robot.team, from, dir, stats.range);
  },
  fire(ctx) {
    const { stats, world, robot, index } = ctx;
    const from = muzzlePos(robot, index);
    const dir = shotDir(world, robot, index);
    fireCone({ world, robot, weapon: index }, from, dir, stats.range, stats.coneHalfAngleDeg, stats.damage, stats.barrel.id);
  },
};
