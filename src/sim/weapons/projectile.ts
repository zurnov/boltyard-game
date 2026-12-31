// Projectile families (§2.6): `projectile` (direct hit, must lead) and `aoe` (direct hit +
// splash on detonation; Volley fires `rockets` per shot). Speed includes mechanism mods.

import { scale } from '../../shared/math';
import type { Vec3 } from '../../shared/types';
import { spawnProjectile } from '../projectiles';
import { muzzlePos, roundSpread, shotDir } from './common';
import type { BarrelFamilyHandler, WeaponTickContext } from './registry';

export function launchProjectile(ctx: WeaponTickContext, vel: Vec3): void {
  const { stats, world, robot, index } = ctx;
  spawnProjectile(world, {
    ownerId: robot.id,
    team: robot.team,
    weaponId: stats.barrel.id,
    pos: muzzlePos(robot, index),
    vel,
    gravity: 0,
    damage: stats.damage,
    splashDamage: stats.splashDamage,
    splashRadius: stats.splashRadius,
    maxRange: stats.range,
  });
}

function fire(ctx: WeaponTickContext): void {
  const { stats, world, robot, index } = ctx;
  const base = shotDir(world, robot, index);
  for (let i = 0; i < stats.rockets; i++) {
    const dir = roundSpread(ctx, base, i);
    launchProjectile(ctx, scale(dir, stats.projectileSpeed || 50));
  }
}

export const projectileFamily: BarrelFamilyHandler = { family: 'projectile', fire };
export const aoeFamily: BarrelFamilyHandler = { family: 'aoe', fire };
