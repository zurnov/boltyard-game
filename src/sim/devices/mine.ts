// Mines (§2.6): Clamp Mine (blast), Drain Mine (empties enemy energy), Tar Mine (−50% speed
// for 5 s). Dropped on the floor under the robot; buries itself over `armTime` s (then
// `data.armed` and `data.buried` are true: the client hides it from the ENEMY team and bots
// must not see it; it stays shootable through a sensor hitbox and takes splash and cone
// damage as a single module). Triggers when a living enemy's ground point comes within
// `triggerRadius` (allies never trigger it), then affects every enemy within `effectRadius`
// with line of sight from the blast. Lasts the round; at most `maxAlive` per owner per mine
// across all mine types (placing another removes the oldest). Owner destroyed → mines deactivate (damage.ts).

import { getDevice } from '../../shared/catalog';
import { DURABILITY_SCALE } from '../../shared/constants';
import type { Vec3 } from '../../shared/types';
import { applySplash } from '../damage';
import { worldMask } from '../physics';
import type { World } from '../World';
import { canDeployAt, groundAt, makeEntity, type DeviceEntity, type DeviceHandler } from './registry';

function isMine(deviceId: string): boolean {
  try {
    return getDevice(deviceId).params.kind === 'mine';
  } catch {
    return false;
  }
}

function mineHandler(id: string): DeviceHandler {
  return {
    id,
    activate(world, robot, def) {
      const p = def.params;
      if (p.kind !== 'mine') return false;
      const g = groundAt(world, robot.pos[0], robot.pos[2], robot.pos[1], 3) ?? robot.pos;
      const pos: Vec3 = [g[0], g[1] + 0.02, g[2]];
      if (!canDeployAt(world, pos)) return false;
      // §2.6 "max 3": at most maxAlive mines per owner in total, whatever their type.
      const mine = world.devices.filter((d) => d.ownerId === robot.id && isMine(d.deviceId));
      while (mine.length >= p.maxAlive) {
        const oldest = mine.shift();
        if (oldest) world.removeDevice(oldest, false);
      }
      const e = makeEntity(world, robot, id, pos, p.hp * DURABILITY_SCALE, null, { armed: false, buried: false });
      const collider = world.physics.createDeviceBox(e.id, [pos[0], pos[1] + 0.15, pos[2]], [0.5, 0.2, 0.5], 0, 'sensor');
      world.addDevice(e, collider);
      world.emit({ type: 'deviceUsed', robotId: robot.id, deviceId: id, entityId: e.id, pos: [...pos] as Vec3 });
      return true;
    },
    tick(world: World, e: DeviceEntity) {
      const p = getDevice(id).params;
      if (p.kind !== 'mine') return;
      if (!e.data['armed']) {
        if (e.age >= p.armTime) {
          e.data['armed'] = true;
          e.data['buried'] = true;
          world.emit({ type: 'mineArmed', entityId: e.id, deviceId: id, team: e.team, pos: [...e.pos] as Vec3 });
        }
        return;
      }
      const triggered = world.robots.some(
        (r) => r.alive && r.team !== e.team && Math.hypot(r.pos[0] - e.pos[0], r.pos[2] - e.pos[2]) <= p.triggerRadius && Math.abs(r.pos[1] - e.pos[1]) < 2,
      );
      if (!triggered) return;
      const at: Vec3 = [e.pos[0], e.pos[1] + 0.6, e.pos[2]];
      world.removeDevice(e, true);
      world.emit({ type: 'mineTriggered', entityId: e.id, deviceId: id, pos: at });
      world.emit({ type: 'explosion', pos: at, radius: p.effectRadius, sourceId: e.ownerId, weaponId: id });
      if (p.effect === 'blast') {
        applySplash(world, at, p.effectRadius, p.damage, { robotId: e.ownerId, weaponId: id });
        return;
      }
      for (const r of world.robots) {
        if (!r.alive || r.team === e.team) continue;
        const body = world.moduleBox(r, 'body').center;
        if (Math.hypot(r.pos[0] - at[0], r.pos[1] - e.pos[1], r.pos[2] - at[2]) > p.effectRadius) continue;
        if (!world.physics.lineOfSight(at, body, worldMask(e.team))) continue;
        if (p.effect === 'drain') {
          r.energy = 0;
          r.sinceEnergyUse = 0; // regen restarts after the usual delay
          world.emit({ type: 'statusApplied', robotId: r.id, kind: 'drain', duration: 0, sourceId: e.ownerId, pos: body });
        } else {
          r.effects.slowTime = p.slowTime;
          r.effects.slowMult = p.slowMult;
          world.emit({ type: 'statusApplied', robotId: r.id, kind: 'tar', duration: p.slowTime, sourceId: e.ownerId, pos: body });
        }
      }
    },
  };
}

export const clampMineDevice = mineHandler('mine');
export const drainMineDevice = mineHandler('drainmine');
export const tarMineDevice = mineHandler('tarmine');
