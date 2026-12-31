// Self-effect devices (§2.6).
//  - ping: the owner's radar shows every robot (red foe, green friend, above/below arrows)
//          for `duration` s: robot.effects.ping > 0; the HUD reads status.radarContacts().
//  - veil: near-invisible for `duration` s (robot.effects.veil > 0): the client draws the
//          robot almost transparent and hides its nameplate for the enemy team; enemy bots
//          and turrets lose track of it beyond VEIL_REVEAL_DISTANCE (status.isVeiledFrom),
//          enemy radar proximity does not show it. Firing any weapon ends it
//          (weapons/index.ts payShot → `veilEnded` 'fired'); it also ends on expiry/death.

import type { Vec3 } from '../../shared/types';
import type { DeviceHandler } from './registry';

export const pingDevice: DeviceHandler = {
  id: 'ping',
  activate(world, robot, def) {
    if (def.params.kind !== 'ping') return false;
    robot.effects.ping = def.params.duration;
    world.emit({ type: 'deviceUsed', robotId: robot.id, deviceId: 'ping', entityId: null, pos: [...robot.pos] as Vec3 });
    world.emit({ type: 'statusApplied', robotId: robot.id, kind: 'ping', duration: def.params.duration, sourceId: robot.id, pos: [...robot.pos] as Vec3 });
    return true;
  },
};

export const veilDevice: DeviceHandler = {
  id: 'veil',
  activate(world, robot, def) {
    if (def.params.kind !== 'veil') return false;
    robot.effects.veil = def.params.duration;
    world.emit({ type: 'deviceUsed', robotId: robot.id, deviceId: 'veil', entityId: null, pos: [...robot.pos] as Vec3 });
    world.emit({ type: 'statusApplied', robotId: robot.id, kind: 'veil', duration: def.params.duration, sourceId: robot.id, pos: [...robot.pos] as Vec3 });
    return true;
  },
};
