// Meta progression (PLAN.md §4 Stage 7 item 3): daily missions, achievements and the free
// post-match crate. Pure data + rules like model.ts (no DOM, no clock: the caller passes the
// local day), unit-tested in tests/meta.test.ts. Nothing here is ever sold.
//
// • Missions: three a day, picked from MISSION_POOL by a hash of the local date (a reload
//   shows the same three). Progress comes from each applied battle (offline, online, left
//   battles). Claiming is a click. One free re-roll a day swaps one unclaimed mission. When the
//   day rolls over, finished but unclaimed missions are paid out automatically (no pressure).
// • Achievements: one-time rewards in bronze / silver / gold, read from the profile (stats,
//   ownership, ranks, upgrades) and a few lifetime counters kept in `meta.counters`.
// • Crate: every battle that reaches the results screen rolls one free crate (components and
//   a few credits, scaled by level and outcome). Opened by a click there; if the player
//   continues without opening it, it is opened for them.

import { COMPONENT_TYPES, findPart, type ComponentType } from '../../shared/catalog';
import { maxUpgradeLevel } from '../../shared/economy';
import type { ComponentCounts, Outcome, ProfileData } from './model';

// ------------------------------------------------------------------ types

export interface Reward {
  credits: number;
  xp: number;
  components: Partial<ComponentCounts>;
}

export interface MissionSlot {
  id: string;
  progress: number;
  claimed: boolean;
}

export interface Crate {
  outcome: Outcome;
  reward: Reward;
}

export interface MetaState {
  /** Local day the missions belong to, 'YYYY-MM-DD' ('' = never rolled). */
  day: string;
  missions: MissionSlot[];
  /** The free re-roll of the day is used. */
  rerolled: boolean;
  /** Achievement ids whose reward was claimed. */
  claimed: string[];
  /** Lifetime counters the PlayerStats do not have. */
  counters: Record<string, number>;
  /** Unopened crate from the last finished battle. */
  crate: Crate | null;
}

/** What one applied battle contributes (BattleResult + what Game tallies from events). */
export interface BattleFacts {
  outcome: Outcome;
  damage: number;
  kills: number;
  died: boolean;
  objectiveActions: number;
  shotsFired: number;
  shotsHit: number;
  mode: string;
  modulesDestroyed: number;
  pickups: number;
  deviceUses: number;
  /** Issue #81, King of the Yard: seconds on the open point, points scored there, captures. */
  pointSeconds: number;
  pointScore: number;
  pointCaptures: number;
  /** Class of the robot's frame. */
  cls: 'L' | 'M' | 'H' | null;
}

export function emptyMeta(): MetaState {
  return { day: '', missions: [], rerolled: false, claimed: [], counters: {}, crate: null };
}

