// Test maps that are never registered by default (so never in the rotation, the pickers, lobbies
// or the server's lists), registered on demand by id: the page does it for `?map=<id>` (boot.ts),
// tools and tests import the map itself. Issue #89: Terrain Lab. Issue #91: the Gulch on sculpted
// terrain (`gulch3`), a blockout the owner plays before it may replace the live Gulch.

import { GULCH3 } from './gulch3';
import { hasMap, listMaps, registerMap } from './index';
import { TERRAINLAB } from './terrainlab';
import type { MapDef } from './types';

const DEV_MAPS: Record<string, MapDef> = { [TERRAINLAB.id]: TERRAINLAB, [GULCH3.id]: GULCH3 };

/** Whether `id` names a dev map (registered on demand, never in the rotation). */
export const isDevMap = (id: string): boolean => Object.hasOwn(DEV_MAPS, id);

/** Registers the dev map with this id (once); true when `id` names one. */
export function registerDevMap(id: string | null | undefined): boolean {
  const def = id ? DEV_MAPS[id] : undefined;
  if (!def) return false;
  if (!hasMap(def.id)) registerMap(def);
  return true;
}

/** Every map with terrain, registered or a dev map, by id (issue #92: tests, `npm run bake:terrain`). */
export function terrainMaps(): MapDef[] {
  const byId = new Map<string, MapDef>();
  for (const m of [...listMaps(), ...Object.values(DEV_MAPS)]) if (m.terrain && !byId.has(m.id)) byId.set(m.id, m);
  return [...byId.values()];
}
