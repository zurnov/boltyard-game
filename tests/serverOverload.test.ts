// Issues #132 and #54 with fake time: a server that falls behind catches up only as far as a loop
// pass's budget of tick work allows and drops the rest, does not drop its players as silent while
// it is the slow one, and stops opening rooms when the measured tick cost leaves no headroom on its
// thread. A fake tick clock (tickCost) gives every room tick a set cost.

import { beforeAll, describe, expect, it } from 'vitest';
import { CATCH_UP_BUDGET_MS, GameServer, PASS_SLICE_MS, SILENT_TIMEOUT_MS, type ServerOptions } from '../server/GameServer';
import type { Room } from '../server/Room';
import type { Conn } from '../server/Client';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { initPhysics } from '../src/sim/physics';
import { reportLoaded } from './helpers';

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
  last(t: string): ServerMessage | undefined {
    return this.sent.map((s) => JSON.parse(s) as ServerMessage).filter((m) => m.t === t).pop();
  }
}

let now = 0;
function setup(extra: Partial<ServerOptions> = {}): GameServer {
  now = 1000;
  return new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, ...extra });
}
function join(s: GameServer, name: string, msg: object = { t: 'quick' }): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3 }), false, now);
  if (!c.closed) s.message(c, JSON.stringify(msg), false, now);
  return c;
}
const ping = (s: GameServer, c: FakeConn): void => s.message(c, JSON.stringify({ t: 'ping', c: now }), false, now);
/** Advance fake time `ms` in passes `step` ms apart, the `keepAlive` sockets pinging about once a second. */
async function run(s: GameServer, ms: number, keepAlive: FakeConn[] = [], step = 16): Promise<void> {
  const end = now + ms;
  let nextPing = now + 1000;
  while (now < end) {
    now += step;
    s.update(now);
    reportLoaded(s, now);
    if (now >= nextPing) {
      nextPing += 1000;
      for (const c of keepAlive) if (!c.closed) ping(s, c);
    }
    await Promise.resolve();
  }
}
async function startedRoom(extra: Partial<ServerOptions> = {}): Promise<{ s: GameServer; a: FakeConn; b: FakeConn }> {
  const s = setup(extra);
  const a = join(s, 'Alpha');
  const b = join(s, 'Bravo');
  await run(s, 1300, [a, b]);
  expect(a.last('start')).toBeTruthy();
  return { s, a, b };
}
const theRoom = (s: GameServer) => [...s.rooms.values()][0]!;

/** A tick clock under which every room tick measures `ms`. */
function tickCost(ms: number): () => number {
  let t = 0;
  let start = true;
  return () => {
    start = !start;
    return start ? (t += ms) : t;
  };
}

beforeAll(async () => {
  await initPhysics();
});

describe('a server that falls behind (issue #132)', () => {
  it('a hiccup is caught up in full while the ticks are cheap', async () => {
    const { s, a, b } = await startedRoom({ tickClock: tickCost(2) });
    await run(s, 500, [a, b]); // into the match proper
    const room = theRoom(s);
    const t0 = room.world!.tick;
    now += 200; // 12 ticks are due at once: 24 ms of work, within the budget
    s.update(now);
    expect(room.world!.tick - t0).toBe(12);
    expect(room.stats.ticksDropped).toBe(0);
  });

  it('catch-up stops once a pass has spent its budget on ticks; the overdue rest is dropped and counted', async () => {
    expect(CATCH_UP_BUDGET_MS).toBe(50);
    const { s, a, b } = await startedRoom({ tickClock: tickCost(20) });
    await run(s, 500, [a, b]);
    const room = theRoom(s);
    const dropped0 = room.stats.ticksDropped;
    const t0 = room.world!.tick;
    now += 200; // 12 due at 20 ms each: 3 fit (the third starts at 40 ms spent), 9 are dropped
    s.update(now);
    expect(room.world!.tick - t0).toBe(3);
    expect(room.stats.ticksDropped - dropped0).toBe(9);
    // on time again: one tick per 16.7 ms (a room always runs its first tick due), nothing more dropped
    const t1 = room.world!.tick;
    await run(s, 1000, [a, b], 1000 / 60);
    expect(room.world!.tick - t1).toBeGreaterThanOrEqual(59);
    expect(room.world!.tick - t1).toBeLessThanOrEqual(61);
    expect(room.stats.ticksDropped - dropped0).toBe(9);
  });

  it('nobody is dropped as silent while the server is the slow one, nor until it has been on time for the silent timeout', async () => {
    const { s, a, b } = await startedRoom({ tickClock: tickCost(20) });
    // Passes 200 ms apart for 20 s: every room drops ticks and nothing is heard from anyone.
    await run(s, 20_000, [], 200);
    expect(theRoom(s).stats.ticksDropped).toBeGreaterThan(500);
    expect(a.closed).toBeNull();
    expect(b.closed).toBeNull();
    // On time again: a speaks up, b stays silent; b goes once the server has been on time that long.
    await run(s, SILENT_TIMEOUT_MS - 1000, [a]);
    expect(b.closed).toBeNull();
    await run(s, 2000, [a]);
    expect(b.closed?.code).toBe(1001);
    expect(a.closed).toBeNull();
  });

  it('a single hitch (a few ticks dropped once) does not hold the silent rule off', async () => {
    const { s, a, b } = await startedRoom({ tickClock: tickCost(20) }); // b was last heard about 300 ms before this
    now += 200; // one long pass: a few ticks dropped
    s.update(now);
    expect(theRoom(s).stats.ticksDropped).toBeGreaterThan(0);
    // b's 15 s run out ~500 ms before 15 s have passed since the hitch: b goes in between
    await run(s, SILENT_TIMEOUT_MS - 200, [a]);
    expect(b.closed?.code).toBe(1001);
    expect(a.closed).toBeNull();
  });
});

