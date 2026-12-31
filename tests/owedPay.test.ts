// Issue #118: server-paid online rewards (#39) survive a failed settle and a hard crash. Driven
// through GameServer's public surface with fake sockets and a real account store (Accounts) in a
// temp DATA_DIR. The store's failure is injected the way a real one happens: its own SQL fails (a
// trigger made from a second connection to the same database), so the store throws from inside
// its transaction. The hard kill of a whole process is tests/owedPayKill.test.ts.
// Numbers: the shared economy's literals for the facts set below (see tests/onlineRewards.test.ts).

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Accounts } from '../server/accounts';
import type { Conn } from '../server/Client';
import { GameServer, SETTLE_RETRY_MS } from '../server/GameServer';
import { defaultProfile } from '../src/client/profile/model';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';
import { reportLoaded } from './helpers';

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  bufferedAmount = 0;
  constructor(readonly ip: string) {}
  send(s: string): void {
    if (this.closed) throw new Error('send after close');
    this.sent.push(s);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  all<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }>[] {
    return this.sent.map((s) => JSON.parse(s) as ServerMessage).filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t);
  }
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.all(t).pop();
  }
}

beforeAll(async () => {
  await initPhysics();
});

const dirs: string[] = [];
const closers: { close(): void }[] = [];
afterEach(() => {
  for (const s of closers.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

let now = 1000;
const clock = 1_800_000_000_000;
let ipN = 1;
const logs: string[] = [];

async function openStore(dir: string, box: { s?: GameServer }): Promise<Accounts> {
  const a = await Accounts.open({ dir, log: (l) => logs.push(l), watch: false, now: () => clock, liveMatch: (m, id) => box.s?.liveMatch(m, id) ?? false });
  if (!a) throw new Error('account store did not open');
  closers.push(a);
  return a;
}

function server(a: Accounts, box: { s?: GameServer }, owedSaveMs?: number): GameServer {
  const s = new GameServer({ lobbySeconds: 1, log: (l) => logs.push(l), mode: 'tdm', map: 'foundry2', random: () => 0.42, accounts: a, clock: () => clock, ...(owedSaveMs ? { owedSaveMs } : {}) });
  box.s = s;
  return s;
}

async function account(a: Accounts, name: string): Promise<string> {
  const r = await a.handle({ method: 'POST', path: '/api/account/create', ip: `198.51.100.${ipN++}`, body: { name, profile: defaultProfile() } });
  if (r.status !== 200) throw new Error(`create ${name}: ${JSON.stringify(r.body)}`);
  return r.body.token as string;
}

const api = (a: Accounts, token: string, method: string, path: string, body?: unknown) => a.handle({ method, path, ip: '198.51.100.250', auth: `Bearer ${token}`, body });
async function profile(a: Accounts, token: string): Promise<{ credits: number; xp: number; stats: { battles: number }; meta: { crate: unknown } }> {
  return (await api(a, token, 'GET', '/api/profile')).body.profile as never;
}
const report = (a: Accounts, token: string, match: string, seq: number) =>
  api(a, token, 'POST', '/api/profile/ops', { device: `dev-${seq}`, ops: [{ seq, op: { op: 'battle', slot: 0, result: { outcome: 'win', damage: 25000, kills: 5, died: false, objectiveActions: 10, shotsFired: 1, shotsHit: 1, durationSec: 60, rank: 7, seed: 1, match } } }] });

function connect(s: GameServer, name: string, token: string): FakeConn {
  const c = new FakeConn(`203.0.113.${ipN++}`);
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3, token }), false, now);
  s.message(c, JSON.stringify({ t: 'quick' }), false, now);
  return c;
}

async function run(s: GameServer, ms: number, alive: FakeConn[]): Promise<void> {
  const end = now + ms;
  while (now < end) {
    now += 16;
    s.update(now);
    reportLoaded(s, now);
    for (const c of alive) if (!c.closed && now % 1000 < 16) s.message(c, JSON.stringify({ t: 'ping', c: now }), false, now);
    await Promise.resolve();
  }
}

/** Every human robot dealt 1,000 damage with 2 kills and 1 objective. */
function setFacts(s: GameServer, room: string): void {
  const r = s.rooms.get(room)!;
  for (const id of r.config!.humans) Object.assign(r.world!.getRobot(id)!, { damageDealt: 1000, kills: 2, objectiveActions: 1 });
}

/** Time runs out now and the end banner runs. */
async function finish(s: GameServer, room: string, alive: FakeConn[]): Promise<void> {
  const w = s.rooms.get(room)!.world!;
  w.mode.state.phase = 'active';
  w.mode.state.timer = 0.02;
  for (let i = 0; i < 40 && s.rooms.get(room)?.state === 'running' && s.rooms.get(room)?.world === w; i++) await run(s, 160, alive);
}

/** Two signed-in pilots in one quick-play match, running. */
async function match(s: GameServer, a: Accounts): Promise<{ A: FakeConn; B: FakeConn; ta: string; tb: string; room: string; id: string }> {
  const ta = await account(a, 'Wrench');
  const tb = await account(a, 'Sprocket');
  const A = connect(s, 'x', ta);
  const B = connect(s, 'y', tb);
  await run(s, 1500, [A, B]);
  const start = A.last('start');
  if (!start) throw new Error('match did not start');
  return { A, B, ta, tb, room: start.config.room, id: start.config.match };
}

