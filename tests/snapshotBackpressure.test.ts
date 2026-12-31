// Issue #136, through the server with fake sockets: a socket whose sends back up behind the
// server's own deflate queue (bytes unsent, none stuck in the TCP socket) skips snapshots and is
// never dropped; its next snapshot is a delta from the state it holds, carrying the events it
// missed, and rebuilds its team's view exactly. The snapshot with the end state always goes. A
// socket whose bytes the network will not take is still dropped as "connection too slow".

import { beforeAll, describe, expect, it } from 'vitest';
import type { Conn } from '../server/Client';
import { GameServer, type ServerOptions } from '../server/GameServer';
import type { Room } from '../server/Room';
import { MAX_HELD_EVENT_TICKS, SNAPSHOT_HOLD_BYTES } from '../server/snapshotFeed';
import { STUCK_SOCKET_MS } from '../server/socketHealth';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { applyPatch, quantize, type Patch } from '../src/shared/net/delta';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import type { RobotId, Team } from '../src/shared/types';
import { netView } from '../src/sim/netView';
import { initPhysics } from '../src/sim/physics';
import type { WorldSnapshot } from '../src/sim/World';
import { reportLoaded } from './helpers';

type Snap = Extract<ServerMessage, { t: 'snap' }>;

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  /** All bytes unsent (as `ws` counts them: waiting for deflate plus stuck in the TCP socket). */
  bufferedAmount = 0;
  /** The part stuck in the TCP socket. */
  wireBuffered = 0;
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
  snaps(): Snap[] {
    return this.messages().filter((m): m is Snap => m.t === 'snap');
  }
  state(): WorldSnapshot {
    let st: unknown = undefined;
    for (const m of this.snaps()) st = applyPatch(st, m.d as Patch);
    return st as WorldSnapshot;
  }
}

let now = 1000;
function connect(s: GameServer, name: string): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3 }), false, now);
  return c;
}
const send = (s: GameServer, c: FakeConn, m: Record<string, unknown>): void => s.message(c, JSON.stringify(m), false, now);
/** Advance fake time `ms` in passes `step` ms apart; every socket pings about once a second (never silent). */
async function run(s: GameServer, ms: number, conns: FakeConn[], step = 16): Promise<void> {
  const end = now + ms;
  let nextPing = now + 1000;
  while (now < end) {
    now += step;
    s.update(now);
    reportLoaded(s, now);
    if (now >= nextPing) {
      nextPing += 1000;
      for (const c of conns) if (!c.closed) send(s, c, { t: 'ping', c: now });
    }
    await Promise.resolve();
  }
}

/** A tick clock under which every room tick measures `ms` (as in serverOverload.test.ts). */
function tickCost(ms: number): () => number {
  let t = 0;
  let start = true;
  return () => {
    start = !start;
    return start ? (t += ms) : t;
  };
}

async function match(extra: Partial<ServerOptions> = {}): Promise<{ s: GameServer; room: Room; red: FakeConn; blue: FakeConn; teams: Map<RobotId, Team> }> {
  now = 1000;
  const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, ...extra });
  const a = connect(s, 'Alpha');
  const b = connect(s, 'Bravo');
  send(s, a, { t: 'quick' });
  send(s, b, { t: 'quick' });
  await run(s, 1300, [a, b]);
  const startOf = (c: FakeConn): Extract<ServerMessage, { t: 'start' }> => c.messages().find((m): m is Extract<ServerMessage, { t: 'start' }> => m.t === 'start')!;
  const room = s.rooms.get(startOf(a).config.room)!;
  const w = room.world!;
  const [red, blue] = w.getRobot(startOf(a).robotId)!.team === 'red' ? [a, b] : [b, a];
  const teams = new Map<RobotId, Team>(w.robots.map((r) => [r.id, r.team]));
  await run(s, 500, [a, b]);
  expect(red.snaps().length).toBeGreaterThan(0);
  return { s, room, red, blue, teams };
}

/** Run the room tick by tick until both sockets have had a further snapshot → the server's whole world then. */
function toNextSnapshot(room: Room, conns: FakeConn[]): WorldSnapshot {
  const counts = conns.map((c) => c.snaps().length);
  for (let i = 0; i < 10; i++) {
    room.tick();
    if (conns.every((c, k) => c.snaps().length > counts[k]!)) return quantize(room.world!.snapshot()) as WorldSnapshot;
  }
  throw new Error('no snapshot within 10 ticks');
}

const ticksOf = (snaps: Snap[]): number[] => snaps.flatMap((m) => m.ev.map(([t]) => t));

beforeAll(async () => {
  await initPhysics();
});

