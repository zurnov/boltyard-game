// Shells, batteries and heads (PLAN.md §2.6).

import type { BatteryDef, HeadDef, PartClass, ShellDef } from './types';

function shell(
  id: string,
  name: string,
  cls: PartClass,
  arms: 2 | 4,
  durability: number,
  weight: number,
  price: number,
  unlockLevel: number,
  description: string,
  batterySlots: 1 | 2 = arms === 4 ? 2 : 1,
): ShellDef {
  return { category: 'shell', id, name, cls, arms, batterySlots, deviceSlots: 2, durability, weight, price, unlockLevel, description };
}

export const SHELLS: readonly ShellDef[] = [
  shell('tin', 'Tin', 'L', 2, 165, 40, 350, 1, 'A light can with two arms.'),
  shell('octo', 'Octo', 'L', 4, 74, 195, 1600, 6, 'Four arms on a flimsy light frame.'),
  shell('keg', 'Keg', 'M', 2, 190, 100, 1400, 5, 'Sturdy barrel-shaped body, two arms.'),
  shell('quad', 'Quad', 'M', 4, 74, 260, 3000, 10, 'Four arms, two batteries, thin plating.'),
  shell('vault', 'Vault', 'H', 2, 185, 160, 3200, 12, 'Armoured strongbox with two arms.'),
  shell('fortress', 'Fortress', 'H', 4, 92, 340, 5200, 16, 'Heavy four-armed gun platform.'),
  // Stage 7 (§2.6b): two arms, two battery slots — the energy-weapon bodies.
  shell('crate', 'Crate', 'L', 2, 140, 70, 1300, 7, 'Slatted cargo crate with room for two batteries.', 2),
  shell('boiler', 'Boiler', 'M', 2, 165, 135, 2600, 11, 'Riveted boiler drum; two arms, two batteries.', 2),
  shell('citadel', 'Citadel', 'H', 2, 175, 200, 4400, 15, 'Armoured keep with a double battery bay.', 2),
];

function battery(id: string, name: string, capacity: number, regen: number, price: number, unlockLevel: number, description: string): BatteryDef {
  return { category: 'battery', id, name, capacity, regen, price, unlockLevel, description, durability: 0, weight: 10 };
}

export const BATTERIES: readonly BatteryDef[] = [
  battery('cell', 'Cell', 100, 8, 150, 1, 'Balanced battery.'),
  battery('tank', 'Tank', 160, 5, 600, 3, 'Big capacity, slow to refill.'),
  battery('dynamo', 'Dynamo', 60, 14, 600, 3, 'Small but refills fast.'),
];

function head(id: string, name: string, durability: number, price: number, unlockLevel: number, description: string): HeadDef {
  return { category: 'head', id, name, durability, weight: 10, price, unlockLevel, description };
}

export const HEADS: readonly HeadDef[] = [
  head('bucket', 'Bucket', 60, 100, 1, 'A bucket with eye-holes. It works.'),
  head('visor', 'Visor', 80, 500, 2, 'Wide slit visor.'),
  head('lantern', 'Lantern', 80, 500, 4, 'Round glass head with a glowing core.'),
  head('periscope', 'Periscope', 80, 500, 6, 'Tall optic on a stalk.'),
  // Stage 7 (§2.6b): looks only.
  head('kettle', 'Kettle', 80, 550, 3, 'A dented kettle with a whistle for a nose.'),
  head('goggles', 'Goggles', 80, 550, 7, 'Big round welding goggles on a stubby neck.'),
  head('beacon', 'Beacon', 80, 650, 10, 'Rotating warning lamp in a wire cage.'),
];
