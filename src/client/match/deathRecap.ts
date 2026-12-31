// Issue #80: the death recap. Pure: no DOM, no three.
//
// DamageLog keeps, for one match, the damage the local robot takes in a fixed ring buffer
// (preallocated: feeding it every frame allocates nothing). buildDeathRecap turns it, once, at
// the moment of death, into what the recap card shows.
//
// A damage event's `amount` is what the hit asked for, not what it took: a module with 30 HP left
// hit for 300 loses 30. The log keeps its own copy of each module's HP (taken from the robot at
// reset) and counts only what each hit really removed, so the list sums to the durability the robot
// actually lost. Online, the events come with the snapshots, on the interpolation clock: the robot's
// state runs ahead of them, so after reset the copy follows the events alone (a Repair pick-up by
// its rule, sim/pickups.ts), never the robot.

import { findPart, type BarrelFamily } from '../../shared/catalog';
import { MODULE_SLOTS, slotWeaponIndex, weaponSide, type ModuleSlot, type RobotId, type Team, type WeaponModuleSpec } from '../../shared/types';
import type { SimEvent } from '../../sim/events';
import { REPAIR_FRACTION, REPAIR_SLOTS } from '../../sim/pickups';

/** Seconds of damage the recap lists. */
export const RECAP_WINDOW = 10;
/** Hits from the same source and weapon this close together share one log entry (s). */
const MERGE_WINDOW = 0.5;
/** Log entries kept (with merging, far more than 10 s of fire from a full enemy team). */
const CAPACITY = 512;

/** What the log needs of the local robot (a sim Robot fits). */
export interface RecapVictim {
  id: RobotId;
  modules: Record<ModuleSlot, { hp: number; max: number }>;
  loadout: { weapons: readonly (WeaponModuleSpec | null)[] };
}

/** What the recap needs of any robot (a sim Robot fits). */
export interface RecapRobot {
  id: RobotId;
  name: string;
  team: Team;
  alive: boolean;
  durabilityFraction(): number;
  loadout: { chassis: { frame: string } };
}

/** One line of the damage list: everything one source did with one weapon in the window. */
export interface RecapDamageRow {
  sourceId: RobotId | null;
  source: string;
  team: Team | null;
  weaponId: string;
  weapon: string;
  amount: number;
}

export interface DeathRecap {
  /** Null when no robot gets the kill (the arena did it). */
  killer: { id: RobotId; name: string; team: Team; durability: number; frame: string } | null;
  /** The weapon (barrel, device, hazard…) of the finishing blow. */
  weapon: { id: string; name: string };
  /** Damage taken in the last RECAP_WINDOW s, by source and weapon, biggest first. */
  damage: RecapDamageRow[];
  /** Sum of `damage`. */
  total: number;
  /** One line of advice chosen by rule (recapTip). */
  tip: string;
  /** The robot's modules in the order they broke this match ("Left Rivet", "Head", …, "Body"). */
  broke: string[];
}

interface Entry {
  t: number;
  sourceId: RobotId | null;
  weaponId: string;
  amount: number;
}

/** The robot's incoming damage this match (see the file comment). */
export class DamageLog {
  private victimId: RobotId = -1;
  private readonly entries: Entry[] = Array.from({ length: CAPACITY }, () => ({ t: 0, sourceId: null, weaponId: '', amount: 0 }));
  /** Entries written so far (the newest is at (count - 1) % CAPACITY). */
  private count = 0;
  private readonly hp = new Map<ModuleSlot, number>();
  private readonly max = new Map<ModuleSlot, number>();
  /** Modules broken so far, in order. */
  private readonly broken: ModuleSlot[] = [];
  /** Display name per module slot ("Left Rivet" for weapon0 with a Rivet barrel). */
  private readonly names = new Map<ModuleSlot, string>();

  /** A new match (or a new local robot): forget everything, start from its module HP now. */
  reset(v: RecapVictim): void {
    this.victimId = v.id;
    this.count = 0;
    this.broken.length = 0;
    for (const s of MODULE_SLOTS) {
      this.hp.set(s, v.modules[s].hp);
      this.max.set(s, v.modules[s].max);
      this.names.set(s, slotName(s, v));
    }
  }

  /** The modules in the order they broke. */
  breakOrder(): string[] {
    return this.broken.map((s) => this.names.get(s) ?? s);
  }

  /** One batch of sim events at sim time `time` (seconds). */
  feed(events: readonly SimEvent[], time: number): void {
    for (const e of events) {
      if (e.type === 'damage' && e.targetId === this.victimId) this.record(e.slot, e.amount, e.sourceId, e.weaponId, time);
      else if (e.type === 'moduleDestroyed' && e.robotId === this.victimId) this.broken.push(e.slot);
      else if (e.type === 'robotRepaired' && e.robotId === this.victimId) this.repaired();
    }
  }

  /** A Repair pick-up, by the sim's own rule (sim/pickups.ts repairPickup). */
  private repaired(): void {
    for (const s of REPAIR_SLOTS) {
      const max = this.max.get(s) ?? 0;
      this.hp.set(s, Math.min(max, (this.hp.get(s) ?? 0) + REPAIR_FRACTION * max));
    }
  }

