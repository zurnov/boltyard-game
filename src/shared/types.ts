// Core shared types. Pure TS: no DOM, no three. Used by client, sim and server.
// SHARED FILE (PLAN.md §4 Stage 3): edits must be small and additive.

export type Vec3 = [number, number, number];

export type Team = 'red' | 'blue';
export const TEAMS: readonly Team[] = ['red', 'blue'];
export function otherTeam(t: Team): Team {
  return t === 'red' ? 'blue' : 'red';
}

/** Robot ids are small positive integers assigned by World.create in player order. */
export type RobotId = number;

export type Difficulty = 'easy' | 'normal' | 'hard';
/**
 * Bot skill setting for a match: one level for every bot, or 'mixed' (each team gets the same
 * spread of rookies, regulars and aces; sim/ai/roster.ts mixedSkills).
 */
export type BotSkill = Difficulty | 'mixed';
/** How a bot fights, independent of its skill (sim/ai/styles.ts). */
export type BotStyle = 'brawler' | 'hunter' | 'marksman' | 'wingman' | 'flanker' | 'scrapper';

// ------------------------------------------------------------------ modules (§2.1)

/** Up to four weapon modules. Slot order: 0 left upper, 1 right upper, 2 left lower, 3 right lower. */
export const MAX_WEAPONS = 4;
export type WeaponIndex = 0 | 1 | 2 | 3;
export const WEAPON_INDICES: readonly WeaponIndex[] = [0, 1, 2, 3];

/** Modules that have their own durability and hitbox in battle. */
export type ModuleSlot = 'chassis' | 'body' | 'head' | 'weapon0' | 'weapon1' | 'weapon2' | 'weapon3';
export const MODULE_SLOTS: readonly ModuleSlot[] = ['chassis', 'body', 'head', 'weapon0', 'weapon1', 'weapon2', 'weapon3'];

export type WeaponSide = 'L' | 'R';
export const WEAPON_SIDES: readonly WeaponSide[] = ['L', 'R'];

/** Even slots are the left side, odd slots the right side (§2.1). */
export function weaponSide(i: number): WeaponSide {
  return i % 2 === 0 ? 'L' : 'R';
}
export function weaponSlot(i: number): ModuleSlot {
  return `weapon${i}` as ModuleSlot;
}
/** Weapon index of a module slot, or -1 for chassis/body/head. */
export function slotWeaponIndex(slot: ModuleSlot): number {
  return slot.startsWith('weapon') ? Number(slot.slice(6)) : -1;
}

export interface WeaponModuleSpec {
  mechanism: string;
  /** Barrel ids; exactly mechanism.barrelSlots entries (1 in the MVP). */
  barrels: string[];
}

/**
 * A complete robot build (§2.1). Parts are referenced by catalogue id.
 * `weapons.length` equals the shell's arm count (2 or 4); `null` = empty arm.
 */
export interface Loadout {
  name: string;
  chassis: { frame: string; engine: string };
  /** 1..shell.batterySlots batteries. */
  body: { shell: string; batteries: string[] };
  head: string;
  weapons: (WeaponModuleSpec | null)[];
  /** Always length 2 (device slots on every shell); `null` = empty. */
  devices: (string | null)[];
  /** Per module slot paint colour, CSS hex like "#d0d4da". Keys: ModuleSlot or 'all'. */
  paint?: Record<string, string>;
  /** Part id -> upgrade level 0..10 (devices 0..3). */
  upgrades?: Record<string, number>;
}

/** A robot as far as it is built (garage preview): a Loadout whose body and head may still be
 *  missing. Weapons and devices only exist once there is a body. */
export type RobotBuild = Omit<Loadout, 'body' | 'head'> & { body: Loadout['body'] | null; head: string | null };

/**
 * One tick of control input (PLAN.md §3 rule 6). Players and bots drive robots only
 * through this.
 * moveX: -1 (strafe left) .. 1 (strafe right). moveY: -1 (back) .. 1 (forward); both are
 * relative to aimYaw (the camera), for every chassis type (§2.4).
 * aimYaw/aimPitch: radians, world space, desired aim direction from the robot's aim pivot
 * (see shared/math.ts aimDir). Yaw 0 faces +Z; positive yaw turns toward +X. Pitch positive = up.
 * weaponToggle: 0, or a weapon slot number 1..4 to switch that weapon off/on. Edge-triggered:
 * send it on the key-press frame only (the sim also ignores a repeat of the previous value).
 */
export interface InputFrame {
  seq: number;
  moveX: number;
  moveY: number;
  aimYaw: number;
  aimPitch: number;
  fireL: boolean;
  fireR: boolean;
  sprint: boolean;
  device1: boolean;
  device2: boolean;
  interact: boolean;
  zoom: boolean;
  weaponToggle: number;
  /**
   * Issue #56: the server tick (fractional) at which the client drew the other robots when it made
   * this frame — what its crosshair was on. A lag-compensated world (the server's) rewinds the
   * other robots' hitboxes there for this frame's hitscan shots; absent = no rewind (bots,
   * offline play). The server clamps it on arrival (shared/lagComp.ts clampViewTick).
   */
  viewTick?: number;
  /**
   * Issue #153, server only (never sent): ticks of time from this pilot's frames trimmed from its
   * input backlog right before this one, unsimulated (server/Client.ts nextInput; at most one per
   * frame trimmed). The weapons count them on their cooldowns, so a trigger pull the client showed
   * does not land inside one.
   */
  trimmedTicks?: number;
}

export function emptyInput(seq = 0): InputFrame {
  return {
    seq,
    moveX: 0,
    moveY: 0,
    aimYaw: 0,
    aimPitch: 0,
    fireL: false,
    fireR: false,
    sprint: false,
    device1: false,
    device2: false,
    interact: false,
    zoom: false,
    weaponToggle: 0,
  };
}

/** A participant passed to World.create. */
export interface PlayerSpec {
  name: string;
  team: Team;
  loadout: Loadout;
  isBot: boolean;
  difficulty?: Difficulty;
  /** Bot only: how it fights (sim/ai/styles.ts). Default 'wingman'. */
  botStyle?: BotStyle;
  /** Optional bot preset id this loadout came from (cosmetic / debugging). */
  presetId?: string;
  /**
   * Ammo loaded per weapon slot (Resupply, §2.10). Missing / null entries = full.
   * Values are clamped to the weapon's max ammo.
   */
  ammo?: (number | null)[];
  /** Persisting damage (§2.10): module durability fraction 0..1 at battle start. Default 1. */
  condition?: Partial<Record<ModuleSlot, number>>;
}

/** JSON-safe value used in snapshots and mode-specific state. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
