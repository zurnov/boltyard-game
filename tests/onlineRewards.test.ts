// Issue #39: the server pays a signed-in pilot's online match itself, from its own simulation,
// once per match and account, and records the match. Driven through GameServer's public surface
// with fake sockets and a real account store (Accounts) in a temp DATA_DIR; the numbers are the
// shared economy's (literal values for the facts set below: see tests/matchRewards.test.ts).

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Accounts, DELETED_KEEP_DAYS } from '../server/accounts';
import { AccountDb } from '../server/accountStore';
import { MatchHistory } from '../server/matchHistory';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import { defaultProfile } from '../src/client/profile/model';
import { matchCredits, matchXp } from '../src/shared/economy';
import { STARTER_LOADOUT, cloneLoadout, robotRank } from '../src/shared/loadout';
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
  messages(): ServerMessage[] {
    return this.sent.map((s) => JSON.parse(s) as ServerMessage);
  }
  all<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }>[] {
    return this.messages().filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t);
  }
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.all(t).pop();
  }
}

beforeAll(async () => {
  await initPhysics();
});

const dirs: string[] = [];
const stores: Accounts[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

let now = 1000;
let clock = 1_800_000_000_000;
let ipN = 1;

interface World {
  s: GameServer;
  a: Accounts;
}

async function setup(): Promise<World> {
  now = 1000;
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-pay-'));
  dirs.push(dir);
  const box: { s?: GameServer } = {};
  const a = await Accounts.open({ dir, log: () => undefined, watch: false, now: () => clock, liveMatch: (m, id) => box.s?.liveMatch(m, id) ?? false });
  if (!a) throw new Error('account store did not open');
  stores.push(a);
  const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, accounts: a, clock: () => clock });
  box.s = s;
  return { s, a };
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

/** Connect and say hello as this account, nothing else. */
function hello(s: GameServer, token: string): FakeConn {
  const c = new FakeConn(`203.0.113.${ipN++}`);
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'z', loadout: cloneLoadout(STARTER_LOADOUT), level: 3, token }), false, now);
  return c;
}

function connect(s: GameServer, name: string, token?: string): FakeConn {
  const c = new FakeConn(`203.0.113.${ipN++}`);
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3, ...(token ? { token } : {}) }), false, now);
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
/** Time runs out now and the end banner runs; by default every starting human robot first dealt 1,000 damage with 2 kills and 1 objective. */
/** Every human robot dealt 1,000 damage with 2 kills and 1 objective; time runs out now; the end banner runs. */
async function finish(s: GameServer, room: string, alive: FakeConn[], setFacts = true): Promise<void> {
  const r = s.rooms.get(room)!;
  const w = r.world!;
  if (setFacts) for (const id of r.config!.humans) Object.assign(w.getRobot(id)!, { damageDealt: 1000, kills: 2, objectiveActions: 1 });
  w.mode.state.phase = 'active';
  w.mode.state.timer = 0.02;
  for (let i = 0; i < 40 && s.rooms.get(room)?.state === 'running' && s.rooms.get(room)?.world === w; i++) await run(s, 160, alive);
}

/** Two signed-in pilots in one quick-play match, running. */
async function match(w: World): Promise<{ A: FakeConn; B: FakeConn; ta: string; tb: string; room: string; id: string }> {
  const ta = await account(w.a, 'Wrench');
  const tb = await account(w.a, 'Sprocket');
  const A = connect(w.s, 'x', ta);
  const B = connect(w.s, 'y', tb);
  await run(w.s, 1500, [A, B]);
  const start = A.last('start');
  if (!start) throw new Error('match did not start');
  return { A, B, ta, tb, room: start.config.room, id: start.config.match };
}

