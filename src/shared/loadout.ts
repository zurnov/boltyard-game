// Loadout helpers (PLAN.md §2.1–2.2, §2.10): starter robot, validation, resolved weapon
// stats (barrel × mechanism × upgrades), computeStats and robot rank.
// SHARED FILE: keep edits small and additive.

import {
  getBarrel,
  getBattery,
  getDevice,
  getEngine,
  getFrame,
  getHead,
  getMechanism,
  getShell,
  isPart,
  type BarrelDef,
  type BarrelFamily,
  type FrameType,
  type MechanismDef,
  type PartClass,
} from './catalog';
import {
  DEVICE_BODY_BONUS,
  DURABILITY_SCALE,
  FRAME_ACCEL,
  HOVER_ACCEL_MULT,
  OVERWEIGHT_SPEED_FLOOR,
  UPPER_TURN_RATE_DEG,
} from './constants';
import { deviceCooldownMult, maxUpgradeLevel, upgradeMult } from './economy';
import type { Loadout, ModuleSlot, WeaponModuleSpec, WeaponSide } from './types';
import { MAX_WEAPONS, MODULE_SLOTS, weaponSide, weaponSlot } from './types';

/** "Patch": Scoot + Stocker, Tin + Cell, Bucket, 2× Grip + Rivet, one Clamp Mine (§2.10). */
export const STARTER_LOADOUT: Loadout = {
  name: 'Patch',
  chassis: { frame: 'scoot', engine: 'stocker' },
  body: { shell: 'tin', batteries: ['cell'] },
  head: 'bucket',
  weapons: [
    { mechanism: 'grip', barrels: ['rivet'] },
    { mechanism: 'grip', barrels: ['rivet'] },
  ],
  devices: ['mine', null],
};

export function cloneLoadout(l: Loadout): Loadout {
  return JSON.parse(JSON.stringify(l)) as Loadout;
}

/** Same parts in the same places (name, paint and upgrade levels aside). */
export function sameParts(a: Loadout, b: Loadout): boolean {
  const parts = (l: Loadout): string => JSON.stringify([l.chassis, l.body, l.head, l.weapons, l.devices]);
  return parts(a) === parts(b);
}

/** Same robot to fight with: the same parts and upgrade levels (a repaint or a new name is not a new robot). */
export function sameBuild(a: Loadout, b: Loadout): boolean {
  const ups = (l: Loadout): string => JSON.stringify(Object.entries(l.upgrades ?? {}).sort(([x], [y]) => (x < y ? -1 : 1)));
  return sameParts(a, b) && ups(a) === ups(b);
}

/** A weapon module with every barrel socket filled by `barrel` (a Twin gets the pair). */
export function weaponModule(mechanism: string, barrel: string): WeaponModuleSpec {
  const n = isPart(mechanism, 'mechanism') ? getMechanism(mechanism).barrelSlots : 1;
  return { mechanism, barrels: Array.from({ length: n }, () => barrel) };
}

/** A Twin's barrels must be one barrel type twice (the sim fires a single barrel's stats). */
export function barrelsMatch(barrels: readonly string[]): boolean {
  return barrels.every((b) => b === barrels[0]);
}

// ------------------------------------------------------------------ validation

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

/** Whether a mechanism + barrel pair is legal: barrel class = mechanism class (§2.1). */
export function barrelFits(mechanismId: string, barrelId: string): boolean {
  return isPart(mechanismId, 'mechanism') && isPart(barrelId, 'barrel') && getMechanism(mechanismId).cls === getBarrel(barrelId).cls;
}

/**
 * Structural legality (§2.1): ids exist in the right category, weapon array length = shell
 * arms, 1..batterySlots batteries, barrel class = mechanism class, 2 device slots, paint and
 * upgrade levels well formed. Weight over the limit is legal (it only slows the robot).
 */
