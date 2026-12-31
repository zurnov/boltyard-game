// Barrel-family registry (§2.6). Each BarrelDef.family maps to one handler. The generic
// weapon loop (weapons/index.ts) owns side triggers, toggles, fire rate, ammo and energy;
// a handler only produces ONE shot when `fire(ctx)` is called (pellets, rocket volleys and
// cone ticks count as one shot = one round of ammo).
// To add a family: add it to BarrelFamily (shared/catalog/types.ts), write a file here
// exporting a BarrelFamilyHandler, and add one registerBarrelFamily line in weapons/index.ts.

import type { WeaponStats } from '../../shared/loadout';
import type { Robot, WeaponState } from '../Robot';
import type { World } from '../World';

export interface WeaponTickContext {
  world: World;
  robot: Robot;
  /** Weapon slot 0..3 (even = left side). */
  index: number;
  stats: WeaponStats;
  state: WeaponState;
  /** Trigger held and the weapon is switched on. */
  trigger: boolean;
  zoom: boolean;
  /** Index of the round being fired in this weapon's shotsFired count (set before each fire; issue #138 spread seed). */
  round: number;
  dt: number;
}

export interface BarrelFamilyHandler {
  family: string;
  /** Produce one shot. Ammo/energy were already paid. */
  fire(ctx: WeaponTickContext): void;
  /** Optional per-tick hook (visual state, continuous effects). Runs before firing. */
  tick?(ctx: WeaponTickContext): void;
  /** Stage 7: seconds until the next trigger cycle after one was fired (default 1 / rate). */
  interval?(ctx: WeaponTickContext): number;
  /** Stage 7: keep cycling without the trigger held (a burst finishes once started). */
  continues?(ctx: WeaponTickContext): boolean;
  /**
   * Issue #56: a hitscan family. In a lag-compensated world its shots (tick and fire) see the other
   * robots where the shooter's frame says it drew them (sim/lagComp.ts). Projectile and cone
   * families leave it unset: they are not rewound.
   */
  rewound?: true;
}

const handlers = new Map<string, BarrelFamilyHandler>();

export function registerBarrelFamily(h: BarrelFamilyHandler): void {
  handlers.set(h.family, h);
}

export function getBarrelFamily(family: string): BarrelFamilyHandler {
  const h = handlers.get(family);
  if (!h) throw new Error(`No handler registered for barrel family "${family}"`);
  return h;
}

export function registeredBarrelFamilies(): string[] {
  return [...handlers.keys()];
}
