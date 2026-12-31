// One connected player on the server: its socket, rate limits, input queue and room seat.

import type { Party } from '../src/shared/net/party';
import { STATUS_MIN_GAP_MS, type PilotStatus } from '../src/shared/net/presence';
import { clampViewTick, RttEstimator } from '../src/shared/lagComp';
import { encode, type ServerMessage } from '../src/shared/net/protocol';
import { ActivityTracker } from '../src/shared/net/seats';
import type { InputFrame, RobotId } from '../src/shared/types';
import { emptyInput } from '../src/shared/types';
import type { Robot } from '../src/sim/Robot';
import type { Room } from './Room';
import type { JoinRequest } from './validate';

/** The transport, as the server core needs it (a `ws` WebSocket, or a fake in tests). */
export interface Conn {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  /**
   * Bytes queued but not yet sent: with permessage-deflate, the messages still waiting for the
   * server's deflate queue plus what the TCP socket has not handed to the network (issue #136).
   */
  readonly bufferedAmount: number;
  /**
   * Issue #136: the TCP socket's part of `bufferedAmount` (written, not yet taken by the network):
   * a client that stopped reading. Absent (fakes, transports without deflate): all of `bufferedAmount`.
   */
  readonly wireBuffered?: number;
  /** Remote address (per-address limits); absent in tests. */
  readonly ip?: string;
}

/** Token bucket: `rate` tokens per second, at most `burst` saved up. */
export class Bucket {
  private tokens: number;
  private last: number;
  constructor(
    private readonly rate: number,
    private readonly burst: number,
    now: number,
  ) {
    this.tokens = burst;
    this.last = now;
  }
  take(now: number, n = 1): boolean {
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.rate);
    this.last = now;
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }
}

/** Inputs waiting for the sim. More than this many queued (≈100 ms) are trimmed to keep latency bounded. */
export const MAX_INPUT_BACKLOG = 6;
/**
 * ...but only once the backlog has lasted this many ticks: after a server stall the queued
 * frames are the player's real inputs and are worked off one per catch-up tick (Stage 7
 * follow-up — trimming them lost trigger pulls the client had already shown).
 */
export const BACKLOG_GRACE_TICKS = 20;
/** Hard cap on queued frames (2 s; flood protection). */
export const MAX_INPUT_QUEUE = 120;
/** At most this many ticks simulated ahead of a late client's frames (see nextInput). */
export const MAX_INPUT_DEBT = 120;

/** Telemetry reports (`stat`) a client may send at once; they refill at one every 2 s (the game sends one every 10 s, plus errors). */
export const STAT_BURST = 6;
/** Error reports logged per connection: a game stuck in an error loop must not use up the log's size cap for the day. */
export const MAX_ERROR_REPORTS = 30;

