// Hitscan families (§2.6): rapid, precision and pellets share this handler (pellets fire
// `pellets` rays per shot). Penetrating is the same with wall penetration.

import { fireRay, firePenetratingRay, roundSpread, shotDir } from './common';
import type { BarrelFamilyHandler, WeaponTickContext } from './registry';

function volley(ctx: WeaponTickContext, penetrating: boolean): void {
  const { stats, world, robot, index } = ctx;
  const base = shotDir(world, robot, index);
  for (let i = 0; i < stats.pellets; i++) {
    const dir = roundSpread(ctx, base, i);
    if (penetrating) firePenetratingRay(ctx, dir, stats.range, stats.damage);
    else fireRay(ctx, dir, stats.range, stats.damage);
  }
}

const hitscan = (family: string): BarrelFamilyHandler => ({ family, fire: (ctx) => volley(ctx, false), rewound: true });

export const rapidFamily = hitscan('rapid');
export const precisionFamily = hitscan('precision');
export const pelletsFamily = hitscan('pellets');
export const penetratingFamily: BarrelFamilyHandler = { family: 'penetrating', fire: (ctx) => volley(ctx, true), rewound: true };
