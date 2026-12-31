// Match history and the online match payment ledger (issue #39), in the account database
// (DATA_DIR/boltyard.db, schema step 2 in server/accountSchema.ts). server/accounts.ts writes it
// when a match ends (Accounts.settleMatch) and reads it for GET /api/matches.
//
// - matches + match_players: every finished online match with a row per human; an account pilot
//   by account id, a guest by name only. Kept MATCH_DAYS (prune), and at most the last
//   KEEP_PER_PILOT per pilot account (issue #35, at each record); listed on /privacy.
// - match_payments: the idempotency key of online rewards, (match id, account id). Whoever claims
//   it first pays: the server at the match's end, or a battle the browser reported with that
//   match's id (a match the server could not pay, say it was restarted). Never both.
//
// A deleted account (issue #33's personal-data hook, wired by Accounts): at the delete request its
// name in every match becomes "Deleted pilot" (forgetNow; the rows and the ledger stay while the
// delete can be undone, so an old report still cannot pay twice); when the account is removed for
// good its rows and payments go (forgetForGood). The match and the other pilots' rows stay. A
// pilot's download of their data has their own rows and payments (exportFor). Synchronous like the
// rest of the store (node:sqlite).
//
// - owed_payments (issue #118, schema step 4): what a running or unpaid match owes each pilot
//   account, so a hard crash or a failed settle cannot lose it. GameServer writes the last tally
//   (owe, final false) at the match's start and every OWED_SAVE_MS; when paying the match fails it
//   writes the real result (final true), which no tally replaces. Paying the match removes its rows
//   in the same transaction (Accounts.settleMatch → clearOwed), so whatever is left here is still
//   to be paid: at the next start (Accounts.settleOwed: a draw from the last tally) or the next
//   retry. Exactly once still comes from match_payments.

import type { Team } from '../src/shared/types';
import type { AccountDb } from './accountStore';
import type { FinishedMatch, FinishedPilot } from './matchResult';

/** Days a finished match is kept when MATCH_DAYS is unset. */
export const DEFAULT_MATCH_DAYS = 180;
/** The most matches GET /api/matches lists. */
export const RECENT_MATCHES = 20;
/**
 * Issue #35: the most matches kept per pilot account (a ring: recording a newer one drops the
 * oldest row of that account; a match left with nobody in it goes as a whole). Bounds the
 * history of a pilot who plays all day; MATCH_DAYS still bounds everyone's.
 */
export const KEEP_PER_PILOT = 50;
/** What a deleted pilot's name becomes in the history. */
export const DELETED_PILOT = 'Deleted pilot';

export interface MatchRow {
  id: string;
  /** The room code it was played in. */
  room: string;
  mode: string;
  map: string;
  /** Wall-clock ms. */
  started: number;
  ended: number;
  winner: Team | 'draw';
  /** The end line, or why the match stopped early. */
  reason: string;
}

export interface MatchPlayerRow {
  /** The robot id flown. */
  seat: number;
  /** Null for a guest. */
  accountId: string | null;
  name: string;
  team: Team;
  kills: number;
  /** 0 or 1: one life per match. */
  deaths: number;
  damage: number;
  objectives: number;
  outcome: 'win' | 'loss' | 'draw';
  /** Left or lost the connection before the end (a bot finished the robot's match). */
  left: boolean;
  /** What the server paid this account for the match; null for a guest (or a match a reported battle had already paid). */
  credits: number | null;
  xp: number | null;
}

export interface RecentMatch {
  match: MatchRow;
  you: MatchPlayerRow;
}

type Payer = 'server' | 'report';

/** A match still owed to its pilot accounts (issue #118): the account pilots only (guests are paid by their browser). */
export interface OwedMatch {
  match: FinishedMatch;
  /** The match's real result (paying it failed); false: the last tally of a match that never ended here (paid as a draw). */
  final: boolean;
  /** When it was last written (wall-clock ms). */
  saved: number;
}

/** One account's owed pay in a pilot's data download. */
export interface OwedExport {
  match: string;
  seat: number;
  saved: number;
  final: boolean;
  result: FinishedPilot['result'];
}

interface OwedSqlRow {
  match_id: string;
  seat: number;
  final: number;
  saved: number;
  match: string;
  pilot: string;
}

const OWED_COLUMNS = 'match_id, seat, final, saved, match, pilot';

interface PlayerSqlRow {
  seat: number;
  account_id: string | null;
  name: string;
  team: string;
  kills: number;
  deaths: number;
  damage: number;
  objectives: number;
  outcome: string;
  left_early: number;
  credits: number | null;
  xp: number | null;
}

const playerOf = (r: PlayerSqlRow): MatchPlayerRow => ({
  seat: r.seat,
  accountId: r.account_id,
  name: r.name,
  team: r.team as MatchPlayerRow['team'],
  kills: r.kills,
  deaths: r.deaths,
  damage: r.damage,
  objectives: r.objectives,
  outcome: r.outcome as MatchPlayerRow['outcome'],
  left: r.left_early === 1,
  credits: r.credits,
  xp: r.xp,
});

