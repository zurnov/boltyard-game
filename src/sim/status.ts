// Per-robot timers: energy regeneration (§2.3), the chassis jury-rig (§2.5) and timed
// effects (speed pick-up, tar slow, veil, ping).

import { ENERGY_REGEN_DELAY } from '../shared/constants';
import type { RobotId, Vec3 } from '../shared/types';
import type { Robot } from './Robot';
import type { World } from './World';

/** Spend energy if available. Resets the regen delay. Returns false when there is not enough. */
export function spendEnergy(r: Robot, amount: number): boolean {
  if (amount <= 0) return true;
  if (r.energy + 1e-9 < amount) return false;
  r.energy = Math.max(0, r.energy - amount);
  r.sinceEnergyUse = 0;
  return true;
}

/** Firing any weapon or using a device restarts the 2 s regen delay, even if it costs no energy. */
export function noteAction(r: Robot): void {
  r.sinceEnergyUse = 0;
}

export function tickStatus(world: World, r: Robot, dt: number): void {
  if (!r.alive) return;
  // Energy: regenerate after ENERGY_REGEN_DELAY without firing/devices, never while sprinting.
  r.sinceEnergyUse += dt;
  if (r.sinceEnergyUse >= ENERGY_REGEN_DELAY && !r.sprinting) {
    r.energy = Math.min(r.stats.energyCapacity, r.energy + r.stats.energyRegen * dt);
  }
  // Jury-rig counts down only while the chassis is destroyed.
  if (r.modules.chassis.destroyed && r.juryRig > 0) {
    r.juryRig = Math.max(0, r.juryRig - dt);
    if (r.juryRig === 0) world.emit({ type: 'juryRigged', robotId: r.id });
  }
  const e = r.effects;
  if (e.speedBoost > 0) e.speedBoost = Math.max(0, e.speedBoost - dt);
  if (e.slowTime > 0) {
    e.slowTime = Math.max(0, e.slowTime - dt);
    if (e.slowTime === 0) e.slowMult = 1;
  }
  if (e.veil > 0) {
    e.veil = Math.max(0, e.veil - dt);
    if (e.veil === 0) world.emit({ type: 'veilEnded', robotId: r.id, reason: 'expired', pos: [...r.pos] as Vec3 });
  }
  if (e.ping > 0) e.ping = Math.max(0, e.ping - dt);
}

/** Veiled robots are near-invisible beyond this distance (bots and turrets ignore them). */
export const VEIL_REVEAL_DISTANCE = 8;

/** True when `r` is veiled and farther than VEIL_REVEAL_DISTANCE from `from`. */
export function isVeiledFrom(r: Robot, from: readonly number[]): boolean {
  if (r.effects.veil <= 0) return false;
  return Math.hypot(r.pos[0] - from[0]!, r.pos[2] - from[2]!) > VEIL_REVEAL_DISTANCE;
}

/** Radar range within which enemies always show (HUD, §2.11). */
export const RADAR_PROXIMITY = 15;

export interface RadarContact {
  id: RobotId;
  /** 'self' | 'ally' | 'enemy' (HUD: blue / green / red). */
  relation: 'self' | 'ally' | 'enemy';
  pos: Vec3;
  /** Height difference to the viewer (m): HUD draws an above/below arrow when |dy| > 2. */
  dy: number;
}

/**
 * What `viewer`'s radar shows right now (§2.6 Ping, §2.11): itself and living teammates
 * always; living enemies while the viewer's Ping is active (robot.effects.ping > 0) or within
 * RADAR_PROXIMITY m — except veiled enemies, which only a Ping reveals.
 */
export function radarContacts(world: World, viewer: Robot): RadarContact[] {
  const out: RadarContact[] = [];
  const ping = viewer.effects.ping > 0;
  for (const r of world.robots) {
    if (!r.alive && r !== viewer) continue;
    const dy = r.pos[1] - viewer.pos[1];
    if (r === viewer) out.push({ id: r.id, relation: 'self', pos: [...r.pos] as Vec3, dy: 0 });
    else if (r.team === viewer.team) out.push({ id: r.id, relation: 'ally', pos: [...r.pos] as Vec3, dy });
    else {
      const near = Math.hypot(r.pos[0] - viewer.pos[0], r.pos[2] - viewer.pos[2]) <= RADAR_PROXIMITY && r.effects.veil <= 0;
      if (ping || near) out.push({ id: r.id, relation: 'enemy', pos: [...r.pos] as Vec3, dy });
    }
  }
  return out;
}
