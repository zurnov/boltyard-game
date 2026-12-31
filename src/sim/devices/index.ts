// Device system entry: registers built-in devices, handles Q/E activation (energy cost +
// cooldown, §2.6) and ticks live device entities.

import { getDevice } from '../../shared/catalog';
import type { InputFrame } from '../../shared/types';
import type { Robot } from '../Robot';
import { noteAction, spendEnergy } from '../status';
import type { World } from '../World';
import { bulkheadDevice } from './bulkhead';
import { clampMineDevice, drainMineDevice, tarMineDevice } from './mine';
import { getDeviceHandler, registerDevice } from './registry';
import { pingDevice, veilDevice } from './self';
import { lobDevice, palDevice, torchDevice } from './turret';

export { canDeployAt, getDeviceHandler, registerDevice, registeredDevices } from './registry';
export type { DeviceEntity, DeviceHandler } from './registry';

// --- registry lines (one per device) ---
registerDevice(clampMineDevice);
registerDevice(drainMineDevice);
registerDevice(tarMineDevice);
registerDevice(palDevice);
registerDevice(torchDevice);
registerDevice(lobDevice);
registerDevice(bulkheadDevice);
registerDevice(pingDevice);
registerDevice(veilDevice);

/** Try to use device slot i now. Returns true when it was used. */
export function useDevice(world: World, r: Robot, i: number): boolean {
  const id = r.loadout.devices[i];
  if (!id || (r.deviceCooldowns[i] ?? 0) > 0) return false;
  const def = getDevice(id);
  if (r.energy + 1e-9 < def.energy) return false;
  const h = getDeviceHandler(id);
  if (!h || !h.activate(world, r, def)) return false;
  spendEnergy(r, def.energy);
  noteAction(r);
  r.deviceCooldowns[i] = def.cooldown * (r.stats.deviceCooldownMult[i] ?? 1);
  return true;
}

/** Device cooldowns tick; Q/E (device1/device2) presses activate devices. */
export function tickRobotDevices(world: World, r: Robot, input: InputFrame, dt: number, canAct: boolean): void {
  for (let i = 0; i < r.deviceCooldowns.length; i++) {
    if (r.deviceCooldowns[i]! > 0) r.deviceCooldowns[i] = Math.max(0, r.deviceCooldowns[i]! - dt);
  }
  if (!r.alive || !canAct) return;
  if (input.device1 && !r.prevInput.device1) pressDevice(world, r, 0);
  if (input.device2 && !r.prevInput.device2) pressDevice(world, r, 1);
}

/** A Q/E press: use the device, or tell the player why not (deviceDenied). */
function pressDevice(world: World, r: Robot, i: number): void {
  const id = r.loadout.devices[i];
  if (!id) return;
  if (useDevice(world, r, i)) return;
  const reason = (r.deviceCooldowns[i] ?? 0) > 0 ? 'cooldown' : r.energy + 1e-9 < getDevice(id).energy ? 'energy' : 'placement';
  world.emit({ type: 'deviceDenied', robotId: r.id, slot: i, deviceId: id, reason });
}

export function tickDeviceEntities(world: World, dt: number): void {
  for (const e of [...world.devices]) {
    if (!world.devices.includes(e)) continue;
    e.age += dt;
    if (e.ttl !== null && e.age >= e.ttl) {
      world.removeDevice(e, false);
      continue;
    }
    getDeviceHandler(e.deviceId)?.tick?.(world, e, dt);
  }
}