// Literal: 1,000 damage (250) + 2 kills (60) + 1 objective (100), +100 for a win, × the rank-1 bonus.
const WIN = { credits: 258, xp: 510 };
const NOT_WON = { credits: 178, xp: 410 };
const outcomeOf = (c: FakeConn): 'win' | 'other' => (c.last('end')!.winner === c.last('start')!.config.players[c.last('start')!.robotId - 1]!.team ? 'win' : 'other');

/** The store's own SQL fails from now on (a trigger from a second connection), until healed. */
function breakStore(dir: string, table: string): { heal(): void } {
  const raw = new DatabaseSync(join(dir, 'boltyard.db'));
  raw.exec('PRAGMA busy_timeout = 5000');
  raw.exec(`CREATE TRIGGER test_broken BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT, 'disk trouble (test)'); END`);
  return {
    heal: () => {
      raw.exec('DROP TRIGGER test_broken');
      raw.close();
    },
  };
}

async function fresh(owedSaveMs?: number): Promise<{ dir: string; a: Accounts; s: GameServer; box: { s?: GameServer } }> {
  now = 1000;
  logs.length = 0;
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-owed-'));
  dirs.push(dir);
  const box: { s?: GameServer } = {};
  const a = await openStore(dir, box);
  return { dir, a, s: server(a, box, owedSaveMs), box };
}

describe('server-paid rewards survive a failed settle (issue #118)', () => {
  it('a settle that fails (the account write throws inside the transaction) pays nothing, says the pay is delayed, and the retry pays each account exactly once', async () => {
    const { dir, a, s } = await fresh();
    const { A, B, ta, tb, room, id } = await match(s, a);
    setFacts(s, room);
    const broken = breakStore(dir, 'accounts');
    await finish(s, room, [A, B]);
    // Nothing paid, nothing half-paid: not in the store, not in the server's memory of the account.
    for (const t of [ta, tb]) expect((await profile(a, t)).credits).toBe(1500);
    for (const c of [A, B]) {
      expect(c.all('reward')).toHaveLength(0);
      expect(c.all('rewardDelayed').map((m) => m.match)).toEqual([id]);
    }
    expect(logs.some((l) => l.includes(id) && /failed/.test(l))).toBe(true);
    // The pay is still owed by the server: a browser's report of that match waits for it.
    expect((await report(a, ta, id, 1)).body.rejected).toHaveLength(1);
    // Still broken at the first retry: still nothing paid (the next retry waits twice as long).
    await run(s, SETTLE_RETRY_MS + 100, [A, B]);
    expect((await profile(a, ta)).credits).toBe(1500);
    broken.heal();
    await run(s, SETTLE_RETRY_MS + 100, [A, B]);
    expect((await profile(a, ta)).credits).toBe(1500);
    await run(s, SETTLE_RETRY_MS, [A, B]);
    for (const [c, t] of [[A, ta], [B, tb]] as const) {
      const want = outcomeOf(c) === 'win' ? WIN : NOT_WON;
      const p = await profile(a, t);
      expect([p.credits, p.xp, p.stats.battles]).toEqual([1500 + want.credits, want.xp, 1]);
      expect(c.all('reward').map((r) => [r.match, (r.summary as { credits: number }).credits])).toEqual([[id, want.credits]]);
      const hist = (await api(a, t, 'GET', '/api/matches')).body.matches as { match: { id: string; winner: string } }[];
      expect(hist.map((h) => h.match.id)).toEqual([id]);
      expect((await api(a, t, 'GET', '/api/account/export')).body.matchHistory).toMatchObject({ owed: [] });
    }
    // More retries, a report, a restart: nothing pays twice.
    await run(s, 2 * SETTLE_RETRY_MS, [A, B]);
    expect((await report(a, tb, id, 2)).body.rejected).toHaveLength(1);
    const box2: { s?: GameServer } = {};
    server(a, box2);
    for (const [c, t] of [[A, ta], [B, tb]] as const) expect((await profile(a, t)).credits).toBe(1500 + (outcomeOf(c) === 'win' ? WIN : NOT_WON).credits);
  });

  it('a settle that fails on the history write is retried with the match\'s real result, not a draw', async () => {
    const { dir, a, s } = await fresh();
    const { A, B, ta, tb, room } = await match(s, a);
    setFacts(s, room);
    const raw = new DatabaseSync(join(dir, 'boltyard.db'));
    raw.exec("CREATE TRIGGER test_broken BEFORE INSERT ON match_players BEGIN SELECT RAISE(ABORT, 'disk trouble (test)'); END");
    // A decisive end: A's team wipes out the other (the robots go down, their counters stay).
    const world = s.rooms.get(room)!.world!;
    const teamA = A.last('start')!.config.players[A.last('start')!.robotId - 1]!.team;
    for (const r of world.robots) if (r.team !== teamA) r.alive = false;
    await finish(s, room, [A, B]);
    expect(A.last('end')!.winner).toBe(teamA);
    expect((await profile(a, ta)).credits).toBe(1500);
    raw.exec('DROP TRIGGER test_broken');
    raw.close();
    await run(s, SETTLE_RETRY_MS + 100, [A, B]);
    const winner = await profile(a, ta);
    expect([winner.credits, winner.xp]).toEqual([1500 + WIN.credits, WIN.xp]);
    expect((await profile(a, tb)).credits).toBe(1500 + NOT_WON.credits);
    const hist = (await api(a, ta, 'GET', '/api/matches')).body.matches as { match: { winner: string }; you: { outcome: string } }[];
    expect(hist).toMatchObject([{ match: { winner: teamA }, you: { outcome: 'win' } }]);
  });
});

