// Issue #23: after `start` the room waits for every human's `loaded` (sent when the client's
// battle view is built and its shaders warmed up) before the countdown begins, up to
// LOAD_WAIT_MS; then the ones still loading join late (a bot flies their robot until they
// report in). Everyone is told who is still loading. Driven through GameServer's public
// surface with fake sockets.

import { beforeAll, describe, expect, it } from 'vitest';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { LOAD_WAIT_MS, PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  bufferedAmount = 0;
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
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.messages()
      .filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t)
      .pop();
  }
  all<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }>[] {
    return this.messages().filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t);
  }
}

let now = 1000;
function setup(): GameServer {
  now = 1000;
  return new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42 });
}
function connect(s: GameServer, name: string): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3 }), false, now);
  return c;
}
const send = (s: GameServer, c: FakeConn, m: Record<string, unknown>): void => s.message(c, JSON.stringify(m), false, now);

/** Advance fake time in small steps (async room starts resolve between steps); `alive` keep pinging. */
async function run(s: GameServer, ms: number, alive: FakeConn[] = []): Promise<void> {
  const end = now + ms;
  while (now < end) {
    now += 16;
    s.update(now);
    for (const c of alive) if (!c.closed && now % 1000 < 16) send(s, c, { t: 'ping', c: now });
    await Promise.resolve();
  }
}

/** Two players in a quick-play room whose match has just been sent (`start`), nobody loaded yet. */
async function started(): Promise<{ s: GameServer; a: FakeConn; b: FakeConn; room: string; ids: { a: number; b: number } }> {
  const s = setup();
  const a = connect(s, 'Alpha');
  const b = connect(s, 'Bravo');
  send(s, a, { t: 'quick' });
  send(s, b, { t: 'quick' });
  for (let i = 0; i < 200 && !b.last('start'); i++) await run(s, 16, [a, b]);
  const room = a.last('start')!.config.room;
  return { s, a, b, room, ids: { a: a.last('start')!.robotId, b: b.last('start')!.robotId } };
}
const tickOf = (s: GameServer, room: string): number => s.rooms.get(room)!.world!.tick;

beforeAll(async () => {
  await initPhysics();
});

