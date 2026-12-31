// Issue #81: what each player level gives, and part mastery. Pure data and rules (no DOM, no
// clock), shared by the browser and the server. No level reward is stored as "granted": each
// follows from the level (XP, which the server owns for pilot accounts), so the rewards need no
// new currency, no payout and no stored field, and an old save gets everything its level has
// earned the moment it loads. (Part mastery, below, is stored: profile version 4.) All earned by
// play; nothing is ever sold (PLAN §2.10).
//
// Levels 2–18 open parts in the Store (the catalogue's unlock levels) and even levels up to 20
// open upgrade levels (economy.ts upgradeRequiredPlayerLevel). Levels 19–30, which gave nothing
// before, each give a cosmetic or a convenience from COSMETIC_REWARDS:
//  - a pilot title (the highest reached shows on nameplates, the garage pilot card, results),
//  - a reward paint colour (an extra swatch in Robot → Paint; the paint op refuses it earlier),
//  - a free assembly platform: the paid platform ladder (economy.ts robotSlotPrice) starts one
//    step later, so with the three starting platforms the next is free; a pilot who already
//    bought extra platforms gets the next one a price step cheaper instead.

import { allParts, findPart } from './catalog';
import { MAX_PLAYER_LEVEL, MAX_UPGRADE_LEVEL, upgradeRequiredPlayerLevel } from './economy';

export type LevelReward =
  | { kind: 'parts'; parts: string[] }
  | { kind: 'upgrade'; level: number }
  | { kind: 'title'; name: string }
  | { kind: 'paint'; name: string; color: string }
  | { kind: 'platform' };

/** The rewards of levels 19–30 (the catalogue's last part unlocks at 18, the last upgrade gate at 20). */
export const COSMETIC_REWARDS: Readonly<Record<number, readonly LevelReward[]>> = {
  19: [{ kind: 'paint', name: 'Brass', color: '#c9a13b' }],
  20: [{ kind: 'title', name: 'Yard Veteran' }],
  21: [{ kind: 'platform' }],
  22: [{ kind: 'paint', name: 'Copper', color: '#b4643c' }],
  23: [{ kind: 'title', name: 'Bolt Baron' }],
  24: [{ kind: 'title', name: 'Scrap Marshal' }],
  25: [{ kind: 'platform' }],
  26: [{ kind: 'paint', name: 'Midnight', color: '#1f2a4a' }],
  27: [{ kind: 'title', name: 'Iron Foreman' }],
  28: [{ kind: 'title', name: 'Grand Mechanic' }],
  29: [{ kind: 'platform' }],
  30: [
    { kind: 'title', name: 'Legend of the Yard' },
    { kind: 'paint', name: 'Gold', color: '#e2b33c' },
  ],
};

/** Everything a level gives, in display order (parts, upgrades, then the cosmetic rewards). */
export function levelRewards(level: number): LevelReward[] {
  if (!Number.isInteger(level) || level < 2 || level > MAX_PLAYER_LEVEL) return [];
  const out: LevelReward[] = [];
  const parts = allParts()
    .filter((p) => p.unlockLevel === level)
    .map((p) => p.id);
  if (parts.length) out.push({ kind: 'parts', parts });
  for (let u = 1; u <= MAX_UPGRADE_LEVEL; u++) if (upgradeRequiredPlayerLevel(u) === level) out.push({ kind: 'upgrade', level: u });
  out.push(...(COSMETIC_REWARDS[level] ?? []));
  return out;
}

/** Every reward from levels after `from` up to and including `to` (a level-up's unlocks). */
export function rewardsBetween(from: number, to: number): LevelReward[] {
  const out: LevelReward[] = [];
  for (let l = from + 1; l <= to; l++) out.push(...levelRewards(l));
  return out;
}

