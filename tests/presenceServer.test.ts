// Issue #124 (parties 5/6, presence and privacy): presence through GameServer with fake sockets,
// on a real account store in a temp DATA_DIR (the friend graph, blocks and the privacy switches
// come from it). A friend's change reaches their friends' garage sockets in the next 1/s batch;
// "Appear offline" hides it; a blocked pilot gets nothing; the switches persist and are exported.
// The pure rules are in tests/presence.test.ts.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Accounts, type ApiResponse } from '../server/accounts';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import type { PresenceEntry } from '../src/shared/net/presence';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';

beforeAll(async () => {
  await initPhysics();
});

const dirs: string[] = [];
const stores: Accounts[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  bufferedAmount = 0;
  constructor(readonly ip = '203.0.113.9') {}
  send(s: string): void {
    this.sent.push(s);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  messages(): ServerMessage[] {
    return this.sent.map((s) => JSON.parse(s) as ServerMessage);
  }
  /** Every presence batch so far, and empties the log (so the next look sees only new batches). */
  batches(): PresenceEntry[][] {
    const out = this.messages()
      .filter((m): m is Extract<ServerMessage, { t: 'presence' }> => m.t === 'presence')
      .map((m) => m.p);
    this.sent = [];
    return out;
  }
}

let clock = 1_800_000_000_000;
let now = 1000;

async function world(): Promise<{ a: Accounts; s: GameServer; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-presence-'));
  dirs.push(dir);
  let s: GameServer | null = null;
  const a = await Accounts.open({ dir, log: () => undefined, now: () => clock, watch: false, maxAccounts: 100, socialChanged: (ids) => s?.socialChanged(ids) });
  if (!a) throw new Error('store did not open');
  stores.push(a);
  now = 1000;
  s = new GameServer({ lobbySeconds: 20, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, accounts: a });
  return { a, s, dir };
}

let ipN = 0;
async function pilot(a: Accounts, name: string): Promise<{ token: string; id: string }> {
  const r = await a.handle({ method: 'POST', path: '/api/account/create', ip: `198.51.100.${++ipN % 250}`, body: { name } });
  if (r.status !== 200) throw new Error(`create ${name}: ${JSON.stringify(r.body)}`);
  const token = String(r.body.token);
  return { token, id: a.authToken(token)!.id };
}
const call = (a: Accounts, token: string, method: string, path: string, body?: unknown): Promise<ApiResponse> => a.handle({ method, path, ip: '203.0.113.7', auth: `Bearer ${token}`, body });

/** Two pilots become friends (x asks, y accepts). */
async function befriend(a: Accounts, x: { token: string }, y: { token: string }, yName: string): Promise<void> {
  expect((await call(a, x.token, 'POST', '/api/friends/request', { name: yName })).status).toBe(200);
  const list = await call(a, y.token, 'GET', '/api/friends');
  const from = (list.body.friends as { id: string; state: string }[]).find((f) => f.state === 'pending-in')!;
  expect((await call(a, y.token, 'POST', '/api/friends/answer', { id: from.id, accept: true })).status).toBe(200);
}

const send = (s: GameServer, c: FakeConn, m: unknown): void => s.message(c, JSON.stringify(m), false, now);
function garageSocket(s: GameServer, token: string, name = 'Pilot'): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name, idle: true, token });
  return c;
}
function playSocket(s: GameServer, token: string, name = 'Pilot'): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3, token });
  return c;
}
/** Let `ms` of server time pass in 50 ms steps. */
function run(s: GameServer, ms: number): void {
  for (let t = 0; t < ms; t += 50) {
    now += 50;
    s.update(now);
  }
}

