// Turrets (§2.6, research: MG / Flame / Rocket turret). Placed on the floor 2.2 m ahead of
// the upper body (not through walls), activate after `activationDelay` s (`turretActivated`
// event, data.active), see 360°, last `duration` s with `hp` (scaled). A veiled enemy farther
// than VEIL_REVEAL_DISTANCE is invisible to them (they lose track).
//  - pal:   hitscan stream, 10 shots/s of damage/10 at the CLOSEST visible enemy. Bullets
//           over-penetrate robots: after striking one, the round carries on into robots
//           behind it at half damage each (up to PAL_OVERPEN extra), stopped by geometry.
//  - torch: a wide flame cone (TORCH_HALF_ANGLE) every 0.2 s at whoever TRIGGERED it — the
//           first enemy to come into range and sight — for as long as that robot stays in
//           range and sight; everyone else in the cone is hit too (cone rules, §2.5).
//  - lob:   a single arcing rocket every `interval` s (direct `damage` + splash) at the
//           closest visible enemy, leading it by its velocity. It never fires at its owner's
//           feet: targets closer than LOB_MIN_RANGE to the turret, or within the blast radius
//           (+1.5 m) of the owner, are skipped.
// data: { cooldown, target (robot id or -1), active }.

import { getDevice } from '../../shared/catalog';
import { CAPSULE_RADIUS, DURABILITY_SCALE, GRAVITY } from '../../shared/constants';
import { clamp, dist, dist2D, normalize, sub } from '../../shared/math';
import type { Vec3 } from '../../shared/types';
import { applyDamage } from '../damage';
import { shotMask, worldMask } from '../physics';
import { spawnProjectile } from '../projectiles';
import type { Robot } from '../Robot';
import { isVeiledFrom } from '../status';
import { fireCone } from '../weapons/cone';
import { resolveHit } from '../weapons/common';
import type { World } from '../World';
import { canDeployAt, deployPointAhead, makeEntity, type DeviceEntity, type DeviceHandler } from './registry';

export const TURRET_HEAD_Y = 1.1;
export const TURRET_DISTANCE = 2.2;
export const PAL_SHOTS_PER_SEC = 10;
export const PAL_OVERPEN = 2;
export const TORCH_HALF_ANGLE = 20;
export const TORCH_TICK = 0.2;
export const LOB_MIN_RANGE = 6;
/** Half width of a turret's box (shots hit it; robots cannot drive through it). */
export const TURRET_HALF = 0.5;

/** The Lob's rocket leaves this far above the head point. */
export const LOB_LAUNCH_Y = 0.6;

/**
 * Launch velocity of a Lob rocket from `from` at a target whose body centre is `aim`, moving at
 * `targetVel`: an arc of T = d / 18 s (0.9–3 s), leading the target by 80% of its travel in T.
 */
export function lobLaunchVelocity(from: Vec3, aim: Vec3, targetVel: Vec3): Vec3 {
  return lobLaunchVelocityInto([0, 0, 0], from, aim, targetVel);
}

/** lobLaunchVelocity written into `out` (no allocation: the client poses turret heads every frame). */
export function lobLaunchVelocityInto(out: Vec3, from: Vec3, aim: Vec3, targetVel: Vec3): Vec3 {
  const d = dist2D(from, aim);
  const T = clamp(d / 18, 0.9, 3);
  const lx = aim[0] + targetVel[0] * T * 0.8;
  const lz = aim[2] + targetVel[2] * T * 0.8;
  out[0] = (lx - from[0]) / T;
  out[1] = (aim[1] - from[1]) / T + 0.5 * GRAVITY * T;
  out[2] = (lz - from[2]) / T;
  return out;
}

function headOf(e: DeviceEntity): Vec3 {
  return [e.pos[0], e.pos[1] + TURRET_HEAD_Y, e.pos[2]];
}

/** Can turret `e` see and reach robot `r` (alive enemy, in range, not veiled, line of sight)? */
function canTarget(world: World, e: DeviceEntity, r: Robot, from: Vec3, range: number): boolean {
  if (!r.alive || r.team === e.team || isVeiledFrom(r, from)) return false;
  const aim = world.moduleBox(r, 'body').center;
  if (dist(from, aim) > range) return false;
  return world.physics.lineOfSight(from, aim, worldMask(e.team));
}

function closestEnemy(world: World, e: DeviceEntity, from: Vec3, range: number, accept: (r: Robot) => boolean = () => true): Robot | null {
  let best: Robot | null = null;
  let bestD = Infinity;
  for (const r of world.robots) {
    if (!canTarget(world, e, r, from, range) || !accept(r)) continue;
    const d = dist(from, world.moduleBox(r, 'body').center);
    if (d < bestD) {
      best = r;
      bestD = d;
    }
  }
  return best;
}

