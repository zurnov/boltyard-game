// Mechanisms and barrels (PLAN.md §2.6). Stage 5: every ammo count is 2× the plan's and the
// price per round halved (same cost for a full load), because DURABILITY_SCALE went 2 → 4.5
// and robots ran dry long before anyone died (most timed-out matches). Barrel durability L 50 / M 70 / H 90,
// weight L 12 / M 25 / H 45.

import type { BarrelDef, BarrelFamily, MechanismDef, MechanismMods, PartClass } from './types';

function mech(id: string, name: string, cls: PartClass, durability: number, weight: number, mods: MechanismMods, price: number, unlockLevel: number, description: string): MechanismDef {
  // A Twin takes two barrels: a matching pair, since the sim fires one barrel type from two muzzles.
  return { category: 'mechanism', id, name, cls, durability, weight, mods, barrelSlots: mods.twin ? 2 : 1, price, unlockLevel, description };
}

export const MECHANISMS: readonly MechanismDef[] = [
  mech('grip', 'Grip', 'L', 40, 8, {}, 150, 1, 'Basic light mount.'),
  mech('twitch', 'Twitch', 'L', 35, 8, { rate: 0.35, spread: 0.3, exactRange: -0.2, energyPerShot: 1 }, 700, 4, 'Rate +35%, spread +30% (range -20% on an exact barrel), +1 energy per shot.'),
  mech('clamp', 'Clamp', 'M', 60, 15, {}, 600, 5, 'Basic medium mount.'),
  mech('brute', 'Brute', 'M', 60, 16, { damage: 0.15, rate: -0.1 }, 1100, 8, 'Damage +15%, rate -10%.'),
  mech('yoke', 'Yoke', 'H', 80, 25, {}, 1200, 12, 'Basic heavy mount.'),
  mech('sling', 'Sling', 'H', 75, 25, { projectileSpeed: 0.4, rate: -0.1 }, 1800, 15, 'Projectile speed +40%, rate -10%.'),
  // Stage 7 (§2.6b)
  mech('steady', 'Steady', 'L', 40, 9, { spread: -0.4, exactRange: 0.15, rate: -0.1 }, 900, 6, 'Spread -40% (range +15% on an exact barrel), rate -10%.'),
  mech('twin', 'Twin', 'M', 70, 24, { twin: true, damage: -0.38 }, 2400, 12, 'Takes two matching barrels side by side: two shots per trigger at 62% damage, double ammo/energy use.'),
  mech('ram', 'Ram', 'H', 85, 27, { damage: 0.2, rate: -0.15 }, 2200, 17, 'Damage +20%, rate -15%.'),
];

const BARREL_DUR: Record<PartClass, number> = { L: 50, M: 70, H: 90 };
const BARREL_WEIGHT: Record<PartClass, number> = { L: 12, M: 25, H: 45 };

type BarrelExtras = Partial<
  Pick<
    BarrelDef,
    | 'pellets'
    | 'pattern'
    | 'bloom'
    | 'rockets'
    | 'projectileSpeed'
    | 'splashDamage'
    | 'splashRadius'
    | 'coneHalfAngleDeg'
    | 'energy'
    | 'energyPerShot'
    | 'bounces'
    | 'burst'
    | 'burstPause'
    | 'chainJumps'
    | 'chainRange'
    | 'chainFalloff'
    | 'gravity'
    | 'lobLiftDeg'
    | 'spinMinRate'
    | 'spinUpTime'
    | 'spinDownTime'
    | 'bomblets'
    | 'bombletDamage'
    | 'bombletRadius'
  >
>;

function barrel(
  id: string,
  name: string,
  cls: PartClass,
  family: BarrelFamily,
  damage: number,
  rate: number,
  spreadDeg: number,
  range: number,
  ammo: number,
  ammoPrice: number,
  price: number,
  unlockLevel: number,
  description: string,
  extra: BarrelExtras = {},
): BarrelDef {
  return {
    category: 'barrel',
    id,
    name,
    cls,
    family,
    damage,
    rate,
    spreadDeg,
    range,
    ammo,
    ammoPrice,
    price,
    unlockLevel,
    description,
    durability: BARREL_DUR[cls],
    weight: BARREL_WEIGHT[cls],
    energy: false,
    energyPerShot: 0,
    ...extra,
  };
}

