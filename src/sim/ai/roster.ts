// Build the player list for a match: the human (optional) plus bots filling both teams.
//
// API for the client (see README "Bots"):
//   buildBotTeam({ team, count, rank?, difficulty, seed, startNumber?, teamSize? }) -> PlayerSpec[]
//       difficulty is a skill for every bot, or 'mixed' (mixedSkills); every bot also gets a
//       style that suits its build (assignStyles, styles.ts).
//       `count` varied bots; with `rank` every loadout is a legal preset scaled to exactly
//       that robot rank (upgrade levels + devices, ai/ranked.ts); without it, presets as-is.
//   buildRoster({ teamSize, difficulty, seed, rank?, human? }) -> PlayerSpec[]
//       Human first (robot id 1), then bots. Bots are built to `rank`, defaulting to the
//       human's robot rank when a human plays (§2.10); all-bot matches use plain presets.
//   buildTestYardRoster({ human, seed }) -> PlayerSpec[]  (Test Yard: human + 5 dummies)

import { cloneLoadout, computeStats, robotRank } from '../../shared/loadout';
import { Rng } from '../../shared/rng';
import type { BotSkill, BotStyle, Difficulty, Loadout, PlayerSpec, Team } from '../../shared/types';
import { otherTeam } from '../../shared/types';
import { listBotPresets } from './presets';
import { rankedBuilds } from './ranked';
import { BOT_STYLES, stylesFor } from './styles';
import { buildRange } from './tactics';

export interface HumanEntry {
  name: string;
  team: Team;
  loadout: Loadout;
  ammo?: (number | null)[];
  condition?: PlayerSpec['condition'];
}

export interface RosterOptions {
  teamSize: number;
  difficulty: BotSkill;
  seed: number;
  /** Robot rank 1..7 for every bot. Default: the human's rank, or plain presets with no human. */
  rank?: number;
  /** Omit for an all-bot match. */
  human?: HumanEntry;
  /**
   * Bots only use presets whose parts unlock at or below this player level (Stage 5: a new
   * player meets builds like their own). Default: no cap.
   */
  maxPartLevel?: number;
  /**
   * Difficulty of the human's teammates. The match difficulty is the ENEMY's skill; the
   * human's teammates default to `allyDifficultyFor(difficulty)`: always 'normal' (Stage 5 QA
   * round 2; round 1 used 'hard' on Normal and Hard, which made those two play almost the
   * same — the difficulty setting now only changes the enemy team).
   */
  allyDifficulty?: BotSkill;
}

export interface BotTeamOptions {
  team: Team;
  count: number;
  difficulty: BotSkill;
  seed: number;
  rank?: number;
  /** Number shown after the first bot's name (default 1). */
  startNumber?: number;
  /** See RosterOptions.maxPartLevel. */
  maxPartLevel?: number;
  /**
   * Full team size including humans (default `count`). With 'mixed', the team's skill spread
   * is the one for this size, minus a regular for each human, so both teams stay even.
   */
  teamSize?: number;
}

/**
 * The skill spread of a mixed team of `teamSize`: per 5 robots one ace (hard), two regulars
 * (normal) and two rookies (easy). Both teams get the same spread; each human takes a regular's
 * place (then a rookie's). Shuffled so the name order does not give skill away.
 */
export function mixedSkills(teamSize: number, bots: number, rng: Rng): Difficulty[] {
  const pattern: Difficulty[] = ['hard', 'normal', 'easy', 'normal', 'easy'];
  const all = Array.from({ length: Math.max(teamSize, bots) }, (_, i) => pattern[i % pattern.length]!);
  for (const drop of ['normal', 'easy', 'hard'] as const) {
    while (all.length > bots && all.includes(drop)) all.splice(all.lastIndexOf(drop), 1);
  }
  return shuffleInPlace(all, rng);
}

/**
 * A style per loadout: dealt from a shuffled deck of all styles (so a team rarely repeats
 * one), each bot taking the first style in the deck that suits its build's fighting distance.
 */
export function assignStyles(loadouts: Loadout[], rng: Rng): BotStyle[] {
  let deck: BotStyle[] = [];
  return loadouts.map((l) => {
    if (deck.length === 0) deck = shuffleInPlace([...BOT_STYLES], rng);
    const weapons = computeStats(l).weapons.filter((w) => w !== null);
    const fits = stylesFor(weapons.length ? buildRange(weapons) : 20);
    const i = deck.findIndex((s) => fits.includes(s));
    return deck.splice(i >= 0 ? i : 0, 1)[0]!;
  });
}

function shuffleInPlace<T>(a: T[], rng: Rng): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * `count` bot PlayerSpecs for one team (varied builds; rank-matched when `rank` is set), each
 * with a skill (all `difficulty`, or a spread for 'mixed') and a style that suits its build.
 */
