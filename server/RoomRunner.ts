// Issue #53: a room's match in its worker thread (server/roomWorker.ts; on the main thread behind
// InlineRoomHost in tests). A real Room runs here, built from the lobby as it stood at the start,
// whose clients are stand-ins: what the room sends a client becomes [client id, text] for the main
// thread, which writes it to that client's socket as it is. The main thread's batches are worked
// through in order — each loop pass's time replayed as Room.update(pass) — so the same messages
// give the same match as a Room on the main thread. After each batch the runner answers with what
// the room sent, its tick costs and what changed of the mirror (roomProtocol.ts MatchMirror).
//
// Behind (batches piled up while a tick ran long), the waiting messages are taken in order with
// their time credited to the room but no tick run (input frames still read the room's clock as it
// stood when they were sent, issue #56), then the ticks due within CATCH_UP_BUDGET_MS: overdue ones
// are dropped as a main-thread room drops them, rather than the worker falling further behind.

import { DT } from '../src/shared/constants';
import { getMap, hasMap } from '../src/shared/maps';
import { modeFitsMap } from '../src/sim/modes';
import { CATCH_UP_BUDGET_MS, MAX_ROOM_ELAPSED_MS } from './capacity';
import { Client, type Conn } from './Client';
import type { LagSummary } from './metrics';
import { Room } from './Room';
import type { ClientInit, FromRoom, MatchMirror, RoomBatch, RoomFaults, RoomInit, RoomReply, ToRoom } from './roomProtocol';

/** The mirror's tally and robots are refreshed this often (ms). */
const SLOW_MIRROR_MS = 1000;
/** The rest of the mirror, between commands, at most this often (ms). */
const FACTS_MS = 100;
/** A batch of time longer than this (ms) while batches piled up: behind (see the top). */
const BEHIND_MS = 2 * DT * 1000;

const fits = (mode: string, map: string): boolean => hasMap(map) && modeFitsMap(mode, getMap(map));

/** A client's socket as the worker's room sees it: text goes to the main thread; the main thread closes sockets itself. */
class StandInConn implements Conn {
  bufferedAmount = 0;
  constructor(
    private readonly id: number,
    private readonly out: (id: number, text: string) => void,
  ) {}
  send(text: string): void {
    this.out(this.id, text);
  }
  close(): void {
    /* the main thread's Room closes the real socket */
  }
}

export class RoomRunner {
  private room: Room | null = null;
  private readonly clients = new Map<number, Client>();
  private queue: RoomBatch[] = [];
  private scheduled = false;
  private reply: FromRoom = {};
  private tickMs: number[] = [];
  private dropped = 0;
  /** ms of ticks run while working through the current batches (the catch-up budget). */
  private drainTickMs = 0;
  private wall = 0;
  private lag: LagSummary | undefined;
  /** Each mirror part as last sent (JSON). */
  private readonly sent = new Map<string, string>();
  private slowAt = -Infinity;
  /** A message other than time and input frames came (or the match started): every fact is checked at the next answer. */
  private dirty = true;
  /** While catching up: ms of time still to credit to the room without ticks (null: time runs ticks as it comes). */
  private credit: number | null = null;
  private factsAt = -Infinity;
  private crashed = false;
  private finished = false;

  constructor(private readonly send: (m: RoomReply) => void) {}

  receive(batch: RoomBatch): void {
    this.queue.push(batch);
    if (this.scheduled) return;
    this.scheduled = true;
    // Batches that arrived together are worked through together (behind: see the top).
    setImmediate(() => this.drain());
  }

  /** The host is stopped: the room's world goes. */
  dispose(): void {
    const room = this.room;
    this.room = null;
    this.finished = true;
    try {
      if (room && room.state !== 'closed') room.close('room worker stopped');
    } catch {
      /* going anyway */
    }
  }

  private drain(): void {
    this.scheduled = false;
    const batches = this.queue;
    this.queue = [];
    if (!batches.length) return;
    this.drainTickMs = 0;
    const msgs = batches.flatMap((b) => b.msgs);
    let time = 0;
    for (const m of msgs) if (m.t === 'advance') time += m.elapsed;
    try {
      if (batches.length > 1 && time > BEHIND_MS) this.catchUp(msgs);
      else for (const m of msgs) this.handle(m);
    } catch (err) {
      this.crash(err);
    }
    this.answer(batches[batches.length - 1]!.n);
  }