describe('server-paid rewards survive a crash (issue #118)', () => {
  it('a server that dies mid-match without stopping: the next start pays each account a draw from the last saved tally, exactly once', async () => {
    const { dir, a, s, box } = await fresh(500);
    const { A, B, ta, tb, room, id } = await match(s, a);
    setFacts(s, room);
    await run(s, 1200, [A, B]); // at least one tally saved after the facts
    // The crash: this server never runs again and never stops; its store is let go as a killed process leaves it.
    box.s = undefined;
    a.close();
    closers.splice(closers.indexOf(a), 1);
    const box2: { s?: GameServer } = {};
    const a2 = await openStore(dir, box2);
    // Before the next start a report of that match is refused: the server still owes it.
    expect((await report(a2, ta, id, 1)).body.rejected).toHaveLength(1);
    server(a2, box2);
    for (const t of [ta, tb]) {
      const p = await profile(a2, t);
      expect([p.credits, p.xp, p.stats.battles]).toEqual([1500 + NOT_WON.credits, NOT_WON.xp, 1]);
      expect(p.meta.crate).toBeTruthy();
      const hist = (await api(a2, t, 'GET', '/api/matches')).body.matches as { match: { id: string; winner: string }; you: { outcome: string } }[];
      expect(hist).toMatchObject([{ match: { id, winner: 'draw' }, you: { outcome: 'draw' } }]);
    }
    expect(logs.some((l) => l.includes(id) && /owed/.test(l))).toBe(true);
    // Another start pays nothing more; neither does a report.
    server(a2, box2);
    expect((await report(a2, tb, id, 2)).body.rejected).toHaveLength(1);
    for (const t of [ta, tb]) expect((await profile(a2, t)).credits).toBe(1500 + NOT_WON.credits);
  });

  it('a settle that failed, then a crash before the retry: the next start pays the match\'s real result (not a draw from a tally), exactly once', async () => {
    const { dir, a, s, box } = await fresh(500);
    const { A, B, ta, tb, room, id } = await match(s, a);
    setFacts(s, room);
    await run(s, 1200, [A, B]); // a draw tally is kept first
    const raw = new DatabaseSync(join(dir, 'boltyard.db'));
    raw.exec("CREATE TRIGGER test_broken BEFORE INSERT ON match_players BEGIN SELECT RAISE(ABORT, 'disk trouble (test)'); END");
    const world = s.rooms.get(room)!.world!;
    const teamA = A.last('start')!.config.players[A.last('start')!.robotId - 1]!.team;
    for (const r of world.robots) if (r.team !== teamA) r.alive = false;
    await finish(s, room, [A, B]);
    expect(A.last('end')!.winner).toBe(teamA);
    expect(A.all('rewardDelayed').map((m) => m.match)).toEqual([id]);
    raw.exec('DROP TRIGGER test_broken');
    raw.close();
    // The crash, before any retry.
    box.s = undefined;
    a.close();
    closers.splice(closers.indexOf(a), 1);
    const box2: { s?: GameServer } = {};
    const a2 = await openStore(dir, box2);
    server(a2, box2);
    expect((await profile(a2, ta)).credits).toBe(1500 + WIN.credits);
    expect((await profile(a2, tb)).credits).toBe(1500 + NOT_WON.credits);
    const hist = (await api(a2, ta, 'GET', '/api/matches')).body.matches as { match: { id: string; winner: string } }[];
    expect(hist).toMatchObject([{ match: { id, winner: teamA } }]);
    server(a2, box2);
    expect((await profile(a2, ta)).credits).toBe(1500 + WIN.credits);
  });

  it('a match that ends and is paid leaves nothing owed for the next start', async () => {
    const { dir, a, s } = await fresh(500);
    const { A, B, ta, room } = await match(s, a);
    setFacts(s, room);
    await run(s, 1200, [A, B]);
    await finish(s, room, [A, B]);
    const paid = (await profile(a, ta)).credits;
    expect(paid).toBeGreaterThan(1500);
    a.close();
    closers.splice(closers.indexOf(a), 1);
    const box2: { s?: GameServer } = {};
    const a2 = await openStore(dir, box2);
    server(a2, box2);
    expect((await profile(a2, ta)).credits).toBe(paid);
    expect((await api(a2, ta, 'GET', '/api/account/export')).body.matchHistory).toMatchObject({ owed: [] });
  });
});