export function buildBotTeam(o: BotTeamOptions): PlayerSpec[] {
  const rng = new Rng((o.seed ^ (o.team === 'red' ? 0x5bd1e995 : 0x1b873593)) >>> 0);
  // Separate stream for skills and styles, so the builds a seed gives stay as they were.
  const traits = new Rng((o.seed ^ (o.team === 'red' ? 0x68e31da4 : 0xb5297a4d)) >>> 0);
  const tag = o.team === 'red' ? 'R' : 'B';
  const start = o.startNumber ?? 1;
  if (o.count <= 0) return [];
  let out: PlayerSpec[];
  if (o.rank !== undefined) {
    out = rankedBuilds(o.rank, o.count, rng, o.maxPartLevel).map((b, i) => ({
      name: `${b.preset.name}-${tag}${start + i}`,
      team: o.team,
      loadout: b.loadout,
      isBot: true,
      difficulty: 'normal',
      presetId: b.preset.id,
    }));
  } else {
    const presets = listBotPresets();
    out = [];
    for (let i = 0; i < o.count; i++) {
      const p = rng.pick(presets);
      out.push({ name: `${p.name}-${tag}${start + i}`, team: o.team, loadout: cloneLoadout(p.loadout), isBot: true, difficulty: 'normal', presetId: p.id });
    }
  }
  const skills = o.difficulty === 'mixed' ? mixedSkills(o.teamSize ?? out.length, out.length, traits) : out.map(() => o.difficulty as Difficulty);
  const styles = assignStyles(out.map((p) => p.loadout), traits);
  out.forEach((p, i) => {
    p.difficulty = skills[i] ?? 'normal';
    p.botStyle = styles[i];
  });
  return out;
}

/**
 * Skill of the human's bot teammates for a match difficulty (see RosterOptions.allyDifficulty):
 * 'normal', except in a mixed match, where teammates are a mixed team too.
 */
export function allyDifficultyFor(d: BotSkill): BotSkill {
  return d === 'mixed' ? 'mixed' : 'normal';
}

/** Human (if any) is always the first entry, so it gets robot id 1. */
export function buildRoster(opts: RosterOptions): PlayerSpec[] {
  const out: PlayerSpec[] = [];
  const count: Record<Team, number> = { red: 0, blue: 0 };
  if (opts.human) {
    const h = opts.human;
    out.push({ name: h.name, team: h.team, loadout: cloneLoadout(h.loadout), isBot: false, ammo: h.ammo, condition: h.condition });
    count[h.team]++;
  }
  const rank = opts.rank ?? (opts.human ? robotRank(opts.human.loadout) : undefined);
  const first: Team = opts.human ? opts.human.team : 'red';
  const allies = opts.allyDifficulty ?? allyDifficultyFor(opts.difficulty);
  for (const team of [first, otherTeam(first)]) {
    const n = Math.max(0, opts.teamSize - count[team]);
    const difficulty = opts.human && team === opts.human.team ? allies : opts.difficulty;
    out.push(...buildBotTeam({ team, count: n, difficulty, seed: opts.seed, rank, startNumber: count[team] + 1, maxPartLevel: opts.maxPartLevel, teamSize: opts.teamSize }));
  }
  return out;
}

// ------------------------------------------------------------------ Test Yard

/** Weaponless target dummies, light to heavy (shown on the blue spawn points of testyard). */
export const DUMMY_LOADOUTS: Loadout[] = [
  { name: 'Dummy L', chassis: { frame: 'scoot', engine: 'stocker' }, body: { shell: 'tin', batteries: ['cell'] }, head: 'bucket', weapons: [null, null], devices: [null, null] },
  { name: 'Dummy M', chassis: { frame: 'strut', engine: 'stocker' }, body: { shell: 'keg', batteries: ['cell'] }, head: 'bucket', weapons: [null, null], devices: [null, null] },
  { name: 'Dummy 4', chassis: { frame: 'strut', engine: 'stocker' }, body: { shell: 'octo', batteries: ['cell'] }, head: 'visor', weapons: [null, null, null, null], devices: [null, null] },
  { name: 'Dummy H', chassis: { frame: 'bulwark', engine: 'stocker' }, body: { shell: 'vault', batteries: ['cell'] }, head: 'bucket', weapons: [null, null], devices: [null, null] },
  { name: 'Dummy X', chassis: { frame: 'colossus', engine: 'stocker' }, body: { shell: 'fortress', batteries: ['cell'] }, head: 'periscope', weapons: [null, null, null, null], devices: [null, null] },
];

/** Test Yard roster: the human on red (id 1) plus five stationary dummies on blue. Use mode 'range'. */
export function buildTestYardRoster(o: { human: HumanEntry }): PlayerSpec[] {
  const h = o.human;
  return [
    { name: h.name, team: 'red', loadout: cloneLoadout(h.loadout), isBot: false, ammo: h.ammo, condition: h.condition },
    ...DUMMY_LOADOUTS.map((l, i) => ({ name: `Target ${i + 1}`, team: 'blue' as Team, loadout: cloneLoadout(l), isBot: true, difficulty: 'easy' as Difficulty, presetId: 'dummy' })),
  ];
}

/**
 * Boot camp roster (issue #22, mode 'bootcamp'): the Test Yard's, except that Target 1 carries a
 * gun on its left arm for the "shoot a module off" step (dummies never act, so it never fires).
 */
export function buildBootcampRoster(o: { human: HumanEntry }): PlayerSpec[] {
  const players = buildTestYardRoster(o);
  const t1 = players[1]!;
  t1.loadout.weapons[0] = { mechanism: 'grip', barrels: ['rivet'] };
  return players;
}
