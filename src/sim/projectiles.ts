// Projectiles: swept ray per step. Direct hit damage on whatever is struck (module, device,
// prop), splash on impact with any surface (aoe barrels and lob turret rockets). A projectile
// that runs out of range or time in open air fizzles: no splash (a miss into open space does
// nothing, §2.5 research) and a `projectileExpired` event. Optional gravity (lob arcs).
// Plain JSON-safe data for snapshots.

import { lowestGround } from '../shared/maps/terrain';
import type { RobotId, Team, Vec3 } from '../shared/types';
import { applySplash } from './damage';
import { shotMask } from './physics';
import { ignoreRobot, isObstacle, resolveHit } from './weapons/common';
import type { World } from './World';

export interface Projectile {
  id: number;
  ownerId: RobotId;
  team: Team;
  weaponId: string;
  pos: Vec3;
  vel: Vec3;
  gravity: number;
  damage: number;
  splashDamage: number;
  splashRadius: number;
  maxRange: number;
  traveled: number;
  age: number;
  // ---- Stage 7 (optional; absent on older projectile kinds) ----
  /** ricochet: bounces left off map surfaces (props take the hit and it still bounces). */
  bounces?: number;
  /** cluster: bomblets released where the shell hits. */
  cluster?: { count: number; damage: number; radius: number; gravity: number };
  /** Detonates (with its splash) when `age` reaches this, wherever it is — cluster bomblets. */
  fuse?: number;
}

export type ProjectileInit = Omit<Projectile, 'id' | 'traveled' | 'age'>;

/** Speed kept after a ricochet bounce. */
export const RICOCHET_SPEED_KEEP = 0.85;
/** Cluster bomblets: fuse (s) and launch speed range (m/s). */
export const BOMBLET_FUSE = 1.4;
export const BOMBLET_SPEED: readonly [number, number] = [5, 9];

const MAX_AGE = 8;

export function spawnProjectile(world: World, init: ProjectileInit): Projectile {
  const p: Projectile = { ...init, id: world.newEntityId(), traveled: 0, age: 0 };
  world.addProjectile(p);
  world.emit({ type: 'projectileSpawned', projectileId: p.id, robotId: p.ownerId, weaponId: p.weaponId, pos: [...p.pos] as Vec3 });
  return p;
}

function detonate(world: World, p: Projectile, at: Vec3): void {
  if (p.splashRadius > 0 && p.splashDamage > 0) {
    applySplash(world, at, p.splashRadius, p.splashDamage, { robotId: p.ownerId, weaponId: p.weaponId });
    world.emit({ type: 'explosion', pos: [...at] as Vec3, radius: p.splashRadius, sourceId: p.ownerId, weaponId: p.weaponId });
  } else {
    world.emit({ type: 'explosion', pos: [...at] as Vec3, radius: 0.5, sourceId: p.ownerId, weaponId: p.weaponId });
  }
}

