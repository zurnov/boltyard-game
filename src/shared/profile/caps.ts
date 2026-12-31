// Caps on progress the server cannot check (issue #37, owner's decision of 2026-11-14). The
// server owns the economy: it applies every Store / Upgrade / Build / Missions operation itself.
// Two things still come from the browser, so they are capped by numbers derived from economy.ts:
//
//  1. Offline battles against bots keep paying account pilots from the result the browser
//     reports, at most DAILY_OFFLINE_CAP per UTC day — 120 strong battles, which normal play
//     never reaches (a heavy honest day of 80 average battles uses under a fifth of it). Each
//     reported battle is also clamped to what one battle can hold (BATTLE_LIMITS). Server
//     re-simulation of offline battles is a later spike (it needs a deterministic Rapier sim).
//  2. A guest's progress is uploaded once, at account creation ("starter import"), capped at
//     STARTER_IMPORT_CAP: about two hours of strong early play (src/client/profile/starterImport.ts
//     applies it to a profile).
//
// Existing accounts are accepted as they are at the switch-over (grandfathering).
// Pure: no DOM, no Node APIs, no clock (the caller passes the day).

import { partsOf, STARTER_CREDITS } from '../catalog';
import { DEVICE_BODY_BONUS, DURABILITY_SCALE, MATCH_TIME } from '../constants';
import { levelFromXp, matchCredits, matchXp, MAX_UPGRADE_LEVEL, upgradeMult, type MatchPerformance } from '../economy';

// ------------------------------------------------------------------ one battle

/** Enemy robots in the largest battle (5 v 5) — one life each, no respawn (§2.8). */
export const MAX_ENEMIES = 5;

/** The toughest robot the catalogue can build, fully upgraded: frame + shell + head + 4 weapons + 2 devices. */
function toughestRobot(): number {
  const most = (c: 'frame' | 'shell' | 'head' | 'mechanism'): number => Math.max(...partsOf(c).map((p) => p.durability));
  const raw = most('frame') + most('shell') + most('head') + 4 * most('mechanism') + 2 * DEVICE_BODY_BONUS;
  return raw * DURABILITY_SCALE * upgradeMult(MAX_UPGRADE_LEVEL);
}

/** Damage one battle can hold: every enemy robot destroyed at the toughest build, rounded up to a thousand. */
export const MAX_BATTLE_DAMAGE = Math.ceil((MAX_ENEMIES * toughestRobot()) / 1000) * 1000;

/** What one reported battle is clamped to (the server's check of browser-reported results). */
export const BATTLE_LIMITS = {
  damage: MAX_BATTLE_DAMAGE,
  kills: MAX_ENEMIES,
  /** Battery deliveries and returns, bomb plants and defuses: generous for one 5-minute round. */
  objectiveActions: 10,
  /** chassis, body, head and four weapon modules per enemy robot. */
  modulesDestroyed: MAX_ENEMIES * 7,
  pickups: 60,
  deviceUses: 300,
  shotsFired: 20_000,
  /** Battle seconds: the round, its countdown and margin. */
  durationSec: 2 * MATCH_TIME,
  /** Issue #81, King of the Yard: seconds on the point, at most the battle's. */
  pointSeconds: 2 * MATCH_TIME,
  /**
   * Points scored on the point: a team stops at the goal, so one robot can add at most that
   * (HOLD_GOAL in sim/modes/hold.ts; shared code may not import the sim — tests/matchRewards.test.ts
   * checks the two agree).
   */
  pointScore: 60,
  /** Captures: the point changes hands at most once a second; generous for one round. */
  pointCaptures: 60,
} as const;

// ------------------------------------------------------------------ daily cap

/**
 * A strong battle: Heavy Hitter damage (3,000), a Hat Trick (3 kills), one objective and a win,
 * at the top robot rank (7) — score 1,664, 1,181 credits. The mean battle scores 564 (§5 Stage 7).
 */
