// Mode registry. To add a mode: write a file exporting a Mode class (extend BaseMode), then
// add one registerMode line below. World.create({ mode: id }) looks modes up here.

import type { MapDef } from '../../shared/maps/types';
import { BatteriesMode } from './batteries';
import { BombsMode } from './bombs';
import { BootcampMode } from './bootcamp';
import { HoldMode, mapHasHoldPoint } from './hold';
import { RangeMode } from './range';
import { TdmMode } from './tdm';
import type { Mode } from './types';

export type { BotRole, BotTask, Mode, ModeMessage, ModePhase, ModeState, Objective } from './types';
export { aliveCounts, BaseMode } from './types';

export interface ModeInfo {
  id: string;
  name: string;
  description: string;
  create: () => Mode;
  /** Optional: whether a map can run this mode (default: every map). */
  fits?: (map: MapDef) => boolean;
}

const modes = new Map<string, ModeInfo>();

export function registerMode(info: ModeInfo): void {
  modes.set(info.id, info);
}

export function hasMode(id: string): boolean {
  return modes.has(id);
}

export function listModes(): ModeInfo[] {
  return [...modes.values()];
}

export function getModeInfo(id: string): ModeInfo | undefined {
  return modes.get(id);
}

export function createMode(id: string): Mode {
  const m = modes.get(id);
  if (!m) throw new Error(`Unknown mode "${id}" (registered: ${[...modes.keys()].join(', ')})`);
  return m.create();
}

/** Whether a mode can run on a map (pickers and the server offer only modes that fit). Unknown mode = false. */
export function modeFitsMap(id: string, map: MapDef): boolean {
  const m = modes.get(id);
  return !!m && (m.fits?.(map) ?? true);
}

/** The maps of `maps` that mode `id` can run on (in the same order). */
export function mapsForMode<M extends MapDef>(id: string, maps: readonly M[]): M[] {
  return maps.filter((m) => modeFitsMap(id, m));
}

/**
 * A random battle (the Battle button, quick play): a mode of `modeIds` that fits at least one of
 * `maps`, then a map it fits. `random` returns [0, 1). Null when no mode fits any map.
 */
export function pickBattle<M extends MapDef>(modeIds: readonly string[], maps: readonly M[], random: () => number): { mode: string; map: M } | null {
  const modes = modeIds.filter((id) => mapsForMode(id, maps).length > 0);
  if (!modes.length) return null;
  const pick = <T>(a: readonly T[]): T => a[Math.min(a.length - 1, Math.floor(random() * a.length))]!;
  const mode = pick(modes);
  return { mode, map: pick(mapsForMode(mode, maps)) };
}

export const DEFAULT_MODE_ID = 'tdm';

// Descriptions name keys by token ({action:interact}, {action:pause}), never by letter: the
// client fills them for the player's bindings and device (client/prompts.ts fillPrompts, issue #64).

// --- registry lines ---
registerMode({
  id: 'tdm',
  name: 'Team Deathmatch',
  description: 'Destroy the whole enemy team. One life, no respawn.',
  create: () => new TdmMode(),
});
registerMode({
  id: 'batteries',
  name: 'Battery Run',
  description: 'Steal the enemy battery and bring it to your base, twice. Eliminating the enemy team also wins.',
  create: () => new BatteriesMode(),
});
registerMode({
  id: 'bombs',
  name: 'Bomb Squad',
  description: 'Carry your bomb to the enemy base and plant it (hold {action:interact} 3 s); it blows in 40 s unless defused (hold {action:interact} 5 s). Eliminating the enemy team also wins.',
  create: () => new BombsMode(),
});
registerMode({
  id: 'range',
  name: 'Test Yard',
  description: 'Practice range: target dummies rebuild themselves. Use with the testyard map.',
  create: () => new RangeMode(),
});
registerMode({
  id: 'bootcamp',
  name: 'Boot camp',
  // shown under FIGHT when Boot camp starts (issue #22: the Test Yard with guided steps; testyard map only)
  description: 'Learn the basics, one step at a time. {action:pause} pauses; you can skip at any point.',
  create: () => new BootcampMode(),
  fits: (map) => map.id === 'testyard',
});
registerMode({
  id: 'hold',
  name: 'King of the Yard',
  description: 'Hold the point in the middle: more robots on it scores a point a second. First to 60 wins (or the higher score at time-up); eliminating the enemy team also wins.',
  create: () => new HoldMode(),
  fits: mapHasHoldPoint,
});

/** Modes the random "Battle" button may pick (the range is not a battle); paired only with maps they fit (pickBattle). */
export const BATTLE_MODE_IDS = ['tdm', 'batteries', 'bombs', 'hold'] as const;
