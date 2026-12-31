// Damage routing, splash, cone splitting, module destruction and robot death (§2.5).

import { DESTROYED_MODULE_PASSTHROUGH, JURY_RIG_TIME } from '../shared/constants';
import { rotateYaw, sub } from '../shared/math';
import type { ModuleSlot, RobotId, Vec3 } from '../shared/types';
import { MODULE_SLOTS, slotWeaponIndex } from '../shared/types';
import type { DeviceEntity } from './devices/registry';
import { worldMask } from './physics';
import { splashProps } from './props';
import type { ControlReversal, Robot } from './Robot';
import type { World } from './World';

export interface DamageSource {
  robotId: RobotId | null;
  weaponId: string;
}

export interface DamageOptions {
  splash?: boolean;
  pos?: Vec3;
}

/** Seconds a damaging robot counts toward an assist. */
export const ASSIST_WINDOW = 10;

function sameTeam(world: World, src: DamageSource, target: Robot): boolean {
  if (src.robotId === null) return false;
  if (src.robotId === target.id) return true; // no self-damage
  const s = world.getRobot(src.robotId);
  return !!s && s.team === target.team;
}

/**
 * Apply damage to one module with the §2.5 routing rules. Returns damage actually applied.
 * - Hits on a destroyed (or absent) non-body module pass to the body at 50%; a hit on a
 *   destroyed chassis also breaks the jury-rig again and restarts its timer.
 * - No friendly fire, no self-damage, no directional armour.
 */
export function applyDamage(world: World, target: Robot, slot: ModuleSlot, amount: number, src: DamageSource, opts: DamageOptions = {}): number {
  if (!target.alive || amount <= 0) return 0;
  if (sameTeam(world, src, target)) return 0;
  let dmg = amount;
  let s = slot;
  const m0 = target.modules[s];
  if (s !== 'body' && (!m0.present || m0.destroyed)) {
    if (s === 'chassis') breakChassis(target);
    s = 'body';
    dmg *= DESTROYED_MODULE_PASSTHROUGH;
  }
  const mod = target.modules[s];
  const applied = Math.min(mod.hp, dmg);
  mod.hp -= applied;
  const pos = opts.pos ?? world.moduleBox(target, s).center;
  world.emit({
    type: 'damage',
    targetId: target.id,
    slot: s,
    amount: dmg,
    sourceId: src.robotId,
    weaponId: src.weaponId,
    pos: [...pos] as Vec3,
    splash: !!opts.splash,
  });
  if (src.robotId !== null) {
    target.recentAttackers.set(src.robotId, world.time);
    target.lastAttacker = src.robotId;
    const attacker = world.getRobot(src.robotId);
    if (attacker) attacker.damageDealt += applied;
  }
  if (mod.hp <= 0 && !mod.destroyed) {
    mod.hp = 0;
    mod.destroyed = true;
    world.emit({ type: 'moduleDestroyed', robotId: target.id, slot: s, pos: world.moduleBox(target, s).center });
    if (s === 'body') killRobot(world, target, src);
    else onModuleDestroyed(world, target, s);
  }
  return applied;
}

/** Chassis down (or hit again while down): immobile, jury-rig timer restarts. */
function breakChassis(r: Robot): void {
  r.juryRig = JURY_RIG_TIME;
  r.vel = [0, 0, 0];
}

const REVERSALS: readonly ControlReversal[] = ['forward', 'strafe', 'both'];

function onModuleDestroyed(world: World, r: Robot, slot: ModuleSlot): void {
  if (slot === 'chassis') {
    breakChassis(r);
  } else if (slot === 'head') {
    r.reversal = world.rng.pick(REVERSALS);
    world.emit({ type: 'controlsReversed', robotId: r.id, axis: r.reversal });
  } else {
    const i = slotWeaponIndex(slot);
    const w = r.weapons[i];
    if (w) {
      w.mounted = false;
      w.firing = false;
      w.beamEnd = null;
    }
    // The weapon detaches: its hitbox goes away for the rest of the battle.
    world.syncModuleColliders(r);
  }
}

export function killRobot(world: World, r: Robot, src: DamageSource): void {
  if (!r.alive) return;
  r.alive = false;
  r.deaths++;
  r.vel = [0, 0, 0];
  r.sprinting = false;
  r.launch = null;
  if (r.effects.veil > 0) {
    r.effects.veil = 0;
    world.emit({ type: 'veilEnded', robotId: r.id, reason: 'destroyed', pos: [...r.pos] as Vec3 });
  }
  for (const w of r.weapons) {
    w.firing = false;
    w.beamEnd = null;
  }
  const killerId = src.robotId !== null && src.robotId !== r.id ? src.robotId : r.lastAttacker;
  const assists: RobotId[] = [];
  for (const [id, t] of r.recentAttackers) {
    if (id !== killerId && world.time - t <= ASSIST_WINDOW) assists.push(id);
  }
  if (killerId !== null) {
    const k = world.getRobot(killerId);
    if (k && k.team !== r.team) k.kills++;
  }
  for (const id of assists) {
    const a = world.getRobot(id);
    if (a && a.team !== r.team) a.assists++;
  }
  world.setRobotCollidersEnabled(r, false);
  // Owner destroyed -> their turrets, shields and mines deactivate (§2.6).
  for (const d of [...world.devices]) if (d.ownerId === r.id) world.removeDevice(d, false);
  world.emit({
    type: 'robotDestroyed',
    robotId: r.id,
    killerId,
    assistIds: assists,
    pos: world.moduleBox(r, 'body').center,
    weaponId: src.weaponId,
  });
  world.mode.onRobotDestroyed(world, r, killerId);
}