const PLAYER_COLUMNS = 'seat, account_id, name, team, kills, deaths, damage, objectives, outcome, left_early, credits, xp';

export class MatchHistory {
  constructor(private readonly db: AccountDb) {}

  /** Store a finished match with its humans → false (nothing written) when that match id is stored already. */
  record(m: MatchRow, players: readonly MatchPlayerRow[]): boolean {
    return this.db.tx(() => {
      const r = this.db
        .statement('INSERT OR IGNORE INTO matches (id, room, mode, map, started, ended, winner, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(m.id, m.room, m.mode, m.map, Math.round(m.started), Math.round(m.ended), m.winner, m.reason);
      if (Number(r.changes) !== 1) return false;
      const ins = this.db.statement(`INSERT INTO match_players (match_id, ${PLAYER_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const p of players) {
        ins.run(m.id, p.seat, p.accountId, p.name, p.team, p.kills, p.deaths, Math.round(p.damage), p.objectives, p.outcome, p.left ? 1 : 0, p.credits, p.xp);
      }
      for (const id of new Set(players.map((p) => p.accountId))) if (id) this.trim(id);
      return true;
    });
  }

  /** Issue #35: keep an account's newest KEEP_PER_PILOT rows; a match its dropped rows leave empty goes too. The payment ledger stays. */
  private trim(accountId: string): void {
    const old = this.db
      .statement(
        `SELECT p.match_id AS id FROM match_players p JOIN matches m ON m.id = p.match_id
         WHERE p.account_id = ? ORDER BY m.ended DESC, m.id DESC LIMIT -1 OFFSET ?`,
      )
      .all(accountId, KEEP_PER_PILOT) as unknown as { id: string }[];
    if (!old.length) return;
    const drop = this.db.statement('DELETE FROM match_players WHERE account_id = ? AND match_id = ?');
    const empty = this.db.statement('DELETE FROM matches WHERE id = ? AND NOT EXISTS (SELECT 1 FROM match_players WHERE match_id = ?)');
    for (const { id } of old) {
      drop.run(accountId, id);
      empty.run(id, id);
    }
  }

  /** Claim the payment of a match for an account → true for the first claim only (that one pays). */
  claimPayment(matchId: string, accountId: string, source: Payer, at: number): boolean {
    const r = this.db.statement('INSERT OR IGNORE INTO match_payments (match_id, account_id, source, paid) VALUES (?, ?, ?, ?)').run(matchId, accountId, source, Math.round(at));
    return Number(r.changes) === 1;
  }

  /** Whether this account has been paid for this match (by the server or a reported battle). */
  paid(matchId: string, accountId: string): boolean {
    return !!this.db.statement('SELECT 1 AS x FROM match_payments WHERE match_id = ? AND account_id = ?').get(matchId, accountId);
  }

  /** The humans of a stored match, in the order stored. */
  players(matchId: string): MatchPlayerRow[] {
    const rows = this.db.statement(`SELECT ${PLAYER_COLUMNS} FROM match_players WHERE match_id = ? ORDER BY rowid`).all(matchId) as unknown as PlayerSqlRow[];
    return rows.map(playerOf);
  }

  /** An account's latest matches, newest first, with its own row in each. */
  recent(accountId: string, limit = RECENT_MATCHES): RecentMatch[] {
    return this.ownRows(accountId, Math.max(1, Math.min(100, Math.floor(limit))));
  }

  /** An account's matches, newest first, with its own row in each; limit -1 = all. */
  private ownRows(accountId: string, limit: number): RecentMatch[] {
    const rows = this.db
      .statement(
        `SELECT m.id, m.room, m.mode, m.map, m.started, m.ended, m.winner, m.reason, ${PLAYER_COLUMNS.split(', ').map((c) => `p.${c}`).join(', ')}
         FROM match_players p JOIN matches m ON m.id = p.match_id
         WHERE p.account_id = ? ORDER BY m.ended DESC, m.id DESC LIMIT ?`,
      )
      .all(accountId, limit) as unknown as (PlayerSqlRow & MatchRow)[];
    return rows.map((r) => ({
      match: { id: r.id, room: r.room, mode: r.mode, map: r.map, started: r.started, ended: r.ended, winner: r.winner, reason: r.reason },
      you: playerOf(r),
    }));
  }

  /** A pilot's download of their data (issue #33): their own row in every match and their payments; other players' rows are left out. */
  exportFor(accountId: string): { matches: RecentMatch[]; payments: { match: string; source: Payer; paid: number }[]; owed: OwedExport[] } {
    const payments = this.db.statement('SELECT match_id AS match, source, paid FROM match_payments WHERE account_id = ? ORDER BY paid, match_id').all(accountId) as unknown as { match: string; source: Payer; paid: number }[];
    const owed = this.db.statement(`SELECT ${OWED_COLUMNS} FROM owed_payments WHERE account_id = ? ORDER BY saved, match_id`).all(accountId) as unknown as OwedSqlRow[];
    return {
      matches: this.ownRows(accountId, -1),
      payments: payments.map((p) => ({ match: p.match, source: p.source, paid: p.paid })),
      owed: owed.map((o) => ({ match: o.match_id, seat: o.seat, saved: o.saved, final: o.final === 1, result: (JSON.parse(o.pilot) as FinishedPilot).result })),
    };
  }

  /**
   * Issue #118: keep what this match owes each of its pilot accounts (only an account's first seat,
   * as settleMatch pays only that one) → how many rows were written. A tally (final false)
   * replaces the match's earlier tally as a whole, never a final result; a final result replaces
   * anything. One transaction.
   */
  owe(m: FinishedMatch, at: number, final: boolean): number {
    const { pilots, ...meta } = m;
    const match = JSON.stringify(meta);
    return this.db.tx(() => {
      this.db.statement('DELETE FROM owed_payments WHERE match_id = ? AND final = 0').run(m.id);
      const up = this.db.statement(
        `INSERT INTO owed_payments (match_id, account_id, seat, final, saved, match, pilot) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (match_id, account_id) DO UPDATE SET seat = excluded.seat, final = excluded.final, saved = excluded.saved, match = excluded.match, pilot = excluded.pilot
         WHERE owed_payments.final = 0 OR excluded.final = 1`,
      );
      const seen = new Set<string>();
      let n = 0;
      for (const p of pilots) {
        if (!p.accountId || seen.has(p.accountId)) continue;
        seen.add(p.accountId);
        n += Number(up.run(m.id, p.accountId, p.seat, final ? 1 : 0, Math.round(at), match, JSON.stringify(p)).changes);
      }
      return n;
    });
  }

  /** Issue #118: every match still owed, oldest first, with its account pilots by seat. A row that cannot be read is skipped (and stays). */
  owedMatches(): OwedMatch[] {
    const rows = this.db.statement(`SELECT ${OWED_COLUMNS} FROM owed_payments ORDER BY saved, match_id, seat`).all() as unknown as OwedSqlRow[];
    const byId = new Map<string, OwedMatch>();
    for (const r of rows) {
      let meta: Omit<FinishedMatch, 'pilots' | 'id'>;
      let pilot: FinishedPilot;
      try {
        meta = JSON.parse(r.match) as Omit<FinishedMatch, 'pilots' | 'id'>;
        pilot = JSON.parse(r.pilot) as FinishedPilot;
      } catch {
        continue;
      }
      let o = byId.get(r.match_id);
      if (!o) byId.set(r.match_id, (o = { match: { ...meta, id: r.match_id, pilots: [] }, final: false, saved: -Infinity }));
      // The newest row says how the match stood (one match's rows are written together).
      if (r.saved >= o.saved) {
        o.match = { ...meta, id: r.match_id, pilots: o.match.pilots };
        o.saved = r.saved;
      }
      o.final ||= r.final === 1;
      o.match.pilots.push(pilot);
    }
    for (const o of byId.values()) o.match.pilots.sort((a, b) => a.seat - b.seat);
    return [...byId.values()];
  }

  /** Issue #118: whether this match still owes this account its pay (a report of it must wait for the server). */
  owes(matchId: string, accountId: string): boolean {
    return !!this.db.statement('SELECT 1 AS x FROM owed_payments WHERE match_id = ? AND account_id = ?').get(matchId, accountId);
  }

  /** Issue #118: the match is paid (or there is nothing left to pay): its owed rows go. */
  clearOwed(matchId: string): void {
    this.db.statement('DELETE FROM owed_payments WHERE match_id = ?').run(matchId);
  }

  /** At an account's delete request (issue #33): its name in every match becomes DELETED_PILOT; rows and payments stay while the delete can be undone. */
  forgetNow(accountId: string): void {
    this.db.statement('UPDATE match_players SET name = ? WHERE account_id = ?').run(DELETED_PILOT, accountId);
  }

  /** When the deleted account is removed for good: its rows and payments go. */
  forgetForGood(accountId: string): void {
    this.db.tx(() => {
      this.db.statement('DELETE FROM match_players WHERE account_id = ?').run(accountId);
      this.db.statement('DELETE FROM match_payments WHERE account_id = ?').run(accountId);
      this.db.statement('DELETE FROM owed_payments WHERE account_id = ?').run(accountId);
    });
  }

  /**
   * Retention: remove matches that ended, and payments made, before `before` (wall-clock ms) → how
   * many. Issue #118: owed pay last written before then goes too (a row that could never be paid,
   * say unreadable, or for a match whose settle always fails, is not kept longer than the history).
   */
  prune(before: number): { matches: number; payments: number; owed: number } {
    return this.db.tx(() => ({
      matches: Number(this.db.statement('DELETE FROM matches WHERE ended < ?').run(Math.round(before)).changes),
      payments: Number(this.db.statement('DELETE FROM match_payments WHERE paid < ?').run(Math.round(before)).changes),
      owed: Number(this.db.statement('DELETE FROM owed_payments WHERE saved < ?').run(Math.round(before)).changes),
    }));
  }
}