describe('presence (issue #124)', () => {
  it("a friend's state change reaches their friends within the next batch, at most one batch a second", async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    await befriend(a, ana, bo, 'Bolt');
    const anaSock = garageSocket(s, ana.token);
    const boSock = garageSocket(s, bo.token);
    run(s, 1000);
    expect(anaSock.batches()).toEqual([[[bo.id, 'garage', 1, 5, true, null, null]]]);
    expect(boSock.batches()).toEqual([[[ana.id, 'garage', 1, 5, true, null, null]]]);

    // Bo queues for quick play on his play socket: Ana sees it within a second, Bo's own presence goes to Ana only.
    const play = playSocket(s, bo.token);
    send(s, play, { t: 'quick' });
    run(s, 1000);
    expect(anaSock.batches()).toEqual([[[bo.id, 'queue', 1, 5, false, s.rooms.keys().next().value, null]]]);
    expect(boSock.batches()).toEqual([]);

    // Several changes within one second come as one batch with the last state.
    send(s, play, { t: 'leave' });
    send(s, boSock, { t: 'status', s: 'away' });
    run(s, 1000);
    expect(anaSock.batches()).toEqual([[[bo.id, 'away', 1, 5, false, null, null]]]);

    // Bo's sockets close: offline in the next batch.
    s.disconnect(play, now);
    s.disconnect(boSock, now);
    run(s, 1000);
    expect(anaSock.batches()).toEqual([[[bo.id, 'offline', 0, 0, false, null, null]]]);
  });

  it('party: friends in one party share its label; an unlisted room code goes to the same party only', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    const cy = await pilot(a, 'Cyra');
    await befriend(a, ana, bo, 'Bolt');
    await befriend(a, cy, bo, 'Bolt');
    const anaSock = garageSocket(s, ana.token, 'Ana');
    const boSock = garageSocket(s, bo.token, 'Bolt');
    const cySock = garageSocket(s, cy.token, 'Cyra');
    // Bolt leads the party; Ana is in it, with her online panel at the room list (issue #121: the
    // leader's create takes the party along, and a member at the room list is seated at once).
    send(s, boSock, { t: 'party', op: 'create' });
    const code = boSock.messages().filter((m): m is Extract<ServerMessage, { t: 'party' }> => m.t === 'party').pop()!.view!.code;
    send(s, anaSock, { t: 'party', op: 'join', code });
    const party = boSock.messages().filter((m): m is Extract<ServerMessage, { t: 'party' }> => m.t === 'party').pop()!.view!.id;
    playSocket(s, ana.token, 'Ana');
    run(s, 1000);
    anaSock.batches();
    cySock.batches();
    const play = playSocket(s, bo.token, 'Bolt');
    send(s, play, { t: 'create', settings: { listed: false } });
    const room = [...s.rooms.keys()][0]!;
    run(s, 1000);
    expect(anaSock.batches()).toEqual([[[bo.id, 'lobby', 2, 5, false, room, party]]]);
    // Issue #125: Cyra (not in the party) may Join the open party, unlisted room or not; Ana is in it.
    expect(cySock.batches()).toEqual([[[bo.id, 'lobby', 2, 5, true, null, party]]]);
  });

  it("a party member's Practice (issue #121's ready op) reaches friends as practising", async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    await befriend(a, ana, bo, 'Bolt');
    const anaSock = garageSocket(s, ana.token, 'Ana');
    const boSock = garageSocket(s, bo.token, 'Bolt');
    send(s, boSock, { t: 'party', op: 'create' });
    const party = boSock.messages().filter((m): m is Extract<ServerMessage, { t: 'party' }> => m.t === 'party').pop()!.view!.id;
    run(s, 1000);
    anaSock.batches();
    send(s, boSock, { t: 'party', op: 'ready', ready: true, practice: true });
    run(s, 1000);
    expect(anaSock.batches()).toEqual([[[bo.id, 'practice', 1, 5, false, null, party]]]);
  });

  it('Appear offline hides the pilot from friends at once, persists, and appears in the export', async () => {
    const env = await world();
    const { a, s } = env;
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    await befriend(a, ana, bo, 'Bolt');
    const anaSock = garageSocket(s, ana.token);
    const boSock = garageSocket(s, bo.token);
    run(s, 1000);
    anaSock.batches();
    const set = await call(a, bo.token, 'POST', '/api/friends/settings', { showOnline: 'nobody' });
    expect(set.status).toBe(200);
    expect(set.body.settings).toEqual({ showOnline: 'nobody', invites: 'friends', requests: 'everyone' });
    run(s, 1000);
    expect(anaSock.batches()).toEqual([[[bo.id, 'offline', 0, 0, false, null, null]]]);
    // Bo still sees his friends while he appears offline.
    send(s, anaSock, { t: 'status', s: 'practice' });
    run(s, 1000);
    expect(boSock.batches().pop()).toEqual([[ana.id, 'practice', 1, 5, false, null, null]]);
    // Whatever Bo does now, Ana hears nothing.
    send(s, boSock, { t: 'status', s: 'practice' });
    run(s, 3000);
    expect(anaSock.batches()).toEqual([]);

    // The other switch, and both kept: in GET /api/friends, after a restart, and in the export.
    expect((await call(a, bo.token, 'POST', '/api/friends/settings', { invites: 'nobody' })).body.settings).toEqual({ showOnline: 'nobody', invites: 'nobody', requests: 'everyone' });
    expect((await call(a, bo.token, 'POST', '/api/friends/settings', { showOnline: 'everyone' })).status).toBe(400);
    a.close();
    stores.splice(stores.indexOf(a), 1);
    const again = await Accounts.open({ dir: env.dir, log: () => undefined, now: () => clock, watch: false, maxAccounts: 100 });
    stores.push(again!);
    expect((await call(again!, bo.token, 'GET', '/api/friends')).body.settings).toEqual({ showOnline: 'nobody', invites: 'nobody', requests: 'everyone' });
    const exp = await call(again!, bo.token, 'GET', '/api/account/export');
    expect((exp.body.friends as { settings: unknown }).settings).toEqual({ showOnline: 'nobody', invites: 'nobody', requests: 'everyone' });
  });

  it('visible again: friends see the pilot in the next batch', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    await befriend(a, ana, bo, 'Bolt');
    await call(a, bo.token, 'POST', '/api/friends/settings', { showOnline: 'nobody' });
    const anaSock = garageSocket(s, ana.token);
    const boSock = garageSocket(s, bo.token);
    send(s, boSock, { t: 'status', s: 'practice' });
    run(s, 2000);
    expect(anaSock.batches()).toEqual([]);
    expect((await call(a, bo.token, 'POST', '/api/friends/settings', { showOnline: 'friends' })).status).toBe(200);
    run(s, 1000);
    expect(anaSock.batches()).toEqual([[[bo.id, 'practice', 1, 5, false, null, null]]]);
  });

  it('a blocked pilot never receives the presence, and a block ends what was shown both ways', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    await befriend(a, ana, bo, 'Bolt');
    const anaSock = garageSocket(s, ana.token);
    const boSock = garageSocket(s, bo.token);
    run(s, 1000);
    anaSock.batches();
    boSock.batches();
    expect((await call(a, ana.token, 'POST', '/api/friends/block', { name: 'Bolt' })).status).toBe(200);
    run(s, 1000);
    expect(boSock.batches()).toEqual([[[ana.id, 'offline', 0, 0, false, null, null]]]);
    expect(anaSock.batches()).toEqual([[[bo.id, 'offline', 0, 0, false, null, null]]]);
    send(s, anaSock, { t: 'status', s: 'practice' });
    send(s, boSock, { t: 'status', s: 'practice' });
    run(s, 3000);
    expect(boSock.batches()).toEqual([]);
    expect(anaSock.batches()).toEqual([]);
    // A fresh socket of the blocked pilot gets nothing either.
    s.disconnect(boSock, now);
    const boAgain = garageSocket(s, bo.token);
    run(s, 2000);
    expect(boAgain.batches()).toEqual([]);
  });

  it('only friends: a stranger, a pending request and a guest get no presence', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    const cy = await pilot(a, 'Cyra');
    expect((await call(a, cy.token, 'POST', '/api/friends/request', { name: 'Ana' })).status).toBe(200);
    garageSocket(s, ana.token);
    const boSock = garageSocket(s, bo.token);
    const cySock = garageSocket(s, cy.token);
    const guest = new FakeConn();
    s.connect(guest, now);
    send(s, guest, { t: 'hello', v: PROTOCOL_VERSION, name: 'Guesty', idle: true });
    run(s, 2000);
    expect(boSock.batches()).toEqual([]);
    expect(cySock.batches()).toEqual([]);
    expect(guest.batches()).toEqual([]);
  });

  it('a friendship accepted while both are online starts presence; removed, it ends', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    const anaSock = garageSocket(s, ana.token);
    garageSocket(s, bo.token);
    run(s, 1000);
    expect(anaSock.batches()).toEqual([]);
    await befriend(a, ana, bo, 'Bolt');
    run(s, 1000);
    expect(anaSock.batches()).toEqual([[[bo.id, 'garage', 1, 5, true, null, null]]]);
    expect((await call(a, ana.token, 'POST', '/api/friends/remove', { id: bo.id })).status).toBe(200);
    run(s, 1000);
    expect(anaSock.batches()).toEqual([[[bo.id, 'offline', 0, 0, false, null, null]]]);
  });

  it('a store that cannot answer for a moment keeps the graph read before (friends are not hidden by a database hiccup)', () => {
    let failing = false;
    const graph: Record<string, string[]> = { 'acct-a': ['acct-b'], 'acct-b': ['acct-a'] };
    const s = new GameServer({
      lobbySeconds: 20,
      log: () => undefined,
      random: () => 0.42,
      accounts: {
        authToken: (t) => (t === 'tok-a' ? { id: 'acct-a', name: 'Ana', level: 1 } : t === 'tok-b' ? { id: 'acct-b', name: 'Bolt', level: 1 } : null),
        isRegisteredName: (n) => ['ana', 'bolt'].includes(n.toLowerCase()),
        social: (id) => {
          if (failing) throw new Error('database is locked');
          return { friends: graph[id] ?? [], showOnline: 'friends' };
        },
      },
    });
    now = 1000;
    const a = garageSocket(s, 'tok-a');
    garageSocket(s, 'tok-b');
    run(s, 1000);
    expect(a.batches()).toEqual([[['acct-b', 'garage', 1, 5, true, null, null]]]);
    failing = true;
    s.socialChanged(['acct-a', 'acct-b']);
    run(s, 2000);
    expect(a.batches()).toEqual([]);
    expect(a.closed).toBeNull();
  });

  it('status: garage sockets only, checked, and held to one every 2 s', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    await befriend(a, ana, bo, 'Bolt');
    const anaSock = garageSocket(s, ana.token);
    const boSock = garageSocket(s, bo.token);
    run(s, 1000);
    anaSock.batches();
    // A play socket's status is ignored (the server sees what it does).
    const play = playSocket(s, bo.token);
    send(s, play, { t: 'status', s: 'away' });
    run(s, 1000);
    expect(anaSock.batches()).toEqual([]);
    expect(play.closed).toBeNull();
    // A burst: the first few count, the rest wait for the allowance (the last word may be dropped; the browser resends on change).
    for (let i = 0; i < 10; i++) send(s, boSock, { t: 'status', s: i % 2 ? 'garage' : 'practice' });
    expect(boSock.closed).toBeNull();
    // Malformed: let go like any malformed message.
    send(s, boSock, { t: 'status', s: 'flying' });
    expect(boSock.closed).not.toBeNull();
  });
});
