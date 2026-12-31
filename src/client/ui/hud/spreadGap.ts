// Issue #144 (weapons T5): the crosshair tells the truth about spread. Each side's tick sits as
// far from the centre as that side's live cone (sim spreadNow: bloom and running for kinetic
// automatics, 0 for exact weapons), and pattern weapons show where each pellet goes.

import type { BarrelDef } from '../../../shared/catalog';
import { deg2rad } from '../../../shared/math';
import type { WeaponSide } from '../../../shared/types';
import { weaponSide } from '../../../shared/types';
import type { Robot } from '../../../sim/Robot';
import { spreadNow } from '../../../sim/weapons/common';

/** Pixels from the screen centre that `deg` off the view axis covers, for a vertical FOV and viewport height. */
export function degToPx(deg: number, fovDeg: number, heightPx: number): number {
  return (Math.tan(deg2rad(deg)) / Math.tan(deg2rad(fovDeg) / 2)) * (heightPx / 2);
}

/** Largest live random-spread cone (°) among a side's usable weapons; 0 when every one is exact or a pattern. */
export function sideSpreadDeg(r: Robot, side: WeaponSide): number {
  let s = 0;
  for (let i = 0; i < r.weapons.length; i++) {
    const w = r.weapons[i];
    const st = r.weaponStats(i);
    if (!w || !st || !w.mounted || !w.enabled || weaponSide(i) !== side || st.barrel.pattern || st.family === 'cone') continue;
    s = Math.max(s, spreadNow(r, st, w));
  }
  return s;
}

/** The fixed pattern a side shows as dots (its first usable pattern weapon), scaled to degrees: [right°, up°] per pellet. */
export function sidePatternDeg(r: Robot, side: WeaponSide): [number, number][] | null {
  for (let i = 0; i < r.weapons.length; i++) {
    const w = r.weapons[i];
    const st = r.weaponStats(i);
    if (!w || !st || !w.mounted || !w.enabled || weaponSide(i) !== side) continue;
    const p: BarrelDef['pattern'] = st.barrel.pattern;
    if (p) return p.offsets.map(([x, y]) => [x * st.spreadDeg, y * st.spreadDeg]);
  }
  return null;
}