export class Client {
  readonly id: number;
  readonly conn: Conn;
  /**
   * new = connected, no hello yet; browse = looking at the room list; lobby = seated in a room;
   * idle = the garage's party socket (issue #120): never in a room, counted against MAX_IDLE.
   */
  state: 'new' | 'browse' | 'lobby' | 'match' | 'idle' | 'closed' = 'new';
  /** Issue #120: how the party model knows this pilot (account id, or the hash of a guest's party token); null until needed. */
  partyKey: string | null = null;
  /** Issue #120: the party this socket's pilot is in, and their member id in it. */
  party: Party | null = null;
  partyMember: number | null = null;
  /** Issue #121 (party socket): the member's own Ready (on by default) and whether their browser says they are in Practice. */
  partyReady = true;
  partyPractice = false;
  /** Issue #120: party members this socket reported (pilotKey). */
  readonly partyReported = new Set<string>();
  /** Issue #124: what the browser last said it does (garage socket only; feeds friends' presence). */
  status: PilotStatus = 'garage';
  /** Issue #124: `status` messages: one every STATUS_MIN_GAP_MS, a burst of 3. */
  readonly statusBucket: Bucket;
  join: JoinRequest | null = null;
  room: Room | null = null;
  robotId: RobotId | null = null;
  /** Sent `leave` or a bot took over: inputs are ignored, snapshots still flow. */
  left = false;
  /**
   * Issue #25: idle too long, a bot flies this pilot's robot. Inputs still arrive and are read
   * (never simulated): the first meaningful one gives the robot back.
   */
  autopilot = false;
  /** Issue #25: the sim tick of this pilot's last meaningful input (or of the last time idling could not count). */
  idleSince = 0;
  /** Issue #25: told "Move or a bot takes over" for the current idle stretch. */
  afkWarned = false;
  private activity = new ActivityTracker();
  /** A frame consumed since the last takeActivity() was meaningful input. */
  private wasActive = false;
  lastMessageAt: number;
  readonly connectedAt: number;
  /** When the client connected: see HELLO_TIMEOUT_MS. */
  newSince: number;
  /** When the client last started browsing (hello, or back from a lobby): see BROWSE_TIMEOUT_MS. */
  browseSince = 0;
  /** Room-list text last sent to this client (only changes are sent). */
  lastRooms = '';
  /** Join requests for rooms that do not exist (guessing private codes): see MAX_BAD_ROOM_CODES. */
  badRoomCodes = 0;
  /** Lobby commands (host settings, team switches…), so one player cannot make a room re-send its state hundreds of times a second. */
  readonly lobbyBucket: Bucket;
  /** All messages (inputs ≈ 60/s). */
  readonly msgBucket: Bucket;
  readonly chatBucket: Bucket;
  readonly statBucket: Bucket;
  /** Error reports (`stat` of kind `err`) logged for this connection so far. */
  errorReports = 0;
  /** Messages refused by the rate limit (total, and in the current 5 s window). */
  dropped = 0;
  private dropWindowAt = 0;
  private dropWindow = 0;
  /** Issue #136: since when more than SNAPSHOT_HOLD_BYTES have been stuck in the TCP socket (null: not now). */
  stuckSince: number | null = null;
  bytesSent = 0;
  bytesAtStart = 0;
  messagesSent = 0;
  /** The game's last reported round trip, ms (issue #24: the scoreboard's ping); null before its first. */
  rttMs: number | null = null;
  /**
   * Issue #56: the server's own estimate of this client's round trip in ticks, timed from the
   * snapshot tick its `in` messages echo (never the self-reported rttMs), and the view tick of its
   * last frame that had one: what clampViewTick holds a new claim to.
   */
  readonly rtt = new RttEstimator();
  private lastViewTick: number | undefined = undefined;
  /**
   * Issue #68: input frames received and how many of them a controller drove (flag bit 128),
   * since the last telemetry stats window (the share is stamped on it, then both start again).
   */
  framesIn = 0;
  padFramesIn = 0;
  /** Issue #68: the device of this socket's latest input frame (null before any): the telemetry's `input`. */
  lastDevice: 'kbm' | 'pad' | null = null;
  /** Last input seq the sim consumed for this client. */
  ackSeq = 0;
  private queue: InputFrame[] = [];
  private lastQueuedSeq = -1;
  private last: InputFrame = emptyInput();
  /** Ticks simulated with a repeated frame while the queue was empty, owed by later frames. */
  private debt = 0;
  /** Consecutive ticks the queue was longer than MAX_INPUT_BACKLOG. */
  private backlogTicks = 0;
  /**
   * Issue #153: how much of a trim's time may count on this pilot's weapons: the ticks the room
   * dropped (fell behind real time) while it flew, as far as they still stand in its queue —
   * never more than its backlog, so a drop the queue took up and worked off is not saved for later.
   * Frames sent faster than real time therefore never make a weapon fire faster.
   */
  private trimCredit = 0;
  /**
   * For the telemetry log, since the last takeInputStats(): ticks run without a fresh frame
   * from this client (the last one was repeated; counted from its first frame on — before
   * that its game is still loading the match), frames dropped from a lasting backlog, and the
   * longest the queue got.
   */
  private inputStats = { starved: 0, trimmed: 0, queueMax: 0 };

  constructor(id: number, conn: Conn, now: number) {
    this.id = id;
    this.conn = conn;
    this.lastMessageAt = now;
    this.connectedAt = now;
    this.newSince = now;
    // ~60 input messages/s in play; the burst absorbs a few seconds of backlog after a hitch.
    this.msgBucket = new Bucket(120, 600, now);
    this.chatBucket = new Bucket(1 / 1.5, 3, now);
    this.statBucket = new Bucket(0.5, STAT_BURST, now);
    this.lobbyBucket = new Bucket(10, 20, now);
    this.statusBucket = new Bucket(1000 / STATUS_MIN_GAP_MS, 3, now);
  }

