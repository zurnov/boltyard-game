// Issue #53: the seam between the main thread and a room whose match runs in a worker thread.
//
// The main thread keeps the sockets, the lobby, accounts, parties, presence and SQLite; a room's
// match (World, bots, ticks, seats, the per-client snapshot feed) runs in its own worker
// (server/roomWorker.ts → RoomRunner), a real Room there whose clients are stand-ins: what a
// stand-in sends goes back to the main thread as text, already encoded per client, and the main
// thread writes it to that client's socket unchanged.
//
//   main → worker   one batch (ToRoom[]) per loop pass at most: init, input frames, commands (a
//                   pilot left, rejoined, loaded…), and `advance` (time passed; the sockets' backlog)
//   worker → main   one FromRoom per batch it worked through: text for clients, logs, telemetry,
//                   the finished match, tick costs, and what changed of the match the main thread
//                   mirrors to answer the server's questions at once (MatchMirror)
//
// Every message is plain data (structured clone). The main thread drives the worker's clock: time
// only passes in `advance`, and the worker works through its batches in order, so the same
// messages give the same match as a Room on the main thread (tests/roomWorker.test.ts).

import type { LobbyState, RoomKind } from '../src/shared/net/lobby';
import type { ClientMessage, MatchConfig } from '../src/shared/net/protocol';
import type { InputFrame, RobotId, Team } from '../src/shared/types';
import type { FinishedMatch } from './matchResult';
import type { LagSummary } from './metrics';
import type { RoomState, RoomStats } from './Room';
import type { TelemetryRecord } from './telemetry';
import type { JoinRequest } from './validate';

/** What the worker's stand-in for a client starts with. */
export interface ClientInit {
  id: number;
  join: JoinRequest;
  lastDevice: 'kbm' | 'pad' | null;
  rttMs: number | null;
}

/**
 * Test hooks (never set by the server): from tick `throwAtTick` a tick throws; from `exitAtTick`
 * the worker thread stops dead; from `sleepAtTick`, one tick a second holds the thread for
 * `sleepMs` (a stand-in for a 200 ms bot route plan).
 */
export interface RoomFaults {
  throwAtTick?: number;
  exitAtTick?: number;
  sleepMs?: number;
  sleepAtTick?: number;
}

export interface RoomInit {
  id: string;
  kind: RoomKind;
  seed: number;
  createdAt: number;
  /** The lobby's options (its LobbyModel is rebuilt with them) and its state when the match starts. */
  modes: readonly string[];
  maps: readonly string[];
  lobby: LobbyState;
  clients: ClientInit[];
  /** Main-thread monotonic ms (every `now` the worker gets is on the main thread's clock). */
  now: number;
  /** Wall clock ms (the match record's times). */
  wall: number;
  /** The main thread's performance.timeOrigin (the worker's clock is put on the main thread's). */
  timeOrigin: number;
  /** Write `room` / `match` telemetry records (the main thread has a telemetry log). */
  telemetry: boolean;
  faults?: RoomFaults;
}

export type ToRoom =
  | { t: 'init'; init: RoomInit }
  /** A client entering the running match (a rejoin or a takeover follows). */
  | { t: 'attach'; client: ClientInit }
  /** A pilot's frames (view ticks not yet clamped) and the message's snapshot echo `k` (issue #56: admitted in the worker). */
  | { t: 'in'; id: number; f: InputFrame[]; pad: boolean; device: 'kbm' | 'pad' | null; k?: number }
  /**
   * Time passed: `passes` are the elapsed ms of each main-thread loop pass (Room.update is called
   * once for each, as on the main thread), `elapsed` their sum; `buffered`: each client's bytes
   * not yet sent, [id, bytes]; `lag`: the main thread's event-loop delay (`room` telemetry).
   */
  | { t: 'advance'; elapsed: number; passes: number[]; wall: number; buffered: [number, number][]; lag?: LagSummary }
  | { t: 'remove'; id: number; why: 'left' | 'disconnected' | 'kicked'; now: number; awaySince: number }
  | { t: 'rejoin'; id: number; resume?: string; now: number }
  /** `robot`: the bot the main thread picked (taken if it is still free). */
  | { t: 'backfill'; id: number; now: number; team?: Team; robot: RobotId }
  | { t: 'loaded'; id: number }
  | { t: 'callout'; id: number; m: Extract<ClientMessage, { t: 'callout' }> }
  /** The match is over (its end banner ran): last telemetry window, then `done`. */
  | { t: 'wrapUp' }
  | { t: 'close'; reason: string; code: number }
  /** Answered with `synced: n` once everything before it is worked through (tests, benchmarks). */
  | { t: 'sync'; n: number };

