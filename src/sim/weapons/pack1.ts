// Stage 7 barrel families (§2.6b, content pack 1). Each is one BarrelFamilyHandler; the
// generic weapon loop (weapons/index.ts) still owns triggers, toggles, ammo, energy and the
// Twin mechanism (two rounds per cycle from two muzzles). Family numbers live on the BarrelDef
// (`stats.barrel.*`); mechanism modifiers arrive pre-applied in `stats`.
//
//  burst    (Stitch)      `burst` rounds at `rate`/s, then `burstPause` s; a started burst
//                         finishes even if the trigger is let go. State: burstLeft.
//  spinup   (Churn)       rate = rate × (spinMinRate + (1 − spinMinRate) × spin); spin climbs to
//                         1 over spinUpTime s while the trigger is held and the gun can fire,
//                         falls over spinDownTime s otherwise. State: spin.
//  beam     (Sunbeam)     continuous ray while held and the battery lasts: damage ticks at
//                         `rate`/s (energy per tick), beamOn/beamEnd for rendering,
//                         beamStart / beamStop events (no per-tick `shot` events).
//  chain    (Arc)         hitscan bolt; a robot hit jumps to the nearest other enemy within
//                         chainRange m of the hit (line of sight) for chainFalloff × damage,
//                         `chainJumps` times. Events: shot + chainJump per hop.
//  ricochet (Skipper)     projectile that bounces `bounces` times off map surfaces / props.
//  lob      (Thumper)     AoE shell launched lobLiftDeg above the aim pitch under `gravity`:
//                         aiming level drops it at mid range; aim up/down for farther/nearer.
//                         Event: lobLaunch (plus projectileSpawned / explosion).
//  cluster  (Scatterpack) AoE shell (straight flight) that bursts into `bomblets` on impact;
//                         each bomblet arcs under `gravity` and explodes on contact or after
//                         its fuse. Event: clusterSplit.

import { aimDir, clamp, deg2rad, dirToYawPitch, normalize, scale } from '../../shared/math';
import type { RobotId, Vec3 } from '../../shared/types';
import { applyDamage } from '../damage';
import { shotModuleBox, shotRaycast } from '../lagComp';
import { shotMask, worldMask } from '../physics';
import { spawnProjectile } from '../projectiles';
import type { Robot } from '../Robot';
import { aimPivot, convergeDir, fireRay, ignoreRobot, muzzlePos, resolveHit, roundSpread, shotDir } from './common';
import type { BarrelFamilyHandler, WeaponTickContext } from './registry';

// ---------------------------------------------------------------- burst

export const burstFamily: BarrelFamilyHandler = {
  family: 'burst',
  rewound: true,
  fire(ctx) {
    const dir = roundSpread(ctx, shotDir(ctx.world, ctx.robot, ctx.index));
    fireRay(ctx, dir, ctx.stats.range, ctx.stats.damage);
  },
  interval(ctx) {
    const { state, stats } = ctx;
    const n = Math.max(1, stats.barrel.burst ?? 3);
    if (state.burstLeft <= 0) state.burstLeft = n;
    state.burstLeft--;
    return state.burstLeft > 0 ? 1 / stats.rate : 1 / stats.rate + (stats.barrel.burstPause ?? 0);
  },
  continues(ctx) {
    return ctx.state.burstLeft > 0 && ctx.robot.weaponReady(ctx.index);
  },
};

// ---------------------------------------------------------------- spin-up

/** Current fire rate of a spin-up gun at spin level `spin` (0..1). */
export function spinRate(rate: number, spin: number, minFrac: number): number {
  return rate * (minFrac + (1 - minFrac) * clamp(spin, 0, 1));
}

export const spinupFamily: BarrelFamilyHandler = {
  family: 'spinup',
  rewound: true,
  tick(ctx) {
    const { state, stats, dt } = ctx;
    const up = ctx.trigger && ctx.robot.weaponReady(ctx.index);
    const b = stats.barrel;
    state.spin = up ? Math.min(1, state.spin + dt / Math.max(0.05, b.spinUpTime ?? 1.5)) : Math.max(0, state.spin - dt / Math.max(0.05, b.spinDownTime ?? 1));
  },
  fire(ctx) {
    const dir = roundSpread(ctx, shotDir(ctx.world, ctx.robot, ctx.index));
    fireRay(ctx, dir, ctx.stats.range, ctx.stats.damage);
  },
  interval(ctx) {
    return 1 / spinRate(ctx.stats.rate, ctx.state.spin, ctx.stats.barrel.spinMinRate ?? 0.25);
  },
};

