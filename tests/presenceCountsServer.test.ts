// Issue #82 through GameServer with fake sockets, on a real account store in a temp DATA_DIR (the
// "Appear offline" switch comes from it): the presence counts (no names, appear-offline pilots
// left out), play nights stretching quick play's countdown, and the lobby alerts. With PLAY_NIGHTS
// and LOBBY_WEBHOOK_URL unset nothing changes and nothing is posted.
// The pure rules: tests/presenceCounts.test.ts, tests/playNights.test.ts, tests/lobbyAlerts.test.ts.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Accounts } from '../server/accounts';
import type { Conn } from '../server/Client';
import { GameServer, type ServerOptions } from '../server/GameServer';
import { LobbyAlerts, lobbyAlertsFrom, type WebhookBody } from '../server/lobbyAlerts';
import { parseServeConfig } from '../server/serveConfig';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { parsePlayNights } from '../src/shared/net/playNights';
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
  bufferedAmount = 0;
  readonly ip = '203.0.113.9';
  send(s: string): void {
    this.sent.push(s);
  }
  close(): void {}
  lobbyCountdown(): number | null {
    const lobbies = this.sent.map((s) => JSON.parse(s) as ServerMessage).filter((m): m is Extract<ServerMessage, { t: 'lobby' }> => m.t === 'lobby');
    return lobbies.length ? (lobbies[lobbies.length - 1]!.lobby.countdown ?? null) : null;
  }
}

// Monday 16 November 2026, 12:00 UTC (wall clock); `now` is the server loop's clock.
let wall = Date.UTC(2026, 10, 16, 12, 0);
let now = 1000;
const JOIN = 'friends-only-phrase';

async function world(opts: Partial<ServerOptions> = {}): Promise<{ a: Accounts; s: GameServer }> {
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-counts-'));
  dirs.push(dir);
  let s: GameServer | null = null;
  const a = await Accounts.open({ dir, log: () => undefined, now: () => wall, watch: false, maxAccounts: 100, socialChanged: (ids) => s?.socialChanged(ids) });
  if (!a) throw new Error('store did not open');
  stores.push(a);
  now = 1000;
  s = new GameServer({ lobbySeconds: 20, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, accounts: a, joinCode: JOIN, clock: () => wall, ...opts });
  return { a, s };
}

let ipN = 0;
async function pilot(a: Accounts, name: string): Promise<string> {
  const r = await a.handle({ method: 'POST', path: '/api/account/create', ip: `198.51.100.${++ipN % 250}`, body: { name } });
  if (r.status !== 200) throw new Error(`create ${name}: ${JSON.stringify(r.body)}`);
  return String(r.body.token);
}

const send = (s: GameServer, c: FakeConn, m: unknown): void => s.message(c, JSON.stringify(m), false, now);
function garageSocket(s: GameServer, token: string): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name: 'Pilot', idle: true, token, code: JOIN });
  return c;
}
function playSocket(s: GameServer, token?: string, name = 'Pilot'): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3, code: JOIN, ...(token ? { token } : {}) });
  return c;
}
/** Let `ms` pass; the play sockets ping once a second, as the game does (else they are dropped as silent). */
function run(s: GameServer, ms: number): void {
  for (let t = 0; t < ms; t += 50) {
    now += 50;
    wall += 50;
    if (now % 1000 === 0) for (const c of s.clients.keys()) send(s, c as FakeConn, { t: 'ping', c: now });
    s.update(now);
  }
}

describe('presence counts (issue #82)', () => {
  it('counts pilots online, in lobbies and in battle from fake sockets, with no names in the answer', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    garageSocket(s, ana);
    const anaPlay = playSocket(s, ana); // Ana: garage socket + room list = one pilot online
    garageSocket(s, bo);
    send(s, playSocket(s, bo), { t: 'quick' }); // Bo queues
    send(s, playSocket(s, undefined, 'Guesty'), { t: 'create' }); // a guest's custom lobby, listed
    run(s, 1000);
    const counts = s.presenceCounts();
    expect(counts).toEqual({ online: 3, lobby: 2, battle: 0, lobbies: 2 });
    expect(JSON.stringify(counts)).not.toMatch(/Ana|Bolt|Guesty/);
    expect(anaPlay.sent.length).toBeGreaterThan(0);
  });

  it('leaves out a pilot who appears offline, in the garage or in a lobby', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    expect((await a.handle({ method: 'POST', path: '/api/friends/settings', ip: '203.0.113.7', auth: `Bearer ${bo}`, body: { showOnline: 'nobody' } })).status).toBe(200);
    garageSocket(s, ana);
    garageSocket(s, bo);
    send(s, playSocket(s, bo), { t: 'quick' });
    run(s, 1000);
    expect(s.presenceCounts()).toEqual({ online: 1, lobby: 0, battle: 0, lobbies: 1 });
    // Bo shows himself again: counted from the next count.
    await a.handle({ method: 'POST', path: '/api/friends/settings', ip: '203.0.113.7', auth: `Bearer ${bo}`, body: { showOnline: 'friends' } });
    run(s, 1000);
    expect(s.presenceCounts()).toEqual({ online: 2, lobby: 1, battle: 0, lobbies: 1 });
  });
});

