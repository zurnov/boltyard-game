// Issue #53: the main thread's end of a match running in a worker (server/roomProtocol.ts). It
// keeps the messages for the worker in the order they happened — time passing (each loop pass's
// elapsed ms, as a Room on this thread would get them), input frames, commands — and posts them as
// one batch when the worker has a tick due or a command waits; it hands what comes back to its
// Room (the mirror, text for clients, tick costs…). A crash the worker reports, or the worker
// dying, is thrown from the next advance() (GameServer ends that room alone, as for any room
// error), or fails `started` while the match is starting.

import { DT } from '../src/shared/constants';
import type { FinishedMatch } from './matchResult';
import type { LagSummary } from './metrics';
import type { RoomStats } from './Room';
import type { RoomHost } from './roomHost';
import type { MatchMirror, RoomReply, ToRoom } from './roomProtocol';
import type { TelemetryRecord } from './telemetry';

/** How long a worker done with may take to send its last telemetry window before it is stopped. */
export const REMOTE_END_GRACE_MS = 2000;

export interface RemoteMatchEvents {
  mirror(m: Partial<MatchMirror>): void;
  out(id: number, text: string): void;
  log(line: string): void;
  telemetry(r: TelemetryRecord): void;
  matchEnd(m: FinishedMatch): void;
  ticks(ms: number[], dropped: number, stats: RoomStats): void;
  seatFailed(id: number, error: string): void;
}

/** The mirror as RemoteMatch keeps it: the lobby part goes straight to the Room's own LobbyModel. */
type KeptMirror = Omit<MatchMirror, 'lobby'>;

const freshMirror = (): KeptMirror => ({
  state: 'starting',
  tick: 0,
  phase: null,
  startTick: 0,
  config: null,
  matchId: null,
  clients: [],
  pilots: [],
  pad: [],
  claims: [],
  teams: [],
  backfill: null,
  seats: [],
  settled: false,
  finished: false,
  tally: null,
  robots: [],
});

export class RemoteMatch {
  /** The match as the worker last told it. */
  readonly mirror: KeptMirror = freshMirror();
  /** Settles once the match is ready in the worker (its pilots have `start`), or failed to start. */
  readonly started: Promise<void>;
  private startedYet = false;
  private resolveStart!: () => void;
  private rejectStart!: (err: Error) => void;
  private outbox: ToRoom[] = [];
  /** Elapsed ms of loop passes not in the outbox yet. */
  private held: number[] = [];
  private heldMs = 0;
  /** A message other than input frames and time waits (sent at the next advance). */
  private urgent = false;
  private seq = 0;
  /** Batches posted and not answered yet, with the ms of time each carried. */
  private inflight: { n: number; ms: number }[] = [];
  /** When the worker's next tick falls due: ms after the time it had been sent at its last answer (null: none due). */
  private due: number | null = null;
  /** ms of time sent (or held) since that answer. */
  private sinceDue = 0;
  private crash: Error | null = null;
  private ending = false;
  private nextSync = 1;
  private readonly syncs = new Map<number, () => void>();
  /** The latest advance's wall clock, sockets' backlog and loop delay (time held by a message goes with them). */
  private wall = Date.now();
  private buffered: () => [number, number][] = () => [];
  private lag: LagSummary | undefined;

  constructor(
    private readonly host: RoomHost,
    private readonly ev: RemoteMatchEvents,
  ) {
    this.started = new Promise<void>((resolve, reject) => {
      this.resolveStart = resolve;
      this.rejectStart = reject;
    });
    // GameServer listens; nobody else has to.
    this.started.catch(() => undefined);
    host.listen(
      (m) => this.receive(m),
      (err) => this.died(err),
    );
  }

  /** Queue a message, after the time that passed before it. */
  post(m: ToRoom): void {
    if (this.ending) return;
    this.holdTime();
    this.outbox.push(m);
    if (m.t !== 'in') this.urgent = true;
  }

