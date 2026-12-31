// Bulkhead (§2.6): a wide wall `distance` m ahead of the upper body, `hp` (scaled), lasts
// `duration`. It is a TEAM SHIELD collider: it blocks enemy shots, enemy projectiles, enemy
// splash (line of sight) and enemy robots, while the owner's allies shoot and walk straight
// through (physics shieldGroup). Damage rules: direct hits damage it; splash does not (a
// shield takes only the direct-hit damage); an enemy cone counts it as one module. It cannot
// be placed through a wall, on a jump pad / elevator, or on top of an enemy robot.

import { CAPSULE_RADIUS, DURABILITY_SCALE } from '../../shared/constants';
import { rotateYaw, sub } from '../../shared/math';
import type { Vec3 } from '../../shared/types';
import { canDeployAt, deployPointAhead, makeEntity, type DeviceHandler } from './registry';

export const BULKHEAD_THICKNESS = 0.6;

export const bulkheadDevice: DeviceHandler = {
  id: 'bulkhead',
  activate(world, robot, def) {
    const p = def.params;
    if (p.kind !== 'bulkhead') return false;
    const pos = deployPointAhead(world, robot, p.distance);
    if (!pos || !canDeployAt(world, pos)) return false;
    const yaw = robot.upperYaw;
    // Never trap an enemy inside the wall.
    const blocked = world.robots.some((r) => {
      if (!r.alive || r.team === robot.team) return false;
      const l = rotateYaw(sub(r.pos, pos), -yaw);
      return Math.abs(l[0]) < p.width / 2 + CAPSULE_RADIUS && Math.abs(l[2]) < BULKHEAD_THICKNESS / 2 + CAPSULE_RADIUS && Math.abs(l[1]) < p.height + 1;
    });
    if (blocked) return false;
    const e = makeEntity(world, robot, 'bulkhead', pos, p.hp * DURABILITY_SCALE, p.duration, { width: p.width, height: p.height });
    const center: Vec3 = [pos[0], pos[1] + p.height / 2, pos[2]];
    const collider = world.physics.createDeviceBox(e.id, center, [p.width / 2, p.height / 2, BULKHEAD_THICKNESS / 2], yaw, robot.team);
    world.addDevice(e, collider);
    world.emit({ type: 'deviceUsed', robotId: robot.id, deviceId: 'bulkhead', entityId: e.id, pos: [...pos] as Vec3 });
    return true;
  },
};