  /** Count a rate-limited message; true when the client keeps flooding (> `limit` in 5 s). */
  noteDrop(now: number, limit: number): boolean {
    this.dropped++;
    if (now - this.dropWindowAt > 5000) {
      this.dropWindowAt = now;
      this.dropWindow = 0;
    }
    return ++this.dropWindow > limit;
  }

  send(m: ServerMessage): void {
    this.sendRaw(encode(m));
  }

  sendRaw(s: string): void {
    if (this.state === 'closed') return;
    this.bytesSent += s.length;
    this.messagesSent++;
    try {
      this.conn.send(s);
    } catch {
      /* socket already gone; the close handler cleans up */
    }
  }

  close(code: number, reason: string): void {
    if (this.state === 'closed') return;
    this.state = 'closed';
    try {
      this.conn.close(code, reason.slice(0, 100));
    } catch {
      /* ignore */
    }
  }

  /**
   * Its match is over and it stays connected (issue #20: back to the lobby or the room list):
   * no robot, and the input queue starts afresh, since the next match's frames count from 1 again.
   */
  endMatch(): void {
    this.robotId = null;
    this.left = false;
    this.queue = [];
    this.lastQueuedSeq = -1;
    this.last = emptyInput();
    this.debt = 0;
    this.backlogTicks = 0;
    this.trimCredit = 0;
    this.ackSeq = 0;
    this.lastViewTick = undefined; // the next match's ticks count from 0 again
    this.inputStats = { starved: 0, trimmed: 0, queueMax: 0 };
    this.autopilot = false;
    this.afkWarned = false;
    this.activity = new ActivityTracker();
    this.wasActive = false;
  }

  /**
   * Issue #25: whether any frame the sim consumed since the last call was meaningful input
   * (seats.ts ActivityTracker), and start again. Repeated frames (a stalled or hidden page) never count.
   */
  takeActivity(): boolean {
    const a = this.wasActive;
    this.wasActive = false;
    return a;
  }

  /** A frame from the queue was consumed (simulated, skipped as owed or trimmed). */
  private consumed(f: InputFrame): void {
    if (this.activity.note(f)) this.wasActive = true;
  }

  /**
   * Issue #56: an `in` message arrived at room sim tick `at` (fractional). Its echo `k` (the newest
   * snapshot tick the client had) is a round-trip sample; each frame's view tick is clamped to
   * what that round trip allows (shared/lagComp.ts clampViewTick), in place, before queueing.
   */
  admitViewTicks(frames: InputFrame[], at: number, k: number | undefined): void {
    if (k !== undefined && k <= at) this.rtt.add(at - k);
    for (const f of frames) {
      const v = clampViewTick(f.viewTick, at, this.rtt.ticks, this.lastViewTick);
      if (v === undefined) delete f.viewTick;
      else f.viewTick = this.lastViewTick = v;
    }
  }

  /** Issue #56: frames that arrived with no match to time them against keep no view tick. */
  queueWithoutViewTicks(frames: InputFrame[]): void {
    for (const f of frames) delete f.viewTick;
    this.queueInputs(frames);
  }

  /** Queue clamped frames from an `in` message (older / repeated seqs are ignored). */
  queueInputs(frames: InputFrame[]): void {
    for (const f of frames) {
      if (f.seq <= this.lastQueuedSeq) continue;
      this.lastQueuedSeq = f.seq;
      this.queue.push(f);
    }
    if (this.queue.length > MAX_INPUT_QUEUE) this.queue.splice(0, this.queue.length - MAX_INPUT_QUEUE);
  }

  /**
   * Input seq the sim has covered, sent back in every snapshot: the last frame consumed plus
   * the ticks already simulated with a repeated frame (client seqs are consecutive), so the
   * client replays exactly the frames the server has not simulated yet.
   */
  get coveredSeq(): number {
    return this.ackSeq + (this.last.seq ? this.debt : 0);
  }

  get queuedInputs(): number {
    return this.queue.length;
  }

