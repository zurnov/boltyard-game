// Scenery pipeline entry (Stage 11): which models a map needs and loading them before the
// battle view is built (Game.ts calls this behind the match loading screen).

import type { MapDef } from '../../../../shared/maps/types';
import { modelsFor } from './catalog';
import { MODELS } from './models';

/** Model ids the map's props need (empty for maps that use none). */
export function modelsForMap(map: MapDef): string[] {
  return modelsFor((map.props ?? []).map((p) => p.kind));
}

/** Load the map's models (cached for the session). Never throws; failures fall back to code. */
export async function prepareScenery(map: MapDef, progress?: (done: number, total: number) => void): Promise<void> {
  const ids = modelsForMap(map);
  if (!ids.length) return;
  await MODELS.preload(ids, progress);
}

export { MODELS } from './models';
