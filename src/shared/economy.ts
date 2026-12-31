// Pure economy formulas (PLAN.md §2.10). No state: the profile (client) and results screen
// call these. SHARED FILE: keep edits small and additive.

import { COMPONENT_FOR, findPart, type ComponentType, type PartDef } from './catalog';
import type { Loadout, ModuleSlot } from './types';
import { weaponSlot } from './types';

// ------------------------------------------------------------------ rewards

export const CREDITS_PER_DAMAGE = 1 / 4;
export const CREDITS_PER_KILL = 30;
export const CREDITS_PER_OBJECTIVE = 100;
export const CREDITS_FOR_WIN = 100;
/** Reward multiplier per robot rank above 1 ("bigger rewards at higher robot rank"). */
export const RANK_REWARD_STEP = 0.1;

export interface MatchPerformance {
  damage: number;
  kills: number;
  objectiveActions: number;
  won: boolean;
  /** Robot rank 1..7. */
  rank: number;
}

export function rankRewardMult(rank: number): number {
  return 1 + RANK_REWARD_STEP * (Math.max(1, Math.min(7, Math.round(rank))) - 1);
}

/**
 * Battle score: damage, kills, objectives and the win, scaled by robot rank. XP = score (§2.10).
 */
export function matchScore(p: MatchPerformance): number {
  const base =
    Math.floor(Math.max(0, p.damage) * CREDITS_PER_DAMAGE) +
    CREDITS_PER_KILL * p.kills +
    CREDITS_PER_OBJECTIVE * p.objectiveActions +
    (p.won ? CREDITS_FOR_WIN : 0);
  return Math.round(base * rankRewardMult(p.rank));
}

/**
 * Stage 7 "no repairs": robots come back from every battle intact and loaded, so the ~250
 * credits a battle that used to go on repairs and ammo is gone from the economy. Credits are
 * 80% of the battle score minus a flat 150, never less than 25 — the old repair + ammo bill
 * was roughly flat, so this keeps net income (and purchase pacing) where it was across the
 * whole range of scores, and every battle, even a loss with no damage, pays something.
 */
export const CREDIT_SHARE = 0.8;
export const CREDIT_OFFSET = 150;
export const MIN_BATTLE_CREDITS = 25;

/** Credits earned for one battle (never negative; at least MIN_BATTLE_CREDITS). */
export function matchCredits(p: MatchPerformance): number {
  return Math.max(MIN_BATTLE_CREDITS, Math.round(matchScore(p) * CREDIT_SHARE) - CREDIT_OFFSET);
}

/** XP = battle score (unchanged by the Stage 7 credit share, so levels arrive as before). */
export function matchXp(p: MatchPerformance): number {
  return matchScore(p);
}

/** Components dropped after a match: 2–3 on a loss/draw, 3–5 on a win. `roll` in [0, 1). */
export function componentDropCount(won: boolean, roll: number): number {
  const r = Math.max(0, Math.min(0.999999, roll));
  return won ? 3 + Math.floor(r * 3) : 2 + Math.floor(r * 2);
}

// ------------------------------------------------------------------ player level

export const MAX_PLAYER_LEVEL = 30;

/** XP curve step: reaching level n needs XP_CURVE·(n−1)·n in total (Stage 5: 150 → 90, so a
 * level — and new parts in the Store — arrives every one to three battles up to level 10). */
export const XP_CURVE = 90;

/** Total XP needed to reach `level` (level 1 needs 0). */
export function xpForLevel(level: number): number {
  const n = Math.max(1, Math.min(MAX_PLAYER_LEVEL, Math.floor(level)));
  return XP_CURVE * (n - 1) * n;
}

export function levelFromXp(xp: number): number {
  let lvl = 1;
  while (lvl < MAX_PLAYER_LEVEL && xp >= xpForLevel(lvl + 1)) lvl++;
  return lvl;
}

// ------------------------------------------------------------------ store

export const SELL_FRACTION = 0.5;

export function sellPrice(partId: string): number {
  const p = findPart(partId);
  return p ? Math.floor(p.price * SELL_FRACTION) : 0;
}

/** Part ids that make up each module slot of a loadout (devices count toward the body). */
export function moduleParts(l: Loadout): Partial<Record<ModuleSlot, string[]>> {
  const out: Partial<Record<ModuleSlot, string[]>> = {
    chassis: [l.chassis.frame, l.chassis.engine],
    body: [l.body.shell, ...l.body.batteries, ...l.devices.filter((d): d is string => !!d)],
    head: [l.head],
  };
  l.weapons.forEach((w, i) => {
    if (w) out[weaponSlot(i)] = [w.mechanism, ...w.barrels];
  });
  return out;
}

/**
 * Robot slot purchase price: 3 free, then 2000, 4000, 6000 ... Issue #81: `free` platforms earned
 * by level (progression.ts freePlatforms) come first, at no cost; the paid ladder starts after them.
 */
export function robotSlotPrice(slotsOwned: number, free = 0): number {
  return Math.max(0, slotsOwned - 2 - Math.max(0, free)) * 2000;
}

// ------------------------------------------------------------------ upgrades

export const MAX_UPGRADE_LEVEL = 10;
export const MAX_DEVICE_UPGRADE_LEVEL = 3;
export const UPGRADE_STAT_STEP = 0.04;
export const DEVICE_COOLDOWN_STEP = 0.1;

export function maxUpgradeLevel(partId: string): number {
  return findPart(partId)?.category === 'device' ? MAX_DEVICE_UPGRADE_LEVEL : MAX_UPGRADE_LEVEL;
}

/** Main-stat multiplier for a part at `level` (+4% per level). */
export function upgradeMult(level: number): number {
  return 1 + UPGRADE_STAT_STEP * Math.max(0, Math.min(MAX_UPGRADE_LEVEL, level));
}

/** Device cooldown multiplier at `level` (−10% per level, up to level 3). */
export function deviceCooldownMult(level: number): number {
  return 1 - DEVICE_COOLDOWN_STEP * Math.max(0, Math.min(MAX_DEVICE_UPGRADE_LEVEL, level));
}

/** Player level required to buy upgrade level `level` (level n needs ≥ 2n). */
export function upgradeRequiredPlayerLevel(level: number): number {
  return 2 * level;
}

export interface UpgradeCost {
  credits: number;
  components: number;
  component: ComponentType;
}

/** Cost of raising a part from level-1 to `level`. */
export function upgradeCost(part: PartDef, level: number): UpgradeCost {
  return {
    credits: Math.max(50, Math.round(part.price * 0.25 * level)),
    components: level,
    component: COMPONENT_FOR[part.category],
  };
}