  /**
   * Issue #153: the room dropped `n` overdue ticks while this pilot flew: real time its frames
   * stand for that the match did not run. A later trim of its backlog may count that much on its weapons.
   */
  noteDroppedTicks(n: number): void {
    this.trimCredit = Math.min(MAX_INPUT_QUEUE, this.trimCredit + n);
  }

  /** The input figures gathered since the last call (and start again from zero). */
  takeInputStats(): { starved: number; trimmed: number; queueMax: number } {
    const s = this.inputStats;
    this.inputStats = { starved: 0, trimmed: 0, queueMax: 0 };
    return s;
  }

  /**
   * The frame for this tick: the next queued one, or (queue empty: late packet or a client
   * frame hitch) the last frame repeated with its edge-triggered parts cleared. Every repeat
   * stands in for the client frame that should have been there, so when late frames arrive
   * that many are consumed at once without simulating them again: one server tick per
   * client frame, which keeps the client's prediction (replay after `ack`) in step.
   * One frame is consumed per tick, so sending faster than 60 frames/s never speeds a robot
   * up; a backlog beyond MAX_INPUT_BACKLOG that lasts BACKLOG_GRACE_TICKS is trimmed (oldest
   * dropped, their presses carried) to keep latency bounded. Issue #153: the next frame also
   * carries the trimmed frames' time (`trimmedTicks`, at most the ticks the room dropped meanwhile:
   * noteDroppedTicks), which the weapons count on their cooldowns, so a carried trigger pull does
   * not land inside a cooldown the client had already seen run out.
   */
  nextInput(robot: Robot | undefined): InputFrame {
    // Frames that are skipped (owed for repeated ticks, or trimmed from a backlog) still pass
    // on their key presses and trigger pulls: a weapon toggle, or a short tap of a fire
    // button, would otherwise be lost (the client already showed that shot — Stage 7
    // follow-up: rounds shown must equal rounds fired).
    let carryToggle = 0;
    let carryL = false;
    let carryR = false;
    const skip = (owed: InputFrame): void => {
      this.consumed(owed);
      if (owed.weaponToggle) carryToggle = owed.weaponToggle;
      carryL ||= owed.fireL;
      carryR ||= owed.fireR;
    };
    while (this.debt > 0 && this.queue.length) {
      const owed = this.queue.shift()!;
      this.debt--;
      this.ackSeq = owed.seq;
      this.last = owed;
      skip(owed);
    }
    this.inputStats.queueMax = Math.max(this.inputStats.queueMax, this.queue.length);
    this.trimCredit = Math.min(this.trimCredit, this.queue.length);
    this.backlogTicks = this.queue.length > MAX_INPUT_BACKLOG ? this.backlogTicks + 1 : 0;
    let trimmedTicks = 0;
    if (this.backlogTicks > BACKLOG_GRACE_TICKS) {
      const dropped = this.queue.splice(0, this.queue.length - 2);
      this.inputStats.trimmed += dropped.length;
      for (const d of dropped) skip(d);
      // Issue #153: their time counts on the weapons' cooldowns, as far as the room fell behind real time.
      trimmedTicks = Math.min(dropped.length, this.trimCredit);
      this.trimCredit -= trimmedTicks;
      this.backlogTicks = 0;
    }
    const carry = (f: InputFrame): InputFrame => {
      if (!carryToggle && !carryL && !carryR && !trimmedTicks) return f;
      return { ...f, weaponToggle: f.weaponToggle || carryToggle, fireL: f.fireL || carryL, fireR: f.fireR || carryR, ...(trimmedTicks ? { trimmedTicks } : {}) };
    };
    const f = this.queue.shift();
    if (f) {
      this.consumed(f);
      this.last = f;
      this.ackSeq = f.seq;
      return carry(f);
    }
    if (this.last.seq) {
      this.inputStats.starved++;
      this.debt = Math.min(MAX_INPUT_DEBT, this.debt + 1);
    }
    const aimYaw = this.last.seq ? this.last.aimYaw : (robot?.aimYaw ?? 0);
    const aimPitch = this.last.seq ? this.last.aimPitch : (robot?.aimPitch ?? 0);
    // issue #56: the frame a repeat stands in for would have been drawn one tick later per repeat
    const viewTick = this.last.viewTick === undefined ? undefined : this.last.viewTick + this.debt;
    return carry({ ...this.last, aimYaw, aimPitch, weaponToggle: 0, viewTick });
  }
}