/** Local calendar day for mission rollover. */
export function localDay(d = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ------------------------------------------------------------------ missions

export interface MissionDef {
  id: string;
  text: string;
  target: number;
  /** Progress one battle adds. */
  metric: (f: BattleFacts) => number;
  reward: Reward;
  /** Only offered when the player has a complete robot of this class. */
  needsClass?: 'L' | 'M' | 'H';
}

const R = (credits: number, xp: number, comps = 0): Reward => ({ credits, xp, components: comps ? { _any: comps } as unknown as Partial<ComponentCounts> : {} });
const won = (f: BattleFacts): number => (f.outcome === 'win' ? 1 : 0);
const accurate = (f: BattleFacts): number => (f.shotsFired >= 20 && f.shotsHit / f.shotsFired >= 0.4 ? 1 : 0);

/** Mission rewards are deliberately small: see the Stage 7 economy record in PLAN.md §5. */
export const MISSION_POOL: readonly MissionDef[] = [
  { id: 'dmg2k', text: 'Deal 2,000 damage', target: 2000, metric: (f) => f.damage, reward: R(10, 10) },
  { id: 'dmg5k', text: 'Deal 5,000 damage', target: 5000, metric: (f) => f.damage, reward: R(25, 20, 1) },
  { id: 'kills3', text: 'Destroy 3 enemy robots', target: 3, metric: (f) => f.kills, reward: R(10, 10) },
  { id: 'kills8', text: 'Destroy 8 enemy robots', target: 8, metric: (f) => f.kills, reward: R(25, 20, 1) },
  { id: 'wins2', text: 'Win 2 battles', target: 2, metric: won, reward: R(25, 20, 1) },
  { id: 'wintdm', text: 'Win a Team Deathmatch', target: 1, metric: (f) => (f.mode === 'tdm' ? won(f) : 0), reward: R(20, 15) },
  { id: 'winbat', text: 'Win a Battery Run', target: 1, metric: (f) => (f.mode === 'batteries' ? won(f) : 0), reward: R(20, 15) },
  { id: 'winbomb', text: 'Win a Bomb Squad battle', target: 1, metric: (f) => (f.mode === 'bombs' ? won(f) : 0), reward: R(20, 15) },
  { id: 'mods6', text: 'Destroy 6 enemy modules', target: 6, metric: (f) => f.modulesDestroyed, reward: R(10, 10) },
  { id: 'mods15', text: 'Destroy 15 enemy modules', target: 15, metric: (f) => f.modulesDestroyed, reward: R(25, 20, 1) },
  { id: 'pickups3', text: 'Collect 3 pick-ups', target: 3, metric: (f) => f.pickups, reward: R(10, 10) },
  { id: 'devices5', text: 'Use your devices 5 times', target: 5, metric: (f) => f.deviceUses, reward: R(10, 10) },
  { id: 'bombs2', text: 'Plant or defuse 2 bombs', target: 2, metric: (f) => (f.mode === 'bombs' ? f.objectiveActions : 0), reward: R(20, 15) },
  { id: 'cells2', text: 'Deliver or return 2 batteries', target: 2, metric: (f) => (f.mode === 'batteries' ? f.objectiveActions : 0), reward: R(20, 15) },
  { id: 'light2', text: 'Play 2 battles with a light robot', target: 2, metric: (f) => (f.cls === 'L' ? 1 : 0), reward: R(10, 10), needsClass: 'L' },
  { id: 'medium2', text: 'Play 2 battles with a medium robot', target: 2, metric: (f) => (f.cls === 'M' ? 1 : 0), reward: R(10, 10), needsClass: 'M' },
  { id: 'heavy2', text: 'Play 2 battles with a heavy robot', target: 2, metric: (f) => (f.cls === 'H' ? 1 : 0), reward: R(10, 10), needsClass: 'H' },
  { id: 'aim40', text: 'Finish a battle with 40% accuracy (20+ shots)', target: 1, metric: accurate, reward: R(20, 15) },
  { id: 'survive2', text: 'Survive 2 battles without being destroyed', target: 2, metric: (f) => (f.died ? 0 : 1), reward: R(20, 15) },
  { id: 'play3', text: 'Play 3 battles', target: 3, metric: () => 1, reward: R(10, 10) },
  { id: 'obj3', text: 'Score 3 objectives (bombs or batteries)', target: 3, metric: (f) => f.objectiveActions, reward: R(20, 15) },
  // Issue #81 — King of the Yard, at the other mode missions' size.
  { id: 'winhold', text: 'Win a King of the Yard', target: 1, metric: (f) => (f.mode === 'hold' ? won(f) : 0), reward: R(20, 15) },
  { id: 'onpoint30', text: 'Hold the point for 30 s', target: 30, metric: (f) => (f.mode === 'hold' ? f.pointSeconds : 0), reward: R(20, 15) },
  { id: 'holdpts20', text: 'Score 20 points on the point', target: 20, metric: (f) => (f.mode === 'hold' ? f.pointScore : 0), reward: R(20, 15) },
];

export const MISSIONS_PER_DAY = 3;

export function missionDef(id: string): MissionDef | undefined {
  return MISSION_POOL.find((m) => m.id === id);
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Missions that make sense for this player (class missions only for classes they field). */
function eligible(p: ProfileData): MissionDef[] {
  const classes = new Set(p.robots.map((r) => (r.chassis ? frameClass(r.chassis.frame) : null)));
  return MISSION_POOL.filter((m) => !m.needsClass || classes.has(m.needsClass));
}

/** Same day → same picks: a deterministic shuffle of the eligible pool seeded by the day. */
export function pickMissions(p: ProfileData, day: string, exclude: string[] = [], n = MISSIONS_PER_DAY, salt = ''): string[] {
  const pool = eligible(p).filter((m) => !exclude.includes(m.id));
  let s = hash(`${day}${salt}`) || 1;
  const rnd = (): number => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const out: string[] = [];
  const families = new Set<string>();
  // Avoid two missions of the same family (e.g. dmg2k and dmg5k) on one day.
  const fam = (id: string): string => id.replace(/\d+[a-z]*$/, '');
  const order = pool.map((m) => ({ m, k: rnd() })).sort((a, b) => a.k - b.k).map((x) => x.m);
  for (const m of order) {
    if (out.length >= n) break;
    if (families.has(fam(m.id))) continue;
    families.add(fam(m.id));
    out.push(m.id);
  }
  for (const m of order) if (out.length < n && !out.includes(m.id)) out.push(m.id);
  return out;
}

/**
 * Roll the missions over to `day` if needed. Finished but unclaimed missions of the old day
 * are paid out (`paid`, so the UI can say so). Returns null when nothing changed.
 */
export function ensureDay(p: ProfileData, day: string): { paid: Reward | null } | null {
  const m = p.meta;
  if (m.day === day && m.missions.length) return null;
  let paid: Reward | null = null;
  for (const s of m.missions) {
    const def = missionDef(s.id);
    if (def && !s.claimed && s.progress >= def.target) paid = addReward(paid, grant(p, def.reward, `mission:${s.id}:${m.day}`));
  }
  m.day = day;
  m.missions = pickMissions(p, day).map((id) => ({ id, progress: 0, claimed: false }));
  m.rerolled = false;
  return { paid };
}

export function missionDone(s: MissionSlot): boolean {
  const d = missionDef(s.id);
  return !!d && s.progress >= d.target;
}

/** Claim a finished mission's reward (once). */
export function claimMission(p: ProfileData, index: number): Reward | string {
  const s = p.meta.missions[index];
  const def = s && missionDef(s.id);
  if (!s || !def) return 'No such mission';
  if (s.claimed) return 'Already claimed';
  if (s.progress < def.target) return 'Not finished yet';
  s.claimed = true;
  return grant(p, def.reward, `mission:${s.id}:${p.meta.day}`);
}

/** The free daily re-roll: swap one unclaimed mission for another (progress starts at 0). */
export function rerollMission(p: ProfileData, index: number): string | null {
  const m = p.meta;
  const s = m.missions[index];
  if (!s) return 'No such mission';
  if (m.rerolled) return 'The free re-roll is used for today';
  if (s.claimed) return 'That mission is already claimed';
  const [id] = pickMissions(p, m.day, m.missions.map((x) => x.id), 1, `reroll${index}`);
  if (!id) return 'No other mission available';
  m.missions[index] = { id, progress: 0, claimed: false };
  m.rerolled = true;
  return null;
}

// ------------------------------------------------------------------ achievements

export type Tier = 'bronze' | 'silver' | 'gold';
export type AchievementGroup = 'build' | 'fight' | 'progress';

export interface AchievementDef {
  id: string;
  name: string;
  text: string;
  tier: Tier;
  group: AchievementGroup;
  target: number;
  value: (p: ProfileData) => number;
}

/** Mostly XP (level pacing has room, credits and components less): see PLAN §5 Stage 7. */
export const TIER_REWARD: Record<Tier, Reward> = {
  bronze: R(10, 40),
  silver: R(40, 80, 1),
  gold: R(100, 150, 4),
};

const c = (k: string) => (p: ProfileData): number => p.meta.counters[k] ?? 0;
const st = (k: keyof ProfileData['stats']) => (p: ProfileData): number => p.stats[k];

function frameClass(frame: string): 'L' | 'M' | 'H' | null {
  const d = findPart(frame);
  return d && 'cls' in d ? (d.cls as 'L' | 'M' | 'H') : null;
}

function partsOwned(p: ProfileData): number {
  let n = 0;
  for (const v of Object.values(p.inventory)) n += v;
  for (const m of p.modules) n += 1 + m.insets.length;
  for (const r of p.robots) {
    if (r.chassis) n += 2;
    if (r.body) n += 1 + r.body.batteries.length;
    if (r.head) n++;
    for (const w of r.weapons) if (w) n += 1 + w.barrels.length;
    for (const d of r.devices) if (d) n++;
  }
  return n;
}

const maxWeapons = (p: ProfileData): number => Math.max(0, ...p.robots.map((r) => (r.chassis && r.head ? r.weapons.filter((w) => w).length : 0)));
const maxUpgrade = (p: ProfileData): number => Math.max(0, ...Object.entries(p.upgrades).map(([id, l]) => (l >= maxUpgradeLevel(id) ? 1 : 0)));
const upgradedParts = (p: ProfileData): number => Object.values(p.upgrades).filter((l) => l > 0).length;

/** Robot rank and player level are supplied by the caller's helpers (see achievementValue). */
let rankOf: (p: ProfileData) => number = () => 1;
let levelOf: (p: ProfileData) => number = () => 1;
/** model.ts wires these in (avoids an import cycle). */
export function wireMetaHelpers(h: { maxRank: (p: ProfileData) => number; level: (p: ProfileData) => number }): void {
  rankOf = h.maxRank;
  levelOf = h.level;
}

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  // Building
  { id: 'parts20', name: 'Tinkerer', text: 'Own 20 parts', tier: 'bronze', group: 'build', target: 20, value: partsOwned },
  { id: 'parts50', name: 'Collector', text: 'Own 50 parts', tier: 'silver', group: 'build', target: 50, value: partsOwned },
  { id: 'parts100', name: 'Hoarder', text: 'Own 100 parts', tier: 'gold', group: 'build', target: 100, value: partsOwned },
  { id: 'module1', name: 'First Weld', text: 'Assemble a module on the Workbench', tier: 'bronze', group: 'build', target: 1, value: c('modulesBuilt') },
  { id: 'module15', name: 'Assembly Line', text: 'Assemble 15 modules', tier: 'silver', group: 'build', target: 15, value: c('modulesBuilt') },
  { id: 'guns4', name: 'Octopus', text: 'Build a robot with 4 weapons', tier: 'silver', group: 'build', target: 4, value: maxWeapons },
  { id: 'rank2', name: 'Moving Up', text: 'Reach robot rank 2', tier: 'bronze', group: 'build', target: 2, value: (p) => rankOf(p) },
  { id: 'rank4', name: 'Contender', text: 'Reach robot rank 4', tier: 'silver', group: 'build', target: 4, value: (p) => rankOf(p) },
  { id: 'rank6', name: 'Heavyweight', text: 'Reach robot rank 6', tier: 'gold', group: 'build', target: 6, value: (p) => rankOf(p) },
  { id: 'upgrade1', name: 'Fine Tuning', text: 'Upgrade a part', tier: 'bronze', group: 'build', target: 1, value: upgradedParts },
  { id: 'upgrade8', name: 'Workshop Regular', text: 'Upgrade 8 different parts', tier: 'silver', group: 'build', target: 8, value: upgradedParts },
  { id: 'upgradeMax', name: 'Maxed Out', text: 'Upgrade a part to its maximum level', tier: 'gold', group: 'build', target: 1, value: maxUpgrade },
  { id: 'platforms5', name: 'Expansion', text: 'Own 5 assembly platforms', tier: 'silver', group: 'build', target: 5, value: (p) => p.robots.length },
  // Fighting — totals
  { id: 'kills10', name: 'Scrapper', text: 'Destroy 10 robots', tier: 'bronze', group: 'fight', target: 10, value: st('kills') },
  { id: 'kills100', name: 'Wrecker', text: 'Destroy 100 robots', tier: 'silver', group: 'fight', target: 100, value: st('kills') },
  { id: 'kills500', name: 'Demolisher', text: 'Destroy 500 robots', tier: 'gold', group: 'fight', target: 500, value: st('kills') },
  { id: 'dmg10k', name: 'Dent Maker', text: 'Deal 10,000 damage', tier: 'bronze', group: 'fight', target: 10000, value: st('damage') },
  { id: 'dmg100k', name: 'Panel Beater', text: 'Deal 100,000 damage', tier: 'silver', group: 'fight', target: 100000, value: st('damage') },
  { id: 'dmg1m', name: 'Scrap Storm', text: 'Deal 1,000,000 damage', tier: 'gold', group: 'fight', target: 1000000, value: st('damage') },
  { id: 'wins5', name: 'Winning Streak', text: 'Win 5 battles', tier: 'bronze', group: 'fight', target: 5, value: st('wins') },
  { id: 'wins50', name: 'Veteran', text: 'Win 50 battles', tier: 'silver', group: 'fight', target: 50, value: st('wins') },
  { id: 'wins250', name: 'Champion', text: 'Win 250 battles', tier: 'gold', group: 'fight', target: 250, value: st('wins') },
  { id: 'mods50', name: 'Dismantler', text: 'Destroy 50 enemy modules', tier: 'bronze', group: 'fight', target: 50, value: c('modulesDestroyed') },
  { id: 'mods500', name: 'Parts Department', text: 'Destroy 500 enemy modules', tier: 'silver', group: 'fight', target: 500, value: c('modulesDestroyed') },
  { id: 'obj10', name: 'Team Player', text: 'Score 10 objectives', tier: 'bronze', group: 'fight', target: 10, value: st('objectives') },
  { id: 'obj100', name: 'Objective First', text: 'Score 100 objectives', tier: 'silver', group: 'fight', target: 100, value: st('objectives') },
  // Issue #81 — King of the Yard: points scored while standing on the point, lifetime.
  { id: 'hold100', name: 'Point Taker', text: 'Score 100 points on the King of the Yard point', tier: 'bronze', group: 'fight', target: 100, value: c('pointScore') },
  { id: 'hold1000', name: 'Yard Keeper', text: 'Score 1,000 points on the King of the Yard point', tier: 'silver', group: 'fight', target: 1000, value: c('pointScore') },
  { id: 'hold5000', name: 'Crowned', text: 'Score 5,000 points on the King of the Yard point', tier: 'gold', group: 'fight', target: 5000, value: c('pointScore') },
  // Fighting — single battle
  { id: 'feat3k', name: 'Hat Trick', text: 'Destroy 3 robots in one battle', tier: 'bronze', group: 'fight', target: 3, value: st('bestKills') },
  { id: 'feat5k', name: 'Clean Sweep', text: 'Destroy 5 robots in one battle', tier: 'gold', group: 'fight', target: 5, value: st('bestKills') },
  { id: 'featDmg', name: 'Heavy Hitter', text: 'Deal 3,000 damage in one battle', tier: 'silver', group: 'fight', target: 3000, value: st('bestDamage') },
  { id: 'flawless', name: 'Not a Scratch', text: 'Win a battle without being destroyed', tier: 'bronze', group: 'fight', target: 1, value: c('survivedWins') },
  { id: 'sharp', name: 'Sharpshooter', text: 'Finish a battle with 50% accuracy (40+ shots)', tier: 'silver', group: 'fight', target: 1, value: c('sharpshooter') },
  // Progression
  { id: 'level5', name: 'Rookie', text: 'Reach level 5', tier: 'bronze', group: 'progress', target: 5, value: (p) => levelOf(p) },
  { id: 'level10', name: 'Regular', text: 'Reach level 10', tier: 'silver', group: 'progress', target: 10, value: (p) => levelOf(p) },
  { id: 'level20', name: 'Expert', text: 'Reach level 20', tier: 'gold', group: 'progress', target: 20, value: (p) => levelOf(p) },
  { id: 'level30', name: 'Legend', text: 'Reach level 30', tier: 'gold', group: 'progress', target: 30, value: (p) => levelOf(p) },
  { id: 'battles10', name: 'Getting Started', text: 'Play 10 battles', tier: 'bronze', group: 'progress', target: 10, value: st('battles') },
  { id: 'battles50', name: 'Regular Customer', text: 'Play 50 battles', tier: 'silver', group: 'progress', target: 50, value: st('battles') },
  { id: 'battles200', name: 'Lifer', text: 'Play 200 battles', tier: 'gold', group: 'progress', target: 200, value: st('battles') },
  { id: 'crates25', name: 'Unboxer', text: 'Open 25 post-match crates', tier: 'bronze', group: 'progress', target: 25, value: c('crates') },
];

export interface AchievementView {
  def: AchievementDef;
  value: number;
  unlocked: boolean;
  claimed: boolean;
}

export function achievementViews(p: ProfileData): AchievementView[] {
  return ACHIEVEMENTS.map((def) => {
    const value = def.value(p);
    return { def, value, unlocked: value >= def.target, claimed: p.meta.claimed.includes(def.id) };
  });
}

export function claimAchievement(p: ProfileData, id: string): Reward | string {
  const def = ACHIEVEMENTS.find((a) => a.id === id);
  if (!def) return 'No such achievement';
  if (p.meta.claimed.includes(id)) return 'Already claimed';
  if (def.value(p) < def.target) return 'Not unlocked yet';
  p.meta.claimed.push(id);
  return grant(p, TIER_REWARD[def.tier], `ach:${id}`);
}

export interface AchievementOverview {
  unlocked: number;
  total: number;
  tiers: Record<Tier, { unlocked: number; total: number }>;
  /** Unlocked but not claimed: how many and their rewards added up (components counted). */
  waiting: { count: number; credits: number; xp: number; components: number };
  /** The three locked achievements closest to unlocking (ties keep catalog order). */
  nearest: AchievementView[];
}

/** The summary at the top of the Achievements screen. */
export function achievementOverview(p: ProfileData): AchievementOverview {
  const views = achievementViews(p);
  const tiers: AchievementOverview['tiers'] = { bronze: { unlocked: 0, total: 0 }, silver: { unlocked: 0, total: 0 }, gold: { unlocked: 0, total: 0 } };
  const waiting = { count: 0, credits: 0, xp: 0, components: 0 };
  for (const v of views) {
    tiers[v.def.tier].total++;
    if (!v.unlocked) continue;
    tiers[v.def.tier].unlocked++;
    if (v.claimed) continue;
    const r = TIER_REWARD[v.def.tier];
    waiting.count++;
    waiting.credits += r.credits;
    waiting.xp += r.xp;
    waiting.components += Object.values(r.components).reduce((a, b) => a + (b ?? 0), 0);
  }
  const frac = (v: AchievementView): number => Math.min(1, v.value / v.def.target);
  const nearest = views
    .filter((v) => !v.unlocked)
    .map((v, i) => ({ v, i }))
    .sort((a, b) => frac(b.v) - frac(a.v) || a.i - b.i)
    .slice(0, 3)
    .map((x) => x.v);
  return { unlocked: views.filter((v) => v.unlocked).length, total: views.length, tiers, waiting, nearest };
}

/** Claim every unlocked, unclaimed achievement; returns how many and what was paid in total. */
export function claimAllAchievements(p: ProfileData): { count: number; reward: Reward } {
  const total: Reward = { credits: 0, xp: 0, components: {} };
  let count = 0;
  for (const v of achievementViews(p)) {
    if (!v.unlocked || v.claimed) continue;
    const r = claimAchievement(p, v.def.id);
    if (typeof r === 'string') continue;
    count++;
    total.credits += r.credits;
    total.xp += r.xp;
    for (const [t, n] of Object.entries(r.components)) total.components[t as ComponentType] = (total.components[t as ComponentType] ?? 0) + (n ?? 0);
  }
  return { count, reward: total };
}

/** Things waiting for a click: finished missions, unlocked achievements, an unopened crate. */
export function claimableCount(p: ProfileData): number {
  const missions = p.meta.missions.filter((s) => !s.claimed && missionDone(s)).length;
  const ach = achievementViews(p).filter((a) => a.unlocked && !a.claimed).length;
  return missions + ach + (p.meta.crate ? 1 : 0);
}

// ------------------------------------------------------------------ crate

/** Roll the free crate for a finished battle (deterministic from the battle seed). */
export function rollCrate(level: number, outcome: Outcome, seed: number): Crate {
  let s = (seed ^ 0x5bd1e995) >>> 0 || 7;
  const rnd = (): number => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const mul = outcome === 'win' ? 1.5 : outcome === 'draw' ? 1.2 : 1;
  // Small on purpose (a treat, not income): 5 credits at level 1, ~25–55 at level 30.
  const credits = Math.max(5, Math.round(((2 + Math.min(level, 30)) * mul * (0.8 + 0.4 * rnd())) / 5) * 5);
  const n = rnd() < (outcome === 'win' ? 0.25 : 0.12) ? 1 : 0;
  const components: Partial<ComponentCounts> = {};
  for (let i = 0; i < n; i++) {
    const t = COMPONENT_TYPES[Math.floor(rnd() * COMPONENT_TYPES.length)]!;
    components[t] = (components[t] ?? 0) + 1;
  }
  return { outcome, reward: { credits, xp: 0, components } };
}

export function openCrate(p: ProfileData): Reward | null {
  const cr = p.meta.crate;
  if (!cr) return null;
  p.meta.crate = null;
  p.meta.counters.crates = (p.meta.counters.crates ?? 0) + 1;
  return grant(p, cr.reward, 'crate');
}

// ------------------------------------------------------------------ battle hook

export interface MissionProgressLine {
  index: number;
  text: string;
  before: number;
  after: number;
  target: number;
  justDone: boolean;
  claimed: boolean;
}

/**
 * Apply one battle to missions and lifetime counters (called from applyBattleResult, so every
 * path — results screen, left battles, battles resumed after a reload, online — counts).
 */
export function recordBattle(p: ProfileData, f: BattleFacts, day: string | null): MissionProgressLine[] {
  if (day) ensureDay(p, day);
  const k = p.meta.counters;
  const add = (key: string, n: number): void => {
    if (n > 0) k[key] = (k[key] ?? 0) + n;
  };
  add('modulesDestroyed', f.modulesDestroyed);
  add('pickups', f.pickups);
  add('deviceUses', f.deviceUses);
  add('pointSeconds', f.pointSeconds);
  add('pointScore', f.pointScore);
  add('pointCaptures', f.pointCaptures);
  if (f.outcome === 'win' && !f.died) add('survivedWins', 1);
  if (f.shotsFired >= 40 && f.shotsHit / f.shotsFired >= 0.5) add('sharpshooter', 1);
  return p.meta.missions.map((s, index) => {
    const def = missionDef(s.id)!;
    const before = s.progress;
    if (def && !s.claimed && s.progress < def.target) s.progress = Math.min(def.target, s.progress + Math.max(0, Math.round(def.metric(f))));
    return { index, text: def?.text ?? s.id, before, after: s.progress, target: def?.target ?? 1, justDone: before < (def?.target ?? 1) && s.progress >= (def?.target ?? 1), claimed: s.claimed };
  });
}

// ------------------------------------------------------------------ rewards

function addReward(a: Reward | null, b: Reward): Reward {
  if (!a) return { credits: b.credits, xp: b.xp, components: { ...b.components } };
  const comps = { ...a.components };
  for (const [t, n] of Object.entries(b.components)) comps[t as ComponentType] = (comps[t as ComponentType] ?? 0) + (n ?? 0);
  return { credits: a.credits + b.credits, xp: a.xp + b.xp, components: comps };
}

/**
 * Pay a reward into the profile. Component rewards written as `_any: n` are resolved here to
 * concrete types (deterministic from `key`, so a test can predict them). Returns what was paid.
 */
export function grant(p: ProfileData, r: Reward, key: string): Reward {
  const out: Reward = { credits: r.credits, xp: r.xp, components: {} };
  p.credits += r.credits;
  p.xp += r.xp;
  let s = hash(`${key}:${p.stats.battles}`) || 3;
  for (const [t, n] of Object.entries(r.components)) {
    for (let i = 0; i < (n ?? 0); i++) {
      const type = (t === '_any' ? COMPONENT_TYPES[(s = (Math.imul(s, 1664525) + 1013904223) >>> 0) % COMPONENT_TYPES.length]! : t) as ComponentType;
      p.components[type] = (p.components[type] ?? 0) + 1;
      out.components[type] = (out.components[type] ?? 0) + 1;
    }
  }
  p.stats.creditsEarned += r.credits;
  return out;
}

/** Keep a stored meta block sane (old saves have none). */
export function normalizeMeta(raw: unknown): MetaState {
  const def = emptyMeta();
  if (!raw || typeof raw !== 'object') return def;
  const r = raw as Partial<MetaState>;
  const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0);
  const missions = Array.isArray(r.missions)
    ? r.missions.filter((s) => s && typeof s.id === 'string' && missionDef(s.id)).slice(0, MISSIONS_PER_DAY).map((s) => ({ id: s.id, progress: Math.min(missionDef(s.id)!.target, n(s.progress)), claimed: !!s.claimed }))
    : [];
  const counters: Record<string, number> = {};
  for (const [key, v] of Object.entries(r.counters ?? {})) counters[key] = Math.floor(n(v));
  let crate: Crate | null = null;
  if (r.crate && typeof r.crate === 'object' && r.crate.reward) {
    const comps: Partial<ComponentCounts> = {};
    for (const t of COMPONENT_TYPES) if (n(r.crate.reward.components?.[t])) comps[t] = Math.floor(n(r.crate.reward.components[t]));
    crate = { outcome: r.crate.outcome === 'win' || r.crate.outcome === 'draw' ? r.crate.outcome : 'loss', reward: { credits: Math.floor(n(r.crate.reward.credits)), xp: 0, components: comps } };
  }
  return {
    day: typeof r.day === 'string' && missions.length ? r.day : '',
    missions,
    rerolled: !!r.rerolled,
    claimed: Array.isArray(r.claimed) ? [...new Set(r.claimed.filter((id) => typeof id === 'string' && ACHIEVEMENTS.some((a) => a.id === id)))] : [],
    counters,
    crate,
  };
}