// ---------------------------------------------------------------- beam

function beamRay(ctx: WeaponTickContext): { from: Vec3; to: Vec3; hit: ReturnType<WeaponTickContext['world']['physics']['raycast']> } {
  const { world, robot, index, stats } = ctx;
  const from = muzzlePos(robot, index);
  const d = shotDir(world, robot, index);
  const hit = shotRaycast(world, from, d, stats.range, shotMask(robot.team), ignoreRobot(world, robot.id));
  const to: Vec3 = hit ? hit.point : [from[0] + d[0] * stats.range, from[1] + d[1] * stats.range, from[2] + d[2] * stats.range];
  return { from, to, hit };
}

export const beamFamily: BarrelFamilyHandler = {
  family: 'beam',
  rewound: true,
  tick(ctx) {
    const { world, robot, index, state, stats } = ctx;
    const on = ctx.trigger && robot.weaponReady(index);
    if (on) {
      const { from, to } = beamRay(ctx);
      state.beamEnd = to;
      state.firing = true;
      if (!state.beamOn) {
        state.beamOn = true;
        world.emit({ type: 'beamStart', robotId: robot.id, weapon: index, weaponId: stats.barrel.id, from, to: [...to] as Vec3 });
      }
    } else {
      if (state.beamOn) {
        state.beamOn = false;
        world.emit({ type: 'beamStop', robotId: robot.id, weapon: index, weaponId: stats.barrel.id, reason: ctx.trigger ? 'empty' : 'released' });
      }
      state.beamEnd = null;
    }
  },
  fire(ctx) {
    const { world, robot, stats } = ctx;
    const { to, hit } = beamRay(ctx);
    ctx.state.beamEnd = to;
    if (hit && resolveHit(world, hit, stats.damage, { robotId: robot.id, weaponId: stats.barrel.id })) robot.shotsHit++;
  },
};

// ---------------------------------------------------------------- chain

/** Arc's jump: the nearest living enemy (not yet hit) within `range` of `from` in line of sight. */
export function chainTarget(ctx: Pick<WeaponTickContext, 'world' | 'robot'>, from: Vec3, range: number, exclude: Set<RobotId>): Robot | null {
  const { world, robot } = ctx;
  let best: Robot | null = null;
  let bestD = range;
  for (const r of world.robots) {
    if (!r.alive || r.team === robot.team || exclude.has(r.id)) continue;
    const c = shotModuleBox(world, r, 'body').center;
    const d = Math.hypot(c[0] - from[0], c[1] - from[1], c[2] - from[2]);
    if (d > bestD) continue;
    if (!world.physics.lineOfSight(from, c, worldMask(robot.team))) continue;
    best = r;
    bestD = d;
  }
  return best;
}

export const chainFamily: BarrelFamilyHandler = {
  family: 'chain',
  rewound: true,
  fire(ctx) {
    const { world, robot, index, stats } = ctx;
    const dir = roundSpread(ctx, shotDir(world, robot, index));
    const res = fireRay(ctx, dir, stats.range, stats.damage);
    if (!res.hit || res.hit.tag.kind !== 'part') return;
    const b = stats.barrel;
    const hitIds = new Set<RobotId>([res.hit.tag.robotId]);
    let from: Vec3 = res.hit.point;
    let dmg = stats.damage;
    for (let hop = 1; hop <= (b.chainJumps ?? 1); hop++) {
      const t = chainTarget(ctx, from, b.chainRange ?? 6, hitIds);
      if (!t) break;
      dmg *= b.chainFalloff ?? 0.6;
      const to = shotModuleBox(world, t, 'body').center;
      const applied = applyDamage(world, t, 'body', dmg, { robotId: robot.id, weaponId: b.id }, { pos: to });
      world.emit({ type: 'chainJump', robotId: robot.id, weapon: index, weaponId: b.id, from, to, targetId: t.id, hop, amount: applied });
      hitIds.add(t.id);
      from = to;
    }
  },
};

// ---------------------------------------------------------------- projectiles: ricochet, lob, cluster

