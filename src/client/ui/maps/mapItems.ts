// The maps a player can choose from, as the pickers show them (the online lobby's map pool,
// Custom battle's map list): id, name, theme, size in metres and the heights of its levels,
// all read from the MapDef so they follow the maps as they are reworked. No DOM here.

import { BATTLE_MAP_IDS, getMap, listMaps, type MapDef } from '../../../shared/maps';
import { NON_LOBBY_MAPS } from '../../../shared/net/lobby';

/** Maps that are not arenas for the Battle button / Custom battle list. */
export const NON_ARENA_MAPS = new Set(['testyard']);

export interface MapItem {
  id: string;
  name: string;
  /** Theme as shown to players ("Ironworks", "Test yard"). */
  theme: string;
  /** Playable size in metres, [x, z]. */
  size: [number, number];
  /** Floor height of each level, lowest first, rounded to metres (0 is the ground). */
  levels: number[];
}

const THEME_LABEL: Record<string, string> = { testyard: 'Test yard' };
const themeLabel = (t: string): string => THEME_LABEL[t] ?? t.charAt(0).toUpperCase() + t.slice(1);

/** Below this a height is the lower level; at or above UPPER it is the upper level. */
const LOWER = -1;
const UPPER = 2.5;

/**
 * The heights a robot can stand on, one per level (lower / ground / upper): read from what
 * links the levels (ramp ends, lift stops, jump pads, perches) and from sunk floors (pits).
 * The lower level is its deepest point, the upper its highest.
 */
function levels(def: MapDef): number[] {
  const hs: number[] = [];
  for (const p of def.primitives) {
    const top = p.pos[1] + p.size[1] / 2;
    if (p.kind === 'ramp' && p.material !== 'roof') hs.push(top - p.size[1], top); // gable roofs are `roof` ramps (InteriorDef)
    else if (p.solid !== false && top < LOWER && p.size[0] * p.size[2] >= 36) hs.push(top);
  }
  for (const e of def.elevators ?? []) hs.push(e.pos[1], e.pos[1] + e.rise);
  for (const j of def.jumpPads ?? []) hs.push(j.pos[1], j.target[1]);
  for (const p of def.perches ?? []) hs.push(p[1]);
  const low = Math.min(0, ...hs);
  const high = Math.max(0, ...hs);
  return [...(low < LOWER ? [Math.round(low)] : []), 0, ...(high >= UPPER ? [Math.round(high)] : [])];
}

export function mapItem(def: MapDef): MapItem {
  const b = def.bounds;
  return { id: def.id, name: def.name, theme: themeLabel(def.theme), size: [b.maxX - b.minX, b.maxZ - b.minZ], levels: levels(def) };
}

/** Registered maps not in `skip`: the rotation first, then the rest in registry order. */
function rotationFirst(skip: ReadonlySet<string>): MapItem[] {
  const all = listMaps().filter((m) => !skip.has(m.id));
  const rot = new Set<string>(BATTLE_MAP_IDS);
  return [...BATTLE_MAP_IDS.filter((id) => all.some((m) => m.id === id)).map((id) => getMap(id)), ...all.filter((m) => !rot.has(m.id))].map(mapItem);
}

// Worked out once, when a picker first asks (the registry is complete once the maps load). The
// performance mark lets scripts/thumb-shots.mjs check that this never happens at boot.
let lobbyItems: MapItem[] | null = null;
let customItems: MapItem[] | null = null;
function rotationFirstOnce(skip: ReadonlySet<string>): MapItem[] {
  globalThis.performance?.mark?.('boltyard:map-items');
  return rotationFirst(skip);
}

/** Maps a lobby may pick: the rotation first, then the rest. */
export const lobbyMapItems = (): MapItem[] => (lobbyItems ??= rotationFirstOnce(NON_LOBBY_MAPS));

/** Maps Custom battle offers: every registered arena, in the same order as the lobby. */
export const customMapItems = (): MapItem[] => (customItems ??= rotationFirstOnce(NON_ARENA_MAPS));