const rank = robotRank(STARTER_LOADOUT);
// Literal: 1,000 damage (250) + 2 kills (60) + 1 objective (100), +100 for a win, × the rank bonus.
const expected = (outcome: 'win' | 'loss' | 'draw'): { credits: number; xp: number } => {
  expect(rank).toBe(1); // the literals below are for a rank-1 robot (the starter)
  return outcome === 'win' ? { credits: 258, xp: 510 } : { credits: 178, xp: 410 };
};
const outcomeOf = (c: FakeConn): 'win' | 'loss' | 'draw' => {
  const end = c.last('end')!;
  const team = c.last('start')!.config.players[c.last('start')!.robotId - 1]!.team;
  return end.winner === 'draw' ? 'draw' : end.winner === team ? 'win' : 'loss';
};

describe('online match rewards are paid by the server (issue #39)', () => {
  it('a full match with two signed-in pilots: each account gains exactly what the shared economy pays, once; each socket is told', async () => {
    const w = await setup();
    const { A, B, ta, tb, room, id } = await match(w);
    expect(id).toMatch(/^[A-Za-z0-9_-]{8,40}$/);
    await finish(w.s, room, [A, B]);
    for (const [c, t] of [[A, ta], [B, tb]] as const) {
      const want = expected(outcomeOf(c));
      const p = await profile(w.a, t);
      expect([p.credits, p.xp, p.stats.battles]).toEqual([1500 + want.credits, want.xp, 1]);
      const rewards = c.all('reward');
      expect(rewards).toHaveLength(1);
      expect(rewards[0]!.match).toBe(id);
      expect(rewards[0]!.summary).toMatchObject({ credits: want.credits, xp: want.xp });
      expect(p.meta.crate).toBeTruthy(); // still flying at the end: the free crate
    }
    // the history: one match, the pilot's own row with what it paid
    const hist = (await api(w.a, ta, 'GET', '/api/matches')).body.matches as { match: { id: string; mode: string }; you: { name: string; credits: number; outcome: string } }[];
    expect(hist).toHaveLength(1);
    expect(hist[0]).toMatchObject({ match: { id, mode: 'tdm' }, you: { name: 'Wrench', credits: expected(outcomeOf(A)).credits, outcome: outcomeOf(A) } });
  });

  it('a pilot who disconnected mid-match is paid at its end (no crate), once; a report of that match from any browser changes nothing', async () => {
    const w = await setup();
    const { A, B, tb, room, id } = await match(w);
    await run(w.s, 500, [A, B]);
    w.s.disconnect(B, now);
    // while the match runs, B's browser finishes it offline and reports it: refused (the server pays at the end)
    const early = await api(w.a, tb, 'POST', '/api/profile/ops', { device: 'devB-1', ops: [{ seq: 1, op: { op: 'battle', slot: 0, result: { outcome: 'win', damage: 25000, kills: 5, died: false, objectiveActions: 10, shotsFired: 1, shotsHit: 1, durationSec: 60, rank: 7, seed: 1, match: id } } }] });
    expect(early.body.rejected).toHaveLength(1);
    expect((await profile(w.a, tb)).credits).toBe(1500);
    await finish(w.s, room, [A]);
    const want = expected(outcomeOf(A) === 'win' ? 'loss' : outcomeOf(A) === 'loss' ? 'win' : 'draw');
    const p = await profile(w.a, tb);
    expect([p.credits, p.xp, p.stats.battles]).toEqual([1500 + want.credits, want.xp, 1]);
    expect(p.meta.crate).toBeFalsy();
    // B back on another device after the match: its stored copy reported again, twice — refused both times
    for (const seq of [1, 2]) {
      const late = await api(w.a, tb, 'POST', '/api/profile/ops', { device: 'devB-2', ops: [{ seq, op: { op: 'battle', slot: 0, result: { outcome: 'win', damage: 900, kills: 1, died: false, objectiveActions: 0, shotsFired: 1, shotsHit: 1, durationSec: 60, rank: 1, seed: 1, match: id } } }] });
      expect(late.body.rejected).toHaveLength(1);
    }
    expect((await profile(w.a, tb)).credits).toBe(1500 + want.credits);
    const hist = (await api(w.a, tb, 'GET', '/api/matches')).body.matches as { you: { left: boolean } }[];
    expect(hist.map((h) => h.you.left)).toEqual([true]);
  });

  it('a pilot who drops and rejoins (issue #25) on a new connection keeps the same match: paid once at the end, crate included, told on the new connection', async () => {
    const w = await setup();
    const { A, B, tb, room, id } = await match(w);
    await run(w.s, 500, [A, B]);
    const resume = B.last('start')!.resume!;
    w.s.disconnect(B, now);
    await run(w.s, 300, [A]);
    const B2 = hello(w.s, tb);
    w.s.message(B2, JSON.stringify({ t: 'join', room, resume }), false, now);
    const again = B2.last('start')!;
    expect(again.rejoin).toBe(true);
    expect(again.config.match).toBe(id);
    await finish(w.s, room, [A, B2]);
    const want = expected(outcomeOf(A) === 'win' ? 'loss' : outcomeOf(A) === 'loss' ? 'win' : 'draw');
    const p = await profile(w.a, tb);
    expect([p.credits, p.xp, p.stats.battles]).toEqual([1500 + want.credits, want.xp, 1]);
    expect(p.meta.crate).toBeTruthy();
    expect(B.all('reward')).toHaveLength(0);
    expect(B2.all('reward').map((r) => r.match)).toEqual([id]);
    const hist = (await api(w.a, tb, 'GET', '/api/matches')).body.matches as { you: { left: boolean } }[];
    expect(hist.map((h) => h.you.left)).toEqual([false]);
  });

  it('a pilot who takes over a bot mid-match (backfill, issue #25) is paid for what the robot did from the takeover on', async () => {
    const w = await setup();
    const ta = await account(w.a, 'Wrench');
    const tc = await account(w.a, 'Cog');
    const A = connect(w.s, 'x', ta);
    const G = connect(w.s, 'Zed');
    await run(w.s, 1500, [A, G]);
    const room = A.last('start')!.config.room;
    w.s.message(G, JSON.stringify({ t: 'leave' }), false, now);
    w.s.disconnect(G, now);
    await run(w.s, 1000, [A]);
    // what the robots did before (bots, and the guest who left): not the late pilot's
    const world = w.s.rooms.get(room)!.world!;
    for (const r of world.robots) if (r.id !== A.last('start')!.robotId) Object.assign(r, { damageDealt: 400, kills: 1, objectiveActions: 0 });
    const C = connect(w.s, 'y', tc);
    const st = C.last('start')!;
    expect(st.late).toBe(true);
    await run(w.s, 300, [A, C]);
    const mine = world.getRobot(st.robotId)!;
    Object.assign(mine, { damageDealt: 1400, kills: 3, objectiveActions: 1 });
    await finish(w.s, room, [A, C], false); // the robots keep the counters set above
    const team = st.config.players[st.robotId - 1]!.team;
    const end = C.last('end')!;
    const won = end.winner === team;
    const want = { credits: matchCredits({ damage: 1000, kills: 2, objectiveActions: 1, won, rank: robotRank(mine.loadout) }), xp: matchXp({ damage: 1000, kills: 2, objectiveActions: 1, won, rank: robotRank(mine.loadout) }) };
    const p = await profile(w.a, tc);
    expect([p.credits, p.xp, p.stats.battles]).toEqual([1500 + want.credits, want.xp, 1]);
    expect(C.all('reward')).toHaveLength(1);
  });

  it('the history follows the account (issue #33): in the data download; "Deleted pilot" at the delete request; gone for good with the account', async () => {
    const w = await setup();
    const { A, B, tb, room, id } = await match(w);
    await finish(w.s, room, [A, B]);
    const exp = (await api(w.a, tb, 'GET', '/api/account/export')).body.matchHistory as { matches: { match: { id: string }; you: { name: string } }[]; payments: { match: string; source: string }[] };
    expect(exp.matches.map((m) => [m.match.id, m.you.name])).toEqual([[id, 'Sprocket']]);
    expect(exp.payments).toEqual([expect.objectContaining({ match: id, source: 'server' })]);
    // the match as the store holds it (read-only, beside the running server)
    const rows = async (): Promise<{ name: string; accountId: string | null }[]> => {
      const db = await AccountDb.open(w.a.dir, { readOnly: true });
      try {
        return new MatchHistory(db).players(id);
      } finally {
        db.close();
      }
    };
    expect((await rows()).map((r) => r.name).sort()).toEqual(['Sprocket', 'Wrench']);
    expect((await api(w.a, tb, 'POST', '/api/account/delete', { confirm: 'Sprocket' })).status).toBe(200);
    expect((await rows()).map((r) => r.name).sort()).toEqual(['Deleted pilot', 'Wrench']);
    clock += (DELETED_KEEP_DAYS + 1) * 86_400_000;
    await w.a.poll();
    expect((await rows()).map((r) => r.name)).toEqual(['Wrench']);
  });

  it('everyone gone: the match still plays to its end and pays both accounts', async () => {
    const w = await setup();
    const { A, B, ta, tb, room } = await match(w);
    w.s.disconnect(A, now);
    w.s.disconnect(B, now);
    await run(w.s, 200, []);
    expect(w.s.rooms.get(room)?.state).toBe('running');
    await finish(w.s, room, []);
    for (const t of [ta, tb]) expect((await profile(w.a, t)).stats.battles).toBe(1);
  });

  it('guests are not paid by the server (their browser pays them) and are kept by name only', async () => {
    const w = await setup();
    const ta = await account(w.a, 'Wrench');
    const A = connect(w.s, 'x', ta);
    const G = connect(w.s, 'Zed');
    await run(w.s, 1500, [A, G]);
    const room = A.last('start')!.config.room;
    await finish(w.s, room, [A, G]);
    expect(G.all('reward')).toHaveLength(0);
    expect(A.all('reward')).toHaveLength(1);
    const you = ((await api(w.a, ta, 'GET', '/api/matches')).body.matches as { you: { accountId: string | null } }[])[0]!.you;
    expect(you.accountId).toBeTruthy();
  });

  it('a room that hits a server error pays its account pilots as a draw, once', async () => {
    const w = await setup();
    const { A, B, ta, room, id } = await match(w);
    const world = w.s.rooms.get(room)!.world!;
    for (const r of world.robots) if (!r.isBot) Object.assign(r, { damageDealt: 1000, kills: 2, objectiveActions: 1 });
    world.step = () => {
      throw new Error('sim bug');
    };
    await run(w.s, 100, [A, B]);
    expect(w.s.rooms.has(room)).toBe(false);
    const p = await profile(w.a, ta);
    expect([p.credits, p.xp]).toEqual([1500 + expected('draw').credits, expected('draw').xp]);
    const again = await api(w.a, ta, 'POST', '/api/profile/ops', { device: 'devA-1', ops: [{ seq: 1, op: { op: 'battle', slot: 0, result: { outcome: 'win', damage: 900, kills: 1, died: false, objectiveActions: 0, shotsFired: 1, shotsHit: 1, durationSec: 60, rank: 1, seed: 1, match: id } } }] });
    expect(again.body.rejected).toHaveLength(1);
  });

  it('a battle reported for a match the server never paid (it restarted) counts once, under the offline rules', async () => {
    const w = await setup();
    const ta = await account(w.a, 'Wrench');
    const report = (seq: number) => api(w.a, ta, 'POST', '/api/profile/ops', { device: 'devA-9', ops: [{ seq, op: { op: 'battle', slot: 0, result: { outcome: 'win', damage: 1000, kills: 2, died: false, objectiveActions: 1, shotsFired: 1, shotsHit: 1, durationSec: 60, rank: 1, seed: 1, match: 'gone-match-0001' } } }] });
    expect((await report(1)).body.rejected).toEqual([]);
    expect((await report(2)).body.rejected).toHaveLength(1);
    expect((await profile(w.a, ta)).credits).toBe(1500 + 258);
  });
});
