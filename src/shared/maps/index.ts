// Map registry. Adding a map = add a file exporting a MapDef + one registerMap line below.

import { DRYDOCK2 } from './drydock2';
import { FOUNDRY2 } from './foundry2';
import { FROSTWORKS2 } from './frostworks2';
import { GULCH2 } from './gulch2';
import { TESTYARD } from './testyard';
import { WRENFIELD2 } from './wrenfield2';
import { snapToTerrain } from './terrain';
import type { MapDef } from './types';

export * from './types';

const maps = new Map<string, MapDef>();

/** Registers a map. A map with terrain gets its ground points snapped onto it (snapToTerrain, issue #89), wrapped by hand or not. */
export function registerMap(def: MapDef): void {
  maps.set(def.id, snapToTerrain(def));
}

export function getMap(id: string): MapDef {
  const m = maps.get(id);
  if (!m) throw new Error(`Unknown map "${id}"`);
  return m;
}

export function hasMap(id: string): boolean {
  return maps.has(id);
}

export function listMaps(): MapDef[] {
  return [...maps.values()];
}

export const DEFAULT_MAP_ID = 'foundry2';

/**
 * A map id read from a URL, storage or the network: itself when registered, else the default
 * map (saved data in the wild may still name a map that has left the game).
 */
export function mapIdOrDefault(id: string | null | undefined): string {
  return id && maps.has(id) ? id : DEFAULT_MAP_ID;
}

// --- registry lines ---
registerMap(TESTYARD);
registerMap(FOUNDRY2);
registerMap(GULCH2);
registerMap(DRYDOCK2);
registerMap(FROSTWORKS2);
registerMap(WRENFIELD2);

/**
 * The random rotation: maps the "Battle" button and online quick play may pick. Since Stage 15
 * it holds the five reworks (large, not mirrored, three levels, fairness measured); with the
 * Test Yard they are every registered map.
 */
export const BATTLE_MAP_IDS = ['foundry2', 'gulch2', 'drydock2', 'frostworks2', 'wrenfield2'] as const;

/** The registered maps of the rotation. */
export function battleMaps(): MapDef[] {
  return BATTLE_MAP_IDS.filter((id) => maps.has(id)).map((id) => maps.get(id)!);
}