/** Distance from a point to an oriented (yaw-only) box surface; 0 if inside. */
export function distanceToBox(p: Vec3, center: Vec3, half: Vec3, yaw: number): number {
  const d = rotateYaw(sub(p, center), -yaw);
  const qx = Math.max(Math.abs(d[0]) - half[0], 0);
  const qy = Math.max(Math.abs(d[1]) - half[1], 0);
  const qz = Math.max(Math.abs(d[2]) - half[2], 0);
  return Math.hypot(qx, qy, qz);
}

/**
 * Distance used for splash falloff: from the blast to the module's CENTRE, except that a
 * blast inside the box counts as 0. (Measuring to the box surface let every module of a
 * robot take near-full splash from one rocket, which made AoE ~3× as strong per slot as
 * anything else in bot matches — see PLAN Deviations, Stage 3 — S.)
 */
export function splashDistance(p: Vec3, center: Vec3, half: Vec3, yaw: number): number {
  if (distanceToBox(p, center, half, yaw) === 0) return 0;
  return Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2]);
}

/**
 * Splash (§2.5): every module of every enemy within `radius` takes linear-falloff damage
 * (by splashDistance from the blast to the module), unless world geometry, a prop or an enemy
 * shield blocks the line from the blast to the module centre. Lost weapons are gone and take
 * nothing. Enemy turrets and mines in range take splash as one module; a Bulkhead takes
 * only direct hits (it still blocks the splash behind it). Props in range take splash too.
 */
export function applySplash(world: World, center: Vec3, radius: number, damage: number, src: DamageSource): void {
  if (damage <= 0 || radius <= 0) return;
  const srcTeam = src.robotId !== null ? world.getRobot(src.robotId)?.team : undefined;
  const mask = srcTeam ? worldMask(srcTeam) : worldMask('red') & worldMask('blue');
  for (const r of world.robots) {
    if (!r.alive || sameTeam(world, src, r)) continue;
    for (const slot of MODULE_SLOTS) {
      const m = r.modules[slot];
      if (!m.present || (slotWeaponIndex(slot) >= 0 && m.destroyed)) continue;
      const b = world.moduleBox(r, slot);
      const d = splashDistance(center, b.center, b.half, b.yaw);
      if (d >= radius) continue;
      if (!world.physics.lineOfSight(center, b.center, mask)) continue;
      applyDamage(world, r, slot, damage * (1 - d / radius), src, { splash: true, pos: b.center });
      if (!r.alive) break;
    }
  }
  for (const e of [...world.devices]) {
    if (e.team === srcTeam || e.deviceId === 'bulkhead') continue;
    const c: Vec3 = [e.pos[0], e.pos[1] + 0.5, e.pos[2]];
    const d = Math.hypot(c[0] - center[0], c[1] - center[1], c[2] - center[2]);
    if (d >= radius) continue;
    if (!world.physics.lineOfSight(center, c, mask)) continue;
    damageDevice(world, e, damage * (1 - d / radius), src);
  }
  splashProps(world, center, radius, damage, src);
}

/**
 * Cone damage on one robot (§2.5): `total` is divided over the modules the cone reaches,
 * each taking its fraction (`shares`, from the cone's sample rays; default an equal split
 * across all of the target's live modules). Every share lands: a cone never misses (issue #140).
 */
export function applyConeDamage(world: World, target: Robot, total: number, src: DamageSource, shares?: readonly (readonly [ModuleSlot, number])[]): number {
  const split = shares ?? target.liveModules().map((s): [ModuleSlot, number] => [s, 1 / target.liveModules().length]);
  if (split.length === 0) return 0;
  let hits = 0;
  for (const [slot, f] of split) {
    if (applyDamage(world, target, slot, total * f, src) > 0) hits++;
    if (!target.alive) break;
  }
  return hits;
}

/** Damage a device entity (a deployed shield, turret or mine counts as one module). */
export function damageDevice(world: World, e: DeviceEntity, amount: number, src: DamageSource): void {
  if (src.robotId !== null) {
    const s = world.getRobot(src.robotId);
    if (s && s.team === e.team) return;
  }
  if (e.hp <= 0 || !world.devices.includes(e) || amount <= 0) return;
  e.hp = Math.max(0, e.hp - amount);
  world.emit({ type: 'deviceDamaged', entityId: e.id, deviceId: e.deviceId, amount, hp: e.hp, pos: [e.pos[0], e.pos[1] + 0.5, e.pos[2]], sourceId: src.robotId });
  if (e.hp <= 0) world.removeDevice(e, true);
}