/** The robots GET /status lists. */
export interface StatusRobot {
  id: RobotId;
  name: string;
  team: Team;
  alive: boolean;
  piloted: boolean;
  pos: number[];
}

/** What the main thread mirrors of a match running in a worker. */
export interface MatchMirror {
  state: RoomState;
  tick: number;
  phase: string | null;
  /** The match's first tick (traffic per second). */
  startTick: number;
  lobby: LobbyState;
  config: MatchConfig | null;
  matchId: string | null;
  /** The match's clients as the worker sees them. */
  clients: { id: number; robotId: RobotId | null; left: boolean; autopilot: boolean; match: boolean }[];
  /** [robot, client id] while a human flies it. */
  pilots: [RobotId, number][];
  pad: RobotId[];
  /** Issue #25: claims on robots; `resume` is the hex SHA-256 of the pilot's resume token. */
  claims: { robot: RobotId; member: number; accountId: string | null; resume: string; droppedAt: number | null }[];
  teams: [RobotId, Team][];
  /** Issue #25: whether the match takes players now, and the living bots no human flies; null: it takes nobody. */
  backfill: BackfillFacts | null;
  /** Issue #39: the account of every seat of the match (null: a guest's), until it is settled. */
  seats: (string | null)[];
  settled: boolean;
  /** The match is over and its end banner has run (GameServer ends it). */
  finished: boolean;
  /** About once a second: the match as it stands, as a draw (pays an abort, issue #39, and the owed tally, #118). */
  tally: FinishedMatch | null;
  /** About once a second: the robots for GET /status. */
  robots: StatusRobot[];
}

/** Issue #25: what a takeover is decided from. */
export interface BackfillFacts {
  open: boolean;
  bots: { id: RobotId; team: Team; durability: number }[];
}

export interface FromRoom {
  /** What changed of the mirror (applied before anything else in the message). */
  mirror?: Partial<MatchMirror>;
  /** Text for clients: [client id, text], in order. */
  out?: [number, string][];
  logs?: string[];
  telemetry?: TelemetryRecord[];
  /** Issue #39: the match ended (or stopped early): for the records and the rewards. */
  matchEnd?: FinishedMatch;
  /** Ticks run: each one's cost (ms), overdue ones dropped, and the room's figures since. */
  ticks?: { ms: number[]; dropped: number; stats: RoomStats };
  /** The match is ready (`start` has gone out to its pilots). */
  started?: true;
  /** The room threw (while starting, or in a tick): it is over. */
  crash?: { message: string; stack: string };
  /** A rejoin or takeover the main thread let in could not be done here after all. */
  seatFailed?: { id: number; error: string }[];
  /** wrapUp or close is done: the worker may go. */
  done?: true;
  synced?: number;
}

/** What the main thread posts: a numbered batch of messages, in the order they happened. */
export interface RoomBatch {
  n: number;
  msgs: ToRoom[];
}

/**
 * What the worker posts: its answer to batch `n` (null: news between batches, a match ready after
 * its start), and when its next tick falls due (ms after the time it was given so far; null: none
 * due, e.g. while it waits for its pilots to load), so the main thread sends time when it matters.
 */
export interface RoomReply extends FromRoom {
  n: number | null;
  due: number | null;
}