describe('play nights and lobby alerts (issue #82)', () => {
  function alerting(schedule?: string): { alerts: LobbyAlerts; posts: WebhookBody[] } {
    const posts: WebhookBody[] = [];
    const parsed = schedule ? parsePlayNights(schedule) : null;
    const alerts = new LobbyAlerts({ post: async (b) => (posts.push(b), { ok: true, status: 204 }), link: 'https://game.example.com/?lobby=quick', schedule: parsed?.ok ? parsed.schedule : null, log: () => undefined });
    return { alerts, posts };
  }
  const fridayNight = Date.UTC(2026, 10, 20, 18, 30); // 20:30 in Sofia
  const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

  it('with PLAY_NIGHTS and LOBBY_WEBHOOK_URL unset nothing changes: the usual 20 s countdown, no play night, no post', async () => {
    wall = fridayNight;
    // Wired as serve.ts wires it, from an environment without the two variables, with a fetch that records any call.
    const config = parseServeConfig({ ALLOWED_ORIGINS: 'https://game.example.com', JOIN_CODE: JOIN }, { staticDir: '/srv/dist', dataDir: '/srv/data' });
    const fetched: unknown[] = [];
    const spy = (async (...args: unknown[]) => (fetched.push(args), new Response(null, { status: 204 }))) as unknown as typeof fetch;
    const lobbyAlerts = lobbyAlertsFrom(config, { fetch: spy, log: () => undefined });
    expect(config.playNights).toBeNull();
    expect(lobbyAlerts).toBeNull();
    const { a, s } = await world({ playNights: config.playNights, lobbyAlerts });
    const c = playSocket(s, await pilot(a, 'Ana'));
    send(s, c, { t: 'quick' });
    run(s, 1000);
    expect(c.lobbyCountdown()).toBe(19);
    expect(s.playNight()).toBeNull();
    run(s, 19_000);
    expect([...s.rooms.values()][0]!.state).not.toBe('lobby');
    await settle();
    expect(fetched).toEqual([]);
  });

  it('during a play night quick play waits 60 s while fewer than 4 humans are queued', async () => {
    wall = fridayNight;
    const schedule = parsePlayNights('Fri 20:00-23:00 Europe/Sofia');
    const { a, s } = await world({ playNights: schedule.ok ? schedule.schedule : null });
    expect(s.playNight()).toEqual({ start: Date.UTC(2026, 10, 20, 18, 0), end: Date.UTC(2026, 10, 20, 21, 0) });
    const c = playSocket(s, await pilot(a, 'Ana'));
    send(s, c, { t: 'quick' });
    run(s, 1000);
    expect(c.lobbyCountdown()).toBe(59);
    run(s, 30_000);
    expect([...s.rooms.values()][0]!.state).toBe('lobby');
    // A fourth human: the usual countdown (already over), so the match starts.
    for (const n of ['Bolt', 'Cyra', 'Deena']) send(s, playSocket(s, await pilot(a, n)), { t: 'quick' });
    run(s, 1000);
    expect([...s.rooms.values()][0]!.state).not.toBe('lobby');
  });

  it('outside a play night the countdown is the usual one', async () => {
    wall = Date.UTC(2026, 10, 16, 12, 0);
    const schedule = parsePlayNights('Fri 20:00-23:00 Europe/Sofia');
    const { a, s } = await world({ playNights: schedule.ok ? schedule.schedule : null });
    const c = playSocket(s, await pilot(a, 'Ana'));
    send(s, c, { t: 'quick' });
    run(s, 1000);
    expect(c.lobbyCountdown()).toBe(19);
  });

  it('a waiting quick-play room is posted without the join code or the room code; an appear-offline pilot alone is not posted', async () => {
    wall = Date.UTC(2026, 10, 16, 12, 0);
    const { alerts, posts } = alerting();
    const { a, s } = await world({ lobbyAlerts: alerts });
    const bo = await pilot(a, 'Bolt');
    await a.handle({ method: 'POST', path: '/api/friends/settings', ip: '203.0.113.7', auth: `Bearer ${bo}`, body: { showOnline: 'nobody' } });
    garageSocket(s, bo);
    send(s, playSocket(s, bo), { t: 'quick' });
    run(s, 2000);
    await settle();
    expect(posts).toEqual([]);
    send(s, playSocket(s, await pilot(a, 'Ana')), { t: 'quick' });
    run(s, 2000);
    await settle();
    expect(posts.map((p) => p.content)).toEqual(['A quick-play room is waiting (1/10). Join: <https://game.example.com/?lobby=quick>']);
    const room = [...s.rooms.keys()][0]!;
    expect(JSON.stringify(posts)).not.toContain(JOIN);
    expect(JSON.stringify(posts)).not.toContain(room);
    expect(JSON.stringify(posts)).not.toMatch(/Ana|Bolt/);
  });
});
