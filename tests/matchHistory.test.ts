// Issue #39: the match history store (server/matchHistory.ts) through its public API, on a real
// account database in a temp folder: finished online matches with a row per human, the payment
// ledger that pays each (match, account) once, retention, and what an account delete removes.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DB_MIGRATIONS } from '../server/accountSchema';
import { AccountDb } from '../server/accountStore';
import { KEEP_PER_PILOT, MatchHistory, type MatchPlayerRow, type MatchRow } from '../server/matchHistory';
import type { FinishedMatch, FinishedPilot } from '../server/matchResult';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';

const dirs: string[] = [];
const dbs: AccountDb[] = [];
afterEach(() => {
  for (const d of dbs.splice(0)) d.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-hist-'));
  dirs.push(dir);
  return dir;
}

async function open(dir = folder()): Promise<{ db: AccountDb; h: MatchHistory }> {
  const db = await AccountDb.open(dir, { now: () => 1_000 });
  dbs.push(db);
  db.insert('aaaa000000000001', 'wrench', JSON.stringify({ v: 2, id: 'aaaa000000000001', name: 'Wrench' }), 1);
  db.insert('bbbb000000000002', 'sprocket', JSON.stringify({ v: 2, id: 'bbbb000000000002', name: 'Sprocket' }), 1);
  return { db, h: new MatchHistory(db) };
}

const DAY = 86_400_000;
const match = (id: string, ended: number): MatchRow => ({ id, room: 'QK12', mode: 'tdm', map: 'foundry2', started: ended - 300_000, ended, winner: 'red', reason: 'All enemies destroyed' });
const wrench: MatchPlayerRow = { seat: 1, accountId: 'aaaa000000000001', name: 'Wrench', team: 'red', kills: 2, deaths: 0, damage: 1000, objectives: 1, outcome: 'win', left: false, credits: 340, xp: 612 };
const guest: MatchPlayerRow = { seat: 6, accountId: null, name: 'Guest-zed', team: 'blue', kills: 0, deaths: 1, damage: 120, objectives: 0, outcome: 'loss', left: true, credits: null, xp: null };
/** An online match's pilot as Room hands it over (issue #118's owed rows keep the account pilots'). */
const pilotOf = (accountId: string | null, seat: number, damage: number): FinishedPilot => ({
  seat,
  accountId,
  name: accountId ? `Pilot ${seat}` : 'Guest',
  team: seat <= 5 ? 'red' : 'blue',
  loadout: cloneLoadout(STARTER_LOADOUT),
  left: false,
  result: { outcome: 'draw', damage, kills: 1, died: false, objectiveActions: 0, shotsFired: 10, shotsHit: 4, durationSec: 60, rank: 1, seed: 7, mode: 'tdm', modulesDestroyed: 0, pickups: 0, deviceUses: 0, crate: true, match: 'm-owed' },
});

describe('match history store (issue #39)', () => {
  it('keeps a finished match with a row per human: account pilots by account, guests by name only', async () => {
    const { h } = await open();
    expect(h.record(match('m-one-0001', 10 * DAY), [wrench, guest])).toBe(true);
    expect(h.players('m-one-0001')).toEqual([wrench, guest]);
    const mine = h.recent('aaaa000000000001');
    expect(mine).toEqual([{ match: match('m-one-0001', 10 * DAY), you: wrench }]);
    expect(h.recent('bbbb000000000002')).toEqual([]);
  });

  it('a match id is stored once', async () => {
    const { h } = await open();
    expect(h.record(match('m-twice-01', DAY), [wrench])).toBe(true);
    expect(h.record(match('m-twice-01', DAY), [wrench, guest])).toBe(false);
    expect(h.players('m-twice-01')).toEqual([wrench]);
  });

  it('a pilot\'s recent matches come newest first, at most the limit asked for', async () => {
    const { h } = await open();
    for (let i = 1; i <= 5; i++) h.record(match(`m-recent-${i}`, i * DAY), [wrench]);
    expect(h.recent('aaaa000000000001', 3).map((r) => r.match.id)).toEqual(['m-recent-5', 'm-recent-4', 'm-recent-3']);
  });

  it(`keeps at most the last ${KEEP_PER_PILOT} matches per pilot account (issue #35): older rows go, other pilots' rows and the payment ledger stay`, async () => {
    const { h } = await open();
    const sprocket: MatchPlayerRow = { ...wrench, seat: 2, accountId: 'bbbb000000000002', name: 'Sprocket' };
    h.record(match('m-ring-000', DAY), [wrench, sprocket, guest]);
    h.claimPayment('m-ring-000', 'aaaa000000000001', 'server', DAY);
    h.record(match('m-ring-solo', 2 * DAY), [wrench]);
    for (let i = 1; i <= KEEP_PER_PILOT; i++) h.record(match(`m-ring-${i}`, (10 + i) * DAY), [wrench]);
    const mine = h.recent('aaaa000000000001', 100);
    expect(mine).toHaveLength(KEEP_PER_PILOT);
    expect(mine[mine.length - 1]!.match.id).toBe('m-ring-1');
    // The first match keeps Sprocket's row and the guest's; the payment for it still counts.
    expect(h.players('m-ring-000').map((p) => p.name)).toEqual(['Sprocket', 'Guest-zed']);
    expect(h.recent('bbbb000000000002').map((r) => r.match.id)).toEqual(['m-ring-000']);
    expect(h.paid('m-ring-000', 'aaaa000000000001')).toBe(true);
    // A match left with nobody in it goes as a whole.
    expect(h.players('m-ring-solo')).toEqual([]);
    expect(h.exportFor('aaaa000000000001').matches).toHaveLength(KEEP_PER_PILOT);
  });

  it('pays each match once per account: the first claim wins, whoever makes it (the server or a reported battle)', async () => {
    const { h } = await open();
    expect(h.paid('m-pay-0001', 'aaaa000000000001')).toBe(false);
    expect(h.claimPayment('m-pay-0001', 'aaaa000000000001', 'report', DAY)).toBe(true);
    expect(h.claimPayment('m-pay-0001', 'aaaa000000000001', 'server', DAY)).toBe(false);
    expect(h.paid('m-pay-0001', 'aaaa000000000001')).toBe(true);
    expect(h.claimPayment('m-pay-0001', 'bbbb000000000002', 'server', DAY)).toBe(true);
  });

  it('retention: matches (with their rows) and payments from before the cut-off are removed', async () => {
    const { h } = await open();
    h.record(match('m-old-0001', 1 * DAY), [wrench, guest]);
    h.record(match('m-new-0001', 200 * DAY), [wrench]);
    h.claimPayment('m-old-0001', 'aaaa000000000001', 'server', 1 * DAY);
    h.claimPayment('m-new-0001', 'aaaa000000000001', 'server', 200 * DAY);
    // Issue #118: owed pay left unpaid that long goes too (it could never be paid).
    const owedPilot = (id: string) => ({ id, room: 'QK12', mode: 'tdm', map: 'foundry2', started: 0, ended: 0, winner: 'draw' as const, reason: 'tally', pilots: [pilotOf('aaaa000000000001', 1, 100)] });
    h.owe(owedPilot('m-owed-old1'), 2 * DAY, false);
    h.owe(owedPilot('m-owed-new1'), 200 * DAY, true);
    expect(h.prune(20 * DAY)).toEqual({ matches: 1, payments: 1, owed: 1 });
    expect(h.owedMatches().map((o) => o.match.id)).toEqual(['m-owed-new1']);
    expect(h.players('m-old-0001')).toEqual([]);
    expect(h.paid('m-old-0001', 'aaaa000000000001')).toBe(false);
    expect(h.recent('aaaa000000000001').map((r) => r.match.id)).toEqual(['m-new-0001']);
  });

  it('a deleted account keeps its rows while it can be undone; forgotten now, its name becomes "Deleted pilot"; forgotten for good, its rows and payments go; others\' rows stay', async () => {
    const { db, h } = await open();
    h.record(match('m-del-0001', DAY), [wrench, guest]);
    h.claimPayment('m-del-0001', 'aaaa000000000001', 'server', DAY);
    // The account database's own soft delete (#33's undo window) leaves the history alone.
    expect(db.deleteAccount('aaaa000000000001', 2 * DAY)).toBe(true);
    expect(h.players('m-del-0001')).toEqual([wrench, guest]);
    h.forgetNow('aaaa000000000001');
    expect(h.players('m-del-0001')).toEqual([{ ...wrench, name: 'Deleted pilot' }, guest]);
    expect(h.paid('m-del-0001', 'aaaa000000000001')).toBe(true);
    h.forgetForGood('aaaa000000000001');
    expect(h.players('m-del-0001')).toEqual([guest]);
    expect(h.paid('m-del-0001', 'aaaa000000000001')).toBe(false);
  });

  it('what a pilot downloads: their own rows in every match and their payments, nobody else\'s', async () => {
    const { h } = await open();
    h.record(match('m-exp-0001', DAY), [wrench, guest, { ...wrench, seat: 2, accountId: 'bbbb000000000002', name: 'Sprocket' }]);
    h.claimPayment('m-exp-0001', 'aaaa000000000001', 'server', DAY);
    expect(h.exportFor('aaaa000000000001')).toEqual({ matches: [{ match: match('m-exp-0001', DAY), you: wrench }], payments: [{ match: 'm-exp-0001', source: 'server', paid: DAY }], owed: [] });
  });

  it('owed pay (issue #118): the last tally of each account pilot in a match, replaced by newer tallies, never by a tally once a final result is kept; cleared per match', async () => {
    const { h } = await open();
    const tally = (damage: number, reason: string): FinishedMatch => ({
      id: 'm-owed-0001',
      room: 'QK12',
      mode: 'tdm',
      map: 'foundry2',
      started: DAY,
      ended: DAY + damage,
      winner: 'draw',
      reason,
      pilots: [pilotOf('aaaa000000000001', 1, damage), { ...pilotOf(null, 6, damage), name: 'Guest-zed' }, pilotOf('bbbb000000000002', 2, damage)],
    });
    expect(h.owedMatches()).toEqual([]);
    // guests are not owed anything (their browser pays them): two rows, one per account
    expect(h.owe(tally(100, 'tally'), DAY + 100, false)).toBe(2);
    expect(h.owes('m-owed-0001', 'aaaa000000000001')).toBe(true);
    expect(h.owes('m-owed-0001', 'cccc000000000003')).toBe(false);
    h.owe(tally(400, 'tally'), DAY + 400, false);
    const later = h.owedMatches();
    expect(later).toHaveLength(1);
    expect(later[0]!.final).toBe(false);
    expect(later[0]!.match).toEqual({ ...tally(400, 'tally'), pilots: tally(400, 'tally').pilots.filter((p) => p.accountId) });
    // the match's real end could not be paid: kept as final; a stray tally after it changes nothing
    h.owe({ ...tally(900, 'All enemies destroyed'), winner: 'red' }, DAY + 900, true);
    h.owe(tally(950, 'tally'), DAY + 950, false);
    const kept = h.owedMatches()[0]!;
    expect([kept.final, kept.match.winner, kept.match.reason, kept.match.pilots[0]!.result.damage]).toEqual([true, 'red', 'All enemies destroyed', 900]);
    h.clearOwed('m-owed-0001');
    expect(h.owedMatches()).toEqual([]);
    expect(h.owes('m-owed-0001', 'aaaa000000000001')).toBe(false);
  });

  it('a tally replaces the match\'s earlier tally as a whole: an account no longer in it is no longer owed (issue #118)', async () => {
    const { h } = await open();
    const m = (pilots: FinishedPilot[]): FinishedMatch => ({ id: 'm-owed-0003', room: 'QK12', mode: 'tdm', map: 'foundry2', started: DAY, ended: 2 * DAY, winner: 'draw', reason: 'tally', pilots });
    h.owe(m([pilotOf('aaaa000000000001', 1, 100), pilotOf('bbbb000000000002', 2, 100)]), DAY, false);
    h.owe(m([pilotOf('aaaa000000000001', 1, 200)]), 2 * DAY, false);
    expect(h.owes('m-owed-0003', 'bbbb000000000002')).toBe(false);
    expect(h.owedMatches().map((o) => o.match.pilots.map((p) => [p.accountId, p.result.damage]))).toEqual([[['aaaa000000000001', 200]]]);
  });

  it('owed pay follows the account (issue #118): in the data download; gone with the account for good', async () => {
    const { h } = await open();
    const m: FinishedMatch = { id: 'm-owed-0002', room: 'QK12', mode: 'tdm', map: 'foundry2', started: DAY, ended: 2 * DAY, winner: 'draw', reason: 'tally', pilots: [pilotOf('aaaa000000000001', 1, 300), pilotOf('bbbb000000000002', 2, 300)] };
    h.owe(m, 2 * DAY, false);
    expect(h.exportFor('aaaa000000000001').owed).toEqual([{ match: 'm-owed-0002', seat: 1, saved: 2 * DAY, final: false, result: m.pilots[0]!.result }]);
    h.forgetForGood('aaaa000000000001');
    expect(h.owes('m-owed-0002', 'aaaa000000000001')).toBe(false);
    expect(h.owedMatches()[0]!.match.pilots.map((p) => p.accountId)).toEqual(['bbbb000000000002']);
  });

  it('a database made by the previous build (schema 1) gains the history tables and keeps its accounts', async () => {
    const dir = folder();
    const sqlite = await import('node:sqlite');
    const raw = new sqlite.DatabaseSync(join(dir, 'boltyard.db'));
    raw.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied INTEGER NOT NULL) STRICT');
    raw.exec(DB_MIGRATIONS[0]!.sql);
    raw.prepare('INSERT INTO schema_migrations VALUES (1, ?, 1)').run(DB_MIGRATIONS[0]!.name);
    raw.prepare("INSERT INTO accounts VALUES ('cccc000000000003', 'old', '{}', 4, 1)").run();
    raw.close();
    const db = await AccountDb.open(dir);
    dbs.push(db);
    expect(db.row('cccc000000000003')?.rowver).toBe(4);
    const h = new MatchHistory(db);
    expect(h.record(match('m-mig-0001', DAY), [{ ...wrench, accountId: 'cccc000000000003' }])).toBe(true);
    expect(h.recent('cccc000000000003')).toHaveLength(1);
  });
});
