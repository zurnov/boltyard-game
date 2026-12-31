// Devices (PLAN.md §2.6): weight 8, +20 body durability each, energy cost + cooldown.
// HP values are before DURABILITY_SCALE.

import { DEVICE_BODY_BONUS, DEVICE_WEIGHT } from '../constants';
import type { DeviceDef, DeviceParams } from './types';

function device(id: string, name: string, energy: number, cooldown: number, params: DeviceParams, price: number, unlockLevel: number, description: string): DeviceDef {
  return { category: 'device', id, name, energy, cooldown, params, price, unlockLevel, description, weight: DEVICE_WEIGHT, durability: DEVICE_BODY_BONUS };
}

const mine = (effect: 'blast' | 'drain' | 'tar', effectRadius: number): DeviceParams => ({
  kind: 'mine',
  effect,
  armTime: 1.5,
  triggerRadius: 2.5,
  effectRadius,
  damage: effect === 'blast' ? 90 : 0,
  slowMult: 0.5,
  slowTime: 5,
  maxAlive: 3,
  hp: 30,
});

const turret = (variant: 'pal' | 'torch' | 'lob', range: number, damage: number, splashDamage = 0, splashRadius = 0, interval = 0): DeviceParams => ({
  kind: 'turret',
  variant,
  activationDelay: 2,
  range,
  damage,
  splashDamage,
  splashRadius,
  interval,
  hp: 150,
  // §2: 25 s. Stage 5 QA round 2: 16 s — bots never shoot turrets, so a turret always
  // ran its full life and made a quarter to a third of its owner's damage (Warden, Bastion).
  duration: 16,
});

export const DEVICES: readonly DeviceDef[] = [
  device('mine', 'Clamp Mine', 30, 15, mine('blast', 4), 300, 1, 'Buries itself, then bites enemies that come within 2.5 m.'),
  device('drainmine', 'Drain Mine', 30, 18, mine('drain', 5), 900, 6, 'Buried mine that empties nearby enemy batteries.'),
  device('tarmine', 'Tar Mine', 30, 18, mine('tar', 5), 900, 5, 'Buried mine that halves nearby enemy speed for 5 s.'),
  device('pal', 'Pal Turret', 40, 40, turret('pal', 35, 20), 1500, 8, 'Little gun turret that shoots the closest enemy.'),
  device('torch', 'Torch Turret', 40, 40, turret('torch', 10, 30), 1400, 9, 'Close-range flame turret.'),
  device('lob', 'Lob Turret', 40, 45, turret('lob', 70, 30, 12, 3, 2), 1700, 11, 'Long-range rocket turret.'),
  device('bulkhead', 'Bulkhead', 35, 30, { kind: 'bulkhead', width: 6, height: 3, distance: 4, hp: 400, duration: 12 }, 1200, 7, 'Wall that blocks enemies; allies pass through.'),
  device('ping', 'Ping', 20, 20, { kind: 'ping', duration: 6 }, 600, 3, 'Shows every robot on your radar for 6 s.'),
  device('veil', 'Veil', 40, 35, { kind: 'veil', duration: 8 }, 1600, 12, 'Near-invisible for 8 s. Firing ends it.'),
];
