// Catalogue record shapes (PLAN.md §2.1, §2.6). Numbers live in the sibling files and are
// on the plan's scale; durabilities are multiplied by DURABILITY_SCALE at use time.

export type PartCategory = 'frame' | 'engine' | 'shell' | 'battery' | 'head' | 'mechanism' | 'barrel' | 'device';
export const PART_CATEGORIES: readonly PartCategory[] = ['frame', 'engine', 'shell', 'battery', 'head', 'mechanism', 'barrel', 'device'];

/** Light / Medium / Heavy (1–3 dots in the UI). Barrel class must equal mechanism class. */
export type PartClass = 'L' | 'M' | 'H';

export interface PartCommon {
  id: string;
  name: string;
  description: string;
  /** Store price in credits (level 0). */
  price: number;
  /** Player level required to buy. */
  unlockLevel: number;
  /** Durability before DURABILITY_SCALE (0 for insets that add none). */
  durability: number;
  weight: number;
}

export type FrameType = 'wheeler' | 'hover' | 'tracker' | 'walker';

export interface FrameDef extends PartCommon {
  category: 'frame';
  cls: PartClass;
  type: FrameType;
  /** Top speed, m/s. */
  speed: number;
  weightLimit: number;
  /** 0..1: fraction of terrain slow that this frame cancels. Hovers ignore terrain entirely. */
  terrain: number;
  /** Chassis turn rate, deg/s. */
  turnRate: number;
}

export interface EngineDef extends PartCommon {
  category: 'engine';
  /** Multiplier on the frame's top speed (1.1 = +10%). */
  speedMult: number;
  /** Added to the frame's weight limit. */
  weightLimitMod: number;
}

export interface ShellDef extends PartCommon {
  category: 'shell';
  cls: PartClass;
  arms: 2 | 4;
  batterySlots: 1 | 2;
  deviceSlots: number;
}

export interface BatteryDef extends PartCommon {
  category: 'battery';
  capacity: number;
  /** Energy per second. */
  regen: number;
}

export interface HeadDef extends PartCommon {
  category: 'head';
}

/** Percent modifiers a mechanism applies to its barrel (0.35 = +35%). */
export interface MechanismMods {
  damage?: number;
  rate?: number;
  spread?: number;
  projectileSpeed?: number;
  /**
   * Issue #141: range change in place of `spread` on an exact barrel (no spread, no pattern,
   * not a cone), where a spread change would mean nothing. Twitch −0.2, Steady +0.15.
   */
  exactRange?: number;
  /** Extra energy per shot (absolute). */
  energyPerShot?: number;
  /**
   * Stage 7 `twin`: the barrel is mounted twice side by side — every trigger cycle fires both
   * (two muzzles, two rounds of ammo / two energy costs); the barrel's weight and durability
   * count twice. Combine with `damage` (e.g. −0.38) for the per-shot penalty.
   */
  twin?: boolean;
}

export interface MechanismDef extends PartCommon {
  category: 'mechanism';
  cls: PartClass;
  /** Barrels this mechanism holds (1 in the MVP; multi-barrel later). */
  barrelSlots: number;
  mods: MechanismMods;
}

/**
 * Barrel families (§2.6). Each family maps to a handler in src/sim/weapons (rapid,
 * precision and pellets share the hitscan handler). New families: add the string here,
 * a handler file, and one registry line.
 */
export type BarrelFamily =
  | 'rapid'
  | 'precision'
  | 'pellets'
  | 'projectile'
  | 'aoe'
  | 'cone'
  | 'penetrating'
  // Stage 7 (content pack 1, §2.6b)
  | 'ricochet'
  | 'burst'
  | 'chain'
  | 'lob'
  | 'spinup'
  | 'beam'
  | 'cluster';

export interface BarrelDef extends PartCommon {
  category: 'barrel';
  cls: PartClass;
  family: BarrelFamily;
  /** Energy weapon: uses energyPerShot instead of ammo. */
  energy: boolean;
  /** Direct damage per hit (per pellet / per rocket / per cone tick before splitting). */
  damage: number;
  /** Shots (or cone ticks) per second. */
  rate: number;
  /** Random cone half-angle (°); with a `pattern`, the angle its offsets are scaled by. */
  spreadDeg: number;
  /**
   * Issue #142: a fixed pellet / rocket pattern, the same every round and fixed to the view.
   * One offset per pellet (or rocket), [right, up] in units of `spreadDeg`; each pellet then
   * gets a seeded jitter of `jitterDeg` (0 = exact).
   */
  pattern?: { offsets: readonly (readonly [number, number])[]; jitterDeg: number };
  /**
   * Issue #143: kinetic automatics. The cone is `base` on a fresh trigger, grows by `perShot`
   * per round up to `max`, starts shrinking `delay` s after the last round at `recover` °/s, and
   * opens by up to `move` while running (× 1.5 sprinting or airborne). Degrees, before the
   * mechanism's spread modifier; `spreadDeg` holds `max` (the widest the cone gets standing).
   */
  bloom?: { base: number; perShot: number; max: number; delay: number; recover: number; move: number };
  range: number;
  /** Max ammo (0 for energy barrels). */
  ammo: number;
  /** Credits per round when resupplying. */
  ammoPrice: number;
  energyPerShot: number;
  pellets?: number;
  /** Rockets per shot (volley). */
  rockets?: number;
  projectileSpeed?: number;
  splashDamage?: number;
  splashRadius?: number;
  coneHalfAngleDeg?: number;
  // ---- Stage 7 family parameters (§2.6b) ----
  /** ricochet: bounces off map surfaces before the round is spent. */
  bounces?: number;
  /** burst: rounds per burst (fired at `rate` rounds/s) and the pause after each burst, s. */
  burst?: number;
  burstPause?: number;
  /** chain: extra enemies the hit jumps to, search radius (m) and damage fraction per jump. */
  chainJumps?: number;
  chainRange?: number;
  chainFalloff?: number;
  /** lob / cluster bomblets: gravity on the shell, m/s². lob: launch angle added to the aim pitch, degrees. */
  gravity?: number;
  lobLiftDeg?: number;
  /** spinup: fire rate at zero spin as a fraction of `rate`, seconds to full spin, seconds to spin down. */
  spinMinRate?: number;
  spinUpTime?: number;
  spinDownTime?: number;
  /** cluster: bomblets released on impact and each bomblet's splash. */
  bomblets?: number;
  bombletDamage?: number;
  bombletRadius?: number;
}

export type MineEffect = 'blast' | 'drain' | 'tar';

export type DeviceParams =
  | {
      kind: 'mine';
      effect: MineEffect;
      armTime: number;
      triggerRadius: number;
      effectRadius: number;
      damage: number;
      slowMult: number;
      slowTime: number;
      maxAlive: number;
      hp: number;
    }
  | {
      kind: 'turret';
      variant: 'pal' | 'torch' | 'lob';
      activationDelay: number;
      range: number;
      /** Damage per second (pal, torch) or per rocket (lob). */
      damage: number;
      splashDamage: number;
      splashRadius: number;
      /** Seconds between lob rockets. */
      interval: number;
      hp: number;
      duration: number;
    }
  | { kind: 'bulkhead'; width: number; height: number; distance: number; hp: number; duration: number }
  | { kind: 'ping'; duration: number }
  | { kind: 'veil'; duration: number };

export interface DeviceDef extends PartCommon {
  category: 'device';
  /** Energy cost per activation. */
  energy: number;
  cooldown: number;
  params: DeviceParams;
}

export type PartDef = FrameDef | EngineDef | ShellDef | BatteryDef | HeadDef | MechanismDef | BarrelDef | DeviceDef;
