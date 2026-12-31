// Destructible props (§2.9, MapDef.props / PropDef): crates, barrels, stacks. Each blocks
// movement, shots and line of sight (a G_MAP-group box tagged { kind: 'prop', index }) until
// its hit points are gone, then it breaks into nothing in the sim (the collider is disabled;
// the client shows debris from the `propDestroyed` event). A prop with `explode` set blows up
// when destroyed: splash damage at its centre, credited to whoever broke it (so, like every
// other source, it never hurts that robot's own team). Props count as one "module" for cone
// weapons and take splash with linear falloff. Prop HP is NOT multiplied by DURABILITY_SCALE
// (cover should still break when shot).
//
// State is plain JSON in world.props (travels in snapshots); colliders live in a side table.

import { deg2rad, rotateYaw, sub } from '../shared/math';
import type { PropDef } from '../shared/maps/types';
import type { RobotId, Vec3 } from '../shared/types';
import type RAPIER from '@dimforge/rapier3d-compat';
import { applySplash, distanceToBox } from './damage';
import { G_MAP, worldMask } from './physics';
import type { World } from './World';

export const PROP_DEFAULT_HP = 60;

export interface PropState {
  /** Index into MapDef.props. */
  index: number;
  kind: string;
  /** Ground point of the prop centre. */
  pos: Vec3;
  size: Vec3;
  /** Degrees. */
  rotY: number;
  hp: number;
  maxHp: number;
  destroyed: boolean;
}

const colliders = new WeakMap<World, Map<number, RAPIER.Collider>>();

/** Centre of a prop's box (its ground point + half height). */
export function propCenter(p: PropState): Vec3 {
  return [p.pos[0], p.pos[1] + p.size[1] / 2, p.pos[2]];
}

export function propHalf(p: PropState): Vec3 {
  return [p.size[0] / 2, p.size[1] / 2, p.size[2] / 2];
}

export function initProps(world: World): PropState[] {
  const defs: PropDef[] = world.map.props ?? [];
  const table = new Map<number, RAPIER.Collider>();
  colliders.set(world, table);
  return defs.map((d, index) => {
    const hp = d.hp ?? PROP_DEFAULT_HP;
    const p: PropState = { index, kind: d.kind, pos: [...d.pos] as Vec3, size: [...d.size] as Vec3, rotY: d.rotY ?? 0, hp, maxHp: hp, destroyed: false };
    table.set(index, world.physics.createMapBox(propCenter(p), propHalf(p), deg2rad(p.rotY), { kind: 'prop', index }));
    return p;
  });
}

/** Restore prop state from a snapshot (re-enables / disables colliders). */
export function applyPropsSnapshot(world: World, states: PropState[] | undefined): void {
  if (!states) return;
  world.props = JSON.parse(JSON.stringify(states)) as PropState[];
  const table = colliders.get(world);
  for (const p of world.props) table?.get(p.index)?.setEnabled(!p.destroyed);
}

export function damageProp(world: World, index: number, amount: number, src: { robotId: RobotId | null; weaponId: string }, at?: Vec3): void {
  const p = world.props[index];
  if (!p || p.destroyed || amount <= 0) return;
  p.hp = Math.max(0, p.hp - amount);
  const pos = at ?? propCenter(p);
  world.emit({ type: 'propDamaged', index, amount, hp: p.hp, pos: [...pos] as Vec3, sourceId: src.robotId });
  if (p.hp <= 0) destroyProp(world, index, src.robotId);
}

export function destroyProp(world: World, index: number, sourceId: RobotId | null): void {
  const p = world.props[index];
  if (!p || p.destroyed) return;
  p.destroyed = true;
  p.hp = 0;
  colliders.get(world)?.get(index)?.setEnabled(false);
  const def = world.map.props?.[index];
  const c = propCenter(p);
  const exploded = !!def?.explode && def.explode.damage > 0 && def.explode.radius > 0;
  world.emit({ type: 'propDestroyed', index, kind: p.kind, pos: c, sourceId, exploded });
  if (exploded && def?.explode) {
    world.emit({ type: 'explosion', pos: c, radius: def.explode.radius, sourceId, weaponId: `prop:${p.kind}` });
    applySplash(world, c, def.explode.radius, def.explode.damage, { robotId: sourceId, weaponId: `prop:${p.kind}` });
  }
}

/** Line of sight from `from` to a prop's centre that the prop itself does not block. */
export function canSeeProp(world: World, from: Vec3, p: PropState, mask: number): boolean {
  const to = propCenter(p);
  const d = sub(to, from);
  const len = Math.hypot(d[0], d[1], d[2]);
  if (len < 1e-3) return true;
  const hit = world.physics.raycast(from, d, len, mask, (t) => t.kind === 'prop' && t.index === p.index);
  return hit === null;
}

/** Splash on props (called from applySplash): linear falloff by distance to the prop box. */
export function splashProps(world: World, center: Vec3, radius: number, damage: number, src: { robotId: RobotId | null; weaponId: string }): void {
  const team = src.robotId !== null ? world.getRobot(src.robotId)?.team : undefined;
  const mask = team ? worldMask(team) : G_MAP;
  for (const p of world.props) {
    if (p.destroyed) continue;
    const d = distanceToBox(center, propCenter(p), propHalf(p), deg2rad(p.rotY));
    if (d >= radius) continue;
    if (!canSeeProp(world, center, p, mask)) continue;
    damageProp(world, p.index, damage * (1 - d / radius), src);
  }
}

/** True when a ground point lies inside a live prop's footprint (plus margin). */
export function insideProp(world: World, pos: Vec3, margin = 0): boolean {
  for (const p of world.props) {
    if (p.destroyed) continue;
    const l = rotateYaw(sub(pos, p.pos), -deg2rad(p.rotY));
    if (Math.abs(l[0]) <= p.size[0] / 2 + margin && Math.abs(l[2]) <= p.size[2] / 2 + margin && pos[1] < p.pos[1] + p.size[1]) return true;
  }
  return false;
}