export const ricochetFamily: BarrelFamilyHandler = {
  family: 'ricochet',
  fire(ctx) {
    const { world, robot, index, stats } = ctx;
    const dir = roundSpread(ctx, shotDir(world, robot, index));
    spawnProjectile(world, {
      ownerId: robot.id,
      team: robot.team,
      weaponId: stats.barrel.id,
      pos: muzzlePos(robot, index),
      vel: scale(dir, stats.projectileSpeed || 45),
      gravity: 0,
      damage: stats.damage,
      splashDamage: 0,
      splashRadius: 0,
      maxRange: stats.range,
      bounces: stats.barrel.bounces ?? 1,
    });
  },
};

/**
 * Launch direction of a lob shell: aim pitch + the barrel's lift (≤ 80°), on the yaw from the
 * muzzle toward the crosshair point (side guns converge, §2.4); `yaw` defaults to the body's.
 */
export function lobDir(r: Robot, liftDeg: number, yaw = r.upperYaw): Vec3 {
  return aimDir(yaw, Math.min(deg2rad(80), r.aimPitch + deg2rad(liftDeg)));
}

/**
 * Yaw of a lob shell: side guns converge (§2.4) on the shell's own landing spot — the
 * flat-ground range of the launch angle along the aim yaw from the aim pivot — so both arms'
 * shells land together (the crosshair ray itself points at the ground short of the target,
 * since a lob is aimed below its arc). Turn limited like every gun (MAX_CONVERGE_DEG).
 */
export function lobYaw(r: Robot, index: number, speed: number, gravity: number, liftDeg: number): number {
  const theta = Math.min(deg2rad(80), r.aimPitch + deg2rad(liftDeg));
  const range = Math.max(4, (speed * speed * Math.sin(2 * Math.max(0.05, theta))) / Math.max(0.1, gravity));
  const o = aimPivot(r);
  const f = aimDir(r.upperYaw, 0);
  const land: Vec3 = [o[0] + f[0] * range, o[1], o[2] + f[2] * range];
  const m = muzzlePos(r, index);
  const d = convergeDir(f, [m[0], o[1], m[2]], land);
  return dirToYawPitch(d).yaw;
}

/** Unspread launch direction of weapon `index`'s lob shell (sim and FirePredictor alike). */
export function lobAim(r: Robot, index: number, stats: WeaponTickContext['stats']): Vec3 {
  const b = stats.barrel;
  const lift = b.lobLiftDeg ?? 30;
  return lobDir(r, lift, lobYaw(r, index, stats.projectileSpeed || 30, b.gravity ?? 20, lift));
}

export const lobFamily: BarrelFamilyHandler = {
  family: 'lob',
  fire(ctx) {
    const { world, robot, index, stats } = ctx;
    const b = stats.barrel;
    const dir = roundSpread(ctx, lobAim(robot, index, stats));
    const from = muzzlePos(robot, index);
    const vel = scale(dir, stats.projectileSpeed || 30);
    const p = spawnProjectile(world, {
      ownerId: robot.id,
      team: robot.team,
      weaponId: b.id,
      pos: from,
      vel,
      gravity: b.gravity ?? 20,
      damage: stats.damage,
      splashDamage: stats.splashDamage,
      splashRadius: stats.splashRadius,
      maxRange: stats.range,
    });
    world.emit({ type: 'lobLaunch', projectileId: p.id, robotId: robot.id, weapon: index, weaponId: b.id, from: [...from] as Vec3, vel: [...vel] as Vec3, gravity: p.gravity });
  },
};

export const clusterFamily: BarrelFamilyHandler = {
  family: 'cluster',
  fire(ctx) {
    const { world, robot, index, stats } = ctx;
    const b = stats.barrel;
    const dir = normalize(roundSpread(ctx, shotDir(world, robot, index)));
    const dmgMult = b.damage > 0 ? stats.damage / b.damage : 1;
    spawnProjectile(world, {
      ownerId: robot.id,
      team: robot.team,
      weaponId: b.id,
      pos: muzzlePos(robot, index),
      vel: scale(dir, stats.projectileSpeed || 28),
      gravity: 0,
      damage: stats.damage,
      splashDamage: stats.splashDamage,
      splashRadius: stats.splashRadius,
      maxRange: stats.range,
      cluster: { count: b.bomblets ?? 5, damage: (b.bombletDamage ?? 8) * dmgMult, radius: b.bombletRadius ?? 2.5, gravity: b.gravity ?? 20 },
    });
  },
};