describe('snapshots for a backed-up socket (issue #136)', () => {
  it('a socket backed up behind the deflate queue skips snapshots and is never dropped; its next one is a delta from what it holds, with the events it missed', async () => {
    const { s, room, red, blue, teams } = await match();
    const redBefore = red.snaps().length;
    const blueBefore = blue.snaps().length;
    // 2 MB waiting for the server's deflate queue, nothing stuck in the TCP socket: the server is the slow one.
    red.bufferedAmount = 2 * 1024 * 1024;
    red.wireBuffered = 0;
    await run(s, 30_000, [red, blue]);
    expect(red.closed).toBeNull();
    expect(red.snaps().length).toBe(redBefore);
    expect(blue.snaps().length).toBeGreaterThan(blueBefore + 500);

    red.bufferedAmount = 0;
    const truth = toNextSnapshot(room, [red, blue]);
    const caughtUp = red.snaps()[red.snaps().length - 1]!;
    expect(caughtUp.d).not.toHaveProperty('s');
    expect(red.state()).toEqual(netView(truth, 'red', teams));
    expect(blue.state()).toEqual(netView(truth, 'blue', teams));
    // The events blue got over the last MAX_HELD_EVENT_TICKS ticks reach red in its one catch-up
    // snapshot, in order; the older ones of those 30 s are let go.
    const missed = ticksOf(blue.snaps().slice(blueBefore));
    const recent = missed.filter((t) => t > truth.tick - MAX_HELD_EVENT_TICKS);
    expect(recent.length).toBeGreaterThan(0);
    expect(recent.length).toBeLessThan(missed.length);
    expect(ticksOf([caughtUp])).toEqual(recent);
    // The catch-up delta (its state part: the events go either way) is smaller than the full state it saves sending.
    const full = JSON.stringify({ s: netView(truth, 'red', teams) }).length;
    expect(JSON.stringify(caughtUp.d).length).toBeLessThan(full);
  }, 120_000);

  it('the snapshot with the end state goes to a backed-up socket too, ahead of `end`', async () => {
    const { room, red, blue, teams } = await match();
    red.bufferedAmount = 2 * 1024 * 1024;
    for (let i = 0; i < 30; i++) room.tick();
    const before = red.snaps().length;
    room.world!.mode.state.phase = 'ended';
    room.tick();
    const msgs = red.messages();
    const end = msgs.findIndex((m) => m.t === 'end');
    expect(end).toBeGreaterThan(-1);
    expect(red.snaps().length).toBe(before + 1);
    expect(msgs[end - 1]!.t).toBe('snap');
    expect(red.state()).toEqual(netView(quantize(room.world!.snapshot()) as WorldSnapshot, 'red', teams));
    expect(blue.closed).toBeNull();
  }, 60_000);

  it('a socket whose bytes the network will not take is dropped as "connection too slow" after STUCK_SOCKET_MS, not before', async () => {
    const { s, red, blue } = await match();
    red.bufferedAmount = red.wireBuffered = SNAPSHOT_HOLD_BYTES + 1;
    await run(s, STUCK_SOCKET_MS - 500, [red, blue]);
    expect(red.closed).toBeNull();
    await run(s, 1000, [red, blue]);
    expect(red.closed).toEqual({ code: 1013, reason: 'connection too slow' });
    expect(blue.closed).toBeNull();
  }, 60_000);

  it('while the server is behind (every room dropping ticks), a socket backed up behind the deflate queue stays and one stuck in the TCP socket still goes', async () => {
    const { s, room, red, blue } = await match({ tickClock: tickCost(20) });
    red.bufferedAmount = 2 * 1024 * 1024;
    red.wireBuffered = 0;
    blue.bufferedAmount = blue.wireBuffered = SNAPSHOT_HOLD_BYTES + 1;
    const dropped0 = room.stats.ticksDropped;
    await run(s, STUCK_SOCKET_MS + 2000, [red, blue], 200);
    expect(room.stats.ticksDropped - dropped0).toBeGreaterThan(500);
    expect(red.closed).toBeNull();
    expect(blue.closed).toEqual({ code: 1013, reason: 'connection too slow' });
  }, 60_000);

  it('a stuck socket that drains under SNAPSHOT_HOLD_BYTES for a moment starts its STUCK_SOCKET_MS again', async () => {
    const { s, red, blue } = await match();
    red.bufferedAmount = red.wireBuffered = SNAPSHOT_HOLD_BYTES + 1;
    await run(s, STUCK_SOCKET_MS - 2000, [red, blue]);
    red.bufferedAmount = red.wireBuffered = 0;
    await run(s, 32, [red, blue]);
    red.bufferedAmount = red.wireBuffered = SNAPSHOT_HOLD_BYTES + 1;
    await run(s, STUCK_SOCKET_MS - 2000, [red, blue]);
    expect(red.closed).toBeNull();
  }, 60_000);
});
