// One online room: a lobby (src/shared/net/lobby.ts: seats, settings, host, presets), then
// one authoritative match. Quick-play rooms fill on a countdown; custom rooms start when
// their host says so. The room runs the shared sim World at a fixed 60 Hz, feeds it the
// humans' InputFrames (one per tick from each player's queue) and bot inputs for everyone
// else, and sends every client a world-state delta + the sim events 20 times a second: its
// team's view (issue #40, sim/netView.ts) as a delta from the state it holds (one chain per team
// while every socket keeps up; issue #136: a backed-up socket skips snapshots and catches up
// later, snapshotFeed.ts), and the events cut for that team (issue #131).
//
// Issue #53: given a room host (GameServer's ROOM_WORKERS), the match runs in a worker thread
// instead: a Room there (server/RoomRunner.ts) with stand-ins for the clients, this one keeping
// the lobby, the sockets and a mirror of the match (claims, pilots, teams…) to answer the server
// at once. The methods below say where they work on that mirror (`this.remote`).

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { CalloutBoard, clampCalloutPos } from '../src/shared/callouts';
import { calloutRequest } from '../src/sim/callouts';
import { COUNTDOWN_TIME, DT } from '../src/shared/constants';
import { percentile } from '../src/shared/math';
import { robotRank, sameBuild } from '../src/shared/loadout';
import { diffViews, newDiffMemo, quantize, type Patch } from '../src/shared/net/delta';
import { LobbyModel, TEAMS, type LobbySettings, type Result, type RoomKind, type RoomSummary, type SeatRobot } from '../src/shared/net/lobby';
import { quickLobbyMs } from '../src/shared/net/playNights';
import { LOAD_WAIT_MS, ROBOT_LOCKED_MESSAGE, TICKS_PER_SNAPSHOT, type ClientMessage, type MatchConfig, type ServerMessage, type TickEvents } from '../src/shared/net/protocol';
import { AFK_HANDOFF_SECONDS, AFK_WARN_SECONDS, afkVerdict, BACKFILL_SECONDS, backfillOpen, backfillSeat, rejoinMsLeft } from '../src/shared/net/seats';
import { Rng } from '../src/shared/rng';
import type { Difficulty, InputFrame, Loadout, PlayerSpec, RobotId, Team } from '../src/shared/types';
import { BotController } from '../src/sim/ai/BotBrain';
import { buildBotTeam } from '../src/sim/ai/roster';
import type { Robot } from '../src/sim/Robot';
import { BattleTally } from '../src/sim/tally';
import { CombatLedger, matchRobotStats, type HumanSeat, type MatchRobotStat } from './combatStats';
import { concealedFrom, concealedKey, eventsFor, netView, redact } from '../src/sim/netView';
import { World, type WorldSnapshot } from '../src/sim/World';
import type { Client } from './Client';
import { pilotBattleResult, type FinishedMatch } from './matchResult';
import type { TelemetryRecord } from './telemetry';
import { TickWindow, type LagSummary } from './metrics';
import { freshFeedFigures, holdEvents, snapshotSend, type SnapshotFeedFigures } from './snapshotFeed';
import { RemoteMatch } from './RemoteMatch';
import type { RoomHostFactory } from './roomHost';
import type { BackfillFacts, ClientInit, MatchMirror, StatusRobot, ToRoom } from './roomProtocol';

/** Issue #40: which view of the world a client is sent: its team's; null for a client with no team (none in a running match today). */
type ViewKey = Team | null;

/** Issue #136: what a client holds of the world (undefined: nothing yet, its next snapshot is full) and the recent events of the snapshots it skipped. */
interface Feed {
  base: WorldSnapshot | undefined;
  heldEvents: TickEvents[];
}
const newFeed = (base?: WorldSnapshot): Feed => ({ base, heldEvents: [] });

/** A new match id (MATCH_ID_RE): 96 random bits, URL-safe. */
export const newMatchId = (): string => randomBytes(12).toString('base64url');

/** A human's seat in the running match (issue #39): who flies it for the rewards, kept when they leave. */
interface MatchSeat {
  robotId: RobotId;
  /** The connection flying it (a rejoin on another connection takes this seat over, issue #25). */
  client: Client;
  name: string;
  accountId: string | null;
  team: Team;
  loadout: Loadout;
  rank: number;
  /** Mission counters from this robot's events while this seat had it (the browser keeps the same, sim/tally.ts). */
  tally: BattleTally;
  /** The robot's counters when this seat took it (zero at the start; a backfill pilot's start, issue #25). */
  base: Counters;
  /** Its counters when another pilot took the robot over (backfill after this pilot's claim lapsed); null while it is this seat's. */
  until: Counters | null;
}

/** A robot's running totals that a battle result is made of. */
interface Counters {
  damage: number;
  kills: number;
  objectiveActions: number;
  shotsFired: number;
  shotsHit: number;
}

const countersOf = (r: Robot): Counters => ({ damage: r.damageDealt, kills: r.kills, objectiveActions: r.objectiveActions, shotsFired: r.weapons.reduce((a, w) => a + w.shotsFired, 0), shotsHit: r.shotsHit });
const ZERO: Counters = { damage: 0, kills: 0, objectiveActions: 0, shotsFired: 0, shotsHit: 0 };

