// Issue #39: what an online battle did for one pilot, from the server's own simulation. Room
// collects the facts (the robot's counters in the authoritative World and a BattleTally fed the
// match's events); this turns them into the same BattleResult the browser builds for an offline
// battle, so the shared economy (applyBattleResult: economy.ts credits and XP, components,
// statistics, missions, the crate) pays an account pilot exactly as it pays offline.
// Pure: no clock, no randomness (the caller passes the seed), no Node APIs.

import { robotLoadout, type BattleResult, type ProfileData, type RewardSummary } from '../src/client/profile/model';
import { sameParts } from '../src/shared/loadout';
import type { Loadout, Team } from '../src/shared/types';

/** One human robot at the end of an online match. */
export interface PilotFacts {
  team: Team;
  damage: number;
  kills: number;
  alive: boolean;
  objectiveActions: number;
  shotsFired: number;
  shotsHit: number;
  /** Robot rank at the start of the match (1..7). */
  rank: number;
  /** From the BattleTally the server fed this robot's events. */
  modulesDestroyed: number;
  pickups: number;
  deviceUses: number;
  /** Issue #81, King of the Yard (from the same BattleTally): absent or 0 in other modes. */
  pointSeconds?: number;
  pointScore?: number;
  pointCaptures?: number;
}

export interface MatchEnd {
  /** The match id (MatchConfig.match). */
  match: string;
  mode: string;
  /** The winning team, 'draw', or null (a match that did not end on its own: a draw). */
  winner: Team | 'draw' | null;
  /** Seconds of battle after the countdown. */
  durationSec: number;
}

/** A human of a finished online match, as the server saw them (Room builds these). */
export interface FinishedPilot {
  /** The robot id flown. */
  seat: number;
  /** The pilot account, or null for a guest. */
  accountId: string | null;
  name: string;
  team: Team;
  /** The robot flown (the reward counts for the account's platform holding these parts). */
  loadout: Loadout;
  /** Left or lost the connection before the end (a bot finished the robot's match). */
  left: boolean;
  result: BattleResult;
}

/** A finished online match: what GameServer records and pays (PilotDirectory.settleMatch). */
export interface FinishedMatch {
  id: string;
  room: string;
  mode: string;
  map: string;
  /** Wall-clock ms. */
  started: number;
  ended: number;
  winner: Team | 'draw';
  reason: string;
  pilots: FinishedPilot[];
}

/** Issue #118: what paying the owed matches did (Accounts.settleOwed): each match paid, with each account's pay, and how many are left owed. */
export interface OwedSettlement {
  settled: { match: FinishedMatch; paid: Map<string, RewardSummary> }[];
  failed: number;
}

/**
 * The pilot's battle result. No missions `day`: the account keeps the day its browser last set
 * (the `day` op, checked against the server's UTC day), as for any op. `crate`: the pilot was
 * still flying the robot at the end (offline, the crate goes with reaching the results screen).
 */
export function pilotBattleResult(f: PilotFacts, end: MatchEnd, o: { seed: number; crate: boolean }): BattleResult {
  const outcome = end.winner === null || end.winner === 'draw' ? 'draw' : end.winner === f.team ? 'win' : 'loss';
  return {
    outcome,
    damage: f.damage,
    kills: f.kills,
    died: !f.alive,
    objectiveActions: f.objectiveActions,
    shotsFired: f.shotsFired,
    shotsHit: f.shotsHit,
    durationSec: end.durationSec,
    rank: f.rank,
    seed: o.seed >>> 0,
    mode: end.mode,
    modulesDestroyed: f.modulesDestroyed,
    pickups: f.pickups,
    deviceUses: f.deviceUses,
    ...(end.mode === 'hold' ? { pointSeconds: f.pointSeconds ?? 0, pointScore: f.pointScore ?? 0, pointCaptures: f.pointCaptures ?? 0 } : {}),
    ...(o.crate ? { crate: true } : {}),
    match: end.match,
  };
}

/**
 * The account's robot slot a reward counts for (its component drops follow that robot's parts):
 * the selected platform if it holds the flown robot's parts, else the first that does, else -1
 * (no slot: drops of any kind). The robot may have been rebuilt since the match started.
 */
export function rewardSlot(p: ProfileData, flown: Loadout): number {
  const fits = (i: number): boolean => {
    const l = robotLoadout(p, i);
    return !!l && sameParts(l, flown);
  };
  if (fits(p.selectedSlot)) return p.selectedSlot;
  for (let i = 0; i < p.robots.length; i++) if (fits(i)) return i;
  return -1;
}