describe('a loop pass in slices (issue #136)', () => {
  /** Three running quick rooms of two pilots each (no backfill, so each pair opens its own room). */
  async function threeRooms(ms: number): Promise<{ s: GameServer; conns: FakeConn[]; rooms: Room[] }> {
    const s = setup({ tickClock: tickCost(ms) });
    const conns: FakeConn[] = [];
    for (let k = 0; k < 3; k++) {
      conns.push(join(s, `A${k}`), join(s, `B${k}`));
      await run(s, 1300, conns);
      for (const r of s.rooms.values()) r.lobby.settings.backfill = false;
    }
    const rooms = [...s.rooms.values()];
    expect(rooms.map((r) => r.state)).toEqual(['running', 'running', 'running']);
    return { s, conns, rooms };
  }

  it('a call stops handing out rooms once its ticks took PASS_SLICE_MS, and the next call carries on with the next room: the sockets are served in between', async () => {
    expect(PASS_SLICE_MS).toBeLessThan(CATCH_UP_BUDGET_MS);
    // Every tick takes the whole catch-up budget: a room runs one tick a turn, and one tick fills a slice.
    const { s, rooms } = await threeRooms(CATCH_UP_BUDGET_MS);
    await run(s, 200, [], 1000 / 60);
    const ticks = () => rooms.map((r) => r.world!.tick);
    const ran: number[] = [];
    for (let call = 0; call < 3; call++) {
      const before = ticks();
      now += 1000 / 60;
      s.update(now);
      const moved = ticks().flatMap((t, i) => (t > before[i]! ? [i] : []));
      expect(moved.length).toBe(1);
      expect(ticks()[moved[0]!]! - before[moved[0]!]!).toBe(1);
      ran.push(moved[0]!);
    }
    expect([...ran].sort()).toEqual([0, 1, 2]);
  });

  it('a room waiting for its turn keeps the time it waited: over a cycle it runs every tick due, none dropped while the ticks fit the catch-up budget', async () => {
    // 5 ms ticks, over PASS_SLICE_MS: each room fills a slice, so a pass takes three calls.
    expect(PASS_SLICE_MS).toBeLessThan(5);
    const { s, rooms } = await threeRooms(5);
    await run(s, 100, [], 1000 / 60);
    const dropped0 = rooms.map((r) => r.stats.ticksDropped);
    const t0 = rooms.map((r) => r.world!.tick);
    await run(s, 1000, [], 1000 / 60);
    for (const [i, r] of rooms.entries()) {
      expect(r.world!.tick - t0[i]!).toBeGreaterThanOrEqual(59);
      expect(r.world!.tick - t0[i]!).toBeLessThanOrEqual(61);
      expect(r.stats.ticksDropped).toBe(dropped0[i]);
    }
  });
});

describe('rooms from measured headroom (issue #54)', () => {
  async function busyServer(ms: number, maxRoomLoad = 0.5): Promise<{ s: GameServer; a: FakeConn; b: FakeConn }> {
    const r = await startedRoom({ maxRoomLoad, tickClock: tickCost(ms) });
    theRoom(r.s).lobby.settings.backfill = false; // so a newcomer cannot take one of its bots
    await run(r.s, 1000, [r.a, r.b]);
    return r;
  }

  it('a new room is refused with a readable server-full while the rooms already cost too much of the thread; the player stays connected', async () => {
    const { s } = await busyServer(5); // 5 ms a tick = 30% of the thread: a second room would make 60%
    const c = join(s, 'Charlie');
    expect(c.last('denied')).toMatchObject({ code: 'server-full', message: expect.stringMatching(/as many matches as it can/) });
    s.message(c, JSON.stringify({ t: 'create' }), false, now);
    expect(c.last('denied')).toMatchObject({ code: 'server-full' });
    expect(c.closed).toBeNull();
    expect(s.rooms.size).toBe(1);
  });

  it('with headroom left, the same server opens the room', async () => {
    const { s } = await busyServer(1); // 6%: room for more
    const c = join(s, 'Charlie');
    expect(c.last('denied')).toBeUndefined();
    expect(s.rooms.size).toBe(2);
  });

  it('a server that is dropping ticks opens no new room, whatever the CPU share allows', async () => {
    const { s, a, b } = await busyServer(20, 5); // 20 ms ticks, but a share of 500% allowed: only "behind" can refuse
    expect(s.liveMetrics().admitting).toBe(true);
    await run(s, 3000, [a, b], 200); // three quarters of the ticks due are dropped
    const c = join(s, 'Charlie');
    expect(c.last('denied')).toMatchObject({ code: 'server-full' });
    expect(c.closed).toBeNull();
  });
});
