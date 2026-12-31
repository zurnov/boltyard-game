// Issue #83: what each robot of an online match did, for balance. The room feeds every tick's sim
// events to a CombatLedger (a few map updates per event); at the match's end matchRobotStats turns
// it, with the robots' own counters, into the `robots` list of the `match` end telemetry record.
// No pilot or robot names: a robot is its seat (robot id), team and the human/bot flag; a
// signed-in pilot's robot carries the account id(s) only so "download my data" and account deletion
// can find it (server/telemetry.ts telemetryFor / withoutAccount). The privacy notice describes
// every field (MATCH_ROBOT_FIELD_NOTES in server/legal.ts; tests/legal.test.ts checks it).
// `npm run telemetry -- --balance` reads it (scripts/telemetryBalance.ts).

import { robotRank } from '../src/shared/loadout';
import type { Loadout, RobotId, Team } from '../src/shared/types';
import type { SimEvent } from '../src/sim';

/**
 * What the events say one robot did. Damage is as it hit: the hit that breaks a part counts in
 * full (the event's amount, before the sim caps it at the part's hp). Measured on 8 bot matches
 * (2026-11-15) that is 0.4% over the damage applied, at most 1.6% for one weapon: well inside
 * the noise of a win rate, and it keeps the ledger to the events alone.
 */
export interface LedgerEntry {
  dealt: number;
  taken: number;
  /** Damage dealt per barrel or device id (the event's weaponId). */
  dealtBy: Record<string, number>;
  /** Uses per device id. */
  devices: Record<string, number>;
  pickups: number;
}

const blank = (): LedgerEntry => ({ dealt: 0, taken: 0, dealtBy: {}, devices: {}, pickups: 0 });

/** Running per-robot totals from the sim events of one match. */
export class CombatLedger {
  private readonly robots = new Map<RobotId, LedgerEntry>();

  private at(id: RobotId): LedgerEntry {
    let e = this.robots.get(id);
    if (!e) this.robots.set(id, (e = blank()));
    return e;
  }

  feed(events: readonly SimEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'damage': {
          this.at(e.targetId).taken += e.amount;
          if (e.sourceId === null) break;
          const src = this.at(e.sourceId);
          src.dealt += e.amount;
          src.dealtBy[e.weaponId] = (src.dealtBy[e.weaponId] ?? 0) + e.amount;
          break;
        }
        case 'deviceUsed': {
          const d = this.at(e.robotId).devices;
          d[e.deviceId] = (d[e.deviceId] ?? 0) + 1;
          break;
        }
        case 'pickupTaken':
          this.at(e.robotId).pickups++;
          break;
      }
    }
  }

  /** One robot's totals (zeros for a robot the events never named). */
  of(id: RobotId): LedgerEntry {
    const e = this.robots.get(id);
    return e ? { ...e, dealtBy: { ...e.dealtBy }, devices: { ...e.devices } } : blank();
  }
}

/** The parts a robot was built from, ids and upgrade levels only: no name or paint. */
export interface RobotParts {
  frame: string;
  engine: string;
  shell: string;
  batteries: string[];
  head: string;
  /** Per weapon slot: [mechanism, ...barrels], or null for an empty slot. */
  weapons: (string[] | null)[];
  devices: (string | null)[];
  /** Upgrade levels of the parts it carries, above 0 only (none at all: no field). */
  upgrades?: Record<string, number>;
}

export function partsOf(l: Loadout): RobotParts {
  const fitted = new Set<string>([l.chassis.frame, l.chassis.engine, l.body.shell, ...l.body.batteries, l.head, ...l.weapons.flatMap((w) => (w ? [w.mechanism, ...w.barrels] : [])), ...l.devices.filter((d): d is string => !!d)]);
  const upgrades = Object.fromEntries(Object.entries(l.upgrades ?? {}).filter(([id, lv]) => fitted.has(id) && lv > 0));
  return {
    frame: l.chassis.frame,
    engine: l.chassis.engine,
    shell: l.body.shell,
    batteries: [...l.body.batteries],
    head: l.head,
    weapons: l.weapons.map((w) => (w ? [w.mechanism, ...w.barrels] : null)),
    devices: [...l.devices],
    ...(Object.keys(upgrades).length ? { upgrades } : {}),
  };
}

/** One robot of the `match` end record. */
export interface MatchRobotStat {
  seat: RobotId;
  team: Team;
  /** A human flew it at some point of the match (else a bot all along). */
  human: boolean;
  /** Only on a human's robot: no human was flying it at the end (left or dropped; a bot finished). */
  left?: true;
  /** Only on a human's robot: a bot flew it first, a human took it over mid-match (issue #25). */
  late?: true;
  /** Only on a robot signed-in pilots flew, on a server with accounts: their accounts' internal ids. */
  accounts?: string[];
  result: 'win' | 'loss' | 'draw';
  rank: number;
  parts: RobotParts;
  dmg: number;
  taken: number;
  dmgBy: Record<string, number>;
  kills: number;
  deaths: number;
  assists: number;
  shots: number;
  hits: number;
  objectives: number;
  devices: Record<string, number>;
  pickups: number;
}

/** A robot as the room has it at the match's end: its build and the sim's own counters. */
export interface RobotAtEnd {
  id: RobotId;
  team: Team;
  loadout: Loadout;
  kills: number;
  deaths: number;
  assists: number;
  shots: number;
  hits: number;
  objectives: number;
}

/** A robot humans flew: the accounts of the signed-in ones (guests, and servers without accounts, add none), whether the last one left, whether the first came in mid-match. */
export interface HumanSeat {
  accounts: string[];
  left: boolean;
  late: boolean;
}

const whole = (rec: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, Math.round(v)]));

/** The `robots` list of the `match` end record, in the order of `robots`. */
export function matchRobotStats(o: { robots: readonly RobotAtEnd[]; winner: Team | 'draw'; humans: ReadonlyMap<RobotId, HumanSeat>; ledger: CombatLedger }): MatchRobotStat[] {
  return o.robots.map((r) => {
    const h = o.humans.get(r.id);
    const l = o.ledger.of(r.id);
    return {
      seat: r.id,
      team: r.team,
      human: !!h,
      ...(h?.left ? { left: true as const } : {}),
      ...(h?.late ? { late: true as const } : {}),
      ...(h?.accounts.length ? { accounts: [...h.accounts] } : {}),
      result: o.winner === 'draw' ? 'draw' : o.winner === r.team ? 'win' : 'loss',
      rank: robotRank(r.loadout),
      parts: partsOf(r.loadout),
      dmg: Math.round(l.dealt),
      taken: Math.round(l.taken),
      dmgBy: whole(l.dealtBy),
      kills: r.kills,
      deaths: r.deaths,
      assists: r.assists,
      shots: r.shots,
      hits: r.hits,
      objectives: r.objectives,
      devices: { ...l.devices },
      pickups: l.pickups,
    };
  });
}