// Issue #142: fixed patterns ([right, up] in units of the barrel's spreadDeg), the same every
// round and fixed to the view. Kinetic shotguns keep a tiny seeded jitter; the energy
// Sparkler and the Volley's rockets have none. Pepper's X is flatter than tall so its top pellets stay on a light body (not over its shoulders).
const PEPPER_X: BarrelDef['pattern'] = { offsets: [[0, 0], [-0.5, 0.3], [0.5, 0.3], [-0.5, -0.3], [0.5, -0.3]], jitterDeg: 0.3 };
const SLAG_LINE: BarrelDef['pattern'] = { offsets: [[0, 0], [-0.35, 0], [0.35, 0], [-0.7, 0], [0.7, 0]], jitterDeg: 0.3 };
const SPARKLER_CROSS: BarrelDef['pattern'] = { offsets: [[0, 0], [-0.45, 0], [0.45, 0], [0, 0.45], [0, -0.45]], jitterDeg: 0 };
const VOLLEY_SQUARE: BarrelDef['pattern'] = { offsets: [[-1, 1], [1, 1], [-1, -1], [1, -1]], jitterDeg: 0 };

export const BARRELS: readonly BarrelDef[] = [
  barrel('rivet', 'Rivet', 'L', 'rapid', 8.3, 4, 3.5, 45, 480, 0.1, 200, 1, 'Starter rivet gun. Steady rapid fire; tap for accuracy.', { bloom: { base: 0.5, perShot: 0.6, max: 3.5, delay: 0.3, recover: 8, move: 1.0 } }),
  barrel('pepper', 'Pepper', 'L', 'pellets', 5.8, 1, 7, 25, 80, 0.5, 500, 2, 'Five-pellet scattergun: a fixed X of pellets.', { pellets: 5, pattern: PEPPER_X }),
  barrel('zapper', 'Zapper', 'L', 'rapid', 15, 3, 0, 45, 0, 0, 700, 3, 'Rapid energy bolts. No ammo, uses the battery.', { energy: true, energyPerShot: 1 }),
  barrel('dartline', 'Dartline', 'L', 'precision', 16, 1.8, 0, 80, 140, 0.5, 700, 4, 'Accurate dart rifle.'),
  barrel('needle', 'Needle', 'L', 'projectile', 32, 1.1, 0, 80, 90, 1, 800, 5, 'Fast spike. You must lead your target.', { projectileSpeed: 60 }),
  barrel('fizz', 'Fizz', 'L', 'aoe', 16, 1, 0, 60, 80, 1.5, 900, 6, 'Fizzing grenade with a small blast.', { projectileSpeed: 35, splashDamage: 6, splashRadius: 3 }),
  barrel('spritz', 'Spritz', 'L', 'cone', 32, 1, 0, 12, 80, 1, 800, 7, 'Short burst of scalding spray.', { coneHalfAngleDeg: 14 }),
  barrel('hammer', 'Hammerdrill', 'M', 'rapid', 10.5, 3, 3, 60, 400, 0.2, 1200, 5, 'Medium rapid driver; tap for accuracy.', { bloom: { base: 0.4, perShot: 0.5, max: 3, delay: 0.4, recover: 6, move: 1.0 } }),
  barrel('furnace', 'Furnace', 'M', 'cone', 13, 5, 0, 13, 600, 0.1, 1500, 8, 'Flame jet. Hits everything in the cone.', { coneHalfAngleDeg: 12 }),
  barrel('lancet', 'Lancet', 'M', 'precision', 40, 1, 0, 90, 0, 0, 1600, 9, 'Energy lance. Precise and powerful.', { energy: true, energyPerShot: 6 }),
  barrel('volley', 'Volley', 'M', 'aoe', 7, 0.5, 1.2, 70, 60, 2.5, 1800, 10, 'Four rockets per trigger pull, in a fixed square.', { rockets: 4, pattern: VOLLEY_SQUARE, projectileSpeed: 30, splashDamage: 2, splashRadius: 2.5 }),
  barrel('piercer', 'Piercer', 'M', 'penetrating', 16, 2, 2.5, 70, 200, 0.75, 2000, 11, 'Shoots through walls; halves per obstacle.', { bloom: { base: 0.5, perShot: 0.5, max: 2.5, delay: 0.5, recover: 5, move: 1.0 } }),
  barrel('longshot', 'Longshot', 'H', 'precision', 34, 0.7, 0, 150, 50, 3, 2600, 12, 'Heavy sniper rifle.'),
  barrel('haymaker', 'Haymaker', 'H', 'aoe', 34, 0.5, 0, 90, 40, 5, 2800, 14, 'Big slow shell with a big blast.', { projectileSpeed: 32, splashDamage: 9, splashRadius: 4 }),
  barrel('slag', 'Slag', 'H', 'pellets', 10.2, 0.6, 6, 30, 48, 2, 2400, 13, 'Heavy five-slug blaster: a fixed horizontal line.', { pellets: 5, pattern: SLAG_LINE }),
  // Stage 7 (§2.6b) — numbers tuned in the Stage 7 balance pass (PLAN §2.6b table, §5 "Stage 7 — combat").
  barrel('sparkler', 'Sparkler', 'L', 'pellets', 6.6, 0.9, 8, 20, 0, 0, 1000, 8, 'Energy scattergun: five sparks in a fixed cross, close range.', { pellets: 5, pattern: SPARKLER_CROSS, energy: true, energyPerShot: 4 }),
  barrel('skipper', 'Skipper', 'L', 'ricochet', 22, 1.3, 0, 70, 120, 0.7, 1100, 9, 'Bouncing slug: skips once off walls and floors.', { projectileSpeed: 45, bounces: 1 }),
  barrel('stitch', 'Stitch', 'L', 'burst', 9, 9, 1.5, 55, 360, 0.15, 950, 7, 'Three-round bursts with a short pause between.', { burst: 3, burstPause: 0.55, bloom: { base: 0.3, perShot: 0.5, max: 1.5, delay: 0.15, recover: 6, move: 0.8 } }),
  barrel('arc', 'Arc', 'M', 'chain', 23, 1.5, 0, 50, 0, 0, 2100, 12, 'Energy bolt that jumps to one more enemy nearby.', { energy: true, energyPerShot: 3, chainJumps: 1, chainRange: 6, chainFalloff: 0.6 }),
  barrel('thumper', 'Thumper', 'M', 'lob', 22, 0.6, 0, 120, 60, 2, 2300, 13, 'High-arcing shell that drops over cover. Judge the range.', { projectileSpeed: 30, gravity: 20, lobLiftDeg: 30, splashDamage: 10, splashRadius: 3.5 }),
  barrel('slugger', 'Slugger', 'M', 'projectile', 35, 0.6, 0, 90, 80, 1.5, 1900, 11, 'One heavy, very fast slug. Slow to cycle.', { projectileSpeed: 110 }),
  barrel('churn', 'Churn', 'H', 'spinup', 6, 7, 4, 55, 700, 0.1, 3000, 16, 'Rotary gun: fire rate climbs while the trigger is held.', { spinMinRate: 0.25, spinUpTime: 1.6, spinDownTime: 1, bloom: { base: 1.5, perShot: 0.2, max: 4, delay: 0.25, recover: 4, move: 1.2 } }),
  barrel('sunbeam', 'Sunbeam', 'H', 'beam', 3.2, 10, 0, 45, 0, 0, 3400, 18, 'Continuous energy beam. Drains the battery fast.', { energy: true, energyPerShot: 1.2 }),
  barrel('scatterpack', 'Scatterpack', 'H', 'cluster', 22, 0.4, 0, 80, 32, 5, 3200, 17, 'Shell that bursts into bomblets on impact.', { projectileSpeed: 28, splashDamage: 8, splashRadius: 3, bomblets: 5, bombletDamage: 7, bombletRadius: 2.5, gravity: 20 }),
];
