// Weapon system entry (§2.3–2.4): registers the barrel families and runs every weapon
// module of a robot each tick. Left mouse fires all left-side (even slot) weapons, right
// mouse all right-side (odd slot) weapons. Keys 1–4 toggle weapons. Ammo weapons need a
// round per shot (no reload; refilled only by Ammo pick-ups); energy weapons and mechanism
// extras draw from the shared battery. Any shot restarts the 2 s energy-regen delay.

import type { InputFrame, Vec3 } from '../../shared/types';
import { weaponSide } from '../../shared/types';
import type { Robot } from '../Robot';
import { rewindTarget, type LagComp } from '../lagComp';
import { noteAction, spendEnergy } from '../status';
import type { World } from '../World';
import { addBloom, tickBloom } from './common';
import { coneFamily } from './cone';
import { pelletsFamily, penetratingFamily, precisionFamily, rapidFamily } from './hitscan';
import { aoeFamily, projectileFamily } from './projectile';
import { beamFamily, burstFamily, chainFamily, clusterFamily, lobFamily, ricochetFamily, spinupFamily } from './pack1';
import { getBarrelFamily, registerBarrelFamily, type WeaponTickContext } from './registry';

export { getBarrelFamily, registerBarrelFamily, registeredBarrelFamilies } from './registry';
export type { BarrelFamilyHandler, WeaponTickContext } from './registry';

// --- registry lines (one per family) ---
registerBarrelFamily(rapidFamily);
registerBarrelFamily(precisionFamily);
registerBarrelFamily(pelletsFamily);
registerBarrelFamily(penetratingFamily);
registerBarrelFamily(projectileFamily);
registerBarrelFamily(aoeFamily);
registerBarrelFamily(coneFamily);
// Stage 7 (content pack 1, §2.6b)
registerBarrelFamily(ricochetFamily);
registerBarrelFamily(burstFamily);
registerBarrelFamily(chainFamily);
registerBarrelFamily(lobFamily);
registerBarrelFamily(spinupFamily);
registerBarrelFamily(beamFamily);
registerBarrelFamily(clusterFamily);

/** Pay for one shot (ammo and/or energy). Returns false if the weapon cannot fire. */
export function payShot(world: World, r: Robot, i: number): boolean {
  const s = r.weaponStats(i);
  const w = r.weapons[i];
  if (!s || !w) return false;
  if (s.maxAmmo > 0 && w.ammo < 1) return false;
  if (!spendEnergy(r, s.energyPerShot)) return false;
  if (s.maxAmmo > 0) {
    w.ammo -= 1;
    if (w.ammo < 1) world.emit({ type: 'outOfAmmo', robotId: r.id, weapon: i });
  }
  noteAction(r);
  w.shotsFired++;
  if (r.effects.veil > 0) {
    r.effects.veil = 0; // firing ends Veil (§2.6)
    world.emit({ type: 'veilEnded', robotId: r.id, reason: 'fired', pos: [...r.pos] as Vec3 });
  }
  return true;
}

/** Keys 1–4 (edge-triggered; a repeat of last tick's value is ignored). */
function handleToggle(world: World, r: Robot, input: InputFrame): void {
  const t = input.weaponToggle;
  if (!t || t === r.prevInput.weaponToggle) return;
  const w = r.weapons[t - 1];
  if (!w || !r.weaponStats(t - 1)) return;
  w.enabled = !w.enabled;
  world.emit({ type: 'weaponToggled', robotId: r.id, weapon: t - 1, enabled: w.enabled });
}

export function tickRobotWeapons(world: World, r: Robot, input: InputFrame, dt: number, canAct: boolean): void {
  if (r.alive && canAct) handleToggle(world, r, input);
  // Issue #56: a lag-compensated world rewinds the other robots for this robot's hitscan shots,
  // to the tick its frame says it drew them at. The rewind is on only while a rewound family's
  // tick and fire run (LagComp.active), and always off again when this robot's weapons are done.
  const lc = world.lagComp;
  const tick = lc ? rewindTarget(input.viewTick, world.tick) : null;
  try {
    tickWeapons(world, r, input, dt, canAct, lc && tick !== null ? { lc, tick } : null);
  } finally {
    if (lc) lc.active = null;
  }
}

function tickWeapons(world: World, r: Robot, input: InputFrame, dt: number, canAct: boolean, rewind: { lc: LagComp; tick: number } | null): void {
  for (let i = 0; i < r.weapons.length; i++) {
    const state = r.weapons[i]!;
    const stats = r.weaponStats(i);
    state.firing = false;
    if (!stats || !state.mounted || !r.alive) {
      if (state.beamOn) {
        state.beamOn = false;
        world.emit({ type: 'beamStop', robotId: r.id, weapon: i, weaponId: stats?.barrel.id ?? '', reason: 'lost' });
      }
      state.beamEnd = null;
      continue;
    }
    const held = weaponSide(i) === 'L' ? input.fireL : input.fireR;
    const trigger = held && state.enabled && canAct;
    const handler = getBarrelFamily(stats.family);
    if (rewind) rewind.lc.active = handler.rewound ? rewind.tick : null;
    const ctx: WeaponTickContext = { world, robot: r, index: i, stats, state, trigger, zoom: input.zoom, dt, round: state.shotsFired };
    // Issue #153: frames trimmed from the pilot's backlog were never simulated, but the client spent
    // their time, so it counts on the cooldown too (one tick each).
    state.cooldown -= dt * (1 + (input.trimmedTicks ?? 0));
    tickBloom(stats, state, dt);
    handler.tick?.(ctx);
    const active = trigger || (canAct && state.enabled && !!handler.continues?.(ctx));
    if (!active) {
      if (state.cooldown < 0) state.cooldown = 0;
      continue;
    }
    let guard = 0;
    while (state.cooldown <= 0 && guard++ < 4) {
      // One trigger cycle: one round, or two from side-by-side barrels on a Twin mechanism.
      let fired = 0;
      for (let k = 0; k < (stats.twin ? 2 : 1); k++) {
        if (!payShot(world, r, i)) break;
        state.muzzle = k;
        ctx.round = state.shotsFired - 1; // payShot counted this round
        handler.fire(ctx);
        addBloom(stats, state);
        fired++;
        if (!r.alive) break;
      }
      state.muzzle = 0;
      if (fired === 0) break;
      state.firing = true;
      state.cooldown += handler.interval ? handler.interval(ctx) : 1 / stats.rate;
      if (!r.alive) break;
    }
    if (state.cooldown < 0) state.cooldown = 0;
  }
}