export function stepProjectiles(world: World, dt: number): void {
  const keep: Projectile[] = [];
  for (const p of world.projectiles) {
    p.age += dt;
    p.vel[1] -= p.gravity * dt;
    const speed = Math.max(1e-6, Math.hypot(p.vel[0], p.vel[1], p.vel[2]));
    const step = speed * dt;
    const dir: Vec3 = [p.vel[0] / speed, p.vel[1] / speed, p.vel[2] / speed];
    const hit = world.physics.raycast(p.pos, dir, step, shotMask(p.team), ignoreRobot(world, p.ownerId));
    if (hit) {
      // Ricochet: bounce off map geometry and props (a prop still takes the hit).
      const solidNormal = Math.hypot(hit.normal[0], hit.normal[1], hit.normal[2]) > 0.5; // 0 when the ray starts inside a collider
      if ((p.bounces ?? 0) > 0 && isObstacle(hit.tag) && solidNormal) {
        if (hit.tag.kind === 'prop' && p.damage > 0) resolveHit(world, hit, p.damage, { robotId: p.ownerId, weaponId: p.weaponId });
        const n = hit.normal;
        const vn = p.vel[0] * n[0] + p.vel[1] * n[1] + p.vel[2] * n[2];
        p.vel = [(p.vel[0] - 2 * vn * n[0]) * RICOCHET_SPEED_KEEP, (p.vel[1] - 2 * vn * n[1]) * RICOCHET_SPEED_KEEP, (p.vel[2] - 2 * vn * n[2]) * RICOCHET_SPEED_KEEP];
        p.pos = [hit.point[0] + n[0] * 0.05, hit.point[1] + n[1] * 0.05, hit.point[2] + n[2] * 0.05];
        p.bounces = (p.bounces ?? 0) - 1;
        p.traveled += hit.distance;
        world.emit({ type: 'ricochet', projectileId: p.id, weaponId: p.weaponId, pos: [...p.pos] as Vec3, normal: [n[0], n[1], n[2]], bouncesLeft: p.bounces });
        keep.push(p);
        continue;
      }
      if (p.damage > 0 && resolveHit(world, hit, p.damage, { robotId: p.ownerId, weaponId: p.weaponId })) {
        const o = world.getRobot(p.ownerId);
        if (o) o.shotsHit++;
      }
      const at: Vec3 = [hit.point[0] + hit.normal[0] * 0.15, hit.point[1] + hit.normal[1] * 0.15, hit.point[2] + hit.normal[2] * 0.15];
      detonate(world, p, at);
      if (p.cluster) splitCluster(world, p, at, hit.normal, keep);
      continue;
    }
    p.pos = [p.pos[0] + dir[0] * step, p.pos[1] + dir[1] * step, p.pos[2] + dir[2] * step];
    p.traveled += step;
    if (p.fuse !== undefined && p.age >= p.fuse) {
      detonate(world, p, p.pos);
      continue;
    }
    if (p.traveled > p.maxRange || p.age > MAX_AGE || p.pos[1] < lowestGround(world.map) - 10) {
      world.emit({ type: 'projectileExpired', projectileId: p.id, weaponId: p.weaponId, pos: [...p.pos] as Vec3 });
      continue;
    }
    keep.push(p);
  }
  world.projectiles = keep;
}

/** Cluster shell: release `count` bomblets from the impact point, fanned around the surface normal. */
function splitCluster(world: World, p: Projectile, at: Vec3, normal: Vec3, keep: Projectile[]): void {
  const c = p.cluster!;
  const ids: number[] = [];
  for (let k = 0; k < c.count; k++) {
    const a = ((k + world.rng.next() * 0.6) / c.count) * Math.PI * 2;
    const out: Vec3 = [Math.cos(a), 0, Math.sin(a)];
    const up = 0.9 + world.rng.next() * 0.6;
    const d = normalizeV([normal[0] * up + out[0], normal[1] * up + out[1] + 0.4, normal[2] * up + out[2]]);
    const speed = BOMBLET_SPEED[0] + world.rng.next() * (BOMBLET_SPEED[1] - BOMBLET_SPEED[0]);
    const b: Projectile = {
      id: world.newEntityId(),
      ownerId: p.ownerId,
      team: p.team,
      weaponId: p.weaponId,
      pos: [at[0] + normal[0] * 0.3, at[1] + normal[1] * 0.3, at[2] + normal[2] * 0.3],
      vel: [d[0] * speed, d[1] * speed, d[2] * speed],
      gravity: c.gravity,
      damage: 0,
      splashDamage: c.damage,
      splashRadius: c.radius,
      maxRange: 40,
      traveled: 0,
      age: 0,
      fuse: BOMBLET_FUSE,
    };
    keep.push(b);
    ids.push(b.id);
    world.emit({ type: 'projectileSpawned', projectileId: b.id, robotId: b.ownerId, weaponId: b.weaponId, pos: [...b.pos] as Vec3 });
  }
  world.emit({ type: 'clusterSplit', projectileId: p.id, robotId: p.ownerId, weaponId: p.weaponId, pos: [...at] as Vec3, bomblets: ids });
}

function normalizeV(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}
