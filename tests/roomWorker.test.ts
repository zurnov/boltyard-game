// Issue #53: a match run in a room worker (server/RoomRunner.ts behind server/roomHost.ts) is the
// same match as one run on the main thread: the same scripted pilots get the same snapshot
// strings, byte for byte. A room whose worker crashes or dies ends alone, its players told why.

import { beforeAll, describe, expect, it } from 'vitest';
import { Client, type Conn } from '../server/Client';
import { RoomRunner } from '../server/RoomRunner';
import { GameServer, ROOM_CRASH_MESSAGE, type ServerOptions } from '../server/GameServer';
import { InlineRoomHost, inlineRoomHosts, workerRoomHosts, type RoomHostFactory } from '../server/roomHost';
import type { RoomBatch, RoomFaults } from '../server/roomProtocol';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { VIEW_INTERP_TICKS } from '../src/shared/lagComp';
import { dirToYawPitch } from '../src/shared/math';
import { applyPatch, type Patch } from '../src/shared/net/delta';
import type { Vec3 } from '../src/shared/types';
import type { WorldSnapshot } from '../src/sim/World';
import { packInput, PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import { emptyInput } from '../src/shared/types';
import type { SimEvent } from '../src/sim/events';
import { initPhysics } from '../src/sim/physics';
import { World } from '../src/sim/World';
import { reportLoaded } from './helpers';

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  bufferedAmount = 0;
  send(s: string): void {
    if (!this.closed) this.sent.push(s);
  }
  close(code?: number, reason?: string): void {
    this.closed ??= { code, reason };
  }
  messages(): ServerMessage[] {
    return this.sent.map((s) => JSON.parse(s) as ServerMessage);
  }
  started(): boolean {
    return this.sent.some((s) => s.startsWith('{"t":"start"'));
  }
}

interface Table {
  s: GameServer;
  now: number;
  logs: string[];
  conns: FakeConn[];
  remote: boolean;
}

function table(host: RoomHostFactory | null, extra: Partial<ServerOptions> = {}): Table {
  const logs: string[] = [];
  let r = 0.42;
  // a fixed stream: the same rooms, seeds and bot rosters for both runs. On the Gulch: its open
  // crossings bring the two scripted pilots (run forward, fire at the nearest enemy seen) into
  // their first fights within the 40 s played; the Foundry's Pour yard has had no ground line
  // across it since issue #94, and they landed no hit there in that time.
  const random = (): number => (r = (r * 9301 + 49297) % 233280) / 233280;
  const s = new GameServer({ lobbySeconds: 1, log: (l) => logs.push(l), mode: 'tdm', map: 'gulch2', random, roomHost: host, ...extra });
  return { s, now: 1000, logs, conns: [], remote: !!host };
}

function pilot(t: Table, name: string): FakeConn {
  const c = new FakeConn();
  t.s.connect(c, t.now);
  t.s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3 }), false, t.now);
  t.conns.push(c);
  return c;
}

const say = (t: Table, c: FakeConn, m: Record<string, unknown>): void => t.s.message(c, JSON.stringify(m), false, t.now);

/** Until no room is starting (a world being built here, or a worker starting its match). */
async function settle(t: Table): Promise<void> {
  for (let i = 0; i < 2000 && [...t.s.rooms.values()].some((r) => r.state === 'starting'); i++) await new Promise((r) => setImmediate(r));
  if (t.remote) await t.s.roomsSynced();
}

/**
 * The newest snapshot tick a pilot has (issue #56: what its `in` messages echo as `k`), not
 * counting the match's first snapshot at tick 0: that one goes out when the room reads the last
 * `loaded`, which a worker does with its next batch, a loop pass later than a room here would.
 */
