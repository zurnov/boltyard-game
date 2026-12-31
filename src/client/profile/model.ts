// Profile model (PLAN.md §2.1, §2.10): pure data + rules, no DOM, so it is unit-tested in
// Node (tests/profile.test.ts). Profile.ts wraps it with localStorage and change events.
//
// Ownership is physical: every part the player owns is in exactly one place —
//   • `inventory`  loose parts (part id -> count),
//   • `modules`    assembled modules sitting in the inventory (housing + insets),
//   • `robots[i]`  mounted on a robot (chassis/body/weapon modules, a head, devices).
// Mounting a module moves it from `modules` onto a robot; removing it moves it back.
// Heads and devices are single pieces: they move between `inventory` and a robot.
// Stage 7 "no repairs": robots carry no damage and no ammo between battles — every battle
// starts with every module intact and every weapon fully loaded, so nothing is stored for it.

import {
  allParts,
  COMPONENT_FOR,
  COMPONENT_TYPES,
  findPart,
  getMechanism,
  getShell,
  isPart,
  partsOf,
  STARTER_CREDITS,
  STARTER_INVENTORY,
  type ComponentType,
  type PartCategory,
  type PartDef,
} from '../../shared/catalog';
import {
  componentDropCount,
  levelFromXp,
  matchCredits,
  matchXp,
  maxUpgradeLevel,
  moduleParts,
  robotSlotPrice,
  sellPrice,
  upgradeCost,
  upgradeRequiredPlayerLevel,
  xpForLevel,
  MAX_PLAYER_LEVEL,
} from '../../shared/economy';
import { barrelFits, robotRank, STARTER_LOADOUT, validateLoadout } from '../../shared/loadout';
import { hasMap } from '../../shared/maps';
import type { Json, Loadout, ModuleSlot, PlayerSpec, RobotBuild, WeaponModuleSpec } from '../../shared/types';
import { migrate, PROFILE_SCHEMA, PROFILE_VERSION, type Schema } from '../../shared/profile/migrations';
import { freePlatforms, normalizeMastery, rewardPaint, type PartMastery } from '../../shared/progression';
import { normalizeAudioPrefs, type BackgroundSound } from './audioPrefs';
import { normalizeChatPrefs, type ChatMode } from './chatPrefs';
import { defaultAccessPrefs, normalizeAccessPrefs, type AccessPrefs } from './accessPrefs';
import { defaultPadPrefs, normalizePadPrefs, upgradeOldPadDefaults, type PadPrefs } from './padPrefs';
import { defaultBindings, normalizeBindings, type Bindings } from '../bindings';
import { normalizeGlyphChoice, type GlyphChoice } from '../prompts';
import { defaultAimPrefs, DEFAULT_SENSITIVITY, normalizeAimPrefs, normalizeSensitivity, type AimPrefs } from './aimPrefs';
import { DISPLAY_DEFAULTS, normalizeDisplayPrefs, type FrameCap } from './displayPrefs';
import { emptyMeta, normalizeMeta, openCrate, recordBattle, rollCrate, wireMetaHelpers, type Crate, type MetaState, type MissionProgressLine } from './meta';

/** The profile shape version and its migrations live in src/shared/profile/migrations.ts (issue #30). */
export { PROFILE_VERSION };
export const START_ROBOT_SLOTS = 3;

export type ModuleKind = 'chassis' | 'body' | 'weapon';
export type ComponentCounts = Record<ComponentType, number>;

export interface SavedModule {
  uid: number;
  kind: ModuleKind;
  /** Frame, shell or mechanism id. */
  housing: string;
  /** Engine / batteries / barrels. */
  insets: string[];
}

export interface RobotSlotData {
  name: string;
  chassis: { frame: string; engine: string } | null;
  body: { shell: string; batteries: string[] } | null;
  head: string | null;
  /** Length = shell arms (0 without a body). */
  weapons: (WeaponModuleSpec | null)[];
  /** Always length 2. */
  devices: (string | null)[];
  paint: Record<string, string>;
}

export interface PlayerStats {
  battles: number;
  wins: number;
  losses: number;
  draws: number;
  kills: number;
  deaths: number;
  damage: number;
  shotsFired: number;
  shotsHit: number;
  objectives: number;
  creditsEarned: number;
  componentsEarned: number;
  /** Seconds in battle. */
  timePlayed: number;
  bestDamage: number;
  bestKills: number;
}

/** Graphics quality setting; 'auto' (default since Stage 10) lets the game pick per device. */
export type Quality = 'auto' | 'low' | 'medium' | 'high';

/**
 * Settings schema version. 2 = Stage 10 (quality 'auto', perfOverlay); 3 = issue #70 (graphics
 * overrides); 4 = issues #66/#64 (`bindings`, `padGlyphs`; a version 3 save gets the default
 * bindings, which are the keys the game had before, and Auto glyphs); 5 = the right-stick look
 * defaults (2026-11-15: a version 4 save's look curve, look deadzones and pitch rate still at #67's
 * old defaults get the new ones, padPrefs.ts upgradeOldPadDefaults).
 */
export const SETTINGS_VERSION = 5;

export interface Settings {
  sensitivity: number;
  invertY: boolean;
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  /** Issue #62: menu sounds (clicks and hovers); a save from before gets its effects volume (the bus they played on). */
  uiVolume: number;
  /** Issue #62: every sound in the middle, for one ear or one earbud. */
  monoAudio: boolean;
  /** Issue #62: "Sound when the game is in the background": Mute (default), Quieter, Keep. */
  backgroundSound: BackgroundSound;
  /** The graphics preset. */
  quality: Quality;
  /**
   * Issue #70: per-setting graphics choices on top of the preset (setting key -> option, e.g.
   * { shadows: 'high' }); a missing key follows the preset, any entry makes the preset "Custom".
   * Which keys and values exist is render/world/graphicsSettings.ts's business: unknown ones are
   * kept here and ignored there.
   */
  graphics: Record<string, string>;
  damageNumbers: boolean;
  /** "UI size" multiplier on top of the window-derived UI scale (0.8–1.3, default 1). */
  uiSize: number;
  /** Performance overlay (fps, frame time, tier, render scale…), off by default. */
  perfOverlay: boolean;
  /** Network readout in online battles (ping, corrections, stalls), off by default. */
  netOverlay: boolean;
  /** Issue #38: online chat on / team only / off (profile/chatPrefs.ts). */
  chat: ChatMode;
  /** Issue #38: pilots muted on this device (keys from profile/chatPrefs.ts muteKey). */
  muted: string[];
  /** Issue #38: pilots blocked on this device (muted, and their custom lobbies hidden). */
  blocked: string[];
  /** Issue #61: hold-or-toggle input modes, camera shake, recoil kick, reduced motion (profile/accessPrefs.ts). */
  access: AccessPrefs;
  /** Issue #60: controller settings: L3 sprint hold or toggle, vibration; #67 stick tuning; #68 aim slowdown (profile/padPrefs.ts). */
  pad: PadPrefs;
  /**
   * Issue #66: what every key, mouse button and pad button does (bindings.ts). Per device like the
   * rest of the settings: an account sync keeps this device's (a different machine has a
   * different keyboard and pad).
   */
  bindings: Bindings;
  /** Issue #64: which controller glyphs the prompts draw: Auto (from the pad) or one family (prompts.ts). */
  padGlyphs: GlyphChoice;
  /** Issue #67: mouse aim: raw input, zoomed sensitivity, invert X, readout DPI (profile/aimPrefs.ts). */
  aim: AimPrefs;
  /** Issue #63: "Show sound cues" — HUD icons for what can be heard (ui/hud/soundCues.ts), off by default. */
  soundCues: boolean;
  /** Issue #76: vertical field of view of the battle camera, degrees (profile/displayPrefs.ts). */
  fov: number;
  /** Issue #76: exposure offset on every scene grade, −0.5…+0.5. */
  brightness: number;
  /** Issue #76: the scenes' vignette on or off. */
  vignette: boolean;
  /** Issue #75: frame-rate limit (render/perf/framePacer.ts). */
  frameCap: FrameCap;
  /** Schema of these settings (SETTINGS_VERSION); tells an old default from a chosen value. */
  settingsVersion: number;
}