describe('the match waits for every player to load (issue #23)', () => {
  it('holds the countdown until every human has sent `loaded`, telling everyone who is still loading', async () => {
    const { s, a, b, room, ids } = await started();
    await run(s, 2000, [a, b]);
    expect(tickOf(s, room)).toBe(0);
    expect(b.last('loading')).toMatchObject({ ready: [], waiting: [ids.a, ids.b].sort((x, y) => x - y), go: false });

    send(s, a, { t: 'loaded' });
    expect(b.last('loading')).toMatchObject({ ready: [ids.a], waiting: [ids.b], go: false });
    await run(s, 500, [a, b]);
    expect(tickOf(s, room)).toBe(0);

    send(s, b, { t: 'loaded' });
    expect(a.last('loading')).toMatchObject({ ready: [ids.a, ids.b].sort((x, y) => x - y), waiting: [], go: true });
    await run(s, 500, [a, b]);
    expect(tickOf(s, room)).toBeGreaterThan(20);
    // the countdown starts from the top at the go, not part-way through
    expect(s.rooms.get(room)!.world!.mode.state.phase).toBe('countdown');
  }, 30_000);

  it('counts down the wait once a second and sends the first snapshot only with the go', async () => {
    const { s, a, b, room } = await started();
    const n = a.sent.length;
    await run(s, 3100, [a, b]);
    const lefts = a.all('loading').map((m) => m.secondsLeft);
    expect(lefts.slice(-4)).toEqual([15, 14, 13, 12]);
    expect(a.messages().slice(n).some((m) => m.t === 'snap')).toBe(false);
    send(s, a, { t: 'loaded' });
    send(s, b, { t: 'loaded' });
    const goAt = a.messages().findIndex((m) => m.t === 'loading' && m.go);
    const firstSnap = a.messages().findIndex((m) => m.t === 'snap');
    expect(goAt).toBeGreaterThan(-1);
    expect(firstSnap).toBeGreaterThan(goAt);
    expect(tickOf(s, room)).toBe(0);
  }, 30_000);

  it('at the cap the countdown starts without a player still loading: a bot flies their robot until they report in', async () => {
    const { s, a, b, room, ids } = await started();
    send(s, a, { t: 'loaded' });
    await run(s, LOAD_WAIT_MS - 1000, [a, b]);
    expect(tickOf(s, room)).toBe(0);
    await run(s, 1100, [a, b]);
    expect(a.last('loading')).toMatchObject({ ready: [ids.a], waiting: [ids.b], go: true });
    expect(a.last('sys')?.text).toMatch(/Bravo/);
    await run(s, 500, [a, b]);
    expect(tickOf(s, room)).toBeGreaterThan(20);
    const r = s.rooms.get(room)!;
    expect(r.isPiloted(ids.a)).toBe(true);
    expect(r.isPiloted(ids.b)).toBe(false);

    // Bravo's game has caught up: it takes its robot back from the bot, and its inputs drive it.
    send(s, b, { t: 'loaded' });
    expect(r.isPiloted(ids.b)).toBe(true);
    expect(a.last('sys')?.text).toMatch(/Bravo has loaded/);
    r.world!.mode.state.phase = 'active';
    const p0 = [...r.world!.getRobot(ids.b)!.pos];
    for (let seq = 1; seq <= 60; seq++) send(s, b, { t: 'in', f: [[seq, 0, 1, 0, 0, 0, 0]] });
    await run(s, 600, [a, b]);
    const p1 = r.world!.getRobot(ids.b)!.pos;
    expect(Math.hypot(p1[0] - p0[0]!, p1[2] - p0[2]!)).toBeGreaterThan(0.3);
  }, 30_000);

  it('a player who disconnects while loading is not waited for', async () => {
    const { s, a, b, room, ids } = await started();
    send(s, a, { t: 'loaded' });
    s.disconnect(b, now);
    expect(a.last('loading')).toMatchObject({ ready: [ids.a], waiting: [], go: true });
    await run(s, 500, [a]);
    expect(tickOf(s, room)).toBeGreaterThan(20);
  }, 30_000);

  it('a drain for a deploy (issue #50) while the room waits does not cancel the match: it starts and plays on', async () => {
    const { s, a, b, room } = await started();
    s.drain(now);
    expect(a.last('sys')?.text).toMatch(/update after this match/);
    send(s, a, { t: 'loaded' });
    send(s, b, { t: 'loaded' });
    await run(s, 500, [a, b]);
    expect(s.rooms.get(room)?.state).toBe('running');
    expect(tickOf(s, room)).toBeGreaterThan(20);
    expect(s.health()).toMatchObject({ draining: true, rooms: 1 });
  }, 30_000);

  it('a custom room back in its lobby (issue #20) waits for everyone again at its next start', async () => {
    const s = setup();
    const host = connect(s, 'Host');
    const b = connect(s, 'Bravo');
    send(s, host, { t: 'create', settings: { teamSize: 2 } });
    const room = host.last('lobby')!.lobby.room;
    send(s, b, { t: 'join', room });
    send(s, b, { t: 'ready', ready: true });
    send(s, host, { t: 'start' });
    for (let i = 0; i < 200 && !b.last('start'); i++) await run(s, 16, [host, b]);
    send(s, host, { t: 'loaded' });
    send(s, b, { t: 'loaded' });
    const r = s.rooms.get(room)!;
    r.world!.mode.state.phase = 'active';
    r.world!.mode.state.timer = 0.05;
    for (let i = 0; i < 40 && r.state === 'running'; i++) await run(s, 160, [host, b]);
    expect(r.state).toBe('lobby');

    send(s, b, { t: 'ready', ready: true });
    const n = host.sent.length;
    send(s, host, { t: 'start' });
    for (let i = 0; i < 200 && !host.messages().slice(n).some((m) => m.t === 'start'); i++) await run(s, 16, [host, b]);
    await run(s, 1000, [host, b]);
    expect(tickOf(s, room)).toBe(0);
    expect(host.last('loading')).toMatchObject({ ready: [], go: false });
    send(s, host, { t: 'loaded' });
    send(s, b, { t: 'loaded' });
    await run(s, 500, [host, b]);
    expect(tickOf(s, room)).toBeGreaterThan(20);
  }, 30_000);
});