  /** Behind: the messages first, then their time at once (within the catch-up budget), then wrap-up or close. */
  private catchUp(msgs: ToRoom[]): void {
    const after: ToRoom[] = [];
    // In order, the time credited without ticks (at most MAX_ROOM_ELAPSED_MS in all), so frames
    // arriving among it read the room's clock as it stood when they were sent (issue #56's clamp).
    this.credit = MAX_ROOM_ELAPSED_MS;
    try {
      for (const m of msgs) {
        if (m.t === 'wrapUp' || m.t === 'close') after.push(m);
        else this.handle(m);
      }
    } finally {
      this.credit = null;
    }
    // Then the ticks due, within the catch-up budget; the rest are dropped.
    if (this.room && !this.crashed && !this.finished) this.dropped += this.room.update(0, () => this.drainTickMs < CATCH_UP_BUDGET_MS);
    for (const m of after) this.handle(m);
  }

  private handle(m: ToRoom): void {
    if (m.t === 'sync') {
      this.reply.synced = m.n;
      return;
    }
    if (m.t !== 'advance' && m.t !== 'in') this.dirty = true;
    if (m.t === 'init') return this.init(m.init);
    const room = this.room;
    if (!room || this.crashed || this.finished) return;
    const c = 'id' in m ? this.clients.get(m.id) : undefined;
    switch (m.t) {
      case 'attach':
        this.standIn(m.client);
        return;
      case 'in':
        if (!c) return;
        if (m.device) c.lastDevice = m.device;
        room.input(c, m.f, m.pad, m.k);
        return;
      case 'advance':
        this.wall = m.wall;
        if (m.lag) this.lag = m.lag;
        for (const [id, bytes] of m.buffered) {
          const x = this.clients.get(id);
          if (x) (x.conn as StandInConn).bufferedAmount = bytes;
        }
        for (const pass of m.passes) {
          if (this.credit === null) this.dropped += room.update(pass, () => this.drainTickMs < CATCH_UP_BUDGET_MS);
          else {
            const ms = Math.min(pass, this.credit);
            this.credit -= ms;
            room.creditTime(ms);
          }
        }
        return;
      case 'remove':
        if (!c) return;
        room.remove(c, m.why, m.now, m.awaySince);
        if (m.why === 'disconnected') this.clients.delete(m.id);
        return;
      case 'rejoin': {
        if (!c) return;
        const r = room.rejoin(c, m.resume, m.now);
        if (!r) return this.seatFailed(m.id, 'That robot is not yours to take back any more');
        if (r.replaced) this.clients.delete(r.replaced.id);
        return;
      }
      case 'backfill': {
        if (!c) return;
        const r = room.backfill(c, m.now, m.team, m.robot);
        if (!r?.ok) this.seatFailed(m.id, r?.error ?? 'That match takes no players now');
        return;
      }
      case 'loaded':
        if (c) room.loaded(c);
        return;
      case 'callout':
        if (c) room.callout(c, m.m);
        return;
      case 'wrapUp':
        room.wrapUpMatch();
        this.finish();
        return;
      case 'close':
        room.close(m.reason, m.code);
        this.finish();
        return;
    }
  }

  private init(i: RoomInit): void {
    if (this.room) return;
    this.wall = i.wall;
    // The main thread's `now` is its performance.now(); this thread's clock starts elsewhere.
    const offset = performance.timeOrigin - i.timeOrigin;
    const room = new Room({
      id: i.id,
      kind: i.kind,
      settings: i.lobby.settings,
      modes: i.modes,
      maps: i.maps,
      fits,
      seed: i.seed,
      now: i.createdAt,
      lobbyMs: 0,
      log: (s) => (this.reply.logs ??= []).push(s),
      ...(i.telemetry ? { telemetry: (r) => (this.reply.telemetry ??= []).push(r) } : {}),
      loopLag: () => this.lag ?? { p50: 0, p99: 0, max: 0 },
      onMatchEnd: (m) => (this.reply.matchEnd = m),
      clock: () => this.wall,
      onTickMs: (ms) => {
        this.tickMs.push(ms);
        this.drainTickMs += ms;
      },
      perfNow: () => performance.now() + offset,
    });
    room.lobby.restore(i.lobby);
    for (const ci of i.clients) {
      const c = this.standIn(ci);
      c.state = 'lobby';
      c.room = room;
      room.clients.push(c);
    }
    if (i.faults) withFaults(room, i.faults);
    this.room = room;
    room.start(i.now).then(
      () => {
        if (this.room !== room || room.state !== 'running') return;
        this.reply.started = true;
        this.dirty = true;
        this.answer(null);
      },
      (err: unknown) => {
        this.crash(err);
        this.answer(null);
      },
    );
  }