  private record(slot: ModuleSlot, amount: number, sourceId: RobotId | null, weaponId: string, t: number): void {
    const left = this.hp.get(slot) ?? 0;
    const took = Math.min(left, Math.max(0, amount));
    if (took <= 0) return;
    this.hp.set(slot, left - took);
    const last = this.count > 0 ? this.entries[(this.count - 1) % CAPACITY]! : null;
    if (last && last.sourceId === sourceId && last.weaponId === weaponId && t - last.t < MERGE_WINDOW) {
      last.amount += took;
      return;
    }
    const e = this.entries[this.count % CAPACITY]!;
    e.t = t;
    e.sourceId = sourceId;
    e.weaponId = weaponId;
    e.amount = took;
    this.count++;
  }

  /** Visit the entries from `since` on, oldest first. */
  forEachSince(since: number, fn: (e: Readonly<Entry>) => void): void {
    for (let i = Math.max(0, this.count - CAPACITY); i < this.count; i++) {
      const e = this.entries[i % CAPACITY]!;
      if (e.t >= since) fn(e);
    }
  }
}

/** "Head", "Body", "Chassis", or a weapon by side and barrel ("Left Rivet"). */
function slotName(s: ModuleSlot, v: RecapVictim): string {
  const i = slotWeaponIndex(s);
  if (i < 0) return s.charAt(0).toUpperCase() + s.slice(1);
  const barrel = v.loadout.weapons[i]?.barrels[0];
  return `${weaponSide(i) === 'L' ? 'Left' : 'Right'} ${barrel ? weaponName(barrel) : 'weapon'}`;
}

/** Display name of a weapon id: a barrel or device name, or what the arena calls it. */
export function weaponName(id: string): string {
  const part = findPart(id);
  if (part) return part.name;
  if (id === 'hazard') return 'Hazard ground';
  if (id === 'bomb') return 'Bomb';
  if (id.startsWith('prop:')) return `Exploding ${id.slice(5)}`;
  return id;
}

/** Robots damaging you in the window from which the tip is about being focused. */
const FOCUS_SOURCES = 3;

/** Tips by barrel family; `$` is the barrel's name. */
const FAMILY_TIPS: Record<BarrelFamily, string> = {
  rapid: '$ wins long trades: break line of sight and come back from another angle.',
  pellets: '$ shreds up close: keep your distance.',
  precision: '$ rewards a steady aim: strafe, and peek from cover only briefly.',
  projectile: '$ rounds take time to arrive: change direction often.',
  aoe: '$ splashes: stay off walls and away from teammates under fire.',
  cone: '$ only reaches a few metres: keep your distance.',
  penetrating: '$ shoots through walls: thin cover will not save you.',
  ricochet: '$ bounces off walls: corners are not safe from it.',
  burst: '$ fires in bursts: push in during its pause.',
  chain: '$ jumps between robots: spread out from your teammates.',
  lob: 'Their $ lobs over cover: keep moving.',
  spinup: '$ needs time to spin up: hit it early or break line of sight.',
  beam: '$ drains its battery fast: outlast the beam behind cover.',
  cluster: '$ bursts into bomblets: get clear of where the shell lands.',
};

/** The tip line: the first rule that fits (see the comments). */
function recapTip(killed: boolean, weaponId: string, rows: readonly RecapDamageRow[]): string {
  // several robots on you at once: positioning, not the weapon, lost the fight
  const sources = new Set<RobotId>();
  for (const r of rows) if (r.sourceId !== null) sources.add(r.sourceId);
  if (sources.size >= FOCUS_SOURCES) return `${sources.size} robots focused you: stay close to your team.`;
  // the weapon that finished you
  const part = findPart(weaponId);
  if (part?.category === 'barrel') return FAMILY_TIPS[part.family].replace('$', part.name);
  if (part?.category === 'device' && part.params.kind === 'mine') return 'Mines bury themselves on busy paths: vary your route.';
  if (part?.category === 'device' && part.params.kind === 'turret') return 'Turrets guard one spot: take them out from range or go around.';
  if (!killed) return 'Watch your footing: hazards and exploding props hurt anyone nearby.';
  return 'Fight near cover and peek out: open ground costs modules.';
}

/** The recap for the death `e` at sim time `time`. */
export function buildDeathRecap(log: DamageLog, e: { killerId: RobotId | null; weaponId: string }, time: number, robot: (id: RobotId) => RecapRobot | undefined): DeathRecap {
  const k = e.killerId !== null ? robot(e.killerId) : undefined;
  const rows = new Map<string, RecapDamageRow>();
  let total = 0;
  log.forEachSince(time - RECAP_WINDOW, (x) => {
    total += x.amount;
    const key = `${x.sourceId}|${x.weaponId}`;
    const row = rows.get(key);
    if (row) return void (row.amount += x.amount);
    const src = x.sourceId !== null ? robot(x.sourceId) : undefined;
    rows.set(key, { sourceId: x.sourceId, source: src?.name ?? 'The arena', team: src?.team ?? null, weaponId: x.weaponId, weapon: weaponName(x.weaponId), amount: x.amount });
  });
  const damage = [...rows.values()].sort((a, b) => b.amount - a.amount);
  return {
    killer: k ? { id: k.id, name: k.name, team: k.team, durability: k.durabilityFraction(), frame: findPart(k.loadout.chassis.frame)?.name ?? k.loadout.chassis.frame } : null,
    weapon: { id: e.weaponId, name: weaponName(e.weaponId) },
    damage,
    total,
    tip: recapTip(e.killerId !== null, e.weaponId, damage),
    broke: log.breakOrder(),
  };
}