  /**
   * A loop pass: `elapsed` ms passed for the room. Posted with what is queued when the worker has
   * a tick due by now (or a command waits). Throws the worker's crash, if it had one.
   */
  advance(elapsed: number, wall: number, buffered: () => [number, number][], lag: LagSummary | undefined): void {
    if (this.crash) throw this.crash;
    this.wall = wall;
    this.buffered = buffered;
    this.lag = lag;
    this.held.push(elapsed);
    this.heldMs += elapsed;
    this.sinceDue += elapsed;
    const tickDue = this.due === null ? this.heldMs >= DT * 1000 : this.sinceDue >= this.due - 0.25;
    if (!tickDue && !this.urgent) return;
    this.holdTime();
    this.flush();
  }

  /** Post what is queued. */
  flush(): void {
    if (!this.outbox.length || this.ending) return;
    const msgs = this.outbox;
    this.outbox = [];
    this.urgent = false;
    let ms = 0;
    for (const m of msgs) if (m.t === 'advance') ms += m.elapsed;
    this.inflight.push({ n: ++this.seq, ms });
    this.host.post({ n: this.seq, msgs });
  }

  /** The room is done with its worker: `last` is its last message; the worker goes once it has answered (or after REMOTE_END_GRACE_MS). */
  end(last: Extract<ToRoom, { t: 'wrapUp' | 'close' }>): void {
    if (this.ending) return;
    this.outbox.push(last);
    this.flush();
    this.ending = true;
    this.releaseSyncs();
    if (this.crash) return this.host.terminate();
    setTimeout(() => this.host.terminate(), REMOTE_END_GRACE_MS).unref();
  }

  /** Resolves once the worker has worked through everything posted before it. */
  sync(): Promise<void> {
    if (this.ending || this.crash) return Promise.resolve();
    const n = this.nextSync++;
    const done = new Promise<void>((resolve) => this.syncs.set(n, resolve));
    this.post({ t: 'sync', n });
    this.flush();
    return done;
  }

  /** Time held so far goes in the outbox (before the message that follows it). */
  private holdTime(): void {
    if (!this.held.length) return;
    this.outbox.push({ t: 'advance', elapsed: this.heldMs, passes: this.held, wall: this.wall, buffered: this.buffered(), ...(this.lag ? { lag: this.lag } : {}) });
    this.held = [];
    this.heldMs = 0;
  }

  private receive(m: RoomReply): void {
    if (m.n !== null) {
      while (this.inflight.length && this.inflight[0]!.n <= m.n) this.inflight.shift();
      this.due = m.due;
      this.sinceDue = this.heldMs;
      for (const b of this.inflight) this.sinceDue += b.ms;
    }
    if (!this.ending) {
      if (m.mirror) {
        const { lobby: _lobby, ...kept } = m.mirror;
        Object.assign(this.mirror, kept);
        this.ev.mirror(m.mirror);
      }
    }
    for (const line of m.logs ?? []) this.ev.log(line);
    for (const r of m.telemetry ?? []) this.ev.telemetry(r);
    // A match end still on its way from a worker done with is not this room's any more (a custom
    // room back in its lobby may have started its next match; a stopped one paid its draw).
    if (m.matchEnd && !this.ending) this.ev.matchEnd(m.matchEnd);
    if (!this.ending) {
      if (m.ticks) this.ev.ticks(m.ticks.ms, m.ticks.dropped, m.ticks.stats);
      for (const [id, text] of m.out ?? []) this.ev.out(id, text);
      for (const f of m.seatFailed ?? []) this.ev.seatFailed(f.id, f.error);
      if (m.started && !this.startedYet) {
        this.startedYet = true;
        this.resolveStart();
      }
    }
    if (m.crash) {
      const err = new Error(m.crash.message);
      err.stack = m.crash.stack;
      this.died(err);
    }
    if (m.synced !== undefined) {
      this.syncs.get(m.synced)?.();
      this.syncs.delete(m.synced);
    }
    if (m.done && this.ending) this.host.terminate();
  }

  private died(err: Error): void {
    if (this.crash) return;
    this.crash = err;
    this.releaseSyncs();
    if (this.ending) return this.host.terminate();
    if (!this.startedYet) {
      this.startedYet = true;
      this.rejectStart(err);
    }
  }

  private releaseSyncs(): void {
    for (const resolve of this.syncs.values()) resolve();
    this.syncs.clear();
  }
}