/** Issue #118: a tally's component and crate seed for a robot of a match (FNV-1a of both: the same for every tally of that robot). */
function tallySeed(matchId: string, robotId: RobotId): number {
  let h = 0x811c9dc5;
  for (const ch of `${matchId}#${robotId}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
  return h >>> 0;
}

/**
 * Ticks the match keeps running after it ends (end banner). Then GameServer ends the match
 * (issue #20): a custom room goes back to its lobby, a quick-play room closes and its players go
 * back to the room list (still connected, so Queue again is one click).
 */
const END_LINGER_TICKS = 180;

/** A custom lobby that has not started after this long is closed (its players go back to the browser). */
export const CUSTOM_LOBBY_MAX_MS = 60 * 60_000;

/** Bots use parts a player of this level could own (same rule as single-player, Game.ts). */
export function botPartLevelFor(playerLevel: number): number {
  return playerLevel + 3;
}

/** What a lobby seat shows of a player's robot (issue #19): name, rank and its parts without upgrade levels. */
export function seatRobot(l: Loadout): SeatRobot {
  const { upgrades: _upgrades, ...look } = l;
  return { name: l.name, rank: robotRank(l), look: JSON.parse(JSON.stringify(look)) as Loadout };
}

/** A `room` telemetry record this often (ticks): every 10 s of play. */
export const TELEMETRY_WINDOW_TICKS = 600;

export type RoomState = 'lobby' | 'starting' | 'running' | 'closed';

export interface RoomStats {
  ticks: number;
  tickMsTotal: number;
  tickMsMax: number;
  snapshots: number;
  /** Per snapshot, the largest message any client got (issue #40: teams' views can differ). */
  snapshotBytesTotal: number;
  snapshotBytesMax: number;
  /** Issue #132: overdue ticks dropped because the loop pass had spent its catch-up budget (GameServer). */
  ticksDropped: number;
  /** Issue #136, per client message: snapshots skipped for backed-up sockets, and the snapshot messages sent by kind. */
  feed: SnapshotFeedFigures;
}

const freshStats = (): RoomStats => ({ ticks: 0, tickMsTotal: 0, tickMsMax: 0, snapshots: 0, snapshotBytesTotal: 0, snapshotBytesMax: 0, ticksDropped: 0, feed: freshFeedFigures() });

/**
 * Issue #25: a human's claim on a robot in the running match. Only the digest of the pilot's resume
 * token is kept (the token itself is sent once, in that pilot's `start`, and never logged).
 */
interface Claim {
  /** The pilot's lobby member id (their client id when the claim was made). */
  member: number;
  accountId: string | null;
  resume: Buffer;
  /** When the pilot's connection dropped (a bot flies the robot meanwhile); null while connected. */
  droppedAt: number | null;
}

/** A dropped pilot's claim whose rejoin window has closed: the robot is a plain bot's now. */
const lapsed = (claim: Claim, now: number): boolean => claim.droppedAt !== null && rejoinMsLeft(claim.droppedAt, now) <= 0;

const digest = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest();
/** A new resume token: 144 random bits, URL-safe text. */
const newToken = (): string => randomBytes(18).toString('base64url');

/** Lobby commands a seated player may send (GameServer routes them here). */
export type LobbyCommand = Extract<ClientMessage, { t: 'team' | 'ready' | 'set' | 'preset' | 'bot' | 'move' | 'start' }>;

export class Room {
  readonly id: string;
  readonly kind: RoomKind;
  /** This match's seed (a custom room gets a new one for each match, backToLobby). */
  seed: number;
  readonly lobby: LobbyModel;
  state: RoomState = 'lobby';
  /** Clients in join order (lobby) / still connected (match). */
  clients: Client[] = [];
  readonly createdAt: number;
  /** Issue #127: when a player's connection last dropped out of the lobby (when they were last heard); null: nobody's has. */
  lastDropAt: number | null = null;
  /** Quick play: the start (issue #82: later during a play night, quickDeadline); custom: when the lobby gives up waiting (CUSTOM_LOBBY_MAX_MS). */
  lobbyDeadline: number;
  /** Quick play: the usual countdown (LOBBY_SECONDS), ms. */
  private readonly lobbyMs: number;
  /** Issue #82: quick play opened during a play night: its countdown waits longer while few humans are queued (playNights.ts quickLobbyMs). */
  private readonly playNight: boolean;
  /** Custom: the host pressed Start (GameServer.update starts the match). */
  startRequested = false;
  world: World | null = null;
  config: MatchConfig | null = null;
  private bots: BotController | null = null;
  /** Callouts of this match (shared/callouts.ts rules, sim time). */
  private callouts = new CalloutBoard();
  /** Robot id -> client while a human flies it. */
  private pilots = new Map<RobotId, Client>();
  /** Issue #25: robot id -> the human with a claim on it (connected, or dropped and inside the rejoin window). */
  private claims = new Map<RobotId, Claim>();
  /** Issue #40: per view (a team, or null for no team), the last state sent on its delta chain. */
  private lastSent = new Map<ViewKey, WorldSnapshot>();
  /** The whole quantised world of the last snapshot (server-side only: views are cut from it). */
  private lastWorld: WorldSnapshot | null = null;
  /**
   * Issue #136: per client, the state it holds (the last one it was sent: its view's chain when
   * it is on it, an older one after skipped snapshots) and the events of the snapshots it skipped.
   */
  private feeds = new WeakMap<Client, Feed>();
  /** The match's robots' teams (fixed for the match), built at its first snapshot. */
  private robotTeams: Map<RobotId, Team> | null = null;
  /** The tick of the last snapshot sent (a rejoining pilot gets its team's view of it in full). */
  private lastSentTick = 0;
  /** Issue #25: the tick the match's active phase began (null before it): the backfill window counts from it. */
  private activeSince: number | null = null;
  private pendingEvents: TickEvents[] = [];
  private acc = 0;
  private endTick: number | null = null;
  private lastLobbyBroadcast = 0;
  /**
   * Issue #23, the start gate: ms left before the room stops waiting for its pilots' `loaded`
   * (null = not waiting: no match yet, or its countdown is running). The world does not tick meanwhile.
   */
  private loadWaitLeft: number | null = null;
  /** Robots whose pilot has sent `loaded` this match. */
  private loadedPilots = new Set<RobotId>();
  /** Pilots still loading when the wait ran out: a bot flies their robot until they send `loaded`. */
  private latePilots = new Map<RobotId, Client>();
  /** Bytes sent to each human during the match (logged when they leave or the room closes). */
  readonly traffic: { name: string; bytes: number; seconds: number }[] = [];
  private startTick = 0;
  /** Issue #68: robots whose pilot sent a controller-driven frame in this match (cleared at each start). */
  private readonly padUsers = new Set<RobotId>();
  readonly stats: RoomStats = freshStats();
  private readonly log: (s: string) => void;
  private readonly telemetry: ((r: TelemetryRecord) => void) | undefined;
  /** Tick times (ms) since the last `room` telemetry record. */
  private windowTickMs: number[] = [];
  /** Issue #52: the last 600 tick times (10 s of play), for /metrics; started afresh with each match's figures. */
  ticks = new TickWindow();
  /** Issue #52: the event-loop delay of the moment, for the `room` telemetry record (unset in most tests). */
  private readonly loopLag: (() => LagSummary) | undefined;
  /** Issue #39: the running match's id (MatchConfig.match), null between matches. */
  matchId: string | null = null;
  /** Issue #39: the running match's human seats by robot id. */
  private seats: MatchSeat[] = [];
  /** Issue #39: the running match has been handed to onMatchEnd (it ended, or stopped early). */
  private settled = false;
  /** Issue #83: what each robot of the running match did, for its `match` end telemetry record (null with telemetry off). */
  private combat: CombatLedger | null = null;
  /** Wall-clock start of the running match. */
  private startedAt = 0;
  private readonly clock: () => number;
  private readonly random: () => number;
  private readonly onMatchEnd: ((m: FinishedMatch) => void) | undefined;
  private readonly onTickMs: ((ms: number, inWorker: boolean) => void) | undefined;
  private readonly tickClock: () => number;
  /** Issue #53: where matches run (null: on this thread). */
  private readonly host: RoomHostFactory | null;
  /** Issue #53: the running match in its worker (null: none, or it runs here). */
  private remote: RemoteMatch | null = null;
  private readonly onSeatFailed: ((c: Client, error: string) => void) | undefined;
  /** Issue #53: the modes and maps the lobby offers (a worker rebuilds the lobby with them). */
  private readonly lobbyModes: readonly string[];
  private readonly lobbyMaps: readonly string[];
  private readonly perfNow: () => number;
  /** Issue #53: the running match's robots' teams, from the worker's mirror. */
  private remoteTeams = new Map<RobotId, Team>();
  /** Issue #53: overdue ticks the worker dropped since the last update (GameServer counts them). */
  private remoteDropped = 0;

  constructor(o: {
    id: string;
    kind: RoomKind;
    settings: LobbySettings;
    /** Modes and maps the host may pick. */
    modes: readonly string[];
    maps: readonly string[];
    /** Whether a mode can run on a map (the lobby never pairs one with a map it does not fit). */
    fits?: (mode: string, map: string) => boolean;
    seed: number;
    now: number;
    lobbyMs: number;
    /** Issue #82: a quick-play room opened during a play night (its countdown waits longer while few humans are queued). */
    playNight?: boolean;
    log: (s: string) => void;
    telemetry?: (r: TelemetryRecord) => void;
    /** Issue #52: the event-loop delay of the moment (GameServer's loopLag), put in each `room` telemetry record. */
    loopLag?: () => LagSummary;
    /** Issue #39: a finished match (or one stopped early), for the records and the rewards. */
    onMatchEnd?: (m: FinishedMatch) => void;
    /** Wall clock for the match record (default Date.now). */
    clock?: () => number;
    /** Seeds the server's component and crate rolls (default Math.random). */
    random?: () => number;
    /** Issue #51: each tick's cost (ms), for the server's tick histogram (/status); `inWorker` (issue #53): it ran in the room's worker. */
    onTickMs?: (ms: number, inWorker: boolean) => void;
    /** What times a tick's cost (default performance.now; tests give each tick a set cost). */
    tickClock?: () => number;
    /** Issue #53: run each match in a worker from this factory (default: on this thread). */
    host?: RoomHostFactory | null;
    /** Issue #53: a rejoin or takeover let in from the mirror could not be done in the worker after all (the client is out of the room again). */
    onSeatFailed?: (c: Client, error: string) => void;
    /** The clock `now` is on (default performance.now; a room worker's is put on the main thread's, issue #53). */
    perfNow?: () => number;
  }) {
    this.perfNow = o.perfNow ?? (() => performance.now());
    this.onTickMs = o.onTickMs;
    this.host = o.host ?? null;
    this.onSeatFailed = o.onSeatFailed;
    this.lobbyModes = o.modes;
    this.lobbyMaps = o.maps;
    this.tickClock = o.tickClock ?? (() => performance.now());
    this.onMatchEnd = o.onMatchEnd;
    this.clock = o.clock ?? Date.now;
    this.random = o.random ?? Math.random;
    this.id = o.id;
    this.kind = o.kind;
    this.seed = o.seed;
    this.createdAt = o.now;
    this.lobbyDeadline = o.now + (o.kind === 'quick' ? o.lobbyMs : CUSTOM_LOBBY_MAX_MS);
    this.lobbyMs = o.lobbyMs;
    this.playNight = o.kind === 'quick' && !!o.playNight;
    this.log = o.log;
    this.telemetry = o.telemetry;
    this.loopLag = o.loopLag;
    const firstTeam: Team = new Rng(this.seed ^ 0x6a09e667).next() < 0.5 ? 'red' : 'blue';
    this.lobby = new LobbyModel({ kind: o.kind, settings: o.settings, modes: o.modes, maps: o.maps, firstTeam, fits: o.fits });
  }

  get mode(): string {
    return this.lobby.settings.mode;
  }

  get map(): string {
    return this.lobby.settings.map;
  }

  get humanCount(): number {
    return this.clients.length;
  }

  get open(): boolean {
    return this.state === 'lobby' && !this.lobby.full;
  }

  // ---------------------------------------------------------------- lobby

  /**
   * Seat a client (it has passed hello). Refused when the room is full or has started. `team`
   * (issue #121): with their party (LobbyModel.addHuman), else the team with fewer players.
   */
  join(c: Client, now: number, team?: Team): Result {
    if (this.state !== 'lobby') return { ok: false, error: 'That match has already started — joining a running match is not allowed' };
    const r = this.lobby.addHuman({ id: c.id, name: c.join!.name, level: c.join!.level, verified: c.join!.verified, robot: seatRobot(c.join!.loadout), pad: c.join!.input === 'pad' }, team);
    if (!r.ok) return r;
    this.clients.push(c);
    c.room = this;
    c.state = 'lobby';
    this.broadcastLobby(now);
    return r;
  }

  /**
   * A client left (disconnect, `leave`, or the host removed it). In a match a bot takes over its
   * robot; a dropped connection keeps the pilot's claim for REJOIN_GRACE_MS (issue #25), leaving
   * on purpose gives it up. Issue #127: a connection dropping out of a lobby notes when
   * (`awaySince`, when it was last heard; default now), so the lobby is held for its reconnect even
   * if everyone else leaves meanwhile.
   */
  remove(c: Client, why: 'left' | 'disconnected' | 'kicked', now: number, awaySince = now): void {
    const i = this.clients.indexOf(c);
    if (this.remote) {
      // Issue #53: the worker's room does the rest (a bot takes over, the claim is kept or given up).
      if (this.state === 'starting' || why === 'disconnected') {
        if (i >= 0) this.clients.splice(i, 1);
        if (this.state !== 'starting') this.noteTraffic(c);
        c.room = null;
      }
      this.remote.post({ t: 'remove', id: c.id, why, now, awaySince });
      return;
    }
    if (this.state === 'lobby' || this.state === 'starting') {
      if (i >= 0) this.clients.splice(i, 1);
      c.room = null;
      if (this.state === 'lobby') {
        if (why === 'disconnected') this.lastDropAt = Math.max(this.lastDropAt ?? awaySince, awaySince);
        const wasHost = this.lobby.host === c.id;
        this.lobby.removeHuman(c.id);
        const host = this.lobby.host !== null ? this.lobby.member(this.lobby.host) : undefined;
        if (wasHost && host) this.broadcast({ t: 'sys', text: `${host.name} is now the host` });
        this.broadcastLobby(now);
      }
      return;
    }
    if (why === 'disconnected' && i >= 0) {
      this.clients.splice(i, 1);
      this.noteTraffic(c);
    }
    // Issue #23: a pilot who never finished loading (a bot already flies the robot) leaves like any other.
    if (c.robotId !== null && this.latePilots.get(c.robotId) === c) {
      this.latePilots.delete(c.robotId);
      this.pilots.set(c.robotId, c);
    }
    // Left the battle earlier (a bot finished it for them): nothing to come back to.
    const gaveUp = c.left;
    if (c.robotId !== null && this.pilots.get(c.robotId) === c) this.botTakeover(c, why === 'disconnected' ? 'disconnected' : 'left');
    const claim = c.robotId !== null ? this.claims.get(c.robotId) : undefined;
    if (claim && claim.member === c.id) {
      if (why === 'disconnected' && !gaveUp) claim.droppedAt = now;
      else this.claims.delete(c.robotId!);
    }
    if (why === 'disconnected') c.room = null;
    // The room no longer waits for someone who has gone.
    if (this.loadWaitLeft !== null) this.loadProgress();
  }

  /**
   * Issue #25: a pilot whose connection dropped takes their robot back — matched by account, or by
   * the resume token their `start` carried — within the rejoin window, while the robot is not
   * flown by anyone else. Null when there is no such claim (the caller tries other ways in).
   */
  rejoin(c: Client, resume: string | undefined, now: number): { ok: true; replaced: Client | null } | null {
    if (this.state !== 'running' || !(this.world || this.remote) || !c.join) return null;
    const token = resume ? digest(resume) : null;
    for (const [id, claim] of this.claims) {
      const mine = (claim.accountId !== null && claim.accountId === c.join.accountId) || (token !== null && timingSafeEqual(token, claim.resume));
      if (!mine) continue;
      if (lapsed(claim, now)) {
        this.claims.delete(id);
        continue;
      }
      // Still connected as far as the server knows (a lost connection is noticed only after
      // SILENT_TIMEOUT_MS): the proof wins and the old connection is let go — the caller closes
      // it with SEAT_REPLACED_CODE, so that tab knows why and does not fight back.
      let replaced: Client | null = null;
      if (claim.droppedAt === null) {
        replaced = this.clients.find((x) => x.id === claim.member) ?? null;
        if (replaced) this.detach(replaced);
      }
      // The lobby knows the pilot by their old client id: after the match they keep that seat (#20).
      this.lobby.rekeyMember(claim.member, c.id);
      claim.member = c.id;
      claim.accountId = c.join.accountId;
      claim.droppedAt = null;
      // Issue #53: the worker's room finds the same claim (the mirror is how it stood) and seats them there.
      if (this.remote) this.seatRemote(c, id, { t: 'rejoin', id: c.id, ...(resume !== undefined ? { resume } : {}), now });
      else this.takeSeat(c, id, claim, 'rejoin');
      return { ok: true, replaced };
    }
    return null;
  }

  /** Issue #121: whether this pilot has a live claim on a robot here (rejoin would take it back); changes nothing. */
  hasClaim(c: Client, resume: string | undefined, now: number): boolean {
    if (this.state !== 'running' || !c.join) return false;
    const token = resume ? digest(resume) : null;
    for (const claim of this.claims.values()) {
      if (lapsed(claim, now)) continue;
      if ((claim.accountId !== null && claim.accountId === c.join.accountId) || (token !== null && timingSafeEqual(token, claim.resume))) return true;
    }
    return false;
  }

  /** Issue #127: whether `resume` is the resume token of the robot connection `c` flies in this running match. */
  holdsResume(c: Client, resume: string): boolean {
    if (this.state !== 'running' || c.robotId === null) return false;
    const claim = this.claims.get(c.robotId);
    return !!claim && claim.member === c.id && timingSafeEqual(digest(resume), claim.resume);
  }

  /** A client is out of the match without a word in the feed (its robot is about to be flown by its own pilot again). */
  private detach(c: Client): void {
    const i = this.clients.indexOf(c);
    if (i >= 0) this.clients.splice(i, 1);
    this.noteTraffic(c);
    if (c.robotId !== null && this.pilots.get(c.robotId) === c) this.pilots.delete(c.robotId);
    if (c.robotId !== null && this.latePilots.get(c.robotId) === c) this.latePilots.delete(c.robotId);
    c.left = true;
    c.room = null;
  }

  /**
   * Issue #25: a player arriving while the match is in its backfill window (seats.ts) takes over a
   * living bot that no human has a claim on, on the team with fewer humans; the room's `backfill`
   * setting can turn it off. Null when the match is not running; a refusal says why. `pick`
   * (issue #53): the bot the main thread chose from its mirror, taken while it is still free.
   */
  backfill(c: Client, now: number, team?: Team, pick?: RobotId): Result | null {
    if (this.state !== 'running' || !(this.world || this.remote) || !c.join) return null;
    if (this.lobby.settings.backfill === false) return { ok: false, error: 'This room takes no players once its match has started' };
    const facts = this.backfillFacts();
    if (!facts) return null;
    if (!facts.open) return { ok: false, error: `That match is past its first ${BACKFILL_SECONDS} s — joining it is not allowed` };
    const { free, humans } = this.freeBots(now, facts);
    // Issue #121: `team` = the party's team (it was placed where k bots were free).
    const id = pick !== undefined && free.some((b) => b.id === pick) ? pick : backfillSeat(free, humans, team);
    if (id === null) return { ok: false, error: 'No bot seat to take over in that match right now' };
    const side = free.find((b) => b.id === id)!.team;
    // Seated in the lobby on that team, for after the match (issue #20); a full lobby leaves them out.
    this.lobby.addLate({ id: c.id, name: c.join.name, level: c.join.level, verified: c.join.verified, robot: seatRobot(c.join.loadout), pad: c.join.input === 'pad' }, side);
    const claim: Claim = { member: c.id, accountId: c.join.accountId, resume: Buffer.alloc(32), droppedAt: null };
    this.claims.set(id, claim);
    // Issue #53: the worker's room takes the same bot (unless it fell meanwhile) and seats them there.
    if (this.remote) this.seatRemote(c, id, { t: 'backfill', id: c.id, now, ...(team ? { team } : {}), robot: id });
    else this.takeSeat(c, id, claim, 'late');
    return { ok: true };
  }

  /**
   * Issue #25: whether the running match takes players now (its backfill window), and its living
   * bots that no human flies; null when there is no match to take over in (or the room's
   * `backfill` setting is off). From the mirror when the match runs in a worker (issue #53).
   */
  backfillFacts(): BackfillFacts | null {
    if (this.state !== 'running' || this.lobby.settings.backfill === false) return null;
    if (this.remote) return this.remote.mirror.backfill;
    const world = this.world;
    if (!world || !this.bots) return null;
    const activeSecs = this.activeSince === null ? 0 : (world.tick - this.activeSince) * DT;
    const bots = world.robots.filter((r) => r.alive && !this.pilots.has(r.id) && this.bots!.has(r.id)).map((r) => ({ id: r.id, team: r.team, durability: r.durabilityFraction() }));
    return { open: backfillOpen(world.mode.phase, activeSecs), bots };
  }

  /** Issue #25: the living bots nobody has a claim on, and the humans (claims) per team; lapsed claims are dropped on the way. */
  private freeBots(now: number, facts: BackfillFacts): { free: BackfillFacts['bots']; humans: Record<Team, number> } {
    const humans: Record<Team, number> = { red: 0, blue: 0 };
    const claimed = new Set<RobotId>();
    for (const [id, claim] of this.claims) {
      // A dropped pilot whose window has closed has no claim any more.
      if (lapsed(claim, now)) {
        this.claims.delete(id);
        continue;
      }
      claimed.add(id);
      const t = this.robotTeam(id);
      if (t) humans[t]++;
    }
    return { free: facts.bots.filter((b) => !claimed.has(b.id)), humans };
  }

  /**
   * Issue #121: what a party could take over in this running match (#25 backfill): free bots and
   * humans per team, or null when the match takes nobody now (not running, past its window, off).
   */
  backfillOffer(now: number): { free: Record<Team, number>; humans: Record<Team, number> } | null {
    const facts = this.backfillFacts();
    if (!facts?.open) return null;
    const { free, humans } = this.freeBots(now, facts);
    const count = (t: Team): number => free.filter((b) => b.team === t).length;
    return { free: { red: count('red'), blue: count('blue') }, humans };
  }

  /** Issue #25: a dropped pilot may still come back (their rejoin window is open). */
  awaitingRejoin(now: number): boolean {
    for (const claim of this.claims.values()) if (claim.droppedAt !== null && !lapsed(claim, now)) return true;
    return false;
  }

  /**
   * Issue #53: a rejoin or takeover decided here from the mirror. The worker's room seats the
   * client (`start`, its view in full, the line in the feed) and the mirror follows.
   */
  private seatRemote(c: Client, id: RobotId, seat: Extract<ToRoom, { t: 'rejoin' | 'backfill' }>): void {
    if (!this.clients.includes(c)) this.clients.push(c);
    c.room = this;
    c.state = 'match';
    c.robotId = id;
    c.left = false;
    c.autopilot = false;
    c.bytesAtStart = c.bytesSent;
    this.remote!.post({ t: 'attach', client: clientInit(c) });
    this.remote!.post(seat);
  }

  /** Issue #53: the worker's room could not seat a client let in from the mirror after all: it is out of this room again. */
  private seatFailed(id: number, error: string): void {
    const c = this.clients.find((x) => x.id === id);
    if (!c) return;
    this.clients.splice(this.clients.indexOf(c), 1);
    c.room = null;
    c.robotId = null;
    this.log(`[room ${this.id}] ${c.join?.name ?? 'a pilot'} could not be seated in the match after all: ${error}`);
    this.onSeatFailed?.(c, error);
  }

  /** A robot's team in the running match (here, or from the worker's mirror). */
  private robotTeam(id: RobotId): Team | null {
    if (this.world) return this.world.getRobot(id)?.team ?? null;
    return this.remoteTeams.get(id) ?? null;
  }

  /**
   * A human takes over robot `id` mid-match (issue #25): the bot stops flying it and the client
   * gets `start` (with a fresh resume token) and then the last snapshot in full, so it can build
   * its mirror World and follow the stream of deltas from there.
   */
  private takeSeat(c: Client, id: RobotId, claim: Claim, how: 'rejoin' | 'late'): void {
    const world = this.world!;
    const r = world.getRobot(id)!;
    // Issue #23's late-loader path: the bot flies the robot until this client's `loaded` (its
    // mirror World takes seconds to build), and the seat never holds the room's countdown.
    if (this.bots && !this.bots.has(id)) this.bots.add(id, r.isBot ? r.difficulty : 'normal', r.team, r.isBot ? r.botStyle : undefined);
    this.latePilots.set(id, c);
    if (!this.clients.includes(c)) this.clients.push(c);
    c.room = this;
    c.state = 'match';
    c.robotId = id;
    c.left = false;
    c.idleSince = world.tick;
    c.bytesAtStart = c.bytesSent;
    this.seatFor(c, r, how);
    const token = newToken();
    claim.resume = digest(token);
    c.send({ t: 'start', robotId: id, config: this.config!, resume: token, kind: this.kind, ...(how === 'rejoin' ? { rejoin: true as const } : { late: true as const }) });
    // Where the start gate stands (issue #23): its loading screen goes once it reads `go`. Still
    // waiting, the go and the first, full snapshot reach it with everyone else's.
    const waiting = this.loadWaiting();
    if (this.loadWaitLeft !== null) c.send({ t: 'loading', ready: [...this.loadedPilots].filter((x) => this.pilots.has(x)).sort((a, b) => a - b), waiting, secondsLeft: Math.max(0, Math.ceil(this.loadWaitLeft / 1000)), go: false });
    else c.send({ t: 'loading', ready: [...this.pilots.keys()].sort((a, b) => a - b), waiting: [], secondsLeft: 0, go: true });
    // Its team's view (issue #40): that view's last state on its chain if anyone is on it (its
    // deltas then serve this client too), else cut from the last snapshot. Its next snapshot is
    // a delta from it (issue #136), or in full when there was nothing to send yet.
    const view = this.viewOf(c);
    const state = this.lastSent.get(view) ?? (this.lastWorld && this.robotTeams ? netView(this.lastWorld, view, this.robotTeams) : undefined);
    if (state) c.sendRaw(`{"t":"snap","k":${this.lastSentTick},"a":${c.coveredSeq},"d":${JSON.stringify({ s: state })},"ev":[]}`);
    this.feeds.set(c, newFeed(state));
    const name = c.join?.name ?? r.name;
    const msg = how === 'rejoin' ? `${name} is back — rejoined the battle` : `${name} joined the battle and takes over ${r.name}`;
    this.broadcast({ t: 'sys', text: msg });
    this.log(`[room ${this.id}] ${msg} (robot ${id})`);
  }

  /**
   * Issue #39, with #25: who a robot taken over mid-match counts for. A rejoin keeps its seat (the
   * same match, account and counters; only the connection is new), so the match pays it once. A
   * backfill pilot gets a seat of their own that counts from the takeover on; a seat that had the
   * robot before (a pilot whose rejoin window closed) keeps what it did until then.
   */
  private seatFor(c: Client, r: Robot, how: 'rejoin' | 'late'): void {
    const open = this.seats.filter((s) => s.robotId === r.id && s.until === null);
    if (how === 'rejoin' && open.length) {
      for (const s of open) s.client = c;
      return;
    }
    const now = countersOf(r);
    for (const s of open) s.until = now;
    const j = c.join!;
    this.seats.push({ robotId: r.id, client: c, name: j.name, accountId: j.accountId ?? null, team: r.team, loadout: r.loadout, rank: robotRank(r.loadout), tally: new BattleTally(), base: now, until: null });
  }

  /** Take every client out of the lobby without closing their sockets (the lobby is closing; they go back to browsing). */
  release(): Client[] {
    const out = this.clients;
    this.clients = [];
    for (const c of out) c.room = null;
    return out;
  }

  /** A seated player's lobby command. The caller answers a refusal with `denied`. */
  command(c: Client, m: LobbyCommand, now: number): Result {
    if (this.state !== 'lobby') return { ok: false, error: 'The match is starting' };
    const L = this.lobby;
    let r: Result;
    switch (m.t) {
      case 'team':
        r = L.setTeam(c.id, m.team);
        break;
      case 'ready':
        r = L.kind === 'custom' ? L.setReady(c.id, m.ready) : { ok: false, error: 'Quick play starts on its own' };
        break;
      case 'set':
        r = L.applySettings(c.id, m.settings);
        break;
      case 'preset':
        r = L.applyPreset(c.id, m.id);
        break;
      case 'bot': {
        const skill = (m.skill ?? 'normal') as Difficulty;
        if (m.op === 'add') r = L.addBot(c.id, m.team, skill);
        else if (m.index === undefined) r = { ok: false, error: 'Which bot?' };
        else if (m.op === 'remove') r = L.removeBot(c.id, m.team, m.index);
        else r = L.setBotSkill(c.id, m.team, m.index, skill);
        break;
      }
      case 'move':
        r = L.movePlayer(c.id, m.player, m.team);
        break;
      case 'start': {
        const why = L.startBlocker(c.id);
        r = why ? { ok: false, error: why } : { ok: true };
        if (r.ok) this.startRequested = true;
        break;
      }
    }
    if (r.ok) this.broadcastLobby(now);
    return r;
  }

  /**
   * A seated player brings another robot (issue #19; `loadout` already checked by validate.ts).
   * Everyone's seat view shows it at once; in a custom room other parts or upgrade levels cost
   * the player their Ready (a repaint or a new name does not). The same robot again changes
   * nothing. Refused once the match is starting: its roster is built.
   */
  changeRobot(c: Client, loadout: Loadout, now: number): Result {
    if (this.state !== 'lobby') return { ok: false, error: ROBOT_LOCKED_MESSAGE };
    if (!c.join) return { ok: false, error: 'Not in this lobby' };
    if (JSON.stringify(loadout) === JSON.stringify(c.join.loadout)) return { ok: true };
    const r = this.lobby.setRobot(c.id, seatRobot(loadout), !sameBuild(loadout, c.join.loadout));
    if (!r.ok) return r;
    c.join.loadout = loadout;
    this.broadcastLobby(now);
    return r;
  }

  /**
   * A bot flies the pilot's robot from the next tick. 'idle' (issue #25): the pilot stays in the
   * match on autopilot, their inputs still read, and meaningful input takes the robot back.
   */
  private botTakeover(c: Client, why: 'left' | 'disconnected' | 'idle'): void {
    const id = c.robotId!;
    this.pilots.delete(id);
    const r = this.world?.getRobot(id);
    if (!r || !this.bots) return;
    if (!this.bots.has(id)) this.bots.add(id, r.isBot ? r.difficulty : 'normal', r.team, r.isBot ? r.botStyle : undefined);
    const name = c.join?.name ?? r.name;
    let msg: string;
    if (why === 'idle') {
      c.autopilot = true;
      c.send({ t: 'autopilot', on: true, why: 'idle' });
      msg = `${name} is idle — a bot takes over`;
    } else {
      c.left = true;
      msg = r.alive ? `${name} ${why === 'left' ? 'left the battle' : 'lost connection'} — a bot takes over` : `${name} ${why === 'left' ? 'left' : 'disconnected'}`;
    }
    this.broadcast({ t: 'sys', text: msg });
    this.log(`[room ${this.id}] ${msg}`);
  }

  /**
   * Issue #25, after each tick: AFK rules for every pilot with a claim (seats.ts). Idling only
   * counts in the active phase while the robot lives; a warning at AFK_WARN_SECONDS, a bot at
   * AFK_HANDOFF_SECONDS. A pilot on autopilot whose robot lives takes it back with meaningful input.
   * Changes take effect from the next tick, like any input.
   */
  private seatRules(world: World): void {
    const afkOn = this.lobby.settings.afk !== false;
    for (const c of this.clients) {
      const id = c.robotId;
      if (id === null || c.left || this.claims.get(id)?.member !== c.id) continue;
      const r = world.getRobot(id);
      const active = c.takeActivity();
      // Still loading (issue #23: a bot flies until `loaded`): not idle, just not here yet.
      const loading = this.latePilots.get(id) === c;
      if (!r || !r.alive || world.mode.phase !== 'active' || active || loading) {
        c.idleSince = world.tick;
        c.afkWarned = false;
        if (active && c.autopilot && r?.alive) this.handBack(c, id);
        continue;
      }
      if (c.autopilot || !afkOn) continue;
      const verdict = afkVerdict((world.tick - c.idleSince) * DT);
      if (verdict === 'handoff') this.botTakeover(c, 'idle');
      else if (verdict === 'warn' && !c.afkWarned) {
        c.afkWarned = true;
        c.send({ t: 'sys', text: `Move or a bot takes over in ${AFK_HANDOFF_SECONDS - AFK_WARN_SECONDS} s` });
      }
    }
  }

  /** An idle pilot is back (issue #25): the bot lets go and the pilot's frames drive the robot again. */
  private handBack(c: Client, id: RobotId): void {
    this.bots?.remove(id);
    this.pilots.set(id, c);
    c.autopilot = false;
    c.send({ t: 'autopilot', on: false });
    const msg = `${c.join?.name ?? 'A pilot'} took back control`;
    this.broadcast({ t: 'sys', text: msg });
    this.log(`[room ${this.id}] ${msg}`);
  }

  /** Issue #24: every connected pilot with their last reported round trip, [robot id, ms or null before the first] (the scoreboard's ping; a pilot missing has left); empty outside a match. */
  pilotPings(): [RobotId, number | null][] {
    if (this.state !== 'running') return [];
    return [...this.pilots].map(([id, c]) => [id, c.rttMs]);
  }

  /** Issue #68: a frame driven by a controller came from `c`: its robot is marked for the rest of the match. */
  notePad(c: Client): void {
    if (this.state === 'running' && c.robotId !== null && this.pilots.get(c.robotId) === c) this.padUsers.add(c.robotId);
  }

  /** Issue #68: robots whose pilot used a controller in this match (the scoreboard's mark); empty outside a match. */
  padRobots(): RobotId[] {
    return this.state === 'running' ? [...this.padUsers].sort((a, b) => a - b) : [];
  }

  isPiloted(id: RobotId): boolean {
    return this.pilots.has(id);
  }

  /** A human's bytes over the match so far, for the room's report (with a worker, issue #53: the main thread's count of what it sent them). */
  private noteTraffic(c: Client): void {
    if (!(this.world || this.remote) || !c.join) return;
    const start = this.remote ? this.remote.mirror.startTick : this.startTick;
    this.traffic.push({ name: c.join.name, bytes: c.bytesSent - c.bytesAtStart, seconds: (this.matchTick - start) * DT });
  }

  /** The running match's tick (0 without one). */
  get matchTick(): number {
    return this.world?.tick ?? this.remote?.mirror.tick ?? 0;
  }

  /** The running match's phase (null without one). */
  get matchPhase(): string | null {
    return this.world?.mode.phase ?? this.remote?.mirror.phase ?? null;
  }

  /** The match's robots as GET /status lists them (from the worker about once a second, issue #53). */
  statusRobots(): StatusRobot[] {
    if (this.remote) return this.remote.mirror.robots;
    return this.world?.robots.map((x) => ({ id: x.id, name: x.name, team: x.team, alive: x.alive, piloted: this.isPiloted(x.id), pos: x.pos.map((v) => Math.round(v * 100) / 100) })) ?? [];
  }

  /** Quick play: seconds left on the lobby countdown. Custom: null. */
  lobbyCountdown(now: number): number | null {
    if (this.kind !== 'quick') return null;
    return Math.max(0, Math.ceil((this.quickDeadline() - now) / 1000));
  }

  /** Quick play: when the countdown ends. Issue #82: during a play night it waits longer while fewer than 4 humans are queued. */
  private quickDeadline(): number {
    if (!this.playNight) return this.lobbyDeadline;
    return this.lobbyDeadline - this.lobbyMs + quickLobbyMs(this.lobbyMs, { playNight: true, humans: this.clients.length });
  }

  broadcastLobby(now: number): void {
    this.lastLobbyBroadcast = now;
    const countdown = this.lobbyCountdown(now);
    for (const c of this.clients) c.send({ t: 'lobby', lobby: this.lobby.view(c.id, this.id, countdown) });
  }

  /** The room as the lobby browser lists it (null when it is not listed). */
  summary(now: number): RoomSummary | null {
    if (this.state === 'closed' || !this.lobby.settings.listed) return null;
    return this.lobby.summary(this.id, this.state, this.state === 'lobby' ? this.lobbyCountdown(now) : null);
  }

  /** Lobby housekeeping: 'start' when the match should start now, 'expired' when a custom lobby waited too long. */
  lobbyUpdate(now: number): 'start' | 'expired' | null {
    if (this.state !== 'lobby') return null;
    if (this.kind === 'quick') {
      if (this.lobby.full || now >= this.quickDeadline()) return this.clients.length > 0 ? 'start' : null;
      if (now - this.lastLobbyBroadcast >= 1000) this.broadcastLobby(now);
      return null;
    }
    if (this.startRequested) return 'start';
    return now >= this.lobbyDeadline ? 'expired' : null;
  }

  // ---------------------------------------------------------------- match

  /**
   * The match roster from the lobby's seats: per team (red first) its humans in seat order,
   * then the bots the host placed (their own skills), then bots for the empty seats (the fill
   * skill; none when fill is off). Bots are rank-matched to the humans' robots.
   */
  buildPlayers(): { players: PlayerSpec[]; humanAt: Map<number, Client> } {
    const plan = this.lobby.rosterPlan();
    const seated = this.clients.filter((c) => this.lobby.teamOf(c.id) !== null);
    const humans = seated.map((c) => c.join!);
    const rank = Math.max(1, Math.min(7, Math.round(humans.reduce((a, h) => a + robotRank(h.loadout), 0) / Math.max(1, humans.length))));
    const maxLevel = humans.reduce((a, h) => Math.max(a, h.level), 1);
    const teamSize = this.lobby.settings.teamSize;
    const players: PlayerSpec[] = [];
    const humanAt = new Map<number, Client>();
    for (const team of TEAMS) {
      const p = plan[team];
      let count = 0;
      for (const id of p.humans) {
        const c = seated.find((x) => x.id === id);
        if (!c) continue;
        const j = c.join!;
        humanAt.set(players.length, c);
        players.push({ name: j.name, team, loadout: j.loadout, isBot: false, ammo: j.ammo, condition: j.condition });
        count++;
      }
      // Fill 'mixed': rookies, regulars and an ace, the same spread on both teams; humans take regulars' places.
      const bots = buildBotTeam({ team, count: p.bots.length + p.fill, difficulty: p.fillSkill ?? 'normal', teamSize, seed: this.seed, rank, startNumber: count + 1, maxPartLevel: botPartLevelFor(maxLevel) });
      p.bots.forEach((skill, i) => (bots[i]!.difficulty = skill));
      players.push(...bots);
    }
    return { players, humanAt };
  }

  async start(now: number): Promise<void> {
    if (this.state !== 'lobby') return;
    if (this.host) return this.startRemote(now);
    this.state = 'starting';
    // A pool of several maps: draw this match's map (seeded, like everything else in the room).
    if (this.lobby.settings.pool.length > 1) this.lobby.drawMap(new Rng(this.seed ^ 0x3c6ef372).next());
    const { players, humanAt } = this.buildPlayers();
    // issue #56: the server's worlds rewind the other robots for hitscan shots (sim/lagComp.ts)
    const world = await World.create({ map: this.map, mode: this.mode, players, seed: this.seed, lagCompensation: true });
    if ((this.state as RoomState) === 'closed') {
      world.dispose();
      return;
    }
    this.world = world;
    this.bots = BotController.forWorld(world);
    void world.nav; // build the bots' nav grid now, not as a 1 s hitch on the first tick
    const humanIds: RobotId[] = [];
    const levels: number[] = [];
    // Issue #31: who flies a signed-in account (the scoreboard's mark); only on a server with accounts.
    const verified: boolean[] = [];
    let accountsOn = false;
    this.seats = [];
    this.padUsers.clear();
    this.settled = false;
    this.combat = this.telemetry ? new CombatLedger() : null;
    for (const [i, c] of humanAt) {
      const id = i + 1;
      humanIds.push(id);
      levels.push(c.join!.level);
      verified.push(c.join!.verified === true);
      accountsOn ||= c.join!.verified !== undefined;
      c.robotId = id;
      const j = c.join!;
      this.seats.push({ robotId: id, client: c, name: j.name, accountId: j.accountId ?? null, team: players[i]!.team, loadout: j.loadout, rank: robotRank(j.loadout), tally: new BattleTally(), base: ZERO, until: null });
      if (this.clients.includes(c)) {
        this.pilots.set(id, c);
        c.state = 'match';
      } else if (!this.bots.has(id)) this.bots.add(id, 'normal', players[i]!.team); // left while starting
    }
    // Issue #39: a new id for every match (a custom room plays many); the same for everyone in it.
    this.matchId = newMatchId();
    this.startedAt = this.clock();
    // Issue #68: the host may turn controller aim slowdown off for the room; every client honours it.
    this.config = { room: this.id, mode: this.mode, map: this.map, seed: this.seed, players, humans: humanIds, levels, ...(accountsOn ? { verified } : {}), match: this.matchId, ...(this.lobby.settings.slowdown === false ? { slowdown: false as const } : {}) };
    this.startTick = world.tick;
    for (const c of this.clients) {
      c.bytesAtStart = c.bytesSent;
      // Issue #25: each pilot's claim on their robot, and the token that proves it after a drop.
      const resume = newToken();
      this.claims.set(c.robotId!, { member: c.id, accountId: c.join?.accountId ?? null, resume: digest(resume), droppedAt: null });
      c.send({ t: 'start', robotId: c.robotId!, config: this.config, resume });
    }
    this.state = 'running';
    this.acc = 0;
    this.loadWaitLeft = LOAD_WAIT_MS;
    this.log(`[room ${this.id}] match started: ${this.mode} on ${this.map}, ${humanIds.length} human(s), seed ${this.seed} (+${Math.round(this.perfNow() - now)} ms)`);
    const pilots = [...this.pilots.values()];
    this.telemetry?.({
      kind: 'match',
      event: 'start',
      room: this.id,
      mode: this.mode,
      map: this.map,
      seed: this.seed,
      humans: pilots.map((c) => c.join?.name ?? ''),
      // signed-in pilots by account id (null = guest), never by token — only on a server with accounts
      ...(accountsOn ? { accounts: pilots.map((c) => c.join?.accountId ?? null) } : {}),
      bots: players.length - this.pilots.size,
    });
    // Issue #23: the countdown waits for the pilots' `loaded` (the first snapshot goes with the go).
    this.loadProgress();
  }

  /**
   * Issue #53: the match starts in a worker of its own, which gets the lobby as it stands and the
   * seated clients and runs start() there. Settles once the match is ready (its pilots have their
   * `start`) or has failed to start.
   */
  private startRemote(now: number): Promise<void> {
    this.state = 'starting';
    this.settled = false;
    this.remoteTeams = new Map();
    this.remoteDropped = 0;
    const remote = new RemoteMatch(this.host!(), {
      mirror: (m) => this.applyMirror(m),
      out: (id, text) => this.clients.find((c) => c.id === id)?.sendRaw(text),
      log: (s) => this.log(s),
      telemetry: (r) => this.telemetry?.(r),
      matchEnd: (m) => this.remoteMatchEnd(m),
      ticks: (ms, dropped, stats) => {
        for (const t of ms) {
          this.ticks.push(t);
          this.onTickMs?.(t, true);
        }
        this.remoteDropped += dropped;
        Object.assign(this.stats, stats);
      },
      seatFailed: (id, error) => this.seatFailed(id, error),
    });
    this.remote = remote;
    remote.post({
      t: 'init',
      init: {
        id: this.id,
        kind: this.kind,
        seed: this.seed,
        createdAt: this.createdAt,
        modes: this.lobbyModes,
        maps: this.lobbyMaps,
        lobby: this.lobby.state(),
        clients: this.clients.map(clientInit),
        now,
        wall: this.clock(),
        timeOrigin: performance.timeOrigin,
        telemetry: !!this.telemetry,
      },
    });
    remote.flush();
    return remote.started;
  }

  /** Issue #53: what changed of the match in the worker. */
  private applyMirror(m: Partial<MatchMirror>): void {
    if (m.lobby) this.lobby.restore(m.lobby);
    if (m.config !== undefined) this.config = m.config;
    if (m.matchId !== undefined) this.matchId = m.matchId;
    if (m.teams) this.remoteTeams = new Map(m.teams);
    if (m.claims) {
      this.claims.clear();
      for (const k of m.claims) this.claims.set(k.robot, { member: k.member, accountId: k.accountId, resume: Buffer.from(k.resume, 'hex'), droppedAt: k.droppedAt });
    }
    if (m.pad) {
      this.padUsers.clear();
      for (const id of m.pad) this.padUsers.add(id);
    }
    const byId = (id: number): Client | undefined => this.clients.find((c) => c.id === id);
    if (m.clients) {
      for (const x of m.clients) {
        const c = byId(x.id);
        if (!c) continue;
        c.robotId = x.robotId;
        c.left = x.left;
        c.autopilot = x.autopilot;
        if (x.match && c.state === 'lobby') {
          c.state = 'match';
          c.bytesAtStart = c.bytesSent;
        }
      }
    }
    if (m.pilots) {
      this.pilots.clear();
      for (const [robot, id] of m.pilots) {
        const c = byId(id);
        if (c) this.pilots.set(robot, c);
      }
    }
    if (m.state === 'running' && this.state === 'starting') {
      this.state = 'running';
      this.startedAt = this.clock();
    }
  }

  /** Issue #53: the worker's room settled its match (it ended, or stopped early). */
  private remoteMatchEnd(m: FinishedMatch): void {
    if (this.settled) return;
    this.settled = true;
    this.onMatchEnd?.(m);
  }

  /** Issue #53: the match's worker is done with (it finishes its last telemetry window, then goes). */
  private endRemote(last: Extract<ToRoom, { t: 'wrapUp' | 'close' }>): void {
    const r = this.remote;
    this.remote = null;
    this.remoteTeams = new Map();
    r?.end(last);
  }

  /** Issue #53: everything sent to the match's worker so far has been worked through (tests, benchmarks). */
  async synced(): Promise<void> {
    await this.remote?.sync();
  }

  /** Issue #23: forget the start gate (the match is over or the room closes). */
  private resetLoadGate(): void {
    this.loadWaitLeft = null;
    this.loadedPilots.clear();
    this.latePilots.clear();
  }

  /**
   * A pilot's battle view is built (issue #23). While the room waits, it counts towards the go.
   * After a go without it, the pilot takes the robot back from the bot that flew it meanwhile.
   */
  loaded(c: Client): void {
    const id = c.robotId;
    if (this.state !== 'running' || id === null || c.left) return;
    if (this.remote) return this.remote.post({ t: 'loaded', id: c.id });
    if (this.latePilots.get(id) === c) {
      // A late pilot — the go came without them, or (issue #25) they took the seat mid-match,
      // even during the wait — flies the robot from now on.
      this.latePilots.delete(id);
      this.bots?.remove(id);
      this.pilots.set(id, c);
      this.loadedPilots.add(id);
      c.idleSince = this.world?.tick ?? 0;
      if (this.loadWaitLeft !== null) return this.loadProgress();
      const msg = `${c.join?.name ?? 'A pilot'} has loaded and takes over from the bot`;
      this.broadcast({ t: 'sys', text: msg });
      this.log(`[room ${this.id}] ${msg}`);
      return;
    }
    if (this.loadedPilots.has(id) || this.pilots.get(id) !== c) return;
    this.loadedPilots.add(id);
    if (this.loadWaitLeft !== null) this.loadProgress();
  }

  /** Who has loaded and who the room still waits for: told to everyone; the go once nobody is left to wait for. */
  private loadProgress(): void {
    if (this.loadWaitLeft === null) return;
    const waiting = this.loadWaiting();
    if (!waiting.length || this.loadWaitLeft <= 0) return this.loadGo(waiting);
    this.broadcastLoading(waiting, false);
  }

  private loadWaiting(): RobotId[] {
    return [...this.pilots.keys()].filter((id) => !this.loadedPilots.has(id)).sort((a, b) => a - b);
  }

  private broadcastLoading(waiting: RobotId[], go: boolean): void {
    const ready = [...this.loadedPilots].filter((id) => this.pilots.has(id)).sort((a, b) => a - b);
    this.broadcast({ t: 'loading', ready, waiting, secondsLeft: Math.max(0, Math.ceil((this.loadWaitLeft ?? 0) / 1000)), go });
  }

  /**
   * The countdown starts (issue #23): everyone has loaded, or the wait ran out. A pilot still
   * loading joins late: a bot flies the robot until their `loaded` arrives. The first snapshot goes out now.
   */
  private loadGo(waiting: RobotId[]): void {
    const waited = LOAD_WAIT_MS - Math.max(0, this.loadWaitLeft ?? 0);
    this.broadcastLoading(waiting, true);
    this.loadWaitLeft = null;
    for (const id of waiting) {
      const c = this.pilots.get(id)!;
      this.pilots.delete(id);
      this.latePilots.set(id, c);
      const r = this.world?.getRobot(id);
      if (r && this.bots && !this.bots.has(id)) this.bots.add(id, 'normal', r.team);
    }
    if (waiting.length) {
      const names = waiting.map((id) => this.latePilots.get(id)?.join?.name ?? '?').join(', ');
      this.broadcast({ t: 'sys', text: `Still loading: ${names} — a bot flies for them until they arrive` });
    }
    this.log(`[room ${this.id}] countdown starts after ${(waited / 1000).toFixed(1)} s: ${this.pilots.size} pilot(s) loaded${waiting.length ? `, ${waiting.length} still loading (bots fly for them)` : ''}`);
    this.acc = 0;
    if (this.world) this.sendSnapshot();
  }

  /**
   * Advance by real time: runs the whole 60 Hz ticks due, the first always and each further one
   * only while `catchUp()` says the loop pass has budget left (issue #132); the overdue rest is
   * dropped (the match runs slower for a moment) → how many were dropped (0 when on time).
   */
  update(elapsedMs: number, catchUp: () => boolean = () => true): number {
    if (this.remote) {
      // Issue #53: the worker runs the ticks (and its own catch-up budget); a crash it reported is thrown here, for GameServer.
      if (this.state !== 'running') return 0;
      this.remote.advance(elapsedMs, this.clock(), () => this.clients.map((c) => [c.id, c.conn.bufferedAmount]), this.loopLag?.());
      const dropped = this.remoteDropped;
      this.remoteDropped = 0;
      return dropped;
    }
    if (this.state !== 'running' || !this.world) return 0;
    if (this.loadWaitLeft !== null) {
      // Waiting for the pilots to load (issue #23): no ticks; everyone is told once a second.
      const before = Math.ceil(this.loadWaitLeft / 1000);
      this.loadWaitLeft -= elapsedMs;
      if (this.loadWaitLeft <= 0 || Math.ceil(this.loadWaitLeft / 1000) !== before) this.loadProgress();
      return 0;
    }
    const tickMs = DT * 1000;
    this.acc += elapsedMs;
    let n = 0;
    while (this.acc >= tickMs && this.state === 'running' && !this.matchFinished) {
      if (n > 0 && !catchUp()) break;
      this.tick();
      this.acc -= tickMs;
      n++;
    }
    // Not behind: on time, or the match ended (or the room stopped) within this pass.
    if (this.acc < tickMs || this.state !== 'running' || this.matchFinished) return 0;
    // Still due once the pass's budget is spent: dropped (the part of a tick left carries on).
    const dropped = Math.floor(this.acc / tickMs);
    this.acc -= dropped * tickMs;
    this.stats.ticksDropped += dropped;
    // Issue #153: the time each pilot's backlog of frames may count on its weapons once trimmed.
    for (const c of this.pilots.values()) c.noteDroppedTicks(dropped);
    return dropped;
  }

  /**
   * Issue #53, a room worker catching up: `elapsedMs` passes for the match without its ticks
   * (update runs what fell due afterwards, within its budget). While the room waits for its
   * pilots to load, time counts down that wait as in update.
   */
  creditTime(elapsedMs: number): void {
    if (this.state !== 'running' || !this.world) return;
    if (this.loadWaitLeft !== null) {
      this.update(elapsedMs);
      return;
    }
    this.acc += elapsedMs;
  }

  /** Issue #56: the room's sim clock now, in fractional ticks (the last tick run plus the part of the next one already due). */
  simTickNow(): number {
    return (this.world?.tick ?? 0) + this.acc / (DT * 1000);
  }

  /** One authoritative sim tick (public for tests and the benchmark). */
  tick(): void {
    const world = this.world!;
    const t0 = this.tickClock();
    const inputs = this.bots!.computeInputs(world);
    for (const [id, c] of this.pilots) inputs.set(id, c.nextInput(world.getRobot(id)));
    // Pilots on autopilot (issue #25): their frames are read for activity and acknowledged, never simulated.
    for (const c of this.clients) if (c.autopilot && c.robotId !== null) c.nextInput(world.getRobot(c.robotId));
    world.step(inputs);
    if (this.activeSince === null && world.mode.phase === 'active') this.activeSince = world.tick;
    this.seatRules(world);
    const ev = world.drainEvents();
    if (ev.length) {
      for (const s of this.seats) if (!s.until) s.tally.feed(ev, s.robotId);
      this.combat?.feed(ev);
      this.pendingEvents.push([world.tick, quantize(ev) as unknown[]]);
    }
    const ended = world.mode.phase === 'ended';
    const justEnded = ended && this.endTick === null;
    if (justEnded) this.endTick = world.tick;
    // The end state's snapshot goes to every client, backed up or not (issue #136): `end` follows it.
    if (justEnded || world.tick % TICKS_PER_SNAPSHOT === 0) this.sendSnapshot(justEnded);
    if (justEnded) {
      const s = world.mode.state;
      this.broadcast({ t: 'end', winner: s.winner ?? 'draw', reason: s.endReason || '' });
      this.log(`[room ${this.id}] match over at tick ${world.tick}: ${s.winner ?? 'draw'} (${s.endReason || ''})`);
      this.telemetry?.({ kind: 'match', event: 'end', room: this.id, mode: this.mode, map: this.map, tick: world.tick, secs: Math.round((world.tick - this.startTick) * DT), winner: s.winner ?? 'draw', reason: s.endReason || '', robots: this.robotStats(s.winner ?? 'draw') });
      this.settle(s.winner ?? 'draw', s.endReason || '');
    }
    const ms = this.tickClock() - t0;
    this.stats.ticks++;
    this.stats.tickMsTotal += ms;
    this.stats.tickMsMax = Math.max(this.stats.tickMsMax, ms);
    this.ticks.push(ms);
    this.onTickMs?.(ms, false);
    if (this.telemetry) {
      this.windowTickMs.push(ms);
      if (this.windowTickMs.length >= TELEMETRY_WINDOW_TICKS) this.reportWindow();
    }
  }

  /**
   * Issue #83: what every robot did in the match that just ended (the `robots` of its `match` end
   * telemetry record): built once, at the end, never per tick. A robot a human flew at any point
   * is a human's, with the accounts of every signed-in pilot who flew it; `late` when its first
   * seat was a takeover mid-match (issue #25), `left` when its latest seat's pilot is not flying
   * it now (as finishedNow judges it).
   */
  private robotStats(winner: Team | 'draw'): MatchRobotStat[] {
    const world = this.world!;
    const humans = new Map<RobotId, HumanSeat>();
    // seats are in the order they were taken
    for (const s of this.seats) {
      const h = humans.get(s.robotId) ?? { accounts: [], left: false, late: s.base !== ZERO };
      if (s.accountId && !h.accounts.includes(s.accountId)) h.accounts.push(s.accountId);
      const flying = this.pilots.get(s.robotId) ?? this.latePilots.get(s.robotId);
      h.left = s.until !== null || flying !== s.client || s.client.left;
      humans.set(s.robotId, h);
    }
    const robots = world.robots.map((r) => {
      const c = countersOf(r);
      return { id: r.id, team: r.team, loadout: r.loadout, kills: c.kills, deaths: r.deaths, assists: r.assists, shots: c.shotsFired, hits: c.shotsHit, objectives: c.objectiveActions };
    });
    return matchRobotStats({ robots, winner, humans, ledger: this.combat ?? new CombatLedger() });
  }

  /** The match is over and its end banner has run: GameServer ends it (wrapUpMatch, then backToLobby or close). */
  get matchFinished(): boolean {
    if (this.remote) return this.state === 'running' && this.remote.mirror.finished;
    return this.state === 'running' && this.endTick !== null && !!this.world && this.world.tick - this.endTick >= END_LINGER_TICKS;
  }

  /**
   * Issue #39: hand the running match to onMatchEnd once, with every human's result from this
   * world: at its end, or (abortMatch) when it stops early. A pilot who left or lost the
   * connection is in it too (a bot finished their robot's match); only those still flying at the
   * end earn the free crate, as offline only reaching the results screen does.
   */
  private settle(winner: Team | 'draw', reason: string): void {
    if (this.remote) {
      // Issue #53: stopped early (crash, server stop): from the worker's last tally (at most a second old), a draw.
      const tally = this.remote.mirror.tally;
      if (this.settled || this.remote.mirror.settled || !tally) return;
      this.settled = true;
      this.onMatchEnd?.({ ...tally, reason, ended: this.clock() });
      return;
    }
    if (this.settled || !this.world || !this.matchId) return;
    this.settled = true;
    if (!this.onMatchEnd) return;
    this.onMatchEnd(this.finishedNow(winner, reason, () => Math.floor(this.random() * 2 ** 32)));
  }

  /**
   * Issue #118: what the running match would pay its pilot accounts if it stopped now, as a draw
   * with `reason` (GameServer keeps it so a hard crash still pays): null when no match runs, it
   * is settled already, or no seat is an account's. Settles nothing. Its component and crate seeds
   * come from the match id and robot (the room's random stream is left alone).
   */
  owedTally(reason: string): FinishedMatch | null {
    if (this.remote) {
      // Issue #53: the worker's last tally (at most a second old).
      const tally = this.remote.mirror.tally;
      return this.owesRewards && tally ? { ...tally, reason } : null;
    }
    if (!this.owesRewards || !this.world || !this.matchId) return null;
    const id = this.matchId;
    return this.finishedNow('draw', reason, (robotId) => tallySeed(id, robotId));
  }

  /** The running match as it stands, every human's result from this world (settle, owedTally); `seed` rolls each robot's components and crate. */
  private finishedNow(winner: Team | 'draw', reason: string, seed: (robotId: RobotId) => number): FinishedMatch {
    const world = this.world!;
    const matchId = this.matchId!;
    const durationSec = Math.max(0, (world.tick - this.startTick) * DT - COUNTDOWN_TIME);
    const end = { match: matchId, mode: this.mode, winner, durationSec };
    const pilots: FinishedMatch['pilots'] = [];
    for (const s of this.seats) {
      const r = world.getRobot(s.robotId);
      if (!r) continue;
      // Still flying at the end: the seat is the robot's still, and its connection (rejoins move
      // it, issue #25) flies it now or is loading back in (a bot holds it meanwhile, issue #23).
      const flying = this.pilots.get(s.robotId) ?? this.latePilots.get(s.robotId);
      const left = s.until !== null || flying !== s.client || s.client.left;
      // A seat counts what the robot did while it was this seat's (a backfill pilot from the takeover on).
      const to = s.until ?? countersOf(r);
      const facts = {
        team: s.team,
        damage: Math.max(0, to.damage - s.base.damage),
        kills: Math.max(0, to.kills - s.base.kills),
        alive: s.until !== null || r.alive,
        objectiveActions: Math.max(0, to.objectiveActions - s.base.objectiveActions),
        shotsFired: Math.max(0, to.shotsFired - s.base.shotsFired),
        shotsHit: Math.max(0, to.shotsHit - s.base.shotsHit),
        rank: s.rank,
        modulesDestroyed: s.tally.modulesDestroyed,
        pickups: s.tally.pickups,
        deviceUses: s.tally.deviceUses,
        pointSeconds: s.tally.pointSeconds,
        pointScore: s.tally.pointScore,
        pointCaptures: s.tally.pointCaptures,
      };
      const result = pilotBattleResult(facts, end, { seed: seed(s.robotId), crate: !left });
      pilots.push({ seat: s.robotId, accountId: s.accountId, name: s.name, team: s.team, loadout: s.loadout, left, result });
    }
    return { id: matchId, room: this.id, mode: this.mode, map: this.map, started: this.startedAt, ended: this.clock(), winner, reason, pilots };
  }

  /**
   * Issue #39: the running match stops before its end (the room hit a server error, the server is
   * stopping): settled now as a draw from what was played, with `reason`. Nothing when it was
   * settled already or no match runs.
   */
  abortMatch(reason: string): void {
    if (this.state === 'running') this.settle('draw', reason);
  }

  /** Issue #39: a seat of the running match, not yet settled, matches `pred`. */
  private unsettledSeat(pred: (s: { accountId: string | null }) => boolean): boolean {
    if (this.remote) return this.state === 'running' && !this.settled && !this.remote.mirror.settled && this.remote.mirror.seats.some((accountId) => pred({ accountId }));
    return this.state === 'running' && !this.settled && this.seats.some(pred);
  }

  /** Issue #39: the running match has a pilot account to pay at its end (then it plays on with nobody connected). */
  get owesRewards(): boolean {
    return this.unsettledSeat((s) => s.accountId !== null);
  }

  /** Issue #39: whether this account flies in this room's running match, not yet settled (a report of it must wait for the server's pay). */
  flies(matchId: string, accountId: string): boolean {
    return this.matchId === matchId && this.unsettledSeat((s) => s.accountId === accountId);
  }

  /**
   * The finished match is put away: its last telemetry window and everyone's traffic are noted,
   * the world dropped. The room's clients stay as they are (backToLobby or release decides).
   */
  wrapUpMatch(): void {
    // Issue #68: the lobby's pad mark from now on says whether the pilot used a controller in this
    // match, as the scoreboard did (a pilot who sent no frames keeps what they had).
    for (const c of this.clients) {
      if (!c.join || c.robotId === null) continue;
      if (this.padUsers.has(c.robotId)) c.join.input = 'pad';
      else if (c.lastDevice !== null) c.join.input = 'kbm';
    }
    this.seats = [];
    this.combat = null;
    this.matchId = null;
    if (this.telemetry && this.windowTickMs.length) this.reportWindow();
    for (const c of this.clients) this.noteTraffic(c);
    // Issue #53: the worker reports its last telemetry window and goes.
    this.endRemote({ t: 'wrapUp' });
    this.pilots.clear();
    this.resetLoadGate();
    this.claims.clear();
    this.activeSince = null;
    const world = this.world;
    this.world = null;
    this.bots = null;
    this.config = null;
    this.lastSent.clear();
    this.lastWorld = null;
    this.feeds = new WeakMap();
    this.robotTeams = null;
    this.pendingEvents = [];
    this.acc = 0;
    this.endTick = null;
    this.callouts = new CalloutBoard();
    world?.dispose();
  }

  /**
   * After wrapUpMatch, a custom room goes back to its lobby (issue #20) with a new seed for the
   * next match: the same code, host, settings, placed bots and seats. Players who disconnected
   * are gone from it; everyone still here sits where they sat and must be Ready again. Players
   * who left the battle (a bot finished it) are not kept: they are returned, for the caller to
   * send back to the room list.
   */
  backToLobby(now: number, seed: number): Client[] {
    // A late joiner who found the lobby full (issue #25) has no seat in it: back to the list too.
    const noSeat = (c: Client): boolean => c.left || !this.lobby.member(c.id);
    const gone = this.clients.filter(noSeat);
    this.clients = this.clients.filter((c) => !noSeat(c));
    for (const c of gone) {
      c.endMatch();
      c.room = null;
    }
    for (const c of this.clients) {
      c.endMatch();
      c.state = 'lobby';
      // Issue #68: the lobby's pad mark: a controller was used in the match just played (wrapUpMatch).
      if (c.join) this.lobby.setPad(c.id, c.join.input === 'pad');
    }
    this.lobby.afterMatch(this.clients.map((c) => c.id));
    this.seed = seed;
    this.state = 'lobby';
    this.startRequested = false;
    this.lobbyDeadline = now + CUSTOM_LOBBY_MAX_MS;
    this.broadcastLobby(now);
    return gone;
  }

  /** Start counting the next match's figures (the last ones were reported). */
  resetStats(): void {
    Object.assign(this.stats, freshStats());
    this.traffic.length = 0;
    this.ticks = new TickWindow();
  }

  /**
   * The room's telemetry record for the ticks since the last one: how long they took (ms:
   * median, 99th percentile, worst; `over` = ticks longer than a tick's 16.7 ms), the event
   * loop's delay over the server's last 10-s window (`loopMs`, issue #52: late timers mean late
   * ticks for every room) and, per pilot, the input figures of Client.takeInputStats() and the
   * bytes waiting in its socket.
   */
  private reportWindow(): void {
    const sorted = this.windowTickMs.sort((a, b) => a - b);
    this.windowTickMs = [];
    const at = (p: number): number => Math.round(percentile(sorted, p) * 1000) / 1000;
    this.telemetry!({
      kind: 'room',
      room: this.id,
      tick: this.world?.tick ?? 0,
      ticks: sorted.length,
      tickMs: { p50: at(0.5), p99: at(0.99), max: at(1) },
      over: sorted.filter((ms) => ms > DT * 1000).length,
      ...(this.loopLag ? { loopMs: this.loopLag() } : {}),
      pilots: [...this.pilots.values()].map((c) => ({ pilot: c.join?.name ?? '', ...(c.join?.accountId ? { account: c.join.accountId } : {}), ...c.takeInputStats(), buffered: c.conn.bufferedAmount })),
    });
  }

  /** Issue #40: the view a client is sent: its robot's team's, null without one. */
  private viewOf(c: Client): ViewKey {
    return this.teamOf(c);
  }

  /**
   * Quantised world state + events, as each client's team sees it (issues #40 and #131,
   * sim/netView.ts): per client, a delta from the state it holds (issue #136: its view's last
   * state while it is on the view's chain, an older one after skipped snapshots), or the view in
   * full when it holds none, and the events cut for its view. Views that conceal the same robots
   * and devices are one object, clients holding the same object share one diff (and the diffs of
   * unchanged subtrees are shared through one memo), and views whose cut events agree share one
   * string, so a snapshot with nothing concealed and nobody behind costs one diff and one event
   * string, as with a single chain. A client with more than SNAPSHOT_HOLD_BYTES still unsent is
   * skipped (snapshotFeed.ts) unless `force`d (the snapshot with the end state): it keeps its
   * base, and its view's cut events wait for its next snapshot.
   */
  sendSnapshot(force = false): void {
    const world = this.world!;
    const q = quantize(world.snapshot()) as WorldSnapshot;
    const teams = (this.robotTeams ??= new Map(world.robots.map((r) => [r.id, r.team])));
    const pending = this.pendingEvents;
    this.pendingEvents = [];
    const head = `{"t":"snap","k":${world.tick},"a":`;
    /** One view's cut of this snapshot: its state, its events, and those events as JSON. */
    type ViewCut = { state: WorldSnapshot; events: readonly TickEvents[]; eventsJson: string };
    const cuts = new Map<ViewKey, ViewCut>();
    const byConcealed = new Map<string, WorldSnapshot>();
    const evStrings: { list: readonly TickEvents[]; json: string }[] = [];
    const cutFor = (view: ViewKey): ViewCut => {
      let cut = cuts.get(view);
      if (cut) return cut;
      const concealed = concealedFrom(q, view, teams);
      const key = concealedKey(concealed);
      let state = byConcealed.get(key);
      if (!state) byConcealed.set(key, (state = redact(q, concealed)));
      const events = eventsFor(pending, q, view, teams, concealed);
      let eventsJson = evStrings.find((x) => x.list === events)?.json;
      if (eventsJson === undefined) evStrings.push({ list: events, json: (eventsJson = JSON.stringify(events)) });
      cuts.set(view, (cut = { state, events, eventsJson }));
      return cut;
    };
    const memo = newDiffMemo();
    const bodies: { from: WorldSnapshot | undefined; to: WorldSnapshot; body: string }[] = [];
    const bodyOf = (from: WorldSnapshot | undefined, to: WorldSnapshot): string => {
      let body = bodies.find((x) => x.from === from && x.to === to)?.body;
      if (body === undefined) {
        const d: Patch = from === undefined ? { s: to } : (diffViews(from, to, memo) ?? { o: {} });
        bodies.push({ from, to, body: (body = JSON.stringify(d)) });
      }
      return body;
    };
    const sent = new Map<ViewKey, WorldSnapshot>();
    const figures = this.stats.feed;
    let bytes = 0;
    for (const c of this.clients) {
      let feed = this.feeds.get(c);
      if (!feed) this.feeds.set(c, (feed = newFeed()));
      const view = this.viewOf(c);
      const cut = cutFor(view);
      const base = feed.base === undefined ? 'none' : feed.base === this.lastSent.get(view) ? 'chain' : 'older';
      const how = snapshotSend({ buffered: c.conn.bufferedAmount, base, force });
      if (how === 'skip') {
        // Its own view's cut of this snapshot's events (issue #131), never the whole list.
        holdEvents(feed.heldEvents, cut.events, world.tick);
        figures.skipped++;
        continue;
      }
      const body = bodyOf(feed.base, cut.state);
      if (feed.heldEvents.length) holdEvents(feed.heldEvents, cut.events, world.tick);
      const tail = `,"d":${body},"ev":${feed.heldEvents.length ? JSON.stringify(feed.heldEvents) : cut.eventsJson}}`;
      const size = head.length + tail.length + 6;
      figures[how].sends++;
      figures[how].bytes += size;
      feed.base = cut.state;
      feed.heldEvents = [];
      sent.set(view, cut.state);
      bytes = Math.max(bytes, size);
      c.sendRaw(head + c.coveredSeq + tail);
    }
    // The views sent this time are the chains; a view nobody was sent has none (a seat taken on
    // it is cut from lastWorld).
    this.lastSent = sent;
    this.lastWorld = q;
    this.lastSentTick = world.tick;
    this.stats.snapshots++;
    this.stats.snapshotBytesTotal += bytes;
    this.stats.snapshotBytesMax = Math.max(this.stats.snapshotBytesMax, bytes);
  }

  broadcast(m: ServerMessage, filter?: (c: Client) => boolean): void {
    for (const c of this.clients) if (!filter || filter(c)) c.send(m);
  }

  /** A pilot's callout: checked against the shared rules, its position kept on the map, relayed to the pilot's team only. */
  callout(c: Client, m: Extract<ClientMessage, { t: 'callout' }>): void {
    if (this.remote) {
      if (this.state === 'running' && c.robotId !== null) this.remote.post({ t: 'callout', id: c.id, m });
      return;
    }
    const world = this.world;
    if (!m.kind || this.state !== 'running' || !world || world.mode.phase !== 'active' || c.robotId === null || this.pilots.get(c.robotId) !== c) return;
    const r = world.getRobot(c.robotId);
    if (!r) return;
    const placed = this.callouts.place(calloutRequest(r, { kind: m.kind, pos: clampCalloutPos(m.pos, world.map.bounds), targetId: m.target }), world.time);
    if (!placed) return;
    this.broadcast({ t: 'callout', c: placed }, (o) => this.teamOf(o) === r.team);
  }

  teamOf(c: Client): Team | null {
    if (c.robotId === null) return null;
    if (this.remote) return this.remoteTeams.get(c.robotId) ?? null;
    if (!this.world) return null;
    return this.world.getRobot(c.robotId)?.team ?? null;
  }

  /**
   * A pilot's input frames (checked and unpacked by GameServer; `pad`: a controller drove one,
   * issue #68), queued for the sim. Issue #56: on arrival the message's echo `k` times the
   * client's round trip and each frame's view tick is clamped (Client.admitViewTicks), at the
   * room's sim clock of that moment; without a match no frame keeps one. Issue #53: they go to the
   * match's worker with its next batch, after the time that passed before them, and are admitted
   * there by the worker's stand-in for the client (the same clock reading as here).
   */
  input(c: Client, frames: InputFrame[], pad: boolean, k?: number): void {
    if (this.remote) return this.remote.post({ t: 'in', id: c.id, f: frames, pad, device: c.lastDevice, ...(k !== undefined ? { k } : {}) });
    if (pad) this.notePad(c);
    if (!this.world) return c.queueWithoutViewTicks(frames);
    c.admitViewTicks(frames, this.simTickNow(), k);
    c.queueInputs(frames);
  }

  /** Issue #121: the team a client is on: their lobby seat before the match, their robot's team in it. */
  sideOf(c: Client): Team | null {
    return this.state === 'lobby' ? this.lobby.teamOf(c.id) : this.teamOf(c);
  }

  /** Issue #121: what a party could sit in in this lobby: free human seats and humans per team. */
  lobbyOffer(): { free: Record<Team, number>; humans: Record<Team, number> } {
    const L = this.lobby;
    const humans = { red: L.humansOn('red'), blue: L.humansOn('blue') };
    return { free: { red: L.settings.teamSize - humans.red, blue: L.settings.teamSize - humans.blue }, humans };
  }

  /** End the room: its clients' sockets are closed with `code` (1000 normally; 1011 when the room hit a server error) and `reason`. */
  close(reason: string, code = 1000): void {
    if (this.state === 'closed') return;
    this.state = 'closed';
    // A room closed because it hit an error may be half broken: its players are let go and
    // its world dropped even if the bookkeeping before that throws.
    try {
      // the last, shorter window of the match
      if (this.telemetry && this.windowTickMs.length) this.reportWindow();
      for (const c of this.clients) this.noteTraffic(c);
    } finally {
      for (const c of this.clients) {
        c.room = null;
        c.close(code, reason);
      }
      this.clients = [];
      this.pilots.clear();
      this.resetLoadGate();
      this.claims.clear();
      this.endRemote({ t: 'close', reason, code });
      const world = this.world;
      this.world = null;
      this.bots = null;
      world?.dispose();
    }
  }

  // ---------------------------------------------------------------- issue #53: a room worker's view

  /**
   * What the main thread mirrors of this room's match while it runs in a worker (RoomRunner
   * diffs it after each batch). `tally` and `robots` are left to the caller (about once a second).
   */
  matchFacts(): Omit<MatchMirror, 'tally' | 'robots'> {
    const world = this.world;
    const teams = world ? world.robots.map((r): [RobotId, Team] => [r.id, r.team]) : [];
    // rounded: the mirror is sent when it changes, not at every scratch
    const backfill = this.backfillFacts();
    return {
      state: this.state,
      tick: world?.tick ?? 0,
      phase: world?.mode.phase ?? null,
      startTick: this.startTick,
      lobby: this.lobby.state(),
      config: this.config,
      matchId: this.matchId,
      clients: this.clients.map((c) => ({ id: c.id, robotId: c.robotId, left: c.left, autopilot: c.autopilot, match: c.state === 'match' })),
      pilots: [...this.pilots].map(([id, c]): [RobotId, number] => [id, c.id]),
      pad: [...this.padUsers].sort((a, b) => a - b),
      claims: [...this.claims].map(([robot, k]) => ({ robot, member: k.member, accountId: k.accountId, resume: k.resume.toString('hex'), droppedAt: k.droppedAt })),
      teams,
      backfill: backfill && { open: backfill.open, bots: backfill.bots.map((b) => ({ ...b, durability: Math.round(b.durability * 100) / 100 })) },
      seats: this.state === 'running' && !this.settled ? this.seats.map((s) => s.accountId) : [],
      settled: this.settled,
      finished: this.matchFinished,
    };
  }

  /** ms of time still to pass before the next tick falls due (null: none due: no match ticking, or it waits for its pilots to load). */
  get tickDueIn(): number | null {
    if (this.state !== 'running' || !this.world || this.loadWaitLeft !== null || this.matchFinished) return null;
    return DT * 1000 - this.acc;
  }

  /** The running match as it stands, as a draw with no reason (the mirror's `tally`); null without one. */
  tallyNow(): FinishedMatch | null {
    if (this.state !== 'running' || !this.world || !this.matchId || this.settled) return null;
    const id = this.matchId;
    return this.finishedNow('draw', '', (robotId) => tallySeed(id, robotId));
  }
}

/** Issue #53: what a room worker's stand-in for this client starts with. */
function clientInit(c: Client): ClientInit {
  return { id: c.id, join: c.join!, lastDevice: c.lastDevice, rttMs: c.rttMs };
}