function lastSnapTick(c: FakeConn): number | undefined {
  for (let i = c.sent.length - 1; i >= 0; i--) {
    const m = /^\{"t":"snap","k":(\d+)/.exec(c.sent[i]!);
    if (m && Number(m[1]) > 0) return Number(m[1]);
  }
  return undefined;
}

/** Each pilot's world as its snapshots rebuild it (what a browser holds), and how many messages it has read. */
const views = new WeakMap<FakeConn, { state: unknown; read: number }>();

/**
 * Aim at the nearest living enemy the pilot's own snapshots show, fire within 45 m and close in
 * beyond 12 m (null before it has a robot and a view). Only from what the pilot was sent, so it
 * does the same wherever the room runs.
 */
function hunt(c: FakeConn): { aimYaw: number; aimPitch: number; moveX: number; moveY: number; fireL: boolean; fireR: boolean } | null {
  const v = views.get(c) ?? { state: undefined, read: 0 };
  views.set(c, v);
  let start: Extract<ServerMessage, { t: 'start' }> | undefined;
  for (; v.read < c.sent.length; v.read++) {
    const s = c.sent[v.read]!;
    if (s.startsWith('{"t":"snap"')) v.state = applyPatch(v.state, (JSON.parse(s) as { d: Patch }).d);
  }
  for (const s of c.sent) if (s.startsWith('{"t":"start"')) start = JSON.parse(s) as Extract<ServerMessage, { t: 'start' }>;
  const w = v.state as WorldSnapshot | undefined;
  // not from the tick-0 snapshot alone (it reaches a pilot a loop pass later from a worker: lastSnapTick)
  if (!start || !w?.robots || lastSnapTick(c) === undefined) return null;
  const me = w.robots.find((r) => r.id === start.robotId);
  const myTeam = start.config.players[start.robotId - 1]!.team;
  if (!me?.alive || !me.pos) return null;
  let best: { d: number; to: Vec3 } | null = null;
  for (const r of w.robots) {
    if (!r.alive || !r.pos || start.config.players[r.id - 1]!.team === myTeam) continue;
    const to: Vec3 = [r.pos[0] - me.pos[0], r.pos[1] + 1 - (me.pos[1] + 1.2), r.pos[2] - me.pos[2]];
    const d = Math.hypot(to[0], to[2]);
    if (!best || d < best.d) best = { d, to };
  }
  if (!best) return null;
  const { yaw, pitch } = dirToYawPitch(best.to);
  return { aimYaw: yaw, aimPitch: pitch, moveX: 0, moveY: best.d > 12 ? 1 : 0, fireL: best.d < 45, fireR: best.d < 45 };
}

/**
 * One step of 16 ms: the loop pass, pilots report loaded and send this step's frame once they
 * have their `start`. `lagged`: each frame claims the view tick a browser would draw (the newest
 * snapshot less the interpolation delay, issue #56) and each message echoes that snapshot.
 */
async function step(t: Table, frames: Map<FakeConn, number>, lagged = false): Promise<void> {
  t.now += 16;
  t.s.update(t.now);
  await settle(t);
  reportLoaded(t.s, t.now);
  for (const c of t.conns) {
    if (c.closed || !c.started()) continue;
    const seq = (frames.get(c) ?? 0) + 1;
    frames.set(c, seq);
    // a pilot that goes for the nearest enemy its snapshots show and fires at it; before it sees
    // one, it runs forward, turns and fires now and then
    const k = lagged ? lastSnapTick(c) : undefined;
    const aim = hunt(c);
    const f = { ...emptyInput(), seq, moveY: 1, moveX: Math.sin(seq / 40), aimYaw: (seq / 90) % Math.PI, fireL: seq % 50 < 10, ...aim, ...(k !== undefined ? { viewTick: k - VIEW_INTERP_TICKS } : {}) };
    say(t, c, { t: 'in', f: [packInput(f)], ...(k !== undefined ? { k } : {}) });
  }
  await settle(t);
}

/**
 * Issue #56: a pilot's hit on a robot rewound for it (a damage event sent while the world's
 * LagComp holds a tick before the present), as "tick:shooter>target:slot@rewound tick". Seen in
 * every World on this thread: the room's own, or the in-process runner's (not a real worker's).
 */
function spyRewoundHits(): { hits: string[]; restore(): void } {
  const hits: string[] = [];
  const emit = World.prototype.emit;
  World.prototype.emit = function (this: World, e: SimEvent): void {
    const at = this.lagComp?.active;
    if (e.type === 'damage' && e.sourceId !== null && at !== null && at !== undefined && at < this.tick && this.getRobot(e.sourceId)?.isBot === false) hits.push(`${this.tick}:${e.sourceId}>${e.targetId}:${e.slot}@${at}`);
    emit.call(this, e);
  };
  return { hits, restore: () => void (World.prototype.emit = emit) };
}

async function playScripted(host: RoomHostFactory | null, steps: number, lagged = true): Promise<{ t: Table; a: FakeConn; b: FakeConn; rewoundHits: string[] }> {
  const spy = spyRewoundHits();
  try {
    const t = table(host);
    const a = pilot(t, 'Alpha');
    const b = pilot(t, 'Bravo');
    say(t, a, { t: 'quick' });
    say(t, b, { t: 'quick' });
    const frames = new Map<FakeConn, number>();
    for (let i = 0; i < steps; i++) await step(t, frames, lagged);
    return { t, a, b, rewoundHits: spy.hits };
  } finally {
    spy.restore();
  }
}

const snaps = (c: FakeConn): string[] => c.sent.filter((s) => s.startsWith('{"t":"snap"'));

beforeAll(async () => {
  await initPhysics();
});

describe('a match in a room worker is the same match', () => {
  it('in-thread and behind the room-host protocol (same thread, every message copied): the same snapshot strings for the same inputs', async () => {
    // ~40 s of play: the countdown and the first fights (bots plan routes, the pilots hunt and fire)
    const here = await playScripted(null, 2400);
    const inline = await playScripted(inlineRoomHosts(), 2400);
    for (const who of ['a', 'b'] as const) {
      const x = snaps(here[who]);
      const y = snaps(inline[who]);
      expect(x.length).toBeGreaterThan(150);
      expect(y.length).toBe(x.length);
      for (let i = 0; i < x.length; i++) if (y[i] !== x[i]) { let p = 0; while (x[i]![p] === y[i]![p]) p++; expect({ i, inline: y[i]!.slice(Math.max(0, p - 200), p + 300) }).toEqual({ i, inline: x[i]!.slice(Math.max(0, p - 200), p + 300) }); }
    }
    // Issue #56: the frames claim view ticks, clamped on arrival from each pilot's round trip;
    // the pilots' rivet shots (hitscan) are fired against the robots rewound to them. Hits made
    // that way are the same, tick for tick, here and in the runner (and the snapshots carry them).
    expect(here.rewoundHits.length).toBeGreaterThan(0);
    expect(inline.rewoundHits).toEqual(here.rewoundHits);
    // without the claims the same pilots play another match: the rewinds changed it
    const plain = await playScripted(null, 2400, false);
    expect(plain.rewoundHits).toEqual([]);
    expect(snaps(plain.a)).not.toEqual(snaps(here.a));
    // the room ran in the runner, not here
    const room = [...inline.t.s.rooms.values()][0]!;
    expect(room.world).toBeNull();
    expect(room.matchTick).toBeGreaterThan(500);
    expect(inline.t.s.status()).toMatchObject({ rooms: [{ state: 'running', robots: expect.arrayContaining([expect.objectContaining({ piloted: true })]) }] });
  }, 120_000);

  it('issue #56: a worker behind (batches piled up) still admits each frame at the room clock of the moment it was sent, as a room here does', async () => {
    const reading = async (host: RoomHostFactory | null): Promise<{ at: number[]; caughtUp: number }> => {
      const t = table(host);
      const a = pilot(t, 'Alpha');
      say(t, a, { t: 'quick' });
      const frames = new Map<FakeConn, number>();
      for (let i = 0; i < 400; i++) await step(t, frames, true);
      const at: number[] = [];
      const admit = Client.prototype.admitViewTicks;
      const catchUp = (RoomRunner.prototype as unknown as { catchUp: (...x: unknown[]) => void }).catchUp;
      let caughtUp = 0;
      Client.prototype.admitViewTicks = function (this: Client, f, when, k) {
        at.push(Math.round(when * 1000) / 1000);
        admit.call(this, f, when, k);
      };
      (RoomRunner.prototype as unknown as { catchUp: (...x: unknown[]) => void }).catchUp = function (this: RoomRunner, ...x: unknown[]) {
        caughtUp++;
        catchUp.apply(this, x);
      };
      try {
        // a main thread that runs six loop passes and their frames before the worker gets to them
        for (let i = 0; i < 6; i++) {
          t.now += 16;
          t.s.update(t.now);
          const k = lastSnapTick(a)!;
          const seq = (frames.get(a) ?? 0) + 1;
          frames.set(a, seq);
          say(t, a, { t: 'in', f: [packInput({ ...emptyInput(), seq, viewTick: k - VIEW_INTERP_TICKS })], k });
        }
        await settle(t);
      } finally {
        Client.prototype.admitViewTicks = admit;
        (RoomRunner.prototype as unknown as { catchUp: unknown }).catchUp = catchUp;
      }
      for (const r of t.s.rooms.values()) r.close('test over');
      return { at, caughtUp };
    };
    const here = await reading(null);
    const behind = await reading(inlineRoomHosts());
    expect(behind.caughtUp).toBeGreaterThan(0);
    expect(here.at).toHaveLength(6);
    expect(behind.at).toEqual(here.at);
  }, 60_000);

  it('in-thread and in a real worker thread: the same snapshot strings', async () => {
    const here = await playScripted(null, 2400);
    // issue #56: hits on rewound robots happen in this match (and are in its snapshots)
    expect(here.rewoundHits.length).toBeGreaterThan(0);
    const worker = await playScripted(workerRoomHosts(), 2400);
    for (const who of ['a', 'b'] as const) expect(snaps(worker[who])).toEqual(snaps(here[who]));
    for (const r of worker.t.s.rooms.values()) r.close('test over');
  }, 120_000);
});

describe('the main thread answers from the mirror of a match in a worker', () => {
  const startOf = (c: FakeConn): Extract<ServerMessage, { t: 'start' }> => c.messages().find((m): m is Extract<ServerMessage, { t: 'start' }> => m.t === 'start')!;

  it('a dropped pilot rejoins with their resume token, a newcomer takes over a bot, chat goes to the team; the lobby and claims follow', async () => {
    const t = table(inlineRoomHosts());
    const a = pilot(t, 'Alpha');
    const b = pilot(t, 'Bravo');
    say(t, a, { t: 'quick' });
    say(t, b, { t: 'quick' });
    const frames = new Map<FakeConn, number>();
    for (let i = 0; i < 200; i++) await step(t, frames);
    const room = [...t.s.rooms.values()][0]!;
    expect(room.state).toBe('running');
    const first = startOf(a);
    // Alpha's connection drops; a bot flies the robot and the claim waits for them
    t.s.disconnect(a, t.now);
    for (let i = 0; i < 5; i++) await step(t, frames);
    expect(room.awaitingRejoin(t.now)).toBe(true);
    const a2 = pilot(t, 'Alpha');
    say(t, a2, { t: 'join', room: room.id, resume: first.resume });
    for (let i = 0; i < 5; i++) await step(t, frames);
    const back = startOf(a2);
    expect(back).toMatchObject({ robotId: first.robotId, rejoin: true });
    // its team's view in full right after `start`, then deltas
    expect(a2.sent.some((s) => s.startsWith('{"t":"snap"') && s.includes('"d":{"s":'))).toBe(true);
    expect(room.awaitingRejoin(t.now)).toBe(false);
    expect(t.s.clients.get(a2)!.robotId).toBe(first.robotId);
    // the old token no longer works; the new one is this socket's
    expect(room.holdsResume(t.s.clients.get(a2)!, back.resume!)).toBe(true);
    // a newcomer takes over a bot (the match is in its backfill window)
    const c = pilot(t, 'Charlie');
    say(t, c, { t: 'join', room: room.id });
    for (let i = 0; i < 5; i++) await step(t, frames);
    const late = startOf(c);
    expect(late.late).toBe(true);
    expect(room.lobby.member(t.s.clients.get(c)!.id)).toBeTruthy();
    expect(room.isPiloted(late.robotId) || room.statusRobots().some((r) => r.id === late.robotId)).toBe(true);
    // team chat reaches the team only (the robots' teams come from the mirror)
    const team = room.teamOf(t.s.clients.get(c)!);
    expect(team).not.toBeNull();
    say(t, c, { t: 'chat', text: 'go left', team: true });
    for (const x of [a2, b]) {
      const same = room.teamOf(t.s.clients.get(x)!) === team;
      expect(x.messages().some((m) => m.t === 'chat' && m.text === 'go left')).toBe(same);
    }
    room.close('test over');
  }, 60_000);

  it('a takeover let in from the mirror but refused in the worker: the newcomer is back at the room list, told why, and the claim and lobby seat made for them are gone', async () => {
    const hosts: InlineRoomHost[] = [];
    const t = table(inlineRoomHosts((h) => hosts.push(h)));
    const a = pilot(t, 'Alpha');
    say(t, a, { t: 'quick' });
    const frames = new Map<FakeConn, number>();
    for (let i = 0; i < 200; i++) await step(t, frames);
    const room = [...t.s.rooms.values()][0]!;
    // the worker's room has no bot to give any more (a stand-in for the mirror being a moment old)
    const inWorker = (hosts[0]!.runner as unknown as { room: { backfill: () => unknown } }).room;
    inWorker.backfill = () => ({ ok: false, error: 'No bot seat to take over in that match right now' });
    const claimsBefore = room.backfillOffer(t.now)!.humans;
    const c = pilot(t, 'Charlie');
    say(t, c, { t: 'join', room: room.id });
    const cc = t.s.clients.get(c)!;
    expect(cc.state).toBe('match'); // let in from the mirror
    for (let i = 0; i < 10; i++) await step(t, frames);
    expect(cc.state).toBe('browse');
    expect(cc.room).toBeNull();
    expect(c.messages().some((m) => m.t === 'denied' && m.message === 'No bot seat to take over in that match right now')).toBe(true);
    expect(room.lobby.member(cc.id)).toBeUndefined();
    expect(room.backfillOffer(t.now)!.humans).toEqual(claimsBefore);
    room.close('test over');
  }, 60_000);

  it('a server stop pays the pilot accounts of a match in a worker from its last tally (issue #39), as a draw', async () => {
    const paid: { reason: string; winner: string; accounts: (string | null)[] }[] = [];
    const accounts = {
      authToken: (token: string) => (token === 'tok-a' ? { id: 'acc-a', name: 'Alpha', level: 3 } : null),
      isRegisteredName: (name: string) => name === 'Alpha',
      settleMatch: (m: { reason: string; winner: string; pilots: { accountId: string | null }[] }) => {
        paid.push({ reason: m.reason, winner: m.winner, accounts: m.pilots.map((p) => p.accountId) });
        return new Map();
      },
    };
    const t = table(inlineRoomHosts(), { accounts: accounts as unknown as ServerOptions['accounts'] });
    const a = new FakeConn();
    t.s.connect(a, t.now);
    t.s.message(a, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'Alpha', token: 'tok-a', loadout: cloneLoadout(STARTER_LOADOUT), level: 3 }), false, t.now);
    t.conns.push(a);
    say(t, a, { t: 'quick' });
    const frames = new Map<FakeConn, number>();
    for (let i = 0; i < 200; i++) await step(t, frames);
    const room = [...t.s.rooms.values()][0]!;
    expect(room.owesRewards).toBe(true);
    expect(t.s.liveMatch(room.matchId!, 'acc-a')).toBe(true);
    expect(room.owedTally('owed')).toMatchObject({ reason: 'owed', pilots: [{ accountId: 'acc-a' }] });
    t.s.shutdown();
    expect(paid).toEqual([{ reason: 'The match stopped: server restart', winner: 'draw', accounts: ['acc-a'] }]);
  }, 60_000);
});