export interface ProfileData {
  version: number;
  name: string;
  credits: number;
  xp: number;
  components: ComponentCounts;
  inventory: Record<string, number>;
  modules: SavedModule[];
  nextUid: number;
  robots: RobotSlotData[];
  selectedSlot: number;
  /** Part id -> upgrade level (all copies of a part share its level). */
  upgrades: Record<string, number>;
  stats: PlayerStats;
  settings: Settings;
  /** One-time UI flags: 'howtoDismissed', 'controlsSeen', 'savedModule', and the first-time flow's (tutorial/onboarding.ts FLAG). */
  flags: Record<string, boolean>;
  /**
   * Battles that count for the profile and have not been applied yet (in progress, or left
   * early). On load they are resumed headlessly from the snapshot and resolved (§2.8).
   */
  pendingBattles: PendingBattle[];
  /** Daily missions, achievements, the post-match crate (Stage 7, profile/meta.ts). */
  meta: MetaState;
  /** Issue #81 (profile version 4): part id -> battles fought with it and the damage dealt (shared/progression.ts). */
  mastery: Record<string, PartMastery>;
}

export interface PendingBattle {
  id: number;
  slot: number;
  map: string;
  mode: string;
  seed: number;
  rank: number;
  localId: number;
  startTick: number;
  /** The exact PlayerSpecs the world was created with. */
  players: PlayerSpec[];
  /** Latest world.snapshot() (JSON), or null before the first one. */
  snapshot: Json | null;
  /** Issue #25: an online battle's way back in after a reload or a drop (net/rejoin.ts); absent offline. */
  online?: OnlineSeat;
  /**
   * Issue #39: the id of the online match the server pays this pilot account for. Kept for the
   * way back in only: such a battle is never finished or paid in the browser.
   */
  paidBy?: string;
}

/** Issue #25: an online battle's way back in: the server, the room and the pilot's resume token (never shown or logged). */
export interface OnlineSeat {
  /** The WebSocket address the battle was played on. */
  server: string;
  room: string;
  resume: string;
  /** Wall-clock time the battle was last seen running here (ms); the server's window starts at the drop, a little later. */
  seenAt: number;
}

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = <T = never>(error: string): Result<T> => ({ ok: false, error });

// ------------------------------------------------------------------ defaults

export function defaultSettings(): Settings {
  return { sensitivity: DEFAULT_SENSITIVITY, invertY: false, masterVolume: 0.8, sfxVolume: 0.8, musicVolume: 0.6, uiVolume: 0.8, monoAudio: false, backgroundSound: 'mute', quality: 'auto', graphics: {}, damageNumbers: true, uiSize: 1, perfOverlay: false, netOverlay: false, chat: 'on', muted: [], blocked: [], access: defaultAccessPrefs(), pad: defaultPadPrefs(), bindings: defaultBindings(), padGlyphs: 'auto', aim: defaultAimPrefs(), soundCues: false, ...DISPLAY_DEFAULTS, settingsVersion: SETTINGS_VERSION };
}

/**
 * Settings from storage, repaired. Stage 10: saves from before carry no `settingsVersion`, and
 * their `quality: 'medium'` is the old default, never a choice we can tell apart from it — it
 * becomes 'auto' (which may well pick Medium). 'low' / 'high' were changed by the player and
 * are kept. From version 2 on every value, Medium included, is the player's choice.
 * Version 3 (issue #70) adds `graphics`; a version 2 save has none, so it gets no overrides.
 */
export function normalizeSettings(raw: unknown): Settings {
  const def = defaultSettings();
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Partial<Settings> & Record<string, unknown>;
  const s: Settings = { ...def, ...r };
  // Stage 7 single crosshair: the old "aim assist: converge" toggle is gone (all guns converge).
  delete (s as Partial<Settings> & { aimAssist?: unknown }).aimAssist;
  const old = typeof r.settingsVersion !== 'number' || r.settingsVersion < 2;
  if (old && (r.quality === undefined || r.quality === 'medium')) s.quality = 'auto';
  if (!(['auto', 'low', 'medium', 'high'] as unknown[]).includes(s.quality)) s.quality = 'auto';
  s.graphics = normalizeGraphics(r.graphics);
  s.perfOverlay = s.perfOverlay === true;
  s.netOverlay = s.netOverlay === true;
  s.soundCues = s.soundCues === true;
  Object.assign(s, normalizeChatPrefs(s));
  // issue #62: read from the stored value, not the merged default (a missing menu-sound volume takes the effects volume)
  Object.assign(s, normalizeAudioPrefs({ ...r, sfxVolume: s.sfxVolume }));
  s.access = normalizeAccessPrefs(r.access);
  const before5 = typeof r.settingsVersion !== 'number' || r.settingsVersion < 5;
  s.pad = normalizePadPrefs(before5 ? upgradeOldPadDefaults(r.pad) : r.pad);
  s.bindings = normalizeBindings(r.bindings);
  s.padGlyphs = normalizeGlyphChoice(r.padGlyphs);
  s.aim = normalizeAimPrefs(r.aim);
  s.sensitivity = normalizeSensitivity(r.sensitivity);
  s.invertY = s.invertY === true;
  Object.assign(s, normalizeDisplayPrefs(s));
  s.settingsVersion = SETTINGS_VERSION;
  return s;
}

