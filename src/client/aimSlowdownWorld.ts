// Aim slowdown's view of a battle (issue #68): what aimSlowdown.ts slowdownFactor needs, read from
// the World the player's client holds. The caller has checked that slowdown is on (the setting, a
// controller driving the look, the room) and that the stick is turning. Only robots this player
// could see count: alive enemies that are not under Veil (issue #40: a veiled enemy is never drawn
// for the other team, and online a far one is not even in the team's snapshot; its entry still
// says veil > 0), in plain view from the aim origin (the factor asks), and before the first wall
// the reticle ray meets. The range is the longest of the guns that can fire now (mounted and
// switched on), so a gun switched off does not stretch it.

import { robotVisualTop } from '../shared/robotLayout';
import type { Vec3 } from '../shared/types';
import { MASK_WORLD } from '../sim/physics';
import type { Robot } from '../sim/Robot';
import type { World } from '../sim/World';
import type { SlowdownInput } from './aimSlowdown';

const NOTHING: readonly Vec3[] = [];
const never = (): boolean => false;

/** The slowdown's input for player robot `me` looking from `origin` along unit `dir`. */
export function slowdownInput(world: World, me: Robot, origin: Vec3, dir: Vec3): SlowdownInput {
  let range = 0;
  if (me.alive) {
    me.stats.weapons.forEach((w, i) => {
      const s = me.weapons[i];
      if (w && s?.mounted && s.enabled) range = Math.max(range, w.range);
    });
  }
  const targets: Vec3[] = [];
  if (range > 0) {
    for (const r of world.robots) {
      if (r.id === me.id || !r.alive || r.team === me.team || r.effects.veil > 0) continue;
      targets.push([r.pos[0], r.pos[1] + r.hoverHeight + robotVisualTop(r.loadout.head) * 0.5, r.pos[2]]);
    }
  }
  if (!targets.length) return { on: false, origin, dir, targets: NOTHING, range: 0, wallDist: Infinity, inSight: never };
  const wall = world.physics.raycast(origin, dir, range, MASK_WORLD);
  return { on: true, origin, dir, targets, range, wallDist: wall ? wall.distance : Infinity, inSight: (c) => world.physics.lineOfSight(origin, c) };
}