  private standIn(ci: ClientInit): Client {
    const c = new Client(ci.id, new StandInConn(ci.id, (id, text) => (this.reply.out ??= []).push([id, text])), 0);
    c.join = ci.join;
    c.lastDevice = ci.lastDevice;
    c.rttMs = ci.rttMs;
    this.clients.set(ci.id, c);
    return c;
  }

  private seatFailed(id: number, error: string): void {
    this.clients.delete(id);
    (this.reply.seatFailed ??= []).push({ id, error });
    // The main thread changed its claims and lobby for this seat already: send them as they are here.
    for (const k of ['claims', 'lobby', 'clients', 'pilots']) this.sent.delete(k);
  }

  /** The room is done with (wrapped up or closed): the main thread may stop this worker. */
  private finish(): void {
    this.finished = true;
    this.reply.done = true;
    this.room = null;
  }

  private crash(err: unknown): void {
    if (this.crashed) return;
    this.crashed = true;
    const e = err instanceof Error ? err : new Error(String(err));
    this.reply.crash = { message: e.message, stack: e.stack ?? e.message };
  }

  private answer(n: number | null): void {
    const room = this.room;
    const r: RoomReply = { ...this.reply, n, due: room && !this.crashed ? room.tickDueIn : null };
    this.reply = {};
    if (room && !this.crashed) {
      const mirror = this.changes(room);
      if (mirror) r.mirror = mirror;
      if (this.tickMs.length || this.dropped) {
        r.ticks = { ms: this.tickMs, dropped: this.dropped, stats: room.stats };
        this.tickMs = [];
        this.dropped = 0;
      }
    }
    this.send(r);
  }

  /** What changed of the mirror since the last answer (the slow parts about once a second). */
  private changes(room: Room): Partial<MatchMirror> | null {
    const out: Record<string, unknown> = {};
    let any = false;
    const put = (k: string, v: unknown): void => {
      const json = JSON.stringify(v);
      if (this.sent.get(k) === json) return;
      this.sent.set(k, json);
      out[k] = v;
      any = true;
    };
    const now = performance.now();
    // Ticks alone change the facts slowly (a bot took over an idle pilot, a robot fell, the end
    // banner ran): all of them after a command, else the tick and phase, the rest every FACTS_MS.
    if (this.dirty || now - this.factsAt >= FACTS_MS) {
      this.dirty = false;
      this.factsAt = now;
      for (const [k, v] of Object.entries(room.matchFacts())) put(k, v);
    } else {
      put('tick', room.matchTick);
      put('phase', room.matchPhase);
    }
    if (room.state === 'running' && now - this.slowAt >= SLOW_MIRROR_MS) {
      this.slowAt = now;
      put('tally', room.tallyNow());
      put('robots', room.statusRobots());
    }
    return any ? (out as Partial<MatchMirror>) : null;
  }
}

/** Test hooks (RoomFaults): wrap the room's tick. */
function withFaults(room: Room, f: RoomFaults): void {
  const tick = room.tick.bind(room);
  const every = 60;
  room.tick = () => {
    const next = (room.world?.tick ?? 0) + 1;
    if (f.throwAtTick !== undefined && next >= f.throwAtTick) throw new Error(`test fault: tick ${next} throws`);
    if (f.exitAtTick !== undefined && next >= f.exitAtTick) process.exit(1); // in a worker: that thread alone
    if (f.sleepMs && next >= (f.sleepAtTick ?? 0) && next % every === 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, f.sleepMs);
    tick();
  };
}