export const STRONG_BATTLE: MatchPerformance = { damage: 3000, kills: 3, objectiveActions: 1, won: true, rank: 7 };
/** Seconds a battle takes with its garage time: the 5-minute round plus a minute between battles. */
export const BATTLE_CYCLE_SECONDS = MATCH_TIME + 60;
/** A long day: 12 hours of battles back to back. */
export const LONG_DAY_BATTLES = Math.floor((12 * 3600) / BATTLE_CYCLE_SECONDS);
/** The most a free crate holds: ~(2 + level 30) × 1.5 for a win × 1.2, rounded to 5, plus one component (meta.ts rollCrate). */
const CRATE_MAX_CREDITS = 60;
/** Most components after a battle: 5 on a win (economy.ts componentDropCount) and one from a crate. */
const MAX_BATTLE_COMPONENTS = 5 + 1;

export interface Gain {
  credits: number;
  xp: number;
  components: number;
}

/** Per UTC day, what reported battles may pay an account pilot in all. */
export const DAILY_OFFLINE_CAP: Gain = {
  credits: LONG_DAY_BATTLES * (matchCredits(STRONG_BATTLE) + CRATE_MAX_CREDITS),
  xp: LONG_DAY_BATTLES * matchXp(STRONG_BATTLE),
  components: LONG_DAY_BATTLES * MAX_BATTLE_COMPONENTS,
};

/** What reported battles have paid an account on one UTC day ('YYYY-MM-DD'), kept in its record. */
export interface DailyTally extends Gain {
  day: string;
}

/**
 * The day's tally after one more reported battle's `gain`, or null when it would go over
 * DAILY_OFFLINE_CAP (the battle is then refused). A tally of another day starts from zero.
 * Negative parts of a gain count as zero: nothing raises the allowance.
 */
export function addToDailyTally(tally: DailyTally | undefined, today: string, gain: Gain, cap: Gain = DAILY_OFFLINE_CAP): DailyTally | null {
  const base = tally && tally.day === today ? tally : { day: today, credits: 0, xp: 0, components: 0 };
  const next: DailyTally = {
    day: today,
    credits: base.credits + Math.max(0, gain.credits),
    xp: base.xp + Math.max(0, gain.xp),
    components: base.components + Math.max(0, gain.components),
  };
  return next.credits > cap.credits || next.xp > cap.xp || next.components > cap.components ? null : next;
}

// ------------------------------------------------------------------ starter import

/**
 * A strong early battle: 2,000 damage, 2 kills, one objective and a win with a rank-3 robot —
 * score 912, 580 credits.
 */
export const STRONG_EARLY_BATTLE: MatchPerformance = { damage: 2000, kills: 2, objectiveActions: 1, won: true, rank: 3 };
/** Missions, achievements and crates per battle, rounded up from the Stage 7 measurement (+24 credits, +26 XP, +0.35 components). */
const META_PER_BATTLE = { credits: 25, xp: 30 } as const;
/** Two hours of play at BATTLE_CYCLE_SECONDS a battle. */
const STARTER_IMPORT_BATTLES = Math.floor((2 * 3600) / BATTLE_CYCLE_SECONDS);
const STARTER_XP = STARTER_IMPORT_BATTLES * (matchXp(STRONG_EARLY_BATTLE) + META_PER_BATTLE.xp);

/**
 * The most guest progress an account starts from. `worth` is credits plus what was spent beyond
 * the starter kit (parts bought, upgrades, platforms): the 1,500 starting credits plus the
 * battles' credits. Parts above `level` and upgrades above level / 2 are not imported.
 */
export const STARTER_IMPORT_CAP = {
  battles: STARTER_IMPORT_BATTLES,
  xp: STARTER_XP,
  level: levelFromXp(STARTER_XP),
  worth: STARTER_CREDITS + STARTER_IMPORT_BATTLES * (matchCredits(STRONG_EARLY_BATTLE) + META_PER_BATTLE.credits),
  components: STARTER_IMPORT_BATTLES * MAX_BATTLE_COMPONENTS,
} as const;

/** The most a stored crate may hold when imported (meta.ts rollCrate never exceeds it). */
export const CRATE_LIMIT = { credits: CRATE_MAX_CREDITS, components: 1 } as const;