/** Hosts whose match gets these test faults. */
function faulty(make: RoomHostFactory, faults: RoomFaults): RoomHostFactory {
  return () => {
    const h = make();
    const post = h.post.bind(h);
    h.post = (b: RoomBatch) => {
      for (const m of b.msgs) if (m.t === 'init') m.init.faults = faults;
      post(b);
    };
    return h;
  };
}

async function crashRun(host: RoomHostFactory): Promise<Table> {
  const t = table(host);
  const a = pilot(t, 'Alpha');
  say(t, a, { t: 'quick' });
  const frames = new Map<FakeConn, number>();
  for (let i = 0; i < 400 && !a.closed; i++) await step(t, frames);
  return t;
}

describe('a room worker that crashes', () => {
  it('a tick that throws in the worker ends that room alone: its players are closed with 1011 and a readable reason, the log says how to replay it', async () => {
    const t = await crashRun(faulty(inlineRoomHosts(), { throwAtTick: 30 }));
    const a = t.conns[0]!;
    expect(a.closed).toEqual({ code: 1011, reason: ROOM_CRASH_MESSAGE });
    expect(t.logs.some((l) => l.includes('CRASH') && l.includes('test fault: tick 30 throws') && l.includes('npm run sim'))).toBe(true);
    expect([...t.s.rooms.values()].filter((r) => r.state !== 'closed')).toEqual([]);
  }, 60_000);

  it('a worker thread that dies outright ends its room the same way', async () => {
    const t = await crashRun(faulty(workerRoomHosts(), { exitAtTick: 20 }));
    expect(t.conns[0]!.closed).toEqual({ code: 1011, reason: ROOM_CRASH_MESSAGE });
    expect(t.logs.some((l) => l.includes('CRASH') && l.includes('exit code 1'))).toBe(true);
  }, 60_000);

  it('the other rooms play on', async () => {
    let n = 0;
    // the first room's worker throws; the second's is fine
    const host: RoomHostFactory = () => (n++ === 0 ? faulty(inlineRoomHosts(), { throwAtTick: 30 })() : new InlineRoomHost());
    const t = table(host);
    const a = pilot(t, 'Alpha');
    say(t, a, { t: 'create' });
    say(t, a, { t: 'start' });
    const b = pilot(t, 'Bravo');
    say(t, b, { t: 'create' });
    say(t, b, { t: 'start' });
    const frames = new Map<FakeConn, number>();
    for (let i = 0; i < 300; i++) await step(t, frames);
    expect(a.closed?.code).toBe(1011);
    expect(b.closed).toBeNull();
    const live = [...t.s.rooms.values()].filter((r) => r.state === 'running');
    expect(live).toHaveLength(1);
    expect(live[0]!.matchTick).toBeGreaterThan(100);
    for (const r of t.s.rooms.values()) r.close('test over');
  }, 60_000);
});
