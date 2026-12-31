// Bot styles: HOW a bot fights, separate from HOW WELL (difficulty.ts). A style is data — the
// brain reads these numbers in target choice, aim point, range keeping, cover, retreat, perch
// and approach — so a new style is a new row, not new code (the "personality parameters"
// approach: one brain, many characters). Skill still decides whether a bot can carry its
// style out: an Easy bot never aims for modules on purpose, whatever its style says.
//
//   brawler  — closes in, shoots the body, rarely hides, retreats late, never perches
//   hunter   — goes for the legs: shoots the chassis of fast, healthy enemies (the old
//              behaviour of every Normal / Hard bot), likes wounded and fast targets
//   marksman — stays far back, takes perches first, hides and peeks a lot, picks the
//              biggest threat it can see at any distance
//   wingman  — sticks with teammates, piles onto their targets, protects robots near them
//   flanker  — circles round to come at the target from the side, picks lone enemies
//   scrapper — disarms: from close in, shoots the enemy's strongest gun off; prefers
//              high-damage robots

import type { BotStyle } from '../../shared/types';

export interface StyleProfile {
  /** Name shown in debug output. */
  label: string;
  /** Module shot on purpose (only by skills with `aimModules`). 'body' = no special aim. */
  aim: 'body' | 'chassis' | 'weapons';
  /** Multiplier on the build's preferred fighting distance. */
  rangeMul: number;
  /** Multiplier on the skill's chance to take cover and peek. */
  coverMul: number;
  /** Body fraction below which the bot backs off while fighting. */
  retreatFrac: number;
  /** Body fraction below which it goes for a repair pick-up. */
  repairFrac: number;
  /** Target score = distance ^ distExp (lower exponent = distance matters less). */
  distExp: number;
  /** Score multiplier for an enemy a teammate already shoots (lower = stronger pull). */
  focus: number;
  /** Score multiplier for an enemy with no ally within 12 m. */
  isolated: number;
  /** Score multiplier for the hardest-hitting enemy (scaled by its share of the top dps). */
  threat: number;
  /** Score multiplier for fast enemies (top speed ≥ 9.4 m/s). */
  fast: number;
  /** Score multiplier for enemies within 14 m of a teammate. */
  protect: number;
  /** Interest in map perches: 0 never, 1 normal, 2 goes first. */
  perch: 0 | 1 | 2;
  /** Approach out-of-reach targets from the side instead of head-on. */
  flank: boolean;
  /** With nothing to fight, stay with the nearest teammate instead of hunting alone. */
  stickToMates: boolean;
  /** Seconds a lost target is still chased to its last seen spot. */
  chaseMemory: number;
}

const BASE: StyleProfile = {
  label: 'base',
  aim: 'body',
  rangeMul: 1,
  coverMul: 1,
  retreatFrac: 0.3,
  repairFrac: 0.45,
  distExp: 1,
  focus: 0.7,
  isolated: 1,
  threat: 1,
  fast: 1,
  protect: 1,
  perch: 1,
  flank: false,
  stickToMates: false,
  chaseMemory: 8,
};

export const STYLE_PROFILES: Record<BotStyle, StyleProfile> = {
  brawler: { ...BASE, label: 'brawler', rangeMul: 0.8, coverMul: 0.5, retreatFrac: 0.22, repairFrac: 0.35, distExp: 1.25, focus: 0.85, perch: 0, chaseMemory: 10 },
  hunter: { ...BASE, label: 'hunter', aim: 'chassis', fast: 0.7, focus: 0.75, chaseMemory: 12 },
  marksman: { ...BASE, label: 'marksman', rangeMul: 1.3, coverMul: 1.3, retreatFrac: 0.4, repairFrac: 0.5, distExp: 0.6, threat: 0.65, perch: 2, chaseMemory: 5 },
  wingman: { ...BASE, label: 'wingman', focus: 0.45, protect: 0.7, stickToMates: true },
  flanker: { ...BASE, label: 'flanker', rangeMul: 0.85, coverMul: 0.6, isolated: 0.6, flank: true, chaseMemory: 10 },
  scrapper: { ...BASE, label: 'scrapper', aim: 'weapons', threat: 0.7 },
};

export const BOT_STYLES = Object.keys(STYLE_PROFILES) as BotStyle[];

/** Styles that suit a build by its preferred fighting distance (m, on the 80 m maps). */
export function stylesFor(buildRange: number): BotStyle[] {
  if (buildRange < 15) return ['brawler', 'flanker', 'hunter', 'scrapper', 'wingman'];
  if (buildRange > 24) return ['marksman', 'hunter', 'scrapper', 'wingman', 'flanker'];
  return ['hunter', 'wingman', 'scrapper', 'flanker', 'brawler', 'marksman'];
}