export function validateLoadout(l: Loadout): ValidationResult {
  const errors: string[] = [];
  const need = (id: unknown, cat: Parameters<typeof isPart>[1], what: string): boolean => {
    if (typeof id !== 'string' || !isPart(id, cat)) {
      errors.push(`unknown ${what} "${String(id)}"`);
      return false;
    }
    return true;
  };
  if (!l || typeof l !== 'object') return { ok: false, errors: ['loadout must be an object'] };
  if (typeof l.name !== 'string') errors.push('name must be a string');
  need(l.chassis?.frame, 'frame', 'frame');
  need(l.chassis?.engine, 'engine', 'engine');
  need(l.head, 'head', 'head');
  const shellOk = need(l.body?.shell, 'shell', 'shell');
  const shell = shellOk ? getShell(l.body.shell) : null;
  const bats = l.body?.batteries;
  if (!Array.isArray(bats)) errors.push('batteries must be an array');
  else {
    for (const b of bats) need(b, 'battery', 'battery');
    if (bats.length < 1) errors.push('a body needs at least 1 battery');
    if (shell && bats.length > shell.batterySlots) errors.push(`too many batteries (${bats.length} > ${shell.batterySlots} slots)`);
  }
  if (!Array.isArray(l.weapons)) errors.push('weapons must be an array');
  else {
    if (shell && l.weapons.length !== shell.arms) errors.push(`weapons must have ${shell.arms} entries for a ${shell.arms}-arm shell (got ${l.weapons.length})`);
    if (l.weapons.length > MAX_WEAPONS) errors.push(`at most ${MAX_WEAPONS} weapons`);
    l.weapons.forEach((w, i) => {
      if (w === null) return;
      if (!need(w?.mechanism, 'mechanism', `mechanism in arm ${i + 1}`)) return;
      const m = getMechanism(w.mechanism);
      if (!Array.isArray(w.barrels) || w.barrels.length !== m.barrelSlots) {
        errors.push(`arm ${i + 1}: ${m.name} takes ${m.barrelSlots} barrel(s)`);
        return;
      }
      for (const b of w.barrels) {
        if (!need(b, 'barrel', `barrel in arm ${i + 1}`)) continue;
        if (!barrelFits(w.mechanism, b)) errors.push(`arm ${i + 1}: barrel class must equal mechanism class (${getBarrel(b).name} on ${m.name})`);
      }
      if (!barrelsMatch(w.barrels)) errors.push(`arm ${i + 1}: ${m.name}'s barrels must be the same barrel`);
    });
  }
  if (!Array.isArray(l.devices) || l.devices.length !== 2) errors.push('devices must be an array of length 2');
  else for (const d of l.devices) if (d !== null) need(d, 'device', 'device');
  if (l.paint !== undefined) {
    for (const [k, v] of Object.entries(l.paint)) {
      if (k !== 'all' && !(MODULE_SLOTS as readonly string[]).includes(k)) errors.push(`paint key "${k}" is not a module slot`);
      if (!/^#[0-9a-fA-F]{6}$/.test(v)) errors.push(`paint "${k}" must be #rrggbb`);
    }
  }
  if (l.upgrades !== undefined) {
    for (const [id, lvl] of Object.entries(l.upgrades)) {
      if (!isPart(id)) errors.push(`upgrade for unknown part "${id}"`);
      else if (!Number.isInteger(lvl) || lvl < 0 || lvl > maxUpgradeLevel(id)) errors.push(`upgrade level for "${id}" must be 0..${maxUpgradeLevel(id)}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

// ------------------------------------------------------------------ weapons

/** A weapon module's effective numbers after mechanism modifiers and upgrades. */
export interface WeaponStats {
  index: number;
  side: WeaponSide;
  mechanism: MechanismDef;
  barrel: BarrelDef;
  family: BarrelFamily;
  cls: PartClass;
  energy: boolean;
  damage: number;
  rate: number;
  spreadDeg: number;
  range: number;
  /** 0 for pure energy weapons. */
  maxAmmo: number;
  /** Energy per shot (energy barrels, plus mechanism extras like Twitch). */
  energyPerShot: number;
  pellets: number;
  rockets: number;
  projectileSpeed: number;
  splashDamage: number;
  splashRadius: number;
  coneHalfAngleDeg: number;
  /** Module durability (mechanism + barrel, scaled, upgraded). */
  durability: number;
  /** Damage per second at full accuracy (splash counted once per shot). */
  dps: number;
  /** Stage 7: Twin mechanism — every trigger cycle fires the barrel twice from two muzzles. */
  twin: boolean;
}

/**
 * Average shots per second of a barrel family over sustained fire (Stage 7): burst guns
 * pause between bursts, spin-up guns are counted at 85% of their top rate.
 */
export function sustainedRate(barrel: BarrelDef, rate: number): number {
  if (barrel.family === 'burst' && barrel.burst && barrel.burst > 0) {
    const n = barrel.burst;
    return n / (n / rate + (barrel.burstPause ?? 0));
  }
  if (barrel.family === 'spinup') return rate * 0.85;
  return rate;
}

/**
 * An exact barrel goes where the crosshair is (issue #139): no spread and no fixed pattern.
 * Cones are not "exact" in this sense (their mechanism spread widens the cone).
 */
export function isExactBarrel(barrel: BarrelDef): boolean {
  return barrel.spreadDeg === 0 && !barrel.pattern && barrel.family !== 'cone';
}

function lvl(l: Loadout | undefined, id: string): number {
  return l?.upgrades?.[id] ?? 0;
}

export function resolveWeapon(spec: WeaponModuleSpec, index: number, upgrades?: Loadout['upgrades']): WeaponStats {
  const mech = getMechanism(spec.mechanism);
  const barrel = getBarrel(spec.barrels[0]!);
  const m = mech.mods;
  const up = { upgrades } as Loadout;
  const dmgMult = (1 + (m.damage ?? 0)) * upgradeMult(lvl(up, barrel.id));
  const damage = barrel.damage * dmgMult;
  const rate = barrel.rate * (1 + (m.rate ?? 0));
  const pellets = barrel.pellets ?? 1;
  const rockets = barrel.rockets ?? 1;
  const splashDamage = (barrel.splashDamage ?? 0) * dmgMult;
  return {
    index,
    side: weaponSide(index),
    mechanism: mech,
    barrel,
    family: barrel.family,
    cls: barrel.cls,
    energy: barrel.energy,
    damage,
    rate,
    spreadDeg: barrel.spreadDeg * (1 + (m.spread ?? 0)),
    // issue #141: on an exact barrel a spread modifier would do nothing; it trades range instead
    range: barrel.range * (isExactBarrel(barrel) ? 1 + (m.exactRange ?? 0) : 1),
    maxAmmo: barrel.ammo,
    energyPerShot: barrel.energyPerShot + (m.energyPerShot ?? 0),
    pellets,
    rockets,
    projectileSpeed: (barrel.projectileSpeed ?? 0) * (1 + (m.projectileSpeed ?? 0)),
    splashDamage,
    splashRadius: barrel.splashRadius ?? 0,
    // issue #140: on a cone the spread modifier scales the cone (Twitch wider, Steady narrower)
    coneHalfAngleDeg: (barrel.coneHalfAngleDeg ?? 0) * (1 + (m.spread ?? 0)),
    durability: (mech.durability * upgradeMult(lvl(up, mech.id)) + barrel.durability * (m.twin ? 2 : 1)) * DURABILITY_SCALE, // a Twin's pair counts twice
    dps:
      (damage * pellets * rockets + splashDamage * rockets + (barrel.bomblets ?? 0) * (barrel.bombletDamage ?? 0) * dmgMult) *
      sustainedRate(barrel, rate) *
      (m.twin ? 2 : 1) *
      (barrel.family === 'chain' ? 1 + (barrel.chainJumps ?? 0) * (barrel.chainFalloff ?? 0) * 0.5 : 1),
    twin: !!m.twin,
  };
}

// ------------------------------------------------------------------ stats

/** Speed/accel multiplier for a weight over the limit: −1% per 1% over, floor 30% (§2.2). */
export function overweightMultiplier(weight: number, limit: number): number {
  if (weight <= limit || limit <= 0) return weight <= limit ? 1 : OVERWEIGHT_SPEED_FLOOR;
  return Math.max(OVERWEIGHT_SPEED_FLOOR, 1 - (weight - limit) / limit);
}

/** total weight = shell + batteries + head + mechanisms + barrels + devices (§2.2). */
export function computeWeight(l: Loadout): number {
  let w = getShell(l.body.shell).weight + getHead(l.head).weight;
  for (const b of l.body.batteries) w += getBattery(b).weight;
  for (const m of l.weapons) {
    if (!m) continue;
    const mech = getMechanism(m.mechanism);
    w += mech.weight;
    for (const b of m.barrels) w += getBarrel(b).weight; // a Twin lists both of its barrels
  }
  for (const d of l.devices) if (d) w += getDevice(d).weight;
  return w;
}

export function computeWeightLimit(l: Loadout): number {
  return getFrame(l.chassis.frame).weightLimit + getEngine(l.chassis.engine).weightLimitMod;
}

export interface RobotStats {
  weight: number;
  weightLimit: number;
  overweight: boolean;
  /** Multiplier on top speed and acceleration from weight (1 when within the limit). */
  weightMult: number;
  frameType: FrameType;
  frameClass: PartClass;
  shellClass: PartClass;
  /** Top speed (m/s) after engine and weight. */
  topSpeed: number;
  accel: number;
  /** Chassis turn rate deg/s (weight-penalised, floor 50%). */
  turnRate: number;
  /** Upper-body turn rate deg/s, by shell class. */
  upperTurnRate: number;
  terrain: number;
  arms: number;
  /** Max durability per module (scaled). Absent weapon slots are 0. */
  moduleMax: Record<ModuleSlot, number>;
  totalDurability: number;
  energyCapacity: number;
  energyRegen: number;
  /** Length 4, null for empty / absent arms. */
  weapons: (WeaponStats | null)[];
  weaponCount: number;
  deviceCount: number;
  /** Per device slot cooldown multiplier from upgrades. */
  deviceCooldownMult: number[];
  dps: number;
  rank: number;
}

export function computeStats(l: Loadout): RobotStats {
  const frame = getFrame(l.chassis.frame);
  const engine = getEngine(l.chassis.engine);
  const shell = getShell(l.body.shell);
  const head = getHead(l.head);
  const weight = computeWeight(l);
  const weightLimit = computeWeightLimit(l);
  const weightMult = overweightMultiplier(weight, weightLimit);
  const devices = l.devices.filter((d): d is string => !!d);

  const weapons: (WeaponStats | null)[] = [];
  for (let i = 0; i < MAX_WEAPONS; i++) {
    const spec = l.weapons[i];
    weapons.push(spec ? resolveWeapon(spec, i, l.upgrades) : null);
  }
  const moduleMax = {} as Record<ModuleSlot, number>;
  moduleMax.chassis = frame.durability * upgradeMult(lvl(l, frame.id)) * DURABILITY_SCALE;
  moduleMax.body = (shell.durability * upgradeMult(lvl(l, shell.id)) + DEVICE_BODY_BONUS * devices.length) * DURABILITY_SCALE;
  moduleMax.head = head.durability * upgradeMult(lvl(l, head.id)) * DURABILITY_SCALE;
  weapons.forEach((w, i) => (moduleMax[weaponSlot(i)] = w ? w.durability : 0));
  const totalDurability = MODULE_SLOTS.reduce((a, s) => a + moduleMax[s], 0);

  let energyCapacity = 0;
  let energyRegen = 0;
  for (const b of l.body.batteries) {
    const def = getBattery(b);
    energyCapacity += def.capacity * upgradeMult(lvl(l, b));
    energyRegen += def.regen * upgradeMult(lvl(l, b));
  }
  const weaponCount = weapons.filter((w) => w).length;
  const accel = FRAME_ACCEL[frame.cls] * (frame.type === 'hover' ? HOVER_ACCEL_MULT : 1) * weightMult;
  return {
    weight,
    weightLimit,
    overweight: weight > weightLimit,
    weightMult,
    frameType: frame.type,
    frameClass: frame.cls,
    shellClass: shell.cls,
    topSpeed: frame.speed * engine.speedMult * weightMult,
    accel,
    turnRate: frame.turnRate * Math.max(0.5, weightMult),
    upperTurnRate: UPPER_TURN_RATE_DEG[shell.cls],
    terrain: frame.terrain,
    arms: shell.arms,
    moduleMax,
    totalDurability,
    energyCapacity,
    energyRegen,
    weapons,
    weaponCount,
    deviceCount: devices.length,
    deviceCooldownMult: l.devices.map((d) => (d ? deviceCooldownMult(lvl(l, d)) : 1)),
    dps: weapons.reduce((a, w) => a + (w ? w.dps : 0), 0),
    rank: robotRank(l),
  };
}

/** Average upgrade level over every part in the loadout (0..10). */
export function averageUpgradeLevel(l: Loadout): number {
  const ids = [
    l.chassis.frame,
    l.chassis.engine,
    l.body.shell,
    ...l.body.batteries,
    l.head,
    ...l.weapons.flatMap((w) => (w ? [w.mechanism, ...w.barrels] : [])),
    ...l.devices.filter((d): d is string => !!d),
  ];
  if (ids.length === 0) return 0;
  return ids.reduce((a, id) => a + Math.min(10, lvl(l, id) * (maxUpgradeLevel(id) === 10 ? 1 : 10 / 3)), 0) / ids.length;
}

/**
 * Robot rank 1..7 (§2.10) from weapon count, devices and upgrade levels:
 * points = (weapons beyond 2) + 0.5 per Twin mechanism + 0.5 per device + 0.5 × average upgrade level; rank = 1 + ⌊points⌋.
 * Starter (2 weapons, 1 device, no upgrades) = rank 1; a fully-armed 4-arm robot with two
 * devices = rank 4; max upgrades push to 7.
 */
export function robotRank(l: Loadout): number {
  const weapons = l.weapons.filter((w) => w).length;
  const devices = l.devices.filter((d) => d).length;
  // Stage 7: a Twin mechanism carries a second barrel, worth half a weapon.
  const twins = l.weapons.filter((w) => w && isPart(w.mechanism, 'mechanism') && getMechanism(w.mechanism).mods.twin).length;
  const points = Math.max(0, weapons - 2) + 0.5 * twins + 0.5 * devices + 0.5 * averageUpgradeLevel(l);
  return Math.max(1, Math.min(7, 1 + Math.floor(points)));
}
