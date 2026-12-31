// Parts catalogue (PLAN.md §2.6). Part ids are unique across ALL categories, so an id alone
// identifies a part (inventory, upgrades, mesh builders). Adding a part = one record in the
// matching data file.

import { BATTERIES, HEADS, SHELLS } from './bodyParts';
import { ENGINES, FRAMES } from './chassisParts';
import { DEVICES } from './devices';
import type {
  BarrelDef,
  BatteryDef,
  DeviceDef,
  EngineDef,
  FrameDef,
  HeadDef,
  MechanismDef,
  PartCategory,
  PartDef,
  ShellDef,
} from './types';
import { BARRELS, MECHANISMS } from './weaponParts';

export * from './types';
export { BARRELS, BATTERIES, DEVICES, ENGINES, FRAMES, HEADS, MECHANISMS, SHELLS };

const ALL: readonly PartDef[] = [...FRAMES, ...ENGINES, ...SHELLS, ...BATTERIES, ...HEADS, ...MECHANISMS, ...BARRELS, ...DEVICES];
const byId = new Map<string, PartDef>();
for (const p of ALL) {
  if (byId.has(p.id)) throw new Error(`Duplicate part id "${p.id}"`);
  byId.set(p.id, p);
}

function getAs<C extends PartCategory>(id: string, category: C): Extract<PartDef, { category: C }> {
  const p = byId.get(id);
  if (!p || p.category !== category) throw new Error(`Unknown ${category} id "${id}"`);
  return p as Extract<PartDef, { category: C }>;
}

export const getFrame = (id: string): FrameDef => getAs(id, 'frame');
export const getEngine = (id: string): EngineDef => getAs(id, 'engine');
export const getShell = (id: string): ShellDef => getAs(id, 'shell');
export const getBattery = (id: string): BatteryDef => getAs(id, 'battery');
export const getHead = (id: string): HeadDef => getAs(id, 'head');
export const getMechanism = (id: string): MechanismDef => getAs(id, 'mechanism');
export const getBarrel = (id: string): BarrelDef => getAs(id, 'barrel');
export const getDevice = (id: string): DeviceDef => getAs(id, 'device');

/** True when `id` exists and (optionally) belongs to `category`. */
export function isPart(id: string, category?: PartCategory): boolean {
  const p = byId.get(id);
  return !!p && (category === undefined || p.category === category);
}

export function findPart(id: string): PartDef | undefined {
  return byId.get(id);
}

/** Every part in the game (garage lists, store, ownership). */
export function allParts(): readonly PartDef[] {
  return ALL;
}

export function partsOf<C extends PartCategory>(category: C): Extract<PartDef, { category: C }>[] {
  return ALL.filter((p) => p.category === category) as Extract<PartDef, { category: C }>[];
}

/** Upgrade component type per part category (§2.10). */
export type ComponentType = 'gears' | 'plates' | 'coils' | 'chips' | 'circuits';
export const COMPONENT_TYPES: readonly ComponentType[] = ['gears', 'plates', 'coils', 'chips', 'circuits'];
export const COMPONENT_FOR: Record<PartCategory, ComponentType> = {
  frame: 'gears',
  engine: 'gears',
  shell: 'plates',
  battery: 'plates',
  mechanism: 'coils',
  barrel: 'coils',
  head: 'chips',
  device: 'circuits',
};

/** Parts (with counts) owned by a fresh profile: exactly what the starter robot uses (§2.10). */
export const STARTER_INVENTORY: Readonly<Record<string, number>> = {
  scoot: 1,
  stocker: 1,
  tin: 1,
  cell: 1,
  bucket: 1,
  grip: 2,
  rivet: 2,
  mine: 1,
};
export const STARTER_CREDITS = 1500;
