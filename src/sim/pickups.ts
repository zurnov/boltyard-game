// Map pick-ups (§2.7). Each MapDef.pickups spot spawns a random registered pick-up type at
// match start and respawns (with a new random type) PICKUP_RESPAWN s after being taken.
// A living robot whose ground point comes within PICKUP_RADIUS takes it.
// To add a pick-up type: registerPickupType({ id, name, apply }) below (one line + function).

import { PICKUP_RADIUS, PICKUP_RESPAWN } from '../shared/constants';
import type { ModuleSlot, Vec3 } from '../shared/types';
import type { Robot } from './Robot';
import type { World } from './World';

export interface PickupType {
  id: string;
  name: string;
  apply(world: World, robot: Robot): void;
}

/** One spot's state. JSON-safe (travels in snapshots). */
export interface PickupSpot {
  index: number;
  pos: Vec3;
  /** Current type id, or null while waiting to respawn. */
  kind: string | null;
  respawn: number;
}

const types = new Map<string, PickupType>();

export function registerPickupType(t: PickupType): void {
  types.set(t.id, t);
}
export function getPickupType(id: string): PickupType | undefined {
  return types.get(id);
}
export function registeredPickupTypes(): string[] {
  return [...types.keys()];
}

export const SPEED_PICKUP_TIME = 8;

// --- registry lines ---
registerPickupType({
  id: 'energy',
  name: 'Energy',
  apply: (_w, r) => {
    r.energy = Math.min(r.stats.energyCapacity, r.energy + 0.5 * r.stats.energyCapacity);
  },
});
registerPickupType({
  id: 'repair',
  name: 'Repair',
  apply: (w, r) => {
    const fixed = repairPickup(r);
    w.emit({ type: 'robotRepaired', robotId: r.id, fixed, pos: w.moduleBox(r, 'body').center });
  },
});
registerPickupType({
  id: 'ammo',
  name: 'Ammo',
  apply: (_w, r) => {
    r.weapons.forEach((w, i) => {
      const s = r.weaponStats(i);
      if (s && w.mounted && s.maxAmmo > 0) w.ammo = Math.min(s.maxAmmo, w.ammo + Math.ceil(0.5 * s.maxAmmo));
    });
  },
});
registerPickupType({
  id: 'speed',
  name: 'Speed',
  apply: (w, r) => {
    r.effects.speedBoost = SPEED_PICKUP_TIME;
    w.emit({ type: 'statusApplied', robotId: r.id, kind: 'speed', duration: SPEED_PICKUP_TIME, sourceId: null, pos: [...r.pos] as Vec3 });
  },
});

/** Repair pick-up: the share of each module's maximum it restores, and the modules it repairs (the death recap, issue #80, counts it the same way). */
export const REPAIR_FRACTION = 0.25;
export const REPAIR_SLOTS = ['body', 'chassis', 'head'] as const;

/**
 * +25% durability to body, chassis and head; fixes a broken chassis (jury-rig cleared, full
 * speed back) or head (control reversal cleared). Lost weapons stay lost. Returns the modules
 * that were destroyed and now work again.
 */
export function repairPickup(r: Robot): ModuleSlot[] {
  const fixed: ModuleSlot[] = [];
  for (const s of REPAIR_SLOTS) {
    const m = r.modules[s];
    if (!m.present) continue;
    if (m.destroyed) {
      m.destroyed = false;
      fixed.push(s);
    }
    m.hp = Math.min(m.max, m.hp + REPAIR_FRACTION * m.max);
  }
  r.juryRig = 0;
  r.reversal = 'none';
  return fixed;
}

export function initPickups(world: World): PickupSpot[] {
  const ids = registeredPickupTypes();
  return world.map.pickups.map((pos, index) => {
    const kind = ids.length ? world.rng.pick(ids) : null;
    return { index, pos: [pos[0], pos[1], pos[2]], kind, respawn: 0 };
  });
}

export function tickPickups(world: World, dt: number, canTake: boolean): void {
  const ids = registeredPickupTypes();
  for (const s of world.pickups) {
    if (s.kind === null) {
      s.respawn -= dt;
      if (s.respawn <= 0 && ids.length) {
        s.kind = world.rng.pick(ids);
        world.emit({ type: 'pickupSpawned', spot: s.index, kind: s.kind, pos: [...s.pos] as Vec3 });
      }
      continue;
    }
    if (!canTake) continue;
    const taker = world.robots.find(
      (r) => r.alive && Math.hypot(r.pos[0] - s.pos[0], r.pos[2] - s.pos[2]) <= PICKUP_RADIUS && Math.abs(r.pos[1] - s.pos[1]) < 2,
    );
    if (!taker) continue;
    const t = getPickupType(s.kind);
    t?.apply(world, taker);
    world.emit({ type: 'pickupTaken', spot: s.index, kind: s.kind, robotId: taker.id, pos: [...s.pos] as Vec3 });
    s.kind = null;
    s.respawn = PICKUP_RESPAWN;
  }
}