/** Stored graphics overrides, repaired: an object of text values (anything else is dropped). */
function normalizeGraphics(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

export function emptyStats(): PlayerStats {
  return { battles: 0, wins: 0, losses: 0, draws: 0, kills: 0, deaths: 0, damage: 0, shotsFired: 0, shotsHit: 0, objectives: 0, creditsEarned: 0, componentsEarned: 0, timePlayed: 0, bestDamage: 0, bestKills: 0 };
}

export function emptyComponents(n = 0): ComponentCounts {
  return { gears: n, plates: n, coils: n, chips: n, circuits: n };
}

/** Name a fresh platform holds until something is built on it (never a robot's name). */
const EMPTY_PLATFORM_NAME = 'Empty platform';

/** Name a robot gets when it is first built on a fresh platform: "Robot 2". */
export function defaultRobotName(slot: number): string {
  return `Robot ${slot + 1}`;
}

export function emptyRobot(name = EMPTY_PLATFORM_NAME): RobotSlotData {
  return { name, chassis: null, body: null, head: null, weapons: [], devices: [null, null], paint: {} };
}

/** A robot slot holding a complete loadout. */
export function robotFromLoadout(l: Loadout): RobotSlotData {
  const r = emptyRobot(l.name);
  r.chassis = { ...l.chassis };
  r.body = { shell: l.body.shell, batteries: [...l.body.batteries] };
  r.head = l.head;
  r.weapons = l.weapons.map((w) => (w ? { mechanism: w.mechanism, barrels: [...w.barrels] } : null));
  r.devices = [l.devices[0] ?? null, l.devices[1] ?? null];
  r.paint = { ...(l.paint ?? {}) };
  return r;
}

export function defaultProfile(): ProfileData {
  const robots = [robotFromLoadout(STARTER_LOADOUT)];
  while (robots.length < START_ROBOT_SLOTS) robots.push(emptyRobot());
  return {
    version: PROFILE_VERSION,
    name: 'Pilot',
    credits: STARTER_CREDITS,
    xp: 0,
    components: emptyComponents(),
    // The starter inventory is exactly what Patch is built from, so nothing is loose.
    inventory: subtractCounts({ ...STARTER_INVENTORY }, loadoutPartCounts(STARTER_LOADOUT)),
    modules: [],
    nextUid: 1,
    robots,
    selectedSlot: 0,
    upgrades: {},
    stats: emptyStats(),
    settings: defaultSettings(),
    // Issue #22: a profile made by this build takes the first-time flow (tutorial/onboarding.ts).
    flags: { newPilot: true },
    pendingBattles: [],
    meta: emptyMeta(),
    mastery: {},
  };
}

/** `?profile=rich`: level 30, lots of credits and components, several of every part. */
export function richProfile(): ProfileData {
  const p = defaultProfile();
  p.name = 'Rich Pilot';
  p.credits = 250000;
  p.xp = xpForLevel(MAX_PLAYER_LEVEL);
  p.components = emptyComponents(60);
  for (const part of allParts()) p.inventory[part.id] = (p.inventory[part.id] ?? 0) + 3;
  const octo: Loadout = {
    name: 'Octopus',
    chassis: { frame: 'strut', engine: 'hauler' },
    body: { shell: 'octo', batteries: ['cell', 'dynamo'] },
    head: 'lantern',
    weapons: [
      { mechanism: 'grip', barrels: ['rivet'] },
      { mechanism: 'grip', barrels: ['spritz'] },
      { mechanism: 'twitch', barrels: ['zapper'] },
      { mechanism: 'grip', barrels: ['fizz'] },
    ],
    devices: ['pal', 'ping'],
    paint: { all: '#3f8fd8' },
  };
  p.robots[1] = robotFromLoadout(octo);
  p.robots.push(emptyRobot());
  p.upgrades = { rivet: 3, scoot: 2, tin: 1 };
  p.modules.push(
    newModule(p, 'chassis', 'grinder', ['hauler']),
    newModule(p, 'body', 'keg', ['tank']),
    newModule(p, 'weapon', 'clamp', ['hammer']),
    newModule(p, 'weapon', 'yoke', ['longshot']),
  );
  return p;
}

function newModule(p: ProfileData, kind: ModuleKind, housing: string, insets: string[]): SavedModule {
  return { uid: p.nextUid++, kind, housing, insets: [...insets] };
}

/**
 * A stored profile, read (issue #30):
 *  - 'current' / 'migrated': brought to the current version step by step (shared/profile/
 *    migrations.ts), then repaired. `from` is the version it was stored as.
 *  - 'newer': written by a newer version of the game. `profile` is a fresh one (with the
 *    stored settings) to run the page on; the stored data must never be written over.
 *  - 'unreadable': not a profile, no version, older than the migration chain (versions 1–2,
 *    whose shape is lost) or a step failed. `profile` is a fresh one with the stored settings;
 *    keep the stored copy aside before saving over it.
 */
export type ProfileRead =
  | { status: 'current' | 'migrated'; profile: ProfileData; from: number }
  | { status: 'newer'; profile: ProfileData; version: number }
  | { status: 'unreadable'; profile: ProfileData; version?: number; reason: string };

export function readProfile(raw: unknown, schema: Schema = PROFILE_SCHEMA): ProfileRead {
  const m = migrate(raw, schema);
  if (!m.ok) {
    const r = raw && typeof raw === 'object' ? (raw as Partial<ProfileData>) : {};
    const profile = { ...defaultProfile(), settings: normalizeSettings(r.settings) };
    if (m.reason === 'newer') return { status: 'newer', profile, version: m.version! };
    return { status: 'unreadable', profile, version: m.version, reason: m.message };
  }
  const profile = repairProfile(m.value as Partial<ProfileData>);
  profile.version = schema.version;
  return { status: m.from === schema.version ? 'current' : 'migrated', profile, from: m.from };
}

/** A stored profile, migrated and repaired; anything unreadable or newer gives a fresh profile with the stored settings. */
export function normalizeProfile(raw: unknown, schema: Schema = PROFILE_SCHEMA): ProfileData {
  return readProfile(raw, schema).profile;
}

/** Repair whatever a current-version profile is missing or has wrong. */
function repairProfile(r: Partial<ProfileData>): ProfileData {
  const def = defaultProfile();
  const settings = normalizeSettings(r.settings);
  const p: ProfileData = {
    ...def,
    ...r,
    settings,
    components: { ...def.components, ...(r.components ?? {}) },
    stats: { ...def.stats, ...(r.stats ?? {}) },
    inventory: { ...(r.inventory ?? {}) },
    modules: Array.isArray(r.modules) ? r.modules.filter((m) => m && isPart(m.housing)).map(sanitizeModule) : [],
    robots: Array.isArray(r.robots) && r.robots.length ? r.robots : def.robots,
    upgrades: { ...(r.upgrades ?? {}) },
  };
  for (const id of Object.keys(p.inventory)) if (!isPart(id) || !(p.inventory[id]! > 0)) delete p.inventory[id];
  p.robots = p.robots.map((rb) => sanitizeRobot(rb));
  // Saves from before robots were named on their first build: never keep the placeholder.
  p.robots.forEach((rb, i) => {
    if (rb.name === EMPTY_PLATFORM_NAME && !isRobotEmpty(rb)) rb.name = defaultRobotName(i);
  });
  while (p.robots.length < START_ROBOT_SLOTS) p.robots.push(emptyRobot());
  p.flags = { ...(r.flags ?? {}) };
  // a battle on a map that has left the game is dropped, not counted as a loss (the player did nothing wrong)
  p.pendingBattles = Array.isArray(r.pendingBattles) ? r.pendingBattles.filter((b) => b && p.robots[b.slot] && hasMap(b.map)).map((b) => withoutKeys(b, ['startCondition'])) : [];
  p.meta = normalizeMeta(r.meta);
  p.mastery = normalizeMastery(r.mastery);
  // Stage 7 "no repairs": saves from before carried damage, ammo, a battle lock, worn heads and
  // auto-repair / auto-resupply toggles. All of it is dropped — every robot is intact and ready.
  for (const k of ['autoRepair', 'autoResupply', 'wornHeads']) delete (p as unknown as Record<string, unknown>)[k];
  p.selectedSlot = Math.max(0, Math.min(p.robots.length - 1, Math.floor(num(p.selectedSlot, 0))));
  // Stage 5: hand-edited or damaged saves — every number must be a finite number.
  p.credits = Math.max(0, Math.floor(num(p.credits, def.credits)));
  p.xp = Math.max(0, Math.floor(num(p.xp, 0)));
  for (const k of Object.keys(p.components) as (keyof ComponentCounts)[]) p.components[k] = Math.max(0, Math.floor(num(p.components[k], 0)));
  for (const k of Object.keys(p.stats) as (keyof PlayerStats)[]) (p.stats as unknown as Record<string, number>)[k] = Math.max(0, num(p.stats[k], 0));
  for (const id of Object.keys(p.upgrades)) p.upgrades[id] = Math.max(0, Math.min(10, Math.floor(num(p.upgrades[id], 0))));
  p.name = typeof p.name === 'string' && p.name.trim() ? p.name.slice(0, 24) : def.name;
  p.nextUid = Math.max(p.nextUid || 1, ...p.modules.map((m) => m.uid + 1));
  return p;
}

// ------------------------------------------------------------------ account sync (Stage 9)

/** The part of a profile an account keeps on the server: everything except this device's
 *  `settings` (quality, sensitivity… are per device) and `pendingBattles` (local resume data). */
export type SyncedProfile = Omit<ProfileData, 'settings' | 'pendingBattles'>;

export function syncedProfile(p: ProfileData): SyncedProfile {
  const { settings: _s, pendingBattles: _b, ...rest } = p;
  return rest;
}

/**
 * An account's synced copy read like a stored save (migrated from an older version, then
 * repaired), plus this device's own settings and pending battles. 'newer' and 'unreadable'
 * carry a fresh profile that must never replace progress. The server runs the same read
 * (server/accounts.ts) with `local` = defaults.
 */
export function readSynced(local: Pick<ProfileData, 'settings' | 'pendingBattles'>, remote: unknown, name?: string, schema: Schema = PROFILE_SCHEMA): ProfileRead {
  const r = remote && typeof remote === 'object' && !Array.isArray(remote) ? readProfile({ ...remote, settings: local.settings, pendingBattles: local.pendingBattles }, schema) : readProfile(remote, schema);
  if (name && (r.status === 'current' || r.status === 'migrated')) r.profile.name = name;
  return r;
}

/** readSynced's profile when it is current or migrated; null otherwise (never silently replace progress with a fresh profile). */
export function mergeSynced(local: Pick<ProfileData, 'settings' | 'pendingBattles'>, remote: unknown, name?: string, schema: Schema = PROFILE_SCHEMA): ProfileData | null {
  const r = readSynced(local, remote, name, schema);
  return r.status === 'current' || r.status === 'migrated' ? r.profile : null;
}

function num(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d;
}

/** A copy of `o` without the listed (retired) keys. */
function withoutKeys<T extends object>(o: T, keys: string[]): T {
  const out = { ...o } as Record<string, unknown>;
  for (const k of keys) delete out[k];
  return out as T;
}

function sanitizeModule(m: SavedModule): SavedModule {
  const insets = Array.isArray(m.insets) ? m.insets.filter((i) => isPart(i)) : [];
  return { uid: Math.floor(num(m.uid, 0)), kind: m.kind, housing: m.housing, insets: isPart(m.housing, 'mechanism') ? fillTwinPair(m.housing, insets) : insets };
}

/**
 * Saves from before the Twin took two barrels hold a Twin with one barrel (the game mounted
 * it twice); give it its matching pair so the module stays valid.
 */
function fillTwinPair(mechanism: string, barrels: string[]): string[] {
  const n = getMechanism(mechanism).barrelSlots;
  return barrels.length === 1 && n > 1 ? Array.from({ length: n }, () => barrels[0]!) : barrels;
}

function sanitizeRobot(r: RobotSlotData): RobotSlotData {
  if (!r || typeof r !== 'object') return emptyRobot();
  const out = withoutKeys({ ...emptyRobot(), ...r }, ['condition', 'ammo', 'locked']);
  out.name = typeof out.name === 'string' ? out.name.slice(0, 24) : String(out.name ?? 'Robot').slice(0, 24);
  if (out.chassis && !(isPart(out.chassis.frame, 'frame') && isPart(out.chassis.engine, 'engine'))) out.chassis = null;
  if (out.body && !isPart(out.body.shell, 'shell')) out.body = null;
  if (out.head && !isPart(out.head, 'head')) out.head = null;
  if (!out.body) out.weapons = [];
  else {
    const arms = getShell(out.body.shell).arms;
    out.weapons = Array.from({ length: arms }, (_, i) => {
      const w = r.weapons?.[i];
      return w && isPart(w.mechanism, 'mechanism') && Array.isArray(w.barrels) && w.barrels.every((b) => isPart(b, 'barrel'))
        ? { ...w, barrels: fillTwinPair(w.mechanism, w.barrels) }
        : null;
    });
  }
  out.devices = [0, 1].map((i) => (r.devices?.[i] && isPart(r.devices[i]!, 'device') ? r.devices[i]! : null));
  out.paint = { ...(r.paint ?? {}) };
  return out;
}

// ------------------------------------------------------------------ counting helpers

function addCount(rec: Record<string, number>, id: string, n = 1): void {
  rec[id] = (rec[id] ?? 0) + n;
  if (rec[id]! <= 0) delete rec[id];
}

function subtractCounts(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const out = { ...a };
  for (const [id, n] of Object.entries(b)) addCount(out, id, -n);
  return out;
}

export function loadoutPartCounts(l: Loadout): Record<string, number> {
  const c: Record<string, number> = {};
  for (const ids of Object.values(moduleParts(l))) for (const id of ids ?? []) addCount(c, id);
  return c;
}

function robotPartIds(r: RobotSlotData): string[] {
  const ids: string[] = [];
  if (r.chassis) ids.push(r.chassis.frame, r.chassis.engine);
  if (r.body) ids.push(r.body.shell, ...r.body.batteries);
  if (r.head) ids.push(r.head);
  for (const w of r.weapons) if (w) ids.push(w.mechanism, ...w.barrels);
  for (const d of r.devices) if (d) ids.push(d);
  return ids;
}

export interface Ownership {
  loose: number;
  inModules: number;
  onRobots: number;
  total: number;
}

export function ownership(p: ProfileData, partId: string): Ownership {
  const loose = p.inventory[partId] ?? 0;
  let inModules = 0;
  for (const m of p.modules) for (const id of [m.housing, ...m.insets]) if (id === partId) inModules++;
  let onRobots = 0;
  for (const r of p.robots) for (const id of robotPartIds(r)) if (id === partId) onRobots++;
  return { loose, inModules, onRobots, total: loose + inModules + onRobots };
}

export function ownsPart(p: ProfileData, partId: string): boolean {
  return ownership(p, partId).total > 0;
}

export function playerLevel(p: ProfileData): number {
  return levelFromXp(p.xp);
}

export function totalComponents(p: ProfileData): number {
  return COMPONENT_TYPES.reduce((a, t) => a + p.components[t], 0);
}

// ------------------------------------------------------------------ modules / workbench

export const HOUSING_KIND: Partial<Record<PartCategory, ModuleKind>> = { frame: 'chassis', shell: 'body', mechanism: 'weapon' };
export const INSET_CATEGORY: Record<ModuleKind, PartCategory> = { chassis: 'engine', body: 'battery', weapon: 'barrel' };
export const HOUSING_CATEGORY: Record<ModuleKind, PartCategory> = { chassis: 'frame', body: 'shell', weapon: 'mechanism' };

export function moduleKindOf(housing: string): ModuleKind | null {
  const p = findPart(housing);
  return p ? (HOUSING_KIND[p.category] ?? null) : null;
}

/** How many insets a housing takes: `min` needed to save, `max` sockets. */
export function insetSlots(housing: string): { category: PartCategory; min: number; max: number } {
  const kind = moduleKindOf(housing);
  if (kind === 'chassis') return { category: 'engine', min: 1, max: 1 };
  if (kind === 'body') return { category: 'battery', min: 1, max: getShell(housing).batterySlots };
  if (kind === 'weapon') {
    const n = getMechanism(housing).barrelSlots;
    return { category: 'barrel', min: n, max: n };
  }
  return { category: 'engine', min: 0, max: 0 };
}

/**
 * Whether `inset` may go into `housing` (category and class rules). `placed` = the insets
 * already fitted: a Twin's second barrel must be the same barrel as its first.
 */
export function insetFits(housing: string, inset: string, placed: readonly string[] = []): Result {
  const kind = moduleKindOf(housing);
  const part = findPart(inset);
  if (!kind || !part) return fail('Unknown part');
  if (part.category !== INSET_CATEGORY[kind]) return fail(`${findPart(housing)!.name} takes ${INSET_CATEGORY[kind]}s`);
  if (kind === 'weapon' && !barrelFits(housing, inset)) {
    const m = getMechanism(housing);
    return fail(`Needs a ${CLASS_NAME[m.cls]} barrel (barrel class must match the mechanism)`);
  }
  if (kind === 'weapon' && placed[0] !== undefined && placed[0] !== inset) {
    return fail(`${findPart(housing)!.name}'s barrels must match: add a second ${findPart(placed[0])?.name ?? placed[0]}`);
  }
  return ok(undefined);
}

export const CLASS_NAME = { L: 'Light', M: 'Medium', H: 'Heavy' } as const;

function takeLoose(p: ProfileData, ids: string[]): Result {
  const need: Record<string, number> = {};
  for (const id of ids) addCount(need, id);
  for (const [id, n] of Object.entries(need)) {
    if ((p.inventory[id] ?? 0) < n) return fail(`You need ${n}× ${findPart(id)?.name ?? id} in your inventory`);
  }
  for (const id of ids) addCount(p.inventory, id, -1);
  return ok(undefined);
}

export function assembleModule(p: ProfileData, housing: string, insets: string[]): Result<SavedModule> {
  const kind = moduleKindOf(housing);
  if (!kind) return fail('Pick a frame, shell or mechanism as the housing');
  const slots = insetSlots(housing);
  if (insets.length < slots.min) return fail(`Add ${slots.min === 1 ? 'an' : slots.min} ${slots.category}${slots.min > 1 ? 's' : ''} first`);
  if (insets.length > slots.max) return fail(`${findPart(housing)!.name} has only ${slots.max} ${slots.category} socket(s)`);
  for (let k = 0; k < insets.length; k++) {
    const f = insetFits(housing, insets[k]!, insets.slice(0, k));
    if (!f.ok) return f;
  }
  const t = takeLoose(p, [housing, ...insets]);
  if (!t.ok) return t;
  const m = newModule(p, kind, housing, insets);
  p.modules.push(m);
  p.flags.savedModule = true;
  p.meta.counters.modulesBuilt = (p.meta.counters.modulesBuilt ?? 0) + 1;
  return ok(m);
}

/** Default inset for quick-assemble: the cheapest owned compatible loose inset. */
export function defaultInset(p: ProfileData, housing: string, exclude: Record<string, number> = {}): string | null {
  const slots = insetSlots(housing);
  const candidates = partsOf(slots.category)
    .filter((part) => insetFits(housing, part.id).ok && (p.inventory[part.id] ?? 0) - (exclude[part.id] ?? 0) > 0)
    .sort((a, b) => a.price - b.price);
  return candidates[0]?.id ?? null;
}

/** The inset(s) Quick assemble would use for this housing: the cheapest owned parts that fit,
 *  filling the required sockets only; null when the inventory has none that fit. */
export function quickAssemblePick(p: ProfileData, housing: string): string[] | null {
  const slots = insetSlots(housing);
  const picked: string[] = [];
  const used: Record<string, number> = { [housing]: 1 };
  if (moduleKindOf(housing) === 'weapon' && slots.min > 1) {
    // a Twin: the cheapest barrel the player owns enough of to fill every socket
    const pair = partsOf('barrel')
      .filter((part) => insetFits(housing, part.id).ok && (p.inventory[part.id] ?? 0) >= slots.min)
      .sort((a, b) => a.price - b.price)[0];
    return pair ? Array.from({ length: slots.min }, () => pair.id) : null;
  }
  for (let i = 0; i < slots.min; i++) {
    const id = defaultInset(p, housing, used);
    if (!id) return null;
    picked.push(id);
    addCount(used, id);
  }
  return picked;
}

/** "Quick assemble" (§2.11, our addition): housing + default inset(s), saved in one click. */
export function quickAssemble(p: ProfileData, housing: string): Result<SavedModule> {
  const picked = quickAssemblePick(p, housing);
  if (!picked) {
    const slots = insetSlots(housing);
    if (moduleKindOf(housing) === 'weapon' && slots.min > 1) return fail(`${findPart(housing)!.name} needs ${slots.min} of the same barrel — buy another in the Store`);
    return fail(`No compatible ${slots.category} in your inventory — buy one in the Store`);
  }
  return assembleModule(p, housing, picked);
}

export function disassembleModule(p: ProfileData, uid: number): Result {
  const i = p.modules.findIndex((m) => m.uid === uid);
  if (i < 0) return fail('Module not found');
  const m = p.modules[i]!;
  p.modules.splice(i, 1);
  for (const id of [m.housing, ...m.insets]) addCount(p.inventory, id);
  return ok(undefined);
}

export function moduleName(housing: string, insets: string[]): string {
  const h = findPart(housing)?.name ?? housing;
  // repeated insets read as one name with a count: "Twin + Furnace ×2"
  const ins: string[] = [];
  for (let k = 0; k < insets.length; ) {
    let n = 1;
    while (insets[k + n] === insets[k]) n++;
    const name = findPart(insets[k]!)?.name ?? insets[k]!;
    ins.push(n > 1 ? `${name} ×${n}` : name);
    k += n;
  }
  return ins.length ? `${h} + ${ins.join(' + ')}` : h;
}

// ------------------------------------------------------------------ robots

export type MountTarget = ModuleSlot | 'device0' | 'device1';

export function robotLoadout(p: ProfileData, slot: number): Loadout | null {
  const r = p.robots[slot];
  const b = robotBuild(p, slot);
  if (!r || !b || !b.body || !b.head) return null;
  const l: Loadout = { ...b, body: b.body, head: b.head };
  const ups: Record<string, number> = {};
  for (const id of robotPartIds(r)) if (p.upgrades[id]) ups[id] = Math.min(maxUpgradeLevel(id), p.upgrades[id]!);
  if (Object.keys(ups).length) l.upgrades = ups;
  return validateLoadout(l).ok ? l : null;
}

/** The robot as far as it is built, for the garage platform; null until it has a chassis. */
export function robotBuild(p: ProfileData, slot: number): RobotBuild | null {
  const r = p.robots[slot];
  if (!r?.chassis) return null;
  const b: RobotBuild = {
    name: r.name,
    chassis: { ...r.chassis },
    body: r.body ? { shell: r.body.shell, batteries: [...r.body.batteries] } : null,
    head: r.head,
    weapons: r.weapons.map((w) => (w ? { mechanism: w.mechanism, barrels: [...w.barrels] } : null)),
    devices: [r.devices[0] ?? null, r.devices[1] ?? null],
  };
  if (Object.keys(r.paint).length) b.paint = { ...r.paint };
  return b;
}

/** What a robot still needs before it can fight. Empty = complete. */
export function robotMissing(r: RobotSlotData): string[] {
  const out: string[] = [];
  if (!r.chassis) out.push('a chassis module');
  if (!r.body) out.push('a body module');
  if (!r.head) out.push('a head');
  return out;
}

export function isRobotEmpty(r: RobotSlotData): boolean {
  return !r.chassis && !r.body && !r.head && r.devices.every((d) => !d);
}

export interface RobotStatus {
  complete: boolean;
  missing: string[];
}

export function robotStatus(r: RobotSlotData): RobotStatus {
  const missing = robotMissing(r);
  return { complete: missing.length === 0, missing };
}

function editable(p: ProfileData, slot: number): Result<RobotSlotData> {
  const r = p.robots[slot];
  if (!r) return fail('No such robot slot');
  return ok(r);
}

function moduleToInventory(p: ProfileData, kind: ModuleKind, housing: string, insets: string[]): void {
  p.modules.push(newModule(p, kind, housing, insets));
}

/** Remove a mounted piece and everything attached to it (§2.11 right-click). */
export function unmount(p: ProfileData, slot: number, target: MountTarget): Result {
  const e = editable(p, slot);
  if (!e.ok) return e;
  const r = e.value;
  const dropWeapon = (i: number): void => {
    const w = r.weapons[i];
    if (!w) return;
    moduleToInventory(p, 'weapon', w.mechanism, w.barrels);
    r.weapons[i] = null;
  };
  const dropDevice = (i: number): void => {
    const d = r.devices[i];
    if (d) addCount(p.inventory, d);
    r.devices[i] = null;
  };
  const dropHead = (): void => {
    if (r.head) addCount(p.inventory, r.head);
    r.head = null;
  };
  const dropBody = (): void => {
    r.weapons.forEach((_, i) => dropWeapon(i));
    dropDevice(0);
    dropDevice(1);
    dropHead();
    if (r.body) moduleToInventory(p, 'body', r.body.shell, r.body.batteries);
    r.body = null;
    r.weapons = [];
  };
  if (target === 'device0' || target === 'device1') dropDevice(target === 'device0' ? 0 : 1);
  else if (target === 'head') dropHead();
  else if (target === 'body') dropBody();
  else if (target === 'chassis') {
    dropBody();
    if (r.chassis) moduleToInventory(p, 'chassis', r.chassis.frame, [r.chassis.engine]);
    r.chassis = null;
  } else {
    const i = Number(target.slice(6));
    if (!r.weapons[i]) return fail('That arm is empty');
    dropWeapon(i);
  }
  return ok(undefined);
}

/**
 * Put a saved module on a robot. Chassis first, then body, then weapons (§2.11). Mounting
 * over an occupied slot swaps: the old module goes back to the inventory (a new body keeps
 * the head, devices and as many weapons as it has arms).
 */
export function mountModule(p: ProfileData, slot: number, uid: number, weaponIndex?: number): Result {
  const e = editable(p, slot);
  if (!e.ok) return e;
  const r = e.value;
  const mi = p.modules.findIndex((m) => m.uid === uid);
  if (mi < 0) return fail('Module not found');
  const m = p.modules[mi]!;
  if (m.kind === 'chassis') {
    p.modules.splice(mi, 1);
    if (r.chassis) moduleToInventory(p, 'chassis', r.chassis.frame, [r.chassis.engine]);
    r.chassis = { frame: m.housing, engine: m.insets[0]! };
    if (r.name === EMPTY_PLATFORM_NAME) r.name = defaultRobotName(slot);
    return ok(undefined);
  }
  if (!r.chassis) return fail('Place a chassis module first — the body sits on it');
  if (m.kind === 'body') {
    p.modules.splice(mi, 1);
    const arms = getShell(m.housing).arms;
    if (r.body) moduleToInventory(p, 'body', r.body.shell, r.body.batteries);
    // Arms beyond the new shell's count come off.
    for (let i = arms; i < r.weapons.length; i++) {
      const w = r.weapons[i];
      if (w) moduleToInventory(p, 'weapon', w.mechanism, w.barrels);
    }
    r.weapons = Array.from({ length: arms }, (_, i) => r.weapons[i] ?? null);
    r.body = { shell: m.housing, batteries: [...m.insets] };
    return ok(undefined);
  }
  if (!r.body) return fail('Place a body module first — weapons go on its arms');
  let i = weaponIndex ?? r.weapons.findIndex((w) => !w);
  if (i < 0) i = 0;
  if (i >= r.weapons.length) return fail(`${getShell(r.body.shell).name} has only ${r.weapons.length} arms`);
  p.modules.splice(mi, 1);
  const old = r.weapons[i];
  if (old) moduleToInventory(p, 'weapon', old.mechanism, old.barrels);
  r.weapons[i] = { mechanism: m.housing, barrels: [...m.insets] };
  return ok(undefined);
}

/** Heads and devices are single pieces taken straight from the loose inventory. */
export function mountPart(p: ProfileData, slot: number, partId: string, deviceIndex?: number): Result {
  const e = editable(p, slot);
  if (!e.ok) return e;
  const r = e.value;
  const part = findPart(partId);
  if (!part || (part.category !== 'head' && part.category !== 'device')) return fail('Only heads and devices are mounted as single parts — build modules on the Workbench');
  if (!r.body) return fail(`Place a body module first — the ${part.category} attaches to it`);
  if ((p.inventory[partId] ?? 0) < 1) return fail(`No spare ${part.name} in your inventory`);
  addCount(p.inventory, partId, -1);
  if (part.category === 'head') {
    if (r.head) addCount(p.inventory, r.head);
    r.head = partId;
  } else {
    let i = deviceIndex ?? r.devices.findIndex((d) => !d);
    if (i < 0) i = 0;
    const old = r.devices[i];
    if (old) addCount(p.inventory, old);
    r.devices[i] = partId;
  }
  return ok(undefined);
}

export function renameRobot(p: ProfileData, slot: number, name: string): Result {
  const r = p.robots[slot];
  if (!r) return fail('No such robot slot');
  const n = name.trim().slice(0, 18);
  if (!n) return fail('Name cannot be empty');
  r.name = n;
  return ok(undefined);
}

export function setPaint(p: ProfileData, slot: number, key: string, color: string | null): Result {
  const r = p.robots[slot];
  if (!r) return fail('No such robot slot');
  if (color === null) delete r.paint[key];
  else if (!/^#[0-9a-fA-F]{6}$/.test(color)) return fail('Bad colour');
  else {
    // Issue #81: reward paints are earned by level.
    const reward = rewardPaint(color);
    if (reward && playerLevel(p) < reward.level) return fail(`${reward.name} paint unlocks at level ${reward.level}`);
    if (key === 'all') r.paint = {};
    r.paint[key] = color;
  }
  return ok(undefined);
}

export function buyRobotSlot(p: ProfileData): Result<number> {
  const price = nextSlotPrice(p);
  if (p.credits < price) return fail(`A new platform costs ${price} credits`);
  p.credits -= price;
  p.robots.push(emptyRobot());
  return ok(p.robots.length - 1);
}

/** The next platform's price; issue #81: platforms earned by level are free. */
export function nextSlotPrice(p: ProfileData): number {
  return robotSlotPrice(p.robots.length, freePlatforms(playerLevel(p)));
}

// ------------------------------------------------------------------ store

export function canBuy(p: ProfileData, part: PartDef): Result {
  if (playerLevel(p) < part.unlockLevel) return fail(`Unlocks at player level ${part.unlockLevel}`);
  if (p.credits < part.price) return fail(`Costs ${part.price} credits`);
  return ok(undefined);
}

export function buyPart(p: ProfileData, partId: string): Result<number> {
  const part = findPart(partId);
  if (!part) return fail('Unknown part');
  const c = canBuy(p, part);
  if (!c.ok) return c;
  p.credits -= part.price;
  addCount(p.inventory, partId);
  return ok(part.price);
}

/** Only loose parts can be sold (take modules apart on the Workbench first). */
export function sellPart(p: ProfileData, partId: string): Result<number> {
  if ((p.inventory[partId] ?? 0) < 1) return fail('Only loose parts can be sold');
  const price = sellPrice(partId);
  addCount(p.inventory, partId, -1);
  p.credits += price;
  return ok(price);
}

// ------------------------------------------------------------------ upgrades

export function upgradeLevel(p: ProfileData, partId: string): number {
  return p.upgrades[partId] ?? 0;
}

export interface UpgradeCheck {
  next: number;
  max: number;
  credits: number;
  components: number;
  component: ComponentType;
  requiredLevel: number;
  /** null when it can be bought now. */
  blocker: string | null;
}

export function upgradeCheck(p: ProfileData, partId: string): UpgradeCheck | null {
  const part = findPart(partId);
  if (!part) return null;
  const cur = upgradeLevel(p, partId);
  const max = maxUpgradeLevel(partId);
  const next = Math.min(max, cur + 1);
  const cost = upgradeCost(part, next);
  const requiredLevel = upgradeRequiredPlayerLevel(next);
  let blocker: string | null = null;
  if (cur >= max) blocker = 'Fully upgraded';
  else if (!ownsPart(p, partId)) blocker = 'You do not own this part';
  else if (playerLevel(p) < requiredLevel) blocker = `Needs player level ${requiredLevel}`;
  else if (p.components[cost.component] < cost.components) blocker = `Needs ${cost.components} ${cost.component}`;
  else if (p.credits < cost.credits) blocker = `Needs ${cost.credits} credits`;
  return { next, max, credits: cost.credits, components: cost.components, component: cost.component, requiredLevel, blocker };
}

export function upgradePart(p: ProfileData, partId: string): Result<number> {
  const c = upgradeCheck(p, partId);
  if (!c) return fail('Unknown part');
  if (c.blocker) return fail(c.blocker);
  p.credits -= c.credits;
  p.components[c.component] -= c.components;
  p.upgrades[partId] = c.next;
  return ok(c.next);
}

// ------------------------------------------------------------------ battle results

export type Outcome = 'win' | 'loss' | 'draw';

/** What one battle did to the player's robot (built from the World by the client). */
export interface BattleResult {
  outcome: Outcome;
  damage: number;
  kills: number;
  died: boolean;
  objectiveActions: number;
  shotsFired: number;
  shotsHit: number;
  durationSec: number;
  /** Robot rank at battle start. */
  rank: number;
  /** Deterministic randomness for component drops. */
  seed: number;
  // Stage 7 (missions/achievements). Optional: tallied by the client from sim events.
  /** Mode id ('tdm', 'batteries', 'bombs', …). */
  mode?: string;
  /** Enemy modules this robot destroyed (it dealt the final hit). */
  modulesDestroyed?: number;
  pickups?: number;
  deviceUses?: number;
  // Issue #81 — King of the Yard (BattleTally, from the mode's `holdSecond` events).
  /** Seconds the robot stood on the open point. */
  pointSeconds?: number;
  /** Points its team scored while it stood on the point. */
  pointScore?: number;
  /** Times its team took the point while it stood on it. */
  pointCaptures?: number;
  /** The battle reached the results screen: roll the free post-match crate. */
  crate?: boolean;
  /** Local day for mission rollover (meta.localDay()); omitted = keep the stored day. */
  day?: string;
  /**
   * Issue #39: the online match this battle was (its id from the match config). The server pays
   * a signed-in pilot's online battles itself, once per match and account, so a reported battle
   * with the id of a match the server paid, or is still running with that pilot, is refused.
   */
  match?: string;
}

export interface RewardSummary {
  credits: number;
  xp: number;
  components: Partial<ComponentCounts>;
  levelBefore: number;
  levelAfter: number;
  xpBefore: number;
  xpAfter: number;
  /** Daily mission progress made by this battle. */
  missions: MissionProgressLine[];
  /** The free crate this battle earned (also stored as `meta.crate` until opened). */
  crate: Crate | null;
}

function lcg(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Apply a finished battle to the profile (§2.10): credits and XP from economy.ts, component
 * drops (types follow the parts on the robot that fought), stats, missions and the crate.
 * Nothing carries over to the robot: it is intact and fully loaded for the next battle.
 */
export function applyBattleResult(p: ProfileData, slot: number, res: BattleResult): RewardSummary {
  const perf = { damage: res.damage, kills: res.kills, objectiveActions: res.objectiveActions, won: res.outcome === 'win', rank: res.rank };
  const credits = matchCredits(perf);
  const xp = matchXp(perf);
  const levelBefore = playerLevel(p);
  const xpBefore = p.xp;
  p.credits += credits;
  p.xp += xp;
  const rnd = lcg(res.seed);
  const r = p.robots[slot];
  const count = componentDropCount(res.outcome === 'win', rnd());
  const pool = r ? robotPartIds(r).map((id) => COMPONENT_FOR[findPart(id)!.category]) : [...COMPONENT_TYPES];
  const comps: Partial<ComponentCounts> = {};
  for (let i = 0; i < count; i++) {
    // Mostly the kinds of parts you fought with, sometimes any kind.
    const t = rnd() < 0.75 && pool.length ? pool[Math.floor(rnd() * pool.length)]! : COMPONENT_TYPES[Math.floor(rnd() * COMPONENT_TYPES.length)]!;
    comps[t] = (comps[t] ?? 0) + 1;
    p.components[t]++;
  }
  const st = p.stats;
  st.battles++;
  if (res.outcome === 'win') st.wins++;
  else if (res.outcome === 'loss') st.losses++;
  else st.draws++;
  st.kills += res.kills;
  st.deaths += res.died ? 1 : 0;
  st.damage += Math.round(res.damage);
  st.shotsFired += res.shotsFired;
  st.shotsHit += res.shotsHit;
  st.objectives += res.objectiveActions;
  st.creditsEarned += credits;
  st.componentsEarned += count;
  st.timePlayed += Math.round(res.durationSec);
  st.bestDamage = Math.max(st.bestDamage, Math.round(res.damage));
  st.bestKills = Math.max(st.bestKills, res.kills);
  // Issue #81: part mastery — once per different part on the robot that fought.
  if (r) {
    for (const id of new Set(robotPartIds(r))) {
      const m = (p.mastery[id] ??= { battles: 0, damage: 0 });
      m.battles++;
      m.damage += Math.round(res.damage);
    }
  }
  const frame = r?.chassis ? findPart(r.chassis.frame) : undefined;
  const missions = recordBattle(
    p,
    {
      outcome: res.outcome,
      damage: res.damage,
      kills: res.kills,
      died: res.died,
      objectiveActions: res.objectiveActions,
      shotsFired: res.shotsFired,
      shotsHit: res.shotsHit,
      mode: res.mode ?? '',
      modulesDestroyed: res.modulesDestroyed ?? 0,
      pickups: res.pickups ?? 0,
      deviceUses: res.deviceUses ?? 0,
      pointSeconds: res.pointSeconds ?? 0,
      pointScore: res.pointScore ?? 0,
      pointCaptures: res.pointCaptures ?? 0,
      cls: frame && 'cls' in frame ? (frame.cls as 'L' | 'M' | 'H') : null,
    },
    res.day ?? null,
  );
  let crate: Crate | null = null;
  if (res.crate) {
    // One crate waits at a time: an older unopened one is opened for the player first.
    openCrate(p);
    crate = p.meta.crate = rollCrate(playerLevel(p), res.outcome, res.seed);
  }
  return { credits, xp, components: comps, levelBefore, levelAfter: playerLevel(p), xpBefore, xpAfter: p.xp, missions, crate };
}

export function robotRankOf(p: ProfileData, slot: number): number {
  const l = robotLoadout(p, slot);
  return l ? robotRank(l) : 1;
}

wireMetaHelpers({ maxRank: (p) => Math.max(1, ...p.robots.map((_, i) => robotRankOf(p, i))), level: playerLevel });