/** One Pal round: hits the first robot module, then over-penetrates robots behind it. */
function palShot(world: World, e: DeviceEntity, from: Vec3, dir: Vec3, range: number, damage: number): void {
  const hitIds = new Set<number>();
  let origin = from;
  let left = range;
  let dmg = damage;
  let anyHit = false;
  let end: Vec3 = [from[0] + dir[0] * range, from[1] + dir[1] * range, from[2] + dir[2] * range];
  const src = { robotId: e.ownerId, weaponId: e.deviceId };
  for (let n = 0; n <= PAL_OVERPEN && left > 0.05; n++) {
    const hit = world.physics.raycast(origin, dir, left, shotMask(e.team), (t) => t.kind === 'capsule' || (t.kind === 'device' && t.entityId === e.id) || (t.kind === 'part' && (hitIds.has(t.robotId) || !world.getRobot(t.robotId)?.alive)));
    if (!hit) {
      end = [origin[0] + dir[0] * left, origin[1] + dir[1] * left, origin[2] + dir[2] * left];
      break;
    }
    end = hit.point;
    if (hit.tag.kind !== 'part') {
      anyHit = resolveHit(world, hit, dmg, src) || anyHit;
      break;
    }
    const target = world.getRobot(hit.tag.robotId);
    if (target && applyDamage(world, target, hit.tag.slot, dmg, src, { pos: hit.point }) > 0) anyHit = true;
    hitIds.add(hit.tag.robotId);
    dmg *= 0.5;
    left -= hit.distance + 0.01;
    origin = [hit.point[0] + dir[0] * 0.01, hit.point[1] + dir[1] * 0.01, hit.point[2] + dir[2] * 0.01];
  }
  world.emit({ type: 'shot', robotId: e.ownerId, weapon: null, weaponId: e.deviceId, from, to: end, hit: anyHit });
}

function turretHandler(id: string): DeviceHandler {
  return {
    id,
    activate(world, robot, def) {
      const p = def.params;
      if (p.kind !== 'turret') return false;
      const pos = deployPointAhead(world, robot, TURRET_DISTANCE);
      if (!pos || !canDeployAt(world, pos)) return false;
      // The turret is solid to robots: refuse if one stands where it would appear.
      if (world.robots.some((r) => r.alive && dist2D(r.pos, pos) < TURRET_HALF + CAPSULE_RADIUS + 0.1 && Math.abs(r.pos[1] - pos[1]) < 2)) return false;
      const e = makeEntity(world, robot, id, pos, p.hp * DURABILITY_SCALE, p.duration, { cooldown: 0, target: -1, active: false });
      const collider = world.physics.createDeviceBox(e.id, [pos[0], pos[1] + 0.6, pos[2]], [TURRET_HALF, 0.6, TURRET_HALF], 0, 'sensor');
      const blocker = world.physics.createMoveBlocker(e.id, [pos[0], pos[1] + 0.6, pos[2]], [TURRET_HALF, 0.6, TURRET_HALF], 0);
      world.addDevice(e, collider, blocker);
      world.emit({ type: 'deviceUsed', robotId: robot.id, deviceId: id, entityId: e.id, pos: [...pos] as Vec3 });
      return true;
    },
    tick(world, e, dt) {
      const p = getDevice(id).params;
      if (p.kind !== 'turret') return;
      const owner = world.getRobot(e.ownerId);
      if (!owner) return;
      if (e.age < p.activationDelay) return;
      const head = headOf(e);
      if (!e.data['active']) {
        e.data['active'] = true;
        e.data['cooldown'] = 0;
        world.emit({ type: 'turretActivated', entityId: e.id, deviceId: id, pos: head });
      }
      let cd = (e.data['cooldown'] as number) - dt;

      let target: Robot | null;
      if (p.variant === 'torch') {
        // Stick with whoever triggered it while they stay in range and sight.
        const cur = world.getRobot(e.data['target'] as number);
        target = cur && canTarget(world, e, cur, head, p.range) ? cur : closestEnemy(world, e, head, p.range);
      } else if (p.variant === 'lob') {
        target = closestEnemy(world, e, head, p.range, (r) => dist2D(r.pos, e.pos) >= LOB_MIN_RANGE && !(owner.alive && dist2D(r.pos, owner.pos) < p.splashRadius + 1.5));
      } else {
        target = closestEnemy(world, e, head, p.range);
      }
      e.data['target'] = target ? target.id : -1;
      if (!target) {
        e.data['cooldown'] = Math.max(0, cd);
        return;
      }
      const aim = world.moduleBox(target, 'body').center;
      const dir = normalize(sub(aim, head));
      e.yaw = Math.atan2(dir[0], dir[2]);
      let guard = 0;
      while (cd <= 0 && guard++ < 4) {
        if (p.variant === 'pal') {
          cd += 1 / PAL_SHOTS_PER_SEC;
          palShot(world, e, head, dir, p.range, p.damage / PAL_SHOTS_PER_SEC);
        } else if (p.variant === 'torch') {
          cd += TORCH_TICK;
          fireCone({ world, robot: owner, weapon: null }, head, dir, p.range, TORCH_HALF_ANGLE, p.damage * TORCH_TICK, id);
        } else {
          cd += p.interval;
          const from: Vec3 = [head[0], head[1] + LOB_LAUNCH_Y, head[2]];
          const vel = lobLaunchVelocity(from, aim, target.vel);
          spawnProjectile(world, {
            ownerId: e.ownerId,
            team: e.team,
            weaponId: id,
            pos: from,
            vel,
            gravity: GRAVITY,
            damage: p.damage,
            splashDamage: p.splashDamage,
            splashRadius: p.splashRadius,
            maxRange: p.range * 2.5,
          });
        }
      }
      e.data['cooldown'] = cd;
    },
  };
}

export const palDevice = turretHandler('pal');
export const torchDevice = turretHandler('torch');
export const lobDevice = turretHandler('lob');