/** A few words for a reward, to fit on the Results level-up chip. */
export function rewardShortText(r: LevelReward): string {
  switch (r.kind) {
    case 'parts':
      return `New: ${r.parts.map((id) => findPart(id)?.name ?? id).join(', ')}`;
    case 'upgrade':
      return `Upgrades to ${r.level}`;
    case 'title':
      return `Title: ${r.name}`;
    case 'paint':
      return `${r.name} paint`;
    case 'platform':
      return 'Free platform';
  }
}

/** One line for a reward (the Results level-up chip's tooltip). */
export function rewardText(r: LevelReward): string {
  switch (r.kind) {
    case 'parts':
      return `New in the Store: ${r.parts.map((id) => findPart(id)?.name ?? id).join(', ')}`;
    case 'upgrade':
      return `Upgrades up to level ${r.level}`;
    case 'title':
      return `Pilot title: ${r.name}`;
    case 'paint':
      return `Paint: ${r.name}`;
    case 'platform':
      return 'A free assembly platform (or the next one a price step cheaper)';
  }
}

/** Every cosmetic reward up to and including `level`, lowest level first. */
function cosmeticRewardsUpTo(level: number): { level: number; reward: LevelReward }[] {
  const out: { level: number; reward: LevelReward }[] = [];
  for (const [l, rs] of Object.entries(COSMETIC_REWARDS)) if (Number(l) <= level) for (const reward of rs) out.push({ level: Number(l), reward });
  return out.sort((a, b) => a.level - b.level);
}

/** The highest pilot title reached at `level`, or null. */
export function pilotTitle(level: number): string | null {
  let title: string | null = null;
  for (const { reward } of cosmeticRewardsUpTo(level)) if (reward.kind === 'title') title = reward.name;
  return title;
}

/** Assembly platforms the level has earned for free (on top of the three every pilot starts with). */
export function freePlatforms(level: number): number {
  return cosmeticRewardsUpTo(level).filter((x) => x.reward.kind === 'platform').length;
}

export interface RewardPaint {
  name: string;
  color: string;
  level: number;
}

/** Every reward paint, with its level. */
export const REWARD_PAINTS: readonly RewardPaint[] = cosmeticRewardsUpTo(MAX_PLAYER_LEVEL).flatMap(({ level, reward }) => (reward.kind === 'paint' ? [{ name: reward.name, color: reward.color, level }] : []));

// ------------------------------------------------------------------ part mastery

/**
 * Per part: battles fought with it on the robot, and the damage that robot dealt in them. The
 * robot's damage counts for every part on it (a part's share is not separated: frames, shells
 * and heads matter to a fight as much as the gun). Stored in the profile (`mastery`, profile
 * version 4), counted by applyBattleResult — on the server for a pilot account's online battles.
 */
export interface PartMastery {
  battles: number;
  damage: number;
}

/** Tiers 1–3: both numbers must be reached. Tier 3 is "mastered". */
export const MASTERY_TIERS: readonly PartMastery[] = [
  { battles: 10, damage: 10_000 },
  { battles: 30, damage: 40_000 },
  { battles: 75, damage: 120_000 },
];
export const MASTERED_TIER = MASTERY_TIERS.length;

export function masteryTier(m: PartMastery | undefined): number {
  if (!m) return 0;
  let tier = 0;
  for (const t of MASTERY_TIERS) if (m.battles >= t.battles && m.damage >= t.damage) tier++;
  return tier;
}

/** A stored mastery block made sane: known parts only, whole non-negative numbers. */
export function normalizeMastery(raw: unknown): Record<string, PartMastery> {
  const out: Record<string, PartMastery> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!findPart(id) || !v || typeof v !== 'object') continue;
    const m = v as Record<string, unknown>;
    out[id] = { battles: n(m.battles), damage: n(m.damage) };
  }
  return out;
}

/** The reward paint with this colour ('#rrggbb', any case), if it is one; other colours need no level. */
export function rewardPaint(color: string): RewardPaint | undefined {
  const c = color.toLowerCase();
  return REWARD_PAINTS.find((x) => x.color === c);
}
