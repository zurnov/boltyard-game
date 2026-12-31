// Rank-matched bot builds (§2.10: "Bots in your match are built to your rank").
// A preset is scaled to an exact robot rank (shared/loadout robotRank) by keeping or dropping
// devices and giving every part an upgrade level around a base level, then checking the
// rank. Presets whose weapon count alone exceeds the rank are skipped. Deterministic for a
// given Rng state.

import { findPart } from '../../shared/catalog';
import { maxUpgradeLevel } from '../../shared/economy';
import { cloneLoadout, robotRank, validateLoadout } from '../../shared/loadout';
import type { Rng } from '../../shared/rng';
import type { Loadout } from '../../shared/types';
import { listBotPresets, type BotPreset } from './presets';

export const MIN_RANK = 1;
export const MAX_RANK = 7;

function partIds(l: Loadout): string[] {
  return [
    l.chassis.frame,
    l.chassis.engine,
    l.body.shell,
    ...l.body.batteries,
    l.head,
    ...l.weapons.flatMap((w) => (w ? [w.mechanism, ...w.barrels] : [])),
    ...l.devices.filter((d): d is string => !!d),
  ];
}

/** Highest store unlock level among a preset's parts ("tier": what a player could own by then). */
export function presetPartLevel(p: BotPreset): number {
  return Math.max(1, ...partIds(p.loadout).map((id) => findPart(id)?.unlockLevel ?? 1));
}

/** Lowest rank a preset can be built at (no upgrades, no devices). */
export function presetMinRank(p: BotPreset): number {
  const l = cloneLoadout(p.loadout);
  l.devices = [null, null];
  l.upgrades = {};
  return robotRank(l);
}

/**
 * The preset's loadout scaled to exactly `rank`, or null if impossible. Upgrade levels vary
 * ±1 per part around a base level so bots at the same rank are not identical.
 */
export function rankedLoadout(base: Loadout, rank: number, rng: Rng): Loadout | null {
  const target = Math.max(MIN_RANK, Math.min(MAX_RANK, Math.round(rank)));
  const devs = base.devices.filter((d): d is string => !!d);
  for (let keep = devs.length; keep >= 0; keep--) {
    for (let lvl = 0; lvl <= 10; lvl++) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const l = cloneLoadout(base);
        let left = keep;
        l.devices = l.devices.map((d) => (d && left-- > 0 ? d : null));
        const up: Record<string, number> = {};
        for (const id of partIds(l)) {
          const max = maxUpgradeLevel(id);
          const baseLvl = max === 10 ? lvl : Math.round((lvl * max) / 10);
          const jitter = lvl === 0 || attempt === 0 ? 0 : rng.int(-1, 1);
          const v = Math.max(0, Math.min(max, baseLvl + jitter));
          if (v > 0) up[id] = Math.max(up[id] ?? 0, v);
        }
        l.upgrades = up;
        if (robotRank(l) === target && validateLoadout(l).ok) return l;
      }
    }
  }
  return null;
}

export interface RankedBuild {
  preset: BotPreset;
  loadout: Loadout;
}

/**
 * `count` varied builds at exactly `rank`: presets that can reach the rank are shuffled and
 * dealt without repeats until the list runs out (then it reshuffles). `maxPartLevel` limits
 * presets to parts unlocked by that player level.
 */
export function rankedBuilds(rank: number, count: number, rng: Rng, maxPartLevel?: number): RankedBuild[] {
  const target = Math.max(MIN_RANK, Math.min(MAX_RANK, Math.round(rank)));
  const ok = listBotPresets().filter((p) => presetMinRank(p) <= target);
  // Tier cap (Stage 5): bots facing a new player only use parts such a player could own,
  // widening to the lowest tiers available if the cap leaves fewer than 3 presets.
  let tiered = ok;
  if (maxPartLevel !== undefined) {
    tiered = ok.filter((p) => presetPartLevel(p) <= maxPartLevel);
    if (tiered.length < 3) tiered = [...ok].sort((a, b) => presetPartLevel(a) - presetPartLevel(b)).slice(0, 3);
  }
  const pool = tiered.length ? tiered : listBotPresets();
  const out: RankedBuild[] = [];
  let deck: BotPreset[] = [];
  let guard = 0;
  while (out.length < count && guard++ < count * 20) {
    if (deck.length === 0) deck = shuffle([...pool], rng);
    const p = deck.pop()!;
    const l = rankedLoadout(p.loadout, target, rng);
    if (l) out.push({ preset: p, loadout: l });
  }
  return out;
}

function shuffle<T>(a: T[], rng: Rng): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
