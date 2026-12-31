// Server core, independent of the socket library (server/index.ts wires `ws` to it; tests
// drive it with fake sockets). Lobby browser, quick play and custom lobbies (rules in
// src/shared/net/lobby.ts), rooms, message checks and limits:
//  - every message: size cap (MAX_CLIENT_MESSAGE_BYTES), JSON text only, known types only,
//    token-bucket rate limit (120/s, burst 600 — a server hitch delivers a backlog at
//    once); more than 300 refused within 5 s = dropped
//  - hello: protocol version, loadout rebuilt + validated with the shared build rules; the
//    client then browses (room list pushed on change) until it joins a room. With accounts
//    (issue #31) a valid session token binds the socket to its account (name and level from the
//    record, one socket per account); guests never get a registered name; ACCOUNTS_REQUIRED
//    refuses them. Issue #127: a new socket replaces the account's socket (close 4000) that has
//    gone silent past STALE_SOCKET_MS or flies the robot whose resume token hello carries
//  - an empty lobby closes after 1 s, or (issue #127) EMPTY_LOBBY_HOLD_MS after a player dropped
//    out of it (not left), so their reconnect finds it; a drain closes it at once
//  - lobby commands: their own rate limit (10/s, burst 20); host-only ones checked by the
//    lobby model; guessing private room codes is capped (MAX_BAD_ROOM_CODES)
//  - loadout (issue #19): a robot changed while browsing or seated, checked like hello's,
//    sharing the lobby command allowance; refused (`denied`) once the match is starting
//  - inputs: clamped (protocol.unpackInput), ≤ 10 frames per message, queue capped and
//    trimmed so a fast sender cannot speed its robot up
//  - chat: cleaned, capped at 120 chars, 1 line per 1.5 s (burst 3); rude words masked (issue #38,
//    server/textFilter.ts); CHAT=off drops it all and tells each player (`features`)
//  - moderation (issue #38): rude or reserved pilot names refused at hello, rude robot names shown
//    as "Robot"; reports kept with the room's last chat lines (limits: REPORTS_PER_ROOM, one per
//    target, REPORTS_PER_ADDRESS_HOUR); bans (server/moderation.ts) refused at hello, banned players
//    still connected let go, their address held against new guests (memory only, ADDRESS_HOLD_MS)
//  - silent clients (no message for 15 s) and slow ones (bytes stuck in the TCP socket: over 8 KB
//    for 15 s, or over 1 MB; issue #136) are dropped
//  - Stage 8 (internet host): optional join code (5 wrong codes per address per minute, then
//    refused for the rest of that minute), caps on clients and rooms, shutdown notice
//  - hits, positions and results only ever come from the server's own sim
//  - a room whose update throws ends alone (its players get 1011 + ROOM_CRASH_MESSAGE; one
//    log entry with the stack and the seed to replay); the other rooms tick on (issue #49)
//  - drain before a deploy (issue #50): no new rooms (`denied` 'updating'), lobbies closed,
//    running matches play to their end; then everyone left is let go (1012) and new sockets
//    are refused, so the update finds nobody connected. `resume()` undoes it.
//  - after a match (issue #20): a custom room goes back to its lobby with the players still
//    connected (same code, host and settings, Ready cleared); quick-play players go back to the
//    room list, still connected, so Queue again is one `quick`. Not while draining.
//  - parties (issue #120, server/PartyDesk.ts): the garage's party socket says `hello` with
//    `idle`; it never enters a room, is dropped only after IDLE_SILENT_TIMEOUT_MS of silence (not by
//    the room-list timeout) and counts against MAX_IDLE (maxIdle), not MAX_CLIENTS. One party
//    socket and one play socket per account. Parties live in memory only. Issue #122: a dropped
//    member is kept away for 5 minutes and re-attached at their next party hello; a newer party
//    socket of the same pilot takes the party over (the older one gets 4000).
//  - presence (issue #124, server/PresenceDesk.ts): a signed-in pilot's garage socket gets their
//    friends' presence (derived from the sockets, never stored) as deltas at most once a second;
//    the account store passes on friend and privacy changes (socialChanged). `status` (practising,
//    away) comes from the garage socket only, one every 2 s.

import { createHash, timingSafeEqual } from 'node:crypto';
import { BATTLE_MAP_IDS, getMap, hasMap, listMaps } from '../src/shared/maps';
import { NON_LOBBY_MAPS, NON_LOBBY_MODES, type LobbySettings, type RoomKind } from '../src/shared/net/lobby';
import { placeParty, type SeatOffer } from '../src/shared/net/partyQueue';
import type { Party } from '../src/shared/net/party';
import { ALREADY_CONNECTED_CODE, cleanChat, decodeClientMessage, GAME_UPDATED_CODE, GAME_UPDATED_MESSAGE, MAX_CLIENT_MESSAGE_BYTES, PARTY_LEADER_CODE, PARTY_WAIT_CODE, MAX_FRAMES_PER_MESSAGE, MAX_NAME_LENGTH, NOT_OWNED_CODE, ROBOT_LOCKED_CODE, SEAT_REPLACED_CLOSE, SEAT_REPLACED_CODE, SEAT_REPLACED_MESSAGE, PARTY_MOVED_MESSAGE, ROBOT_LOCKED_MESSAGE, SERVER_UPDATING_CODE, SERVER_UPDATING_MESSAGE, isPadFrame, pilotKey, unpackInput, type ClientMessage, type ReportReason } from '../src/shared/net/protocol';
import type { InputFrame, Loadout, Team } from '../src/shared/types';
import { hasMode, listModes, mapsForMode, modeFitsMap, pickBattle } from '../src/sim/modes';
import type { AccountModeration, AccountPilot, SocialGraphEntry } from './accounts';
import type { RewardSummary } from '../src/client/profile/model';
import { Client, MAX_ERROR_REPORTS, type Conn } from './Client';
import { describeError } from './crashGuard';
import type { FinishedMatch, OwedSettlement } from './matchResult';
import { Room, type LobbyCommand } from './Room';
import type { RoomHostFactory } from './roomHost';
import { cleanStat, type TelemetryRecord } from './telemetry';
import { spread, type GameMetrics, type LagSummary } from './metrics';
import { stuckSince, tooSlow } from './socketHealth';
import { ADDRESS_HOLD_MS, banLength, REPORT_CHAT_LINES, type BanRecord, type ChatLine, type ReportPilot, type ReportRecord } from './moderation';
import { TextFilter } from './textFilter';
import { checkHello, checkLoadout, type JoinRequest } from './validate';
import { PartyDesk, type PartyMembership } from './PartyDesk';
import { PresenceDesk } from './PresenceDesk';
import type { QuickWaiting } from './lobbyAlerts';
import { countPresence, type PilotSocketFacts, type PresenceCounts } from '../src/shared/net/presenceCounts';
import { nextPlayNight, playNightOn, type PlayNightSchedule, type PlayNightSession } from '../src/shared/net/playNights';
import { Histogram } from './histogram';
import { CATCH_UP_BUDGET_MS, loopBehind, MAX_ROOM_ELAPSED_MS, roomAdmission, RoomCostWindow, type Admission, type RoomCost } from './capacity';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { accountSocketVerdict, emptyLobbyCloses, STALE_SOCKET_MS } from '../src/shared/net/seats';

export const QUICK_PLAY_MODES = ['tdm', 'batteries', 'bombs', 'hold'];
export const QUICK_PLAY_MAPS: string[] = [...BATTLE_MAP_IDS];
export const SILENT_TIMEOUT_MS = 15000;
/** Issue #132: ms of room ticks one loop pass may spend catching up (capacity.ts; also a room worker's batch since #53). */
export { CATCH_UP_BUDGET_MS };
/**
 * Issue #136: one update call stops handing out rooms once its ticks took this long; the pass
 * carries on with the next room in the next call. A pass of 14 overloaded rooms used to be one
 * 80 ms call: the loop turned 12 times a second, and a socket inflates one message per about 3
 * turns (socketHealth.ts), so it took in 4 of the 60 messages a second its game sends; its pongs
 * waited behind them and the keep-alive closed it. Measured with 14 bot-filled rooms and no CPU
 * check: an 8 ms slice still left inputs 40 s behind; 3 ms keeps them at tens of ms.
 */
export const PASS_SLICE_MS = 3;
/** Issue #132: dropped room ticks are logged at most this often. */
const BEHIND_LOG_MS = 10_000;
/** Issue #120: a party socket pings every 25 s; one silent this long is dropped. */
export const IDLE_SILENT_TIMEOUT_MS = 60_000;
/**
 * Issue #121: how long the leader's queueing waits for called members' online panels to connect;
 * then the ones there are seated and the others follow (into the party's room) when they come.
 */
export const PARTY_GATHER_MS = 15_000;
/** Issue #121: party views are brought up to date (members' Ready, lobby, battle) this often. */
export const PARTY_REFRESH_MS = 1000;
/**
 * A socket that has not sent `hello` this long after connecting is closed: the client sends
 * it at once, so anything slower is not a player (hardening for an internet-facing port).
 */
export const HELLO_TIMEOUT_MS = 20_000;
/** A player looking at the room list this long without joining a room is disconnected (they reconnect with one click). */
export const BROWSE_TIMEOUT_MS = 15 * 60_000;
/** Join requests for room codes that do not exist, per connection, before it is dropped (guessing private rooms). */
export const MAX_BAD_ROOM_CODES = 20;
/** The room list is pushed to browsing players at most this often (only when it changed). */
export const ROOM_LIST_INTERVAL_MS = 500;
/** At most this many rooms in the list (lobbies first). */
export const ROOM_LIST_MAX = 50;
/** Messages dropped by the rate limit within 5 s before the client is disconnected. */
export const FLOOD_LIMIT = 300;
/** Wrong join codes allowed per address within JOIN_ATTEMPT_WINDOW_MS. */
export const JOIN_ATTEMPTS = 5;
export const JOIN_ATTEMPT_WINDOW_MS = 60_000;
/** What a room's players are told (close code 1011) when its update threw (issue #49). */
export const ROOM_CRASH_MESSAGE = 'This match hit a server error — sorry';
/** What players in a running match are told when the server starts draining (issue #50). */
export const DRAIN_MATCH_NOTICE = 'The server will update after this match — finish it as usual';

/** A refused pilot name (issue #38): neutral wording, the same for every reason. */
export const BAD_NAME_CODE = 'bad-name';
export const BAD_NAME_MESSAGE = 'That pilot name is not allowed on this server — pick another one';
export const BAD_ACCOUNT_NAME_MESSAGE = 'Your pilot name is not allowed on this server — ask whoever runs it to rename your pilot';

/**
 * Issue #122: how a socket that goes leaves its party: away since `awaySince` (default now; when
 * last heard, for a socket dropped as silent), or taken out at once (`leaveParty`, a ban).
 */
export interface PartyGone {
  awaySince?: number;
  leaveParty?: boolean;
}

/** GET /healthz's view of the game (issue #50): the deploy waits for `draining` with no rooms and no clients. */
export interface ServerHealth {
  draining: boolean;
  /** Rooms not closed yet: lobbies and matches. */
  rooms: number;
  clients: number;
}

export interface ServerOptions {
  lobbySeconds: number;
  /** Force a mode / map (tests); default random from the quick-play pool. */
  mode?: string;
  map?: string;
  log?: (s: string) => void;
  /** Seeds rooms (default Math.random — the server is not the sim). */
  random?: () => number;
  /** Friends only: joins must present this code (unset = anyone may join). */
  joinCode?: string;
  /** At most this many rooms at once (default unlimited). */
  maxRooms?: number;
  /**
   * Issue #54, MAX_ROOM_CPU / 100: a new room opens only while the live rooms and it, at the
   * measured cost of a room tick, take at most this share of the server thread, and not while the
   * loop is dropping ticks (server/capacity.ts). Unset or 0 = no CPU check (tests, the dev server).
   */
  maxRoomLoad?: number;
  /** What times each room tick's cost (default performance.now; tests set a cost per tick). */
  tickClock?: () => number;
  /**
   * Issue #53, ROOM_WORKERS: run each match in a worker thread from this factory (server/roomHost.ts);
   * unset = every room on this thread, as before.
   */
  roomHost?: RoomHostFactory | null;
  /**
   * Issue #53: the cores the rooms' workers may use (ROOM_WORKERS): maxRoomLoad is a share of each
   * of them, so new rooms open while the rooms take at most maxRoomLoad × roomCores of a core.
   * Unset = 1 (one thread runs every room).
   */
  roomCores?: number;
  /** At most this many connected clients (default unlimited): play sockets (room list, lobby, match). */
  maxClients?: number;
  /** Issue #120, MAX_IDLE: at most this many party sockets (`idle`), apart from maxClients (default unlimited; 0 = parties off). */
  maxIdle?: number;
  /** Where telemetry records go (server/TelemetryLog.ts in production); unset = telemetry is dropped. */
  telemetry?: (record: TelemetryRecord) => void;
  /** Issue #52: the event-loop delay of the moment (serve.ts's LoopLag), put in each `room` telemetry record. */
  loopLag?: () => LagSummary;
  /**
   * Pilot accounts (issue #31; server/accounts.ts in production): `hello` with a valid session
   * token binds the socket to that account. Unset = no accounts (dev server, most tests): every
   * player is an unmarked guest under the name they send.
   */
  accounts?: PilotDirectory;
  /** ACCOUNTS_REQUIRED: refuse sockets without a valid session token instead of letting them in as guests. */
  accountsRequired?: boolean;
  /**
   * Moderation (issue #38; server/moderation.ts in production): the operator's word lists, the
   * ban list and where reports go. Unset = the built-in filter, no bans, reports only logged.
   */
  moderation?: ModerationDesk;
  /** CHAT=off (issue #38): no chat at all; players are told (`features`) so the chat line hides. */
  chatOff?: boolean;
  /** Wall clock for reports and bans (default Date.now; `now` elsewhere is a monotonic clock). */
  clock?: () => number;
  /** Issue #118: ms between a running match's owed-pay tallies (default OWED_SAVE_MS; tests shorten it). */
  owedSaveMs?: number;
  /**
   * Issue #45: this server's sim fingerprint (SIM_HASH from src/shared/build.ts in the built
   * server). A `hello` carrying a different one is refused with GAME_UPDATED_CODE. Unset or null
   * (unbuilt dev server, tests) = not checked; a hello without one is not checked either.
   */
  simHash?: string | null;
  /** Issue #82, PLAY_NIGHTS: weekly play nights (quick play waits longer during one); unset = none. */
  playNights?: PlayNightSchedule | null;
  /**
   * Issue #82, LOBBY_WEBHOOK_URL (server/lobbyAlerts.ts LobbyAlerts): told about once a second of
   * the waiting quick-play room (its humans counted as the presence counts are). Unset = no alerts.
   */
  lobbyAlerts?: { observe(quick: QuickWaiting | null, now: number): void } | null;
}

/** Issue #82: the presence counts (and the lobby alerts' look at quick play) are worked out this often. */
export const PRESENCE_COUNT_MS = 1000;

/** What the server core needs from the moderation store (Moderation implements it). */
export interface ModerationDesk {
  /** The filter with the operator's current word lists (rebuilt when words.json changes). */
  readonly filter: TextFilter;
  /** Keep a report for the operator (reports.jsonl). */
  report(r: ReportRecord): void;
  /** The ban in force for this pilot (by account id, or by name for a ban by name), or null. */
  banOf(pilot: { accountId: string | null; name: string }): BanRecord | null;
  /** Goes up whenever the ban list changes; the server then lets banned players go. */
  readonly bansVersion: number;
  /** Whether the ban with this id is still in force (an address hold ends with its ban). */
  banInForce(id: string): boolean;
}

/** A pilot who left this recently still has their address held when a ban for them arrives. */
export const RECENT_PILOT_MS = 15 * 60_000;
export const BANNED_CODE = 'banned';
export const ADDRESS_HELD_MESSAGE = 'New guests cannot join from your network address for now — sign in with your pilot account, or ask whoever runs the server';
export const bannedMessage = (b: BanRecord): string => `You are banned from this server ${banLength(b)} — ask whoever runs it if you think this is a mistake`;

/** Reports one player may make per room (issue #38), each about a different pilot. */
export const REPORTS_PER_ROOM = 3;
/** Reports per address per hour, across reconnects (in memory only). */
export const REPORTS_PER_ADDRESS_HOUR = 10;
export const REPORT_THANKS = 'Thanks — your report was sent to whoever runs this server';


/** What the server core needs from the account store (Accounts implements it). */
export interface PilotDirectory {
  /** The account behind a session token, or null (unknown, malformed, expired). Timing-safe; touches the token's last use. */
  authToken(token: string): AccountPilot | null;
  /** Whether a name is taken by an account, in any casing (and width). */
  isRegisteredName(name: string): boolean;
  /**
   * Issue #37: why this account may not fly this robot (a part it does not own, an upgrade above
   * its own) as a sentence for the player, or null. Optional: without it robots are not checked.
   */
  loadoutProblem?(accountId: string, loadout: Loadout): string | null;
  /**
   * Issue #39: record a finished online match and pay its signed-in pilots from the server's own
   * results, at most once per (match, account) whatever happens → each account paid now, with
   * what it got (a RewardSummary). Optional: without it nothing is recorded or paid here.
   */
  settleMatch?(m: FinishedMatch): Map<string, RewardSummary>;
  /**
   * Issue #118: keep what a match owes its pilot accounts until it is paid (final false: its last
   * tally while it runs; true: its real result, paying it failed). Throws when it cannot.
   */
  saveOwed?(m: FinishedMatch, final: boolean): void;
  /** Issue #118: pay every match still owed but those `skip` names → what was paid, and how many matches are left owed. */
  settleOwed?(skip?: (matchId: string) => boolean): OwedSettlement;
  /**
   * Issue #124: a pilot account's presence graph (accepted friends, no block either way, and who
   * sees it online), or null for an account that is gone; throws when it cannot answer now (the
   * last graph read stays). Optional: without it there is no presence.
   */
  social?(accountId: string): SocialGraphEntry | null;
  /** Issue #125: whether either pilot account blocked the other; throws when it cannot answer now. Optional: the presence graphs stand in. */
  blocked?(a: string, b: string): boolean;
}

/** Issue #118: how often a running match's tally is kept for its pilot accounts (and once at its start). */
export const OWED_SAVE_MS = 30_000;
/** Issue #118: a match whose pay failed (or owed pay left at the start) is tried again after this, then after twice as long each time it fails again… */
export const SETTLE_RETRY_MS = 15_000;
/** …up to this. */
export const SETTLE_RETRY_MAX_MS = 5 * 60_000;
/** The end line of a match paid from its last tally after the server died mid-match. */
export const OWED_TALLY_REASON = 'The match stopped: the server stopped unexpectedly';

/** Modes and maps a custom lobby may pick: every registered arena (the offline Custom battle's lists). */
export function lobbyModes(): string[] {
  return listModes()
    .map((m) => m.id)
    .filter((id) => !NON_LOBBY_MODES.has(id));
}
export function lobbyMaps(): string[] {
  return listMaps()
    .map((m) => m.id)
    .filter((id) => !NON_LOBBY_MAPS.has(id));
}

/** Whether a mode can run on a map (both by id; an unknown map fits nothing). Every room's lobby asks it. */
export function modeFitsMapId(mode: string, map: string): boolean {
  return hasMap(map) && modeFitsMap(mode, getMap(map));
}

const digest = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest();

/**
 * A guest's name on a server with accounts (issue #31): the name they sent, unless an account
 * has it (any casing) — then `Guest-<name>`, or `Guest-<n>` should that be an account too.
 */
function guestName(name: string, clientId: number, dir: PilotDirectory): string {
  if (!dir.isRegisteredName(name)) return name;
  const first = `Guest-${name}`.slice(0, MAX_NAME_LENGTH);
  if (!dir.isRegisteredName(first)) return first;
  // Ends: there are only so many accounts.
  for (let n = clientId; ; n++) if (!dir.isRegisteredName(`Guest-${n}`)) return `Guest-${n}`;
}

export class GameServer {
  readonly rooms = new Map<string, Room>();
  readonly clients = new Map<Conn, Client>();
  private nextClientId = 1;
  readonly opts: ServerOptions;
  private readonly log: (s: string) => void;
  private readonly random: () => number;
  private telemetry: ((record: TelemetryRecord) => void) | undefined;
  private readonly builtinFilter = new TextFilter();
  /** Issue #38: each room's last chat lines (memory only; written to disk only with a report). */
  private readonly roomChat = new WeakMap<Room, ChatLine[]>();
  /** Issue #38: every pilot seated in a room so far (by pilotKey), so one who left can still be reported. */
  private readonly roomPilots = new WeakMap<Room, Map<string, ReportPilot>>();
  /** Issue #38: the pilots a player reported in their current room. */
  private readonly reported = new WeakMap<Client, { room: string; targets: Set<string> }>();
  /** Issue #38: report times per address within the last hour (memory only). */
  private readonly reportTimes = new Map<string, number[]>();
  /** Issue #38: addresses held against banned pilots → until when (wall clock; memory only). */
  private readonly addressHolds = new Map<string, { until: number; ban: string }>();
  /** Issue #38: pilots who left in the last RECENT_PILOT_MS, so a ban arriving just after still holds their address. */
  private recentPilots: { accountId: string | null; name: string; ip: string; at: number }[] = [];
  private bansSeen = 0;
  /** Issue #51: every room tick's cost (ms) since the server started, for /status (the load test diffs two readings). */
  private readonly tickMs = new Histogram();
  /** Finished rooms' stats (for the report / tests). */
  readonly finished: { id: string; stats: Room['stats']; traffic: Room['traffic'] }[] = [];
  /** Issue #120: the parties (memory only). */
  private readonly parties: PartyDesk;
  /** Issue #118: each running match's last owed-pay tally (which match, when). */
  private readonly owedSaved = new WeakMap<Room, { match: string; at: number }>();
  /** Issue #118: finished matches whose pay failed, by match id, kept in memory for the retry. */
  private readonly unpaidMatches = new Map<string, FinishedMatch>();
  /** Issue #118: owed pay in the store that could not be paid yet (at the start, or on a retry). */
  private owedInStore = false;
  /** Issue #118: when the next retry runs (null: scheduled at the next update, if anything is left to pay). */
  private settleRetryAt: number | null = null;
  /** Issue #118: the wait before that retry (SETTLE_RETRY_MS, doubled after each retry that leaves something unpaid). */
  private settleRetryMs = SETTLE_RETRY_MS;
  /** Issue #121: parties whose leader queued them, gathering their members' play sockets. */
  private readonly partyJobs = new Map<Party, { kind: 'quick' | 'create' | 'join'; leader: Client; deadline: number; settings?: Partial<LobbySettings>; room?: Room }>();
  private lastPartyRefresh = 0;
  /** Issue #124: friends' presence (memory only). */
  private readonly presence: PresenceDesk;
  /** Issue #52: pauses in the stream of game updates the players' games reported since the start. */
  private readonly stalls = { count: 0, ms: 0 };
  /** Issues #54 and #132: what the room ticks cost and dropped over the last 10 s (admission). */
  private readonly roomCost = new RoomCostWindow();
  /** Issue #132: overdue room ticks dropped since the start, and when the last were. */
  private ticksDropped = 0;
  /** Issue #132: ms of room ticks run in this loop pass (against CATCH_UP_BUDGET_MS); since #136 a pass is a cycle over the rooms. */
  private passTickMs = 0;
  /** Issue #136: ms of room ticks run in this update call (against PASS_SLICE_MS). */
  private sliceTickMs = 0;
  /** Issue #136: the rooms the current pass has still to visit (empty: the next call starts a pass). */
  private passLeft: Room[] = [];
  /** Issue #136: when each room was last stepped (its own elapsed time: a pass can span several calls). */
  private steppedAt = new WeakMap<Room, number>();
  private readonly catchUp = (): boolean => this.passTickMs < CATCH_UP_BUDGET_MS;
  /** Issue #132: when the loop was last behind (capacity.ts loopBehind), not merely hitched. */
  private behindAt: number | null = null;
  /** The `now` of the latest update (for work that happens between updates, issue #53). */
  private lastUpdateAt = 0;
  /** Issue #82: the presence counts at the last count (null: none yet), and when that was. */
  private counts: PresenceCounts | null = null;
  private lastCountAt = -Infinity;
  /** Issue #82: the play night on now or next (worked out again once it ends). */
  private playNightCache: PlayNightSession | null = null;
  private droppedSinceLog = 0;
  private behindLoggedAt = -Infinity;

  constructor(opts: ServerOptions) {
    this.opts = opts;
    this.log = opts.log ?? ((s) => console.log(s));
    this.random = opts.random ?? Math.random;
    // Telemetry must never cost a player the connection or a room its match: a log that
    // throws is switched off for the rest of the run, with one line saying so.
    const sink = opts.telemetry;
    if (sink) {
      this.telemetry = (r) => {
        try {
          sink(r);
        } catch (err) {
          this.telemetry = undefined;
          this.log(`[telemetry] OFF — the log failed: ${String((err as Error)?.message ?? err)}`);
        }
      };
    }
    const moderation = opts.moderation;
    this.parties = new PartyDesk(
      {
        log: this.log,
        filter: () => this.filter,
        chatOff: !!opts.chatOff,
        report: moderation ? (r) => moderation.report(r) : null,
        clock: () => this.wallClock(),
        maxBadCodes: MAX_BAD_ROOM_CODES,
        refuse: (c, code, message, now, closeCode) => this.refuse(c, code, message, now, closeCode),
        replace: (c, now) => this.kick(c, SEAT_REPLACED_CLOSE, PARTY_MOVED_MESSAGE, now),
        play: (key) => this.playSocket(key),
        // Issue #125: invites, asks and Join follow the friend graphs presence keeps.
        ...(opts.accounts?.social
          ? {
              social: {
                mutual: (a: string, b: string) => this.presence.mutual(a, b),
                blocked: (a: string, b: string) => this.blockedEither(a, b),
                invites: (id: string) => this.presence.invites(id),
                seen: (viewer: string, friend: string) => this.presence.seen(viewer, friend),
              },
            }
          : {}),
      },
      this.random,
    );
    // Issue #118: what an earlier run left owed (it died mid-match, or could not pay a match) is
    // paid before anyone connects: a draw from a match's last tally, or its kept result.
    this.settleOwedRows();
    const dir = opts.accounts;
    this.presence = new PresenceDesk(dir?.social ? { social: (id) => dir.social!(id) } : null);
  }

  /** Issue #125: a block either way between two pilot accounts: the store's word (offline pilots too), else the presence graphs of those online. */
  private blockedEither(a: string, b: string): boolean {
    const dir = this.opts.accounts;
    if (dir?.blocked) {
      try {
        return dir.blocked(a, b);
      } catch {
        /* the store cannot answer now: the graphs read earlier stand in */
      }
    }
    return this.presence.blocked(a, b);
  }

  /** Issue #124: the account store says these pilots' friends or social settings changed (their presence graphs are read again). */
  socialChanged(accountIds: readonly string[]): void {
    this.presence.changed(accountIds);
  }

  /** The name and chat filter in force (issue #38). */
  private get filter(): TextFilter {
    return this.opts.moderation?.filter ?? this.builtinFilter;
  }

  // ---------------------------------------------------------------- connections

  connect(conn: Conn, now: number): Client {
    const c = new Client(this.nextClientId++, conn, now);
    this.clients.set(conn, c);
    if (this.shuttingDown) this.refuse(c, 'restarting', 'The server is restarting — try again in a minute', now, 1012);
    else if (this.draining && this.liveRooms() === 0) this.refuseUpdating(c, now);
    // The hard stop: play and party sockets together (each kind is counted at its hello); with no
    // party cap (maxIdle unset) party sockets do not count here at all.
    else if (this.opts.maxClients !== undefined && this.socketsAgainstCap() > this.opts.maxClients + (this.opts.maxIdle ?? 0)) this.refuse(c, 'server-full', 'The server is full — try again in a few minutes', now, 1013);
    return c;
  }

  /** Sockets the connect-time hard stop counts: all of them, or (no MAX_IDLE) all but party sockets. */
  private socketsAgainstCap(): number {
    if (this.opts.maxIdle !== undefined) return this.clients.size;
    let n = 0;
    for (const o of this.clients.values()) if (o.state !== 'idle') n++;
    return n;
  }

  /** Wrong join codes per address: timestamps within the window. */
  private joinFailures = new Map<string, number[]>();
  private shuttingDown = false;
  private isDraining = false;

  /** Join-code gate. Returns an error to refuse with, or null when the client may join. */
  private checkJoinCode(c: Client, code: unknown, now: number): { code: string; message: string } | null {
    return this.checkJoinCodeFor(c.conn.ip ?? 'unknown', code, now);
  }

  /**
   * The join-code gate for one address (also used by account creation, Stage 9, so both share
   * the same 5-wrong-codes-a-minute limit). Null = may pass.
   */
  checkJoinCodeFor(ip: string, code: unknown, now: number): { code: string; message: string } | null {
    const want = this.opts.joinCode;
    if (!want) return null;
    const recent = (this.joinFailures.get(ip) ?? []).filter((t) => now - t < JOIN_ATTEMPT_WINDOW_MS);
    if (recent.length >= JOIN_ATTEMPTS) {
      this.joinFailures.set(ip, recent);
      return { code: 'join-code-limit', message: 'Too many wrong join codes — wait a minute and try again' };
    }
    const given = typeof code === 'string' ? code.trim().slice(0, 64) : '';
    if (given && timingSafeEqual(digest(given), digest(want))) {
      this.joinFailures.delete(ip);
      return null;
    }
    recent.push(now);
    this.joinFailures.set(ip, recent);
    if (this.joinFailures.size > 10_000) this.joinFailures.clear();
    return given ? { code: 'join-code', message: 'Wrong join code — ask whoever runs the server' } : { code: 'join-code', message: 'This server needs a join code' };
  }

  /**
   * Restart / stop: tell every client, end every room, refuse new connections. The socket
   * layer closes the transport afterwards.
   */
  shutdown(message = 'The server is restarting — try again in a minute'): void {
    this.shuttingDown = true;
    for (const c of this.clients.values()) c.send({ t: 'sys', text: message });
    for (const r of this.rooms.values()) {
      // Issue #39: a match cut short by the stop pays its pilot accounts as a draw (a deploy drains first, so normally none is left).
      try {
        r.abortMatch('The match stopped: server restart');
      } catch (err) {
        this.log(`[room ${r.id}] settling the stopped match failed: ${describeError(err)}`);
      }
      r.close(message);
    }
    // Issue #118: one last try for pay that failed; whatever is still owed is in the store for the next start.
    if (this.unpaidMatches.size) this.retrySettles();
    for (const c of [...this.clients.values()]) {
      c.send({ t: 'error', code: 'restarting', message });
      c.close(1012, message);
    }
    this.clients.clear();
  }

  /** Draining before a deploy (issue #50). */
  get draining(): boolean {
    return this.isDraining;
  }

  /**
   * Start draining (a deploy is waiting; issue #50). No new rooms: quick play, create and join
   * are refused with SERVER_UPDATING_MESSAGE. Lobbies that have not started are closed and
   * their players sent back to the room list with that message; players looking at the list
   * get it too. Running matches (and ones starting) play to their end; their players are told
   * it is the last one. Once no room is left, update() lets everyone still connected go (1012)
   * and connect() refuses new sockets, so the deploy finds the server empty. Calling it again
   * while draining does nothing.
   */
  drain(now: number): void {
    if (this.draining || this.shuttingDown) return;
    this.isDraining = true;
    // Issue #121: no party is seated any more (its leader hears why with everyone at the room list).
    this.partyJobs.clear();
    let lobbies = 0;
    for (const room of this.rooms.values()) {
      if (room.state === 'lobby') {
        lobbies++;
        for (const c of room.release()) this.toBrowse(c, now);
        room.close('server updating');
      } else if (room.state === 'starting' || room.state === 'running') {
        room.broadcast({ t: 'sys', text: DRAIN_MATCH_NOTICE });
      }
    }
    // Everyone now looking at the room list (from a closed lobby or browsing before) is told why.
    for (const c of this.clients.values()) if (c.state === 'browse') this.denyUpdating(c);
    // Issue #122: parties live on through the drain, but end with the restart: their members are told.
    this.parties.drain();
    this.log(`[server] draining for a deploy: ${lobbies} lobby(ies) closed, ${this.liveRooms()} match(es) to finish, ${this.clients.size} client(s) connected`);
  }

  /** Stop draining (the deploy was called off): rooms open again as usual. */
  resume(): void {
    if (!this.draining) return;
    this.isDraining = false;
    this.log('[server] drain called off: open for new rooms again');
  }

  /** "Server updating": no new room for this player; the connection stays. */
  private denyUpdating(c: Client): void {
    this.deny(c, SERVER_UPDATING_CODE, SERVER_UPDATING_MESSAGE);
  }

  /** "Server updating": drained, so this connection is let go (1012 = service restart). */
  private refuseUpdating(c: Client, now: number): void {
    this.refuse(c, SERVER_UPDATING_CODE, SERVER_UPDATING_MESSAGE, now, 1012);
  }

  /** What GET /healthz reports about the game (issue #50). */
  health(): ServerHealth {
    return { draining: this.draining, rooms: this.liveRooms(), clients: this.clients.size };
  }

  private liveRooms(): number {
    let n = 0;
    for (const r of this.rooms.values()) if (r.state !== 'closed') n++;
    return n;
  }

  /**
   * A socket went. Issue #122: its pilot stays in their party, away, or leaves it at once (PartyGone).
   */
  disconnect(conn: Conn, now: number, party: PartyGone = {}): void {
    const c = this.clients.get(conn);
    if (!c) return;
    this.clients.delete(conn);
    if (c.room) c.room.remove(c, 'disconnected', now, party.awaySince ?? now);
    this.parties.gone(c, party.awaySince ?? now, party.leaveParty ?? false);
    c.state = 'closed';
    if (c.join && c.conn.ip && this.opts.moderation) {
      const at = this.wallClock();
      this.recentPilots = this.recentPilots.filter((p) => at - p.at < RECENT_PILOT_MS).slice(-500);
      this.recentPilots.push({ accountId: c.join.accountId, name: c.join.name, ip: c.conn.ip, at });
    }
  }

  /**
   * Whether new guests (and new accounts) from this address are refused for now: a banned pilot
   * used it (issue #38). Memory only; see ADDRESS_HOLD_MS.
   */
  addressHeld(ip: string): boolean {
    const hold = this.addressHolds.get(ip);
    if (!hold) return false;
    if (hold.until > this.wallClock() && this.opts.moderation?.banInForce(hold.ban) !== false) return true;
    this.addressHolds.delete(ip);
    return false;
  }

  /**
   * The account API's moderation checks (issue #38), the same rules as the game socket's: the
   * name filter for new accounts, address holds for new accounts, bans at sign-in.
   */
  accountModeration(): AccountModeration {
    return {
      nameProblem: (name) => (this.filter.checkName(name) === 'ok' ? null : BAD_NAME_MESSAGE),
      createProblem: (ip) => (this.addressHeld(ip) ? 'New pilot accounts cannot be made from your network address for now — ask whoever runs the server' : null),
      signInProblem: (p) => {
        const ban = this.opts.moderation?.banOf({ accountId: p.id, name: p.name });
        return ban ? bannedMessage(ban) : null;
      },
    };
  }

  private holdAddress(ip: string, ban: BanRecord): void {
    const at = this.wallClock();
    const until = Math.min(at + ADDRESS_HOLD_MS, ban.until ?? Infinity);
    const held = this.addressHolds.get(ip);
    if (!held || held.until < until) this.addressHolds.set(ip, { until, ban: ban.id });
    if (this.addressHolds.size > 10_000) this.addressHolds.clear();
  }

  /**
   * The ban list changed (issue #38): banned players still connected are let go with the reason,
   * and the address each was using (or used in the last RECENT_PILOT_MS) takes no new guests for
   * a while. The log names the pilot, never the address.
   */
  private enforceBans(now: number): void {
    const desk = this.opts.moderation;
    if (!desk) return;
    // Unbanned (or run out): the addresses held for that ban take guests again.
    for (const [ip, hold] of this.addressHolds) if (!desk.banInForce(hold.ban)) this.addressHolds.delete(ip);
    for (const c of [...this.clients.values()]) {
      if (!c.join) continue;
      const ban = desk.banOf({ accountId: c.join.accountId, name: c.join.name });
      if (!ban) continue;
      if (c.conn.ip) this.holdAddress(c.conn.ip, ban);
      this.log(`[moderation] ${c.join.name} is banned ${banLength(ban)} — disconnected, address held`);
      // Issue #122: a banned pilot leaves their party at once rather than being kept away.
      this.refuse(c, BANNED_CODE, bannedMessage(ban), now, 1008, { leaveParty: true });
    }
    const at = this.wallClock();
    for (const p of this.recentPilots) {
      if (at - p.at >= RECENT_PILOT_MS) continue;
      const ban = desk.banOf(p);
      if (ban) this.holdAddress(p.ip, ban);
    }
  }

  /** Let a socket go. Issue #122: `party` says how its pilot's party membership goes (see PartyGone). */
  private kick(c: Client, code: number, why: string, now: number, party: PartyGone = {}): void {
    if (c.join) this.log(`[server] dropping ${c.join.name} (client ${c.id}): ${why}`);
    c.close(code, why);
    this.disconnect(c.conn, now, party);
  }

  /** Raw frame from the socket. `binary` frames are refused (the protocol is JSON text). */
  message(conn: Conn, data: string | Uint8Array, binary: boolean, now: number): void {
    const c = this.clients.get(conn);
    if (!c || c.state === 'closed') return;
    c.lastMessageAt = now;
    if (binary || typeof data !== 'string') return this.refuse(c, 'binary', 'Binary messages are not accepted', now);
    if (data.length > MAX_CLIENT_MESSAGE_BYTES) return this.refuse(c, 'too-big', 'Message too large', now, 1009);
    if (!c.msgBucket.take(now)) {
      if (c.noteDrop(now, FLOOD_LIMIT)) this.kick(c, 1008, 'flooding', now);
      return;
    }
    const m = decodeClientMessage(data);
    if (!m) return this.refuse(c, 'bad-message', 'Malformed message', now);
    try {
      this.handle(c, m, now);
    } catch (err) {
      // A bug triggered by one client must never take the server (or its room) down.
      this.log(`[server] error handling ${m.t} from client ${c.id}: ${String(err)}`);
      this.refuse(c, 'server-error', 'Server error', now, 1011);
    }
  }

  /** A player's game reports on itself: checked, stamped with who and where, and passed to the log. */
  private stat(c: Client, kind: string, d: Record<string, unknown>, now: number): void {
    const sink = this.telemetry;
    if (!c.join || !c.statBucket.take(now)) return;
    const clean = cleanStat(kind, d);
    if (!clean) return;
    // Issue #52: the pauses in the stream of updates count for /metrics, with telemetry on or off.
    if (kind === 'stats' && Array.isArray(clean.stallsMs)) {
      for (const ms of clean.stallsMs as number[]) {
        this.stalls.count++;
        this.stalls.ms += Math.max(0, ms);
      }
    }
    // Issue #68: the server's own count of controller frames since the last window, never the client's word.
    let padShare: number | undefined;
    if (kind === 'stats') {
      padShare = c.framesIn ? Math.round((c.padFramesIn / c.framesIn) * 1000) / 1000 : undefined;
      c.framesIn = c.padFramesIn = 0;
    }
    if (!sink) return;
    if (kind === 'err' && ++c.errorReports > MAX_ERROR_REPORTS) return;
    // A signed-in pilot is named by the account's id too (issue #31) — never by its token. Issue
    // #68: the client record and stats windows carry the input device (the latest frame's, else
    // what hello said; stats: and the share of frames a controller drove), so assisted and
    // unassisted accuracy can be compared from the log.
    const device = kind === 'client' || kind === 'stats' ? { input: c.lastDevice ?? c.join.input, ...(padShare !== undefined ? { padShare } : {}) } : {};
    sink({ kind, room: c.room?.id ?? null, tick: c.room?.matchTick ?? 0, pilot: c.join.name, ...(c.join.accountId ? { account: c.join.accountId } : {}), ...clean, ...device });
  }

  private refuse(c: Client, code: string, message: string, now: number, closeCode = 1003, party?: { leaveParty: boolean }): void {
    c.send({ t: 'error', code, message });
    this.kick(c, closeCode, message, now, { leaveParty: party?.leaveParty ?? false });
  }

  private handle(c: Client, m: ClientMessage, now: number): void {
    switch (m.t) {
      case 'hello':
        return this.hello(c, m, now);
      case 'ping': {
        if (m.r !== undefined) c.rttMs = m.r;
        // Issue #24: in a match the pong also carries the pilots' pings for the scoreboard; issue
        // #68: and the robots flown with a controller.
        const p = c.state === 'match' ? c.room?.pilotPings() : undefined;
        const pad = c.state === 'match' ? c.room?.padRobots() : undefined;
        c.send({ t: 'pong', c: m.c, k: c.room?.matchTick ?? 0, ...(p ? { p } : {}), ...(pad?.length ? { pad } : {}) });
        return;
      }
      case 'in': {
        if (c.state !== 'match' || c.left || !Array.isArray(m.f)) return;
        const frames: InputFrame[] = [];
        let pads = 0;
        for (const p of m.f.slice(0, MAX_FRAMES_PER_MESSAGE)) {
          const f = unpackInput(p);
          if (!f) continue;
          frames.push(f);
          // Issue #68: the disclosure bit is counted here and never reaches the sim.
          const pad = isPadFrame(p);
          if (pad) pads++;
          c.lastDevice = pad ? 'pad' : 'kbm';
        }
        c.framesIn += frames.length;
        c.padFramesIn += pads;
        // Issue #53: the room queues them for its sim (in its worker, with that room's next batch);
        // issue #56: there, on arrival, the echo `k` times the round trip and each view tick is clamped.
        if (c.room) c.room.input(c, frames, pads > 0, m.k);
        else c.queueWithoutViewTicks(frames);
        return;
      }
      case 'chat':
        return this.chat(c, m.text, m.team, now);
      case 'report':
        return this.report(c, m.pilot, m.reason, now);
      case 'callout':
        if (c.state === 'match' && !c.left) c.room?.callout(c, m);
        return;
      case 'stat':
        return this.stat(c, m.k, m.d, now);
      case 'party':
        // Issue #120: parties are run from the garage's party socket, never from a play socket.
        if (c.state !== 'idle') return this.deny(c, 'party', 'Parties are run from the garage');
        return this.parties.command(c, m, now);
      case 'status':
        // Issue #124: only the garage socket says what the server cannot see; one every 2 s.
        if (c.state === 'idle' && c.statusBucket.take(now)) c.status = m.s;
        return;
      case 'loaded':
        if (c.state === 'match' && !c.left) c.room?.loaded(c);
        return;
      case 'leave':
        if (c.state === 'lobby') {
          c.room?.remove(c, 'left', now);
          this.toBrowse(c, now);
        } else if (c.room) c.room.remove(c, 'left', now);
        return;
      case 'quick':
      case 'create':
      case 'join': {
        // Rooms are cheap but not free: entering one shares the lobby command allowance.
        if (c.state !== 'browse') return;
        // Draining (issue #50) refuses new rooms; joinRoom still lets a dropped pilot back into a
        // match that is playing to its end (issue #25).
        if (this.draining && m.t !== 'join') return this.denyUpdating(c);
        if (!c.lobbyBucket.take(now)) return this.deny(c, 'too-fast', 'Slow down a little');
        // Issue #121: in a party of two or more, the leader queues for everyone. Taking your own
        // robot back in a running match (#25) is always yours to do.
        const pm = this.parties.memberOf(c);
        if (pm && !(m.t === 'join' && this.canRejoin(c, m.room, m.resume, now))) return this.partyQueue(c, pm, m, now);
        if (m.t === 'quick') return this.quick(c, now);
        if (m.t === 'create') return this.create(c, m.settings, now);
        return this.joinRoom(c, m.room, now, m.resume);
      }
      case 'kick':
        return this.lobbyKick(c, m.player, now);
      case 'loadout':
        return this.changeLoadout(c, m.loadout, now);
      case 'team':
      case 'ready':
      case 'set':
      case 'preset':
      case 'bot':
      case 'move':
      case 'start':
        return this.lobbyCommand(c, m, now);
    }
  }

  /** A refusal the player sees; the connection stays. */
  private deny(c: Client, code: string, message: string): void {
    c.send({ t: 'denied', code, message });
  }

  /** The client is looking at the room list (after hello, or back from a lobby). */
  private toBrowse(c: Client, now: number): void {
    c.state = 'browse';
    c.room = null;
    c.browseSince = now;
    c.lastRooms = '';
    this.sendRooms(c, this.roomListText(now));
  }

  /** The listed rooms as JSON text: open lobbies first (most players first), then matches in progress. */
  private roomListText(now: number): string {
    const order = { lobby: 0, starting: 1, running: 2 } as const;
    const list = [...this.rooms.values()]
      .map((r) => r.summary(now))
      .filter((x) => x !== null)
      .sort((a, b) => order[a.state] - order[b.state] || b.humans - a.humans || a.id.localeCompare(b.id))
      .slice(0, ROOM_LIST_MAX);
    return JSON.stringify(list);
  }

  private sendRooms(c: Client, text: string): void {
    if (c.lastRooms === text) return;
    c.lastRooms = text;
    c.sendRaw(`{"t":"rooms","rooms":${text}}`);
  }

  /** Issue #54: whether one more room may open now, from the room cap and the measured headroom (server/capacity.ts). */
  private admission(window: RoomCost = this.roomCost.totals()): Admission {
    // Issue #53: with room workers the main thread's own event loop counts too (the sockets).
    const mainLagMs = this.opts.roomHost && this.opts.loopLag ? this.opts.loopLag().p99 : undefined;
    return roomAdmission({ rooms: this.liveRooms(), window, ...(mainLagMs !== undefined ? { mainLagMs } : {}) }, { maxRooms: this.opts.maxRooms, maxLoad: this.opts.maxRoomLoad ?? 0, cores: this.opts.roomCores ?? 1 });
  }

  /** Why no new room may open now, as the player is told it (`server-full`), or null. */
  private noNewRoom(): string | null {
    const a = this.admission();
    if (a.ok) return null;
    if (a.why === 'rooms') return `All ${this.opts.maxRooms} rooms are busy — try again when a match ends`;
    return 'The server is running as many matches as it can — try again when a match ends';
  }

  /** Seat a pilot in a room's lobby (`team`: with their party, issue #121) → whether they sit there now. */
  private seat(c: Client, room: Room, now: number, team?: Team): boolean {
    const r = room.join(c, now, team);
    if (!r.ok) {
      this.deny(c, 'room-full', r.error);
      return false;
    }
    this.notePilot(room, c);
    this.log(`[room ${room.id}] ${c.join!.name} joined (${room.humanCount}/${room.lobby.settings.teamSize * 2})`);
    return true;
  }

  /** A pilot is in this room now (issue #38: they can be reported from it, even after they leave). */
  private notePilot(room: Room, c: Client): void {
    const pilots = this.roomPilots.get(room) ?? new Map<string, ReportPilot>();
    this.roomPilots.set(room, pilots);
    pilots.set(pilotKey(c.join!.name), { name: c.join!.name, account: c.join!.accountId });
  }

  /**
   * Quick play: an open quick-play lobby first (players are waiting there); else (issue #25) a
   * running quick-play match early enough to take over one of its bots; else a new room.
   */
  private quick(c: Client, now: number): void {
    if (c.state !== 'browse') return;
    let room = [...this.rooms.values()].find((r) => r.kind === 'quick' && r.open);
    if (!room) {
      for (const r of this.rooms.values()) {
        if (r.kind === 'quick' && r.state === 'running' && r.backfill(c, now)?.ok) return this.notePilot(r, c);
      }
      const full = this.noNewRoom();
      if (full) return this.deny(c, 'server-full', full);
      room = this.createRoom('quick', now);
    }
    this.seat(c, room, now);
  }

  private create(c: Client, settings: Partial<LobbySettings> | undefined, now: number): void {
    if (c.state !== 'browse') return;
    const full = this.noNewRoom();
    if (full) return this.deny(c, 'server-full', full);
    const room = this.createRoom('custom', now);
    this.seat(c, room, now);
    // The creator is the host now: their wishes go through the same checks as later changes.
    if (settings && Object.keys(settings).length) {
      const r = room.lobby.applySettings(c.id, settings);
      if (!r.ok) this.deny(c, 'bad-settings', r.error);
      room.broadcastLobby(now);
    }
  }

  /**
   * Join a room by its code. A running match (issue #25): a pilot whose connection dropped takes
   * their robot back (by account or by `resume`, the token their `start` carried); anyone else
   * takes over a bot while the match is in its backfill window. Draining, only the first.
   */
  private joinRoom(c: Client, raw: string, now: number, resume?: string): void {
    if (c.state !== 'browse') return;
    const code = raw.trim().toUpperCase();
    const room = /^[A-Z0-9]{1,8}$/.test(code) ? this.rooms.get(code) : undefined;
    if (!room || room.state === 'closed') {
      if (this.draining) return this.denyUpdating(c);
      if (++c.badRoomCodes > MAX_BAD_ROOM_CODES) return this.refuse(c, 'room-guessing', 'Too many wrong room codes', now, 1008);
      return this.deny(c, 'no-room', `No room ${code || '(empty)'} — check the code`);
    }
    const back = room.rejoin(c, resume, now);
    if (back) {
      if (back.replaced) this.refuse(back.replaced, SEAT_REPLACED_CODE, SEAT_REPLACED_MESSAGE, now, SEAT_REPLACED_CLOSE);
      return this.notePilot(room, c);
    }
    if (this.draining) return this.denyUpdating(c);
    const late = room.backfill(c, now);
    if (late?.ok) return this.notePilot(room, c);
    if (late) return this.deny(c, 'room-started', late.error);
    if (room.state !== 'lobby') return this.deny(c, 'room-started', 'That match has already started — joining a running match is not allowed');
    if (!room.open) return this.deny(c, 'room-full', 'That room is full');
    this.seat(c, room, now);
  }

  // ---------------------------------------------------------------- parties queue together (issue #121)

  /** The play socket (room list, lobby or match) of the pilot with this party key. */
  private playSocket(key: string): Client | undefined {
    for (const o of this.clients.values()) if (o.partyKey === key && (o.state === 'browse' || o.state === 'lobby' || o.state === 'match')) return o;
    return undefined;
  }

  /** Issue #25 before #121: whether a `join` takes this pilot's own robot back in a running match. */
  private canRejoin(c: Client, raw: string, resume: string | undefined, now: number): boolean {
    const room = this.rooms.get(raw.trim().toUpperCase());
    return !!room && room.hasClaim(c, resume, now);
  }

  /**
   * `quick`, `create` or `join` from a member of a party of two or more. The leader's acts for
   * the whole party once every member is ready (else 'party-wait' with the "Waiting for…" line):
   * the party is gathered (members at the room list at once; the others are called through their
   * party socket and come with `quick`) and seated together, within PARTY_GATHER_MS. Another
   * member's `quick` (or `join` of the party's room) seats them with the party while it queues or
   * plays; anything else is refused ('party-leader': leave the party to play alone).
   *
   * Issue #152: members waiting in a lobby do not hold the leader (partyQueue.ts queueBlocker).
   * The leader's queueing takes them out of it (pullParty) so they are gathered with the rest, save
   * those already seated in the room the leader joins: the leader (and anyone called) sits down on
   * their team. A member in a running match still holds the party ("In a battle"). Leaving a lobby
   * moves nobody; only the leader's next queueing does. While draining (#50) nobody is moved.
   */
  private partyQueue(c: Client, pm: PartyMembership, m: Extract<ClientMessage, { t: 'quick' | 'create' | 'join' }>, now: number): void {
    const { party } = pm;
    if (!pm.leader) {
      const lead = this.playSocket(this.parties.keys(party)[0]!);
      const ownRoom = m.t === 'join' && !!lead?.room && lead.room.id === m.room.trim().toUpperCase();
      if (m.t === 'quick' || ownRoom) {
        // Drain (#50) wins: no member is seated in a room any more (`join` passed the drain check for #25's rejoin).
        if (this.draining) return this.denyUpdating(c);
        if (this.partyJobs.has(party)) return this.gatherParty(party, now);
        if (this.followParty(c, lead, now)) return;
      }
      return this.deny(c, PARTY_LEADER_CODE, `${pm.leaderName} leads your party, so they start its matches — leave the party to play alone`);
    }
    // Drain (#50) wins: no new room for the party, and nobody is taken out of a lobby for one.
    if (this.draining) return this.denyUpdating(c);
    const blocker = this.parties.blocker(party);
    if (blocker) return this.deny(c, PARTY_WAIT_CODE, blocker);
    let room: Room | undefined;
    if (m.t === 'join') {
      room = this.rooms.get(m.room.trim().toUpperCase());
      // A wrong code, a room that is gone, a match past its window: the usual answers (and counts).
      if (!room || room.state === 'closed' || (room.state !== 'lobby' && !room.backfillOffer(now))) return this.joinRoom(c, m.room, now);
      // Issue #152: back into the lobby the members sit in: they keep their seats and the leader sits with them.
      const why = this.seatedPartyTeam(room, party, c) ? null : this.noRoomForParty(room, party.members.length, now);
      if (why) return this.deny(c, why.code, why.message);
    }
    // No room can open: say so before anyone is taken out of their lobby for one.
    const full = m.t === 'create' ? this.noNewRoom() : null;
    if (full) return this.deny(c, 'server-full', full);
    this.pullParty(party, pm.leaderName, room, now);
    this.partyJobs.set(party, { kind: m.t, leader: c, deadline: now + PARTY_GATHER_MS, ...(m.t === 'create' && m.settings ? { settings: m.settings } : {}), ...(room ? { room } : {}) });
    this.log(`[party ${party.id}] queueing (${m.t}, ${party.members.length})`);
    this.parties.call(party, m.t);
    this.gatherParty(party, now);
  }

  /**
   * Issue #152: the leader queues the party: members waiting in a lobby (its match not started)
   * other than `keep` (the room the leader joins) are taken out of it, as Leave would, and told
   * why, so the gathering seats them with the party. Their old lobby carries on without them.
   */
  private pullParty(party: Party, leaderName: string, keep: Room | undefined, now: number): void {
    for (const key of this.parties.keys(party).slice(1)) {
      const p = this.playSocket(key);
      const room = p?.room;
      if (!p || p.state !== 'lobby' || !room || room.state !== 'lobby' || room === keep) continue;
      room.remove(p, 'left', now);
      this.toBrowse(p, now);
      p.send({ t: 'sys', text: `${leaderName} is taking the party to a new match` });
      this.log(`[party ${party.id}] a member left their lobby with the party`);
    }
  }

  /** Issue #152: the team a member of this party (other than `except`) sits on in this room's lobby, or null. */
  private seatedPartyTeam(room: Room, party: Party, except: Client): Team | null {
    if (room.state !== 'lobby') return null;
    for (const o of room.clients) {
      const team = o !== except && this.parties.memberOf(o)?.party === party ? room.sideOf(o) : null;
      if (team) return team;
    }
    return null;
  }

  /**
   * The party's queueing goes ahead once every member's play socket is at the room list (or,
   * issue #152, already seated in the lobby the leader joins), or `force` (PARTY_GATHER_MS ran
   * out: the ones there go, the others follow when they come).
   */
  private gatherParty(party: Party, now: number, force = false): void {
    const job = this.partyJobs.get(party);
    if (!job) return;
    if (job.leader.state !== 'browse' || !this.clients.has(job.leader.conn)) {
      this.partyJobs.delete(party);
      return;
    }
    const others: Client[] = [];
    let missing = 0;
    for (const k of this.parties.keys(party).slice(1)) {
      const p = this.playSocket(k);
      if (p && p.state === 'browse' && p !== job.leader) others.push(p);
      else if (!p || !job.room || p.room !== job.room || p.state !== 'lobby') missing++;
    }
    if (!force && missing) return;
    this.partyJobs.delete(party);
    const pilots = [job.leader, ...others];
    if (this.draining) return pilots.forEach((p) => this.denyUpdating(p));
    if (job.kind === 'quick') this.placeQuick(party, pilots, now);
    else if (job.kind === 'create') this.placeCreate(pilots, job.settings, now);
    else this.placeJoin(party, pilots, job.room!, now);
    this.parties.refresh();
  }

  /** Quick play for a party (partyQueue.ts placeParty): an open quick lobby, a running match's bots (#25), or a new room. */
  private placeQuick(party: Party, pilots: Client[], now: number): void {
    const lobbies: SeatOffer[] = [];
    const running: SeatOffer[] = [];
    for (const r of this.rooms.values()) {
      if (r.kind !== 'quick') continue;
      const o = r.open ? r.lobbyOffer() : r.backfillOffer(now);
      if (o) (r.open ? lobbies : running).push({ room: r.id, ...o, parties: this.partyTeams(r, party) });
    }
    const pick = placeParty(pilots.length, [...lobbies, ...running]);
    let room = pick ? this.rooms.get(pick.room) : undefined;
    const team: Team = pick?.team ?? 'red';
    if (!room) {
      const full = this.noNewRoom();
      if (full) return pilots.forEach((p) => this.deny(p, 'server-full', full));
      room = this.createRoom('quick', now);
    }
    for (const p of pilots) this.seatWithParty(p, room, team, now);
  }

  /** The leader's Create lobby: they host it, and the party sits on the host's team (the other one only past the team size). */
  private placeCreate(pilots: Client[], settings: Partial<LobbySettings> | undefined, now: number): void {
    const [lead, ...rest] = pilots;
    this.create(lead!, settings, now);
    const room = lead!.room;
    const team = room ? room.lobby.teamOf(lead!.id) : null;
    if (!room || !team) return rest.forEach((p) => this.deny(p, 'party', 'Your party leader could not open a lobby'));
    for (const p of rest) this.seatWithParty(p, room, team, now);
  }

  /**
   * The leader's Join by code (checked again: the room may have changed while the party gathered).
   * Issue #152: where members of the party already sit in its lobby, the others join their team.
   */
  private placeJoin(party: Party, pilots: Client[], room: Room, now: number): void {
    const seated = this.seatedPartyTeam(room, party, pilots[0]!);
    if (seated) return pilots.forEach((p) => this.seatWithParty(p, room, seated, now));
    const why = this.noRoomForParty(room, pilots.length, now);
    if (why) return pilots.forEach((p) => this.deny(p, why.code, why.message));
    const team = this.partySide(room, pilots.length, now)!;
    for (const p of pilots) this.seatWithParty(p, room, team, now);
  }

  /**
   * Issue #121: the team a party of `size` takes in this room (partyQueue.ts placeParty), or null.
   * A custom lobby with seats enough but no team big enough takes the party together as far as the
   * seats go (the host can move players); quick play and running matches never split a party.
   */
  private partySide(room: Room, size: number, now: number): Team | null {
    const o = room.state === 'lobby' ? room.lobbyOffer() : room.backfillOffer(now);
    if (!o) return null;
    const team = placeParty(size, [{ room: room.id, ...o, parties: [] }])?.team ?? null;
    if (team || room.state !== 'lobby' || room.kind !== 'custom' || o.free.red + o.free.blue < size) return team;
    return o.humans.blue < o.humans.red ? 'blue' : 'red';
  }

  /** Issue #121: why this room cannot take a party of `size` now ("Room has 2 free seats; your party is 3"), or null. */
  private noRoomForParty(room: Room, size: number, now: number): { code: string; message: string } | null {
    if (room.state === 'closed') return { code: 'no-room', message: `No room ${room.id} — check the code` };
    if (this.partySide(room, size, now)) return null;
    if (room.state !== 'lobby') return { code: 'room-started', message: `That match has no room for your party of ${size} now` };
    const free = room.lobby.settings.teamSize * 2 - room.lobby.humanCount;
    if (free >= size) return { code: 'room-full', message: `No team in that room has ${size} free seats for your party` };
    return { code: 'room-full', message: `Room has ${free} free seat${free === 1 ? '' : 's'}; your party is ${size}` };
  }

  /**
   * One party member into the room on the party's team: a lobby seat, or (running) a bot to take
   * over. In quick play a full party team is a refusal, never a seat on the other team.
   */
  private seatWithParty(c: Client, room: Room, team: Team, now: number): boolean {
    if (c.state !== 'browse') return false;
    if (room.state === 'lobby') {
      if (room.kind === 'quick' && room.lobbyOffer().free[team] < 1) {
        this.deny(c, 'room-full', 'Your party\'s team is full — you join its next match');
        return false;
      }
      return this.seat(c, room, now, team);
    }
    const r = room.backfill(c, now, team);
    if (r?.ok) {
      this.notePilot(room, c);
      return true;
    }
    this.deny(c, 'room-started', r?.error ?? 'Your party\'s match has started — you join the next one');
    return false;
  }

  /** A member comes after the party was seated: into the leader's room, on the leader's team. */
  private followParty(c: Client, lead: Client | undefined, now: number): boolean {
    const room = lead?.room;
    const team = room && room.state !== 'closed' ? room.sideOf(lead) : null;
    if (!room || !team) return false;
    this.seatWithParty(c, room, team, now);
    return true;
  }

  /** Teams in this room holding another party (two of its members or more), so a second party sits opposite. */
  private partyTeams(room: Room, except: Party): Team[] {
    const counts = new Map<Party, Record<Team, number>>();
    for (const o of room.clients) {
      const pm = this.parties.memberOf(o);
      const t = room.sideOf(o);
      if (!pm || pm.party === except || !t) continue;
      const n = counts.get(pm.party) ?? { red: 0, blue: 0 };
      n[t]++;
      counts.set(pm.party, n);
    }
    const out = new Set<Team>();
    for (const n of counts.values()) for (const t of ['red', 'blue'] as const) if (n[t] >= 2) out.add(t);
    return [...out];
  }

  /** Whether another member of this pilot's party sits in the same room (quick play keeps them on one team). */
  private partyMateHere(c: Client, room: Room): boolean {
    const pm = this.parties.memberOf(c);
    return !!pm && room.clients.some((o) => o !== c && this.parties.memberOf(o)?.party === pm.party);
  }

  private lobbyCommand(c: Client, m: LobbyCommand, now: number): void {
    if (c.state !== 'lobby' || !c.room) return;
    if (!c.lobbyBucket.take(now)) return this.deny(c, 'too-fast', 'Slow down a little');
    // Issue #121: in quick play a party stays on its team (a custom room's host can still move anyone).
    if (m.t === 'team' && c.room.kind === 'quick' && this.partyMateHere(c, c.room)) return this.deny(c, 'lobby', 'Your party stays together on one team in quick play');
    const r = c.room.command(c, m, now);
    if (!r.ok) this.deny(c, 'lobby', r.error);
  }

  /**
   * The player picked another robot (issue #19): checked exactly like `hello`'s. Browsing, it is
   * the robot for the next room; seated, the room shows it on the seat. An illegal robot, or one
   * sent once the match is starting, is refused with `denied` and the robot stays as it was.
   */
  private changeLoadout(c: Client, raw: unknown, now: number): void {
    if (!c.join || (c.state !== 'browse' && c.state !== 'lobby')) return this.deny(c, ROBOT_LOCKED_CODE, ROBOT_LOCKED_MESSAGE);
    if (!c.lobbyBucket.take(now)) return this.deny(c, 'too-fast', 'Slow down a little');
    const robot = checkLoadout(raw);
    if (!robot.ok) return this.deny(c, robot.code, robot.message);
    this.cleanRobotName(robot.loadout);
    const problem = this.ownershipProblem(c.join.accountId, robot.loadout);
    if (problem) return this.deny(c, NOT_OWNED_CODE, problem);
    if (c.state === 'browse' || !c.room) {
      c.join.loadout = robot.loadout;
      return;
    }
    const r = c.room.changeRobot(c, robot.loadout, now);
    if (!r.ok) this.deny(c, ROBOT_LOCKED_CODE, r.error);
  }

  /** A robot's name reaches every seat in the lobby: a rude one is shown as "Robot" (issue #38). */
  private cleanRobotName(loadout: { name: string }): void {
    if (this.filter.checkName(loadout.name) === 'blocked') loadout.name = 'Robot';
  }

  /** Host removes a player from the lobby: they go back to the room list. */
  private lobbyKick(c: Client, player: number, now: number): void {
    const room = c.room;
    if (c.state !== 'lobby' || !room || room.state !== 'lobby') return;
    if (!c.lobbyBucket.take(now)) return this.deny(c, 'too-fast', 'Slow down a little');
    const ok = room.lobby.canKick(c.id, player);
    if (!ok.ok) return this.deny(c, 'lobby', ok.error);
    const target = room.clients.find((x) => x.id === player);
    if (!target) return this.deny(c, 'lobby', 'No such player');
    room.remove(target, 'kicked', now);
    this.toBrowse(target, now);
    this.deny(target, 'kicked', 'The host removed you from the lobby');
    room.broadcast({ t: 'sys', text: `${target.join?.name ?? 'A player'} was removed by the host` });
    this.log(`[room ${room.id}] ${target.join?.name} removed by the host`);
  }

  private hello(c: Client, m: Extract<ClientMessage, { t: 'hello' }>, now: number): void {
    if (c.state !== 'new' || c.join) return this.refuse(c, 'bad-state', 'Already joined', now);
    // Issue #45: a page built from other rules (a tab left open across a deploy) reloads first.
    const sim = this.opts.simHash;
    if (sim && typeof m.sim === 'string' && m.sim !== sim) return this.refuse(c, GAME_UPDATED_CODE, GAME_UPDATED_MESSAGE, now, 1008);
    const gate = this.checkJoinCode(c, m.code, now);
    if (gate) return this.refuse(c, gate.code, gate.message, now, 1008);
    // Issue #120: a party socket flies no robot: whatever it sent, the starter robot stands in.
    const idle = m.idle === true;
    const res = checkHello(idle ? { ...m, loadout: cloneLoadout(STARTER_LOADOUT) } : m);
    if (!res.ok) return this.refuse(c, res.code, res.message, now);
    const identity = this.identify(c, res.join, m.token, idle, now, m.resume);
    // Issue #127: a stale socket this one replaces does not count against the cap.
    const full = this.capacityProblem(c, idle, ('replace' in identity && identity.replace) || []);
    if (full) return this.refuse(c, full.code, full.message, now, 1013);
    if ('refuse' in identity) return this.refuse(c, identity.refuse.code, identity.refuse.message, now, 1008);
    // Issue #38: a name that spells something rude, or a staff / game / bot name, is refused
    // (neutral wording). An account pilot cannot pick another, so the operator renames them.
    if (this.filter.checkName(identity.who.name) !== 'ok') {
      return this.refuse(c, BAD_NAME_CODE, identity.who.accountId ? BAD_ACCOUNT_NAME_MESSAGE : BAD_NAME_MESSAGE, now, 1008);
    }
    // Bans (issue #38): by account, or by name; then a guest from an address held against a banned pilot.
    const ban = this.opts.moderation?.banOf({ accountId: identity.who.accountId, name: identity.who.name });
    if (ban) return this.refuse(c, BANNED_CODE, bannedMessage(ban), now, 1008);
    if (!identity.who.accountId && c.conn.ip && this.addressHeld(c.conn.ip)) return this.refuse(c, BANNED_CODE, ADDRESS_HELD_MESSAGE, now, 1008);
    this.cleanRobotName(res.join.loadout);
    const problem = idle ? null : this.ownershipProblem(identity.who.accountId, res.join.loadout);
    if (problem) return this.refuse(c, NOT_OWNED_CODE, problem, now);
    // Issue #127: the account's stale socket goes now (its lobby seat or robot is freed for this one).
    for (const o of identity.replace ?? []) this.refuse(o, SEAT_REPLACED_CODE, SEAT_REPLACED_MESSAGE, now, SEAT_REPLACED_CLOSE);
    c.join = { ...res.join, ...identity.who };
    // Issue #124: a pilot account's friend graph is read now, not in the server loop's presence flush.
    if (c.join.accountId) this.presence.online(c.join.accountId);
    if (idle) {
      c.state = 'idle';
      if (this.opts.chatOff) c.send({ t: 'features', chat: false });
      if (identity.notice) c.send({ t: 'sys', text: identity.notice });
      return this.parties.hello(c, m.party, now);
    }
    // Issue #121: which party member this play socket is (account, or the guest's party token).
    this.parties.identify(c, m.party);
    this.toBrowse(c, now);
    if (this.opts.chatOff) c.send({ t: 'features', chat: false });
    if (identity.notice) c.send({ t: 'sys', text: identity.notice });
    if (this.draining) this.denyUpdating(c);
    // A member called by the leader's queueing: here now, perhaps the last one waited for.
    const pm = this.parties.memberOf(c);
    if (pm && !this.draining) this.gatherParty(pm.party, now);
  }

  /**
   * Issue #120: whether there is room for one more socket of this kind. Play sockets (room list,
   * lobby, match) are counted against maxClients, party sockets against maxIdle (0 = parties off).
   */
  private capacityProblem(c: Client, idle: boolean, replaced: readonly Client[] = []): { code: string; message: string } | null {
    let n = 0;
    for (const o of this.clients.values()) if (o !== c && o.join && (o.state === 'idle') === idle && o.state !== 'closed' && !replaced.includes(o)) n++;
    if (idle) {
      const max = this.opts.maxIdle;
      if (max === 0) return { code: 'parties-off', message: 'Parties are off on this server' };
      return max !== undefined && n >= max ? { code: 'server-full', message: 'Parties are full on this server — try again in a few minutes' } : null;
    }
    const max = this.opts.maxClients;
    return max !== undefined && n >= max ? { code: 'server-full', message: 'The server is full — try again in a few minutes' } : null;
  }

  /** Issue #37: a signed-in pilot flies only what the account owns (guests are not checked: unverified). */
  private ownershipProblem(accountId: string | null, loadout: Loadout): string | null {
    return accountId ? (this.opts.accounts?.loadoutProblem?.(accountId, loadout) ?? null) : null;
  }

  /**
   * Who a hello's sender is (issue #31). With a valid session token: the account, its name and
   * the level its stored progress earned. Otherwise a guest under the name they sent, unless an
   * account has that name (any casing): then Guest-<name>, and `notice` tells them why. A token
   * that is no good (expired after months unused, signed out elsewhere, made up) is a guest
   * too, told so. ACCOUNTS_REQUIRED: no guests — `refuse` says why. Issue #127: `replace` lists the
   * account's stale play sockets (seats.ts accountSocketVerdict; `resume` = hello.resume) that
   * hello lets go once every other check has passed.
   */
  private identify(
    c: Client,
    join: JoinRequest,
    token: unknown,
    idle: boolean,
    now: number,
    resume: unknown,
  ): { who: Pick<JoinRequest, 'name' | 'level' | 'accountId' | 'verified'>; notice?: string; replace?: Client[] } | { refuse: { code: string; message: string } } {
    const dir = this.opts.accounts;
    if (!dir) {
      if (this.opts.accountsRequired) return { refuse: { code: 'accounts-off', message: 'This server only takes pilot accounts, and they are off right now — tell whoever runs it' } };
      return { who: { name: join.name, level: join.level, accountId: null } };
    }
    const given = typeof token === 'string' && token !== '';
    const pilot = given ? dir.authToken(token) : null;
    if (pilot) {
      // One account, one robot: a second tab or device waits until the first has gone (a
      // closed tab is noticed at once). The live one is never cut off, so a stray second tab
      // cannot end a running battle. Issue #127: a lost connection is noticed only after
      // SILENT_TIMEOUT_MS, so one already silent past STALE_SOCKET_MS, or one flying the robot
      // whose resume token this hello carries, is replaced (close 4000) instead (seats.ts).
      // Issue #120: the garage's party socket is apart: one party socket and one play socket.
      // Issue #122: a newer party socket is never refused: it takes the party over (PartyDesk),
      // and the older one is let go with 4000, as #25's resume token does for a seat.
      const replace: Client[] = [];
      if (!idle) {
        const proof = typeof resume === 'string' && resume !== '' ? resume.slice(0, 64) : null;
        for (const o of this.clients.values()) {
          if (o !== c && o.state !== 'closed' && o.state !== 'idle' && o.join?.accountId === pilot.id) {
            const verdict = accountSocketVerdict({ silentMs: now - o.lastMessageAt, resumeMatches: proof !== null && !!o.room?.holdsResume(o, proof) });
            if (verdict === 'refuse') {
              return { refuse: { code: ALREADY_CONNECTED_CODE, message: `${pilot.name} is already connected (another tab or device?) — close it, or wait ${STALE_SOCKET_MS / 1000} seconds and try again` } };
            }
            replace.push(o);
          }
        }
      }
      return { who: { name: pilot.name, level: pilot.level, accountId: pilot.id, verified: true }, replace };
    }
    if (this.opts.accountsRequired) {
      return given
        ? { refuse: { code: 'signed-out', message: 'Your sign-in has expired — sign in again from the garage (top left), then reconnect' } }
        : { refuse: { code: 'account-required', message: 'This server is for pilot accounts — create one or sign in from the garage (top left)' } };
    }
    const name = guestName(join.name, c.id, dir);
    const who = { name, level: join.level, accountId: null, verified: false };
    if (given) return { who, notice: `Your sign-in has expired, so you play as a guest (${name}). Sign in again from the garage to fly your pilot.` };
    return name === join.name ? { who } : { who, notice: `${join.name} is a registered pilot, so you play as ${name}. Sign in from the garage to use your own pilot.` };
  }

  private chat(c: Client, raw: string, teamOnly: boolean, now: number): void {
    const room = c.room;
    if (!room || !c.join || this.opts.chatOff) return;
    if (!c.chatBucket.take(now)) {
      c.send({ t: 'sys', text: 'You are chatting too fast' });
      return;
    }
    const typed = cleanChat(raw);
    if (!typed) return;
    const text = this.filter.maskChat(typed);
    const team = room.teamOf(c);
    const only = teamOnly && team !== null;
    room.broadcast({ t: 'chat', from: c.join.name, team: team ?? 'red', teamOnly: only, text }, only ? (o) => room.teamOf(o) === team : undefined);
    // The room's recent chat, as typed, for a report (issue #38). Memory only, and only where reports are kept.
    if (!this.opts.moderation) return;
    const lines = this.roomChat.get(room) ?? [];
    this.roomChat.set(room, lines);
    lines.push({ at: this.wallClock(), from: c.join.name, team: team ?? 'red', teamOnly: only, text: typed });
    if (lines.length > REPORT_CHAT_LINES) lines.splice(0, lines.length - REPORT_CHAT_LINES);
  }

  private wallClock(): number {
    return (this.opts.clock ?? Date.now)();
  }

  /**
   * A player reports a pilot in their room (issue #38). Kept for the operator with the room's
   * last chat lines; the reported pilot is never told. Limits: REPORTS_PER_ROOM per player per
   * room, one per target, not yourself, only pilots seated in this room (now or earlier), and
   * REPORTS_PER_ADDRESS_HOUR per address across reconnects.
   */
  private report(c: Client, pilot: string, reason: ReportReason, now: number): void {
    if (c.state === 'idle') return this.partyReport(c, pilot, reason, now);
    const room = c.room;
    if (!room || !c.join) return this.deny(c, 'report', 'You can report a pilot from their lobby or battle');
    const key = pilotKey(pilot);
    const target = this.roomPilots.get(room)?.get(key);
    if (!target) return this.deny(c, 'report', 'No pilot of that name in this room');
    if (key === pilotKey(c.join.name)) return this.deny(c, 'report', 'You cannot report yourself');
    let mine = this.reported.get(c);
    if (!mine || mine.room !== room.id) this.reported.set(c, (mine = { room: room.id, targets: new Set() }));
    if (mine.targets.has(key)) return this.deny(c, 'report', `You already reported ${target.name} in this room`);
    if (mine.targets.size >= REPORTS_PER_ROOM) return this.deny(c, 'report', `You can send ${REPORTS_PER_ROOM} reports per room`);
    if (!this.takeReport(c, now)) return this.deny(c, 'report', 'Too many reports from your address — try again later');
    mine.targets.add(key);
    const record: ReportRecord = {
      v: 1,
      at: this.wallClock(),
      room: room.id,
      mode: room.mode,
      map: room.map,
      reason,
      reporter: { name: c.join.name, account: c.join.accountId },
      target,
      chat: [...(this.roomChat.get(room) ?? [])],
    };
    this.keepReport(c, record);
  }

  /** One more report from this socket's address within the hour (REPORTS_PER_ADDRESS_HOUR), or false. */
  private takeReport(c: Client, now: number): boolean {
    const ip = c.conn.ip ?? 'unknown';
    const recent = (this.reportTimes.get(ip) ?? []).filter((t) => now - t < 3600_000);
    if (recent.length >= REPORTS_PER_ADDRESS_HOUR) return false;
    recent.push(now);
    this.reportTimes.set(ip, recent);
    if (this.reportTimes.size > 10_000) this.reportTimes.clear();
    return true;
  }

  private keepReport(c: Client, record: ReportRecord): void {
    if (this.opts.moderation) this.opts.moderation.report(record);
    else this.log(`[report] ${record.reporter.name} reported ${record.target.name} (${record.reason}) in ${record.mode === 'party' ? 'party' : 'room'} ${record.room} — not kept: this server has no moderation folder`);
    c.send({ t: 'sys', text: REPORT_THANKS });
  }

  /** Issue #120: a party member reports another from the party strip, with the party's last chat lines. */
  private partyReport(c: Client, pilot: string, reason: ReportReason, now: number): void {
    const r = this.parties.report(c, pilot, reason, () => this.takeReport(c, now));
    if (!r.ok) return this.deny(c, 'report', r.error);
    this.keepReport(c, r.record);
  }

  /**
   * A new room. Quick play: a random mode and rotation map (or the forced ones). Custom: team
   * deathmatch, the rotation maps as its pool, 5v5, mixed bots, listed — the host changes it.
   */
  private createRoom(kind: RoomKind, now: number): Room {
    const pick = <T>(a: T[]): T => a[Math.floor(this.random() * a.length)]!;
    const modes = QUICK_PLAY_MODES.filter((m) => hasMode(m));
    const maps = QUICK_PLAY_MAPS.filter((m) => hasMap(m));
    let n = Math.floor(this.random() * 36 ** 4);
    const code = (): string => (n % 36 ** 4).toString(36).toUpperCase().padStart(4, '0');
    while (this.rooms.has(code())) n++;
    const id = code();
    const forcedMode = this.opts.mode && hasMode(this.opts.mode) ? this.opts.mode : null;
    const forcedMap = this.opts.map && hasMap(this.opts.map) ? this.opts.map : null;
    // Quick play: a random mode and a map it fits (King of the Yard needs a hold point); forced
    // options keep what fits. Custom: the lobby corrects a pool the mode cannot run on.
    let quick: { mode: string; map: string } | null = null;
    if (kind === 'quick') {
      const defs = maps.map((m) => getMap(m));
      if (forcedMode) {
        const ok = mapsForMode(forcedMode, defs).map((m) => m.id);
        quick = { mode: forcedMode, map: forcedMap && modeFitsMapId(forcedMode, forcedMap) ? forcedMap : ok.length ? pick(ok) : (forcedMap ?? pick(maps)) };
      } else if (forcedMap) {
        const ok = modes.filter((m) => modeFitsMapId(m, forcedMap));
        quick = { mode: ok.length ? pick(ok) : pick(modes), map: forcedMap };
      } else {
        const p = pickBattle(modes, defs, this.random);
        quick = p ? { mode: p.mode, map: p.map.id } : { mode: pick(modes), map: pick(maps) };
      }
    }
    const settings: LobbySettings = quick
      ? { mode: quick.mode, map: quick.map, pool: [], teamSize: 5, fill: 'mixed', listed: true }
      : { mode: forcedMode ?? (hasMode('tdm') ? 'tdm' : modes[0]!), map: forcedMap ?? maps[0]!, pool: forcedMap ? [forcedMap] : maps, teamSize: 5, fill: 'mixed', listed: true };
    const room = new Room({
      id,
      kind,
      settings,
      modes: lobbyModes(),
      maps: lobbyMaps(),
      fits: modeFitsMapId,
      seed: Math.floor(this.random() * 2 ** 31) >>> 0,
      now,
      lobbyMs: this.opts.lobbySeconds * 1000,
      // Issue #82: decided when the room opens (a room opened just before a play night ends keeps its longer wait, at most 60 s).
      ...(kind === 'quick' && playNightOn(this.playNight(), this.wallClock()) ? { playNight: true } : {}),
      telemetry: (r) => this.telemetry?.(r),
      loopLag: this.opts.loopLag,
      log: this.log,
      onMatchEnd: (m) => this.matchEnded(m),
      clock: () => this.wallClock(),
      random: this.random,
      ...(this.opts.tickClock ? { tickClock: this.opts.tickClock } : {}),
      onTickMs: (ms, inWorker) => {
        this.tickMs.add(ms);
        this.roomCost.tick(ms);
        // Issue #53: a worker's ticks cost this thread nothing (its pass budgets are for ticks run here).
        if (inWorker) return;
        this.passTickMs += ms;
        this.sliceTickMs += ms;
      },
      host: this.opts.roomHost ?? null,
      // Issue #53: let in from the worker's mirror, but its room could not seat them after all.
      onSeatFailed: (c, error) => {
        if (!this.clients.has(c.conn) || c.state === 'closed') return;
        this.toBrowse(c, this.lastUpdateAt);
        this.deny(c, 'room-started', error);
      },
    });
    this.rooms.set(id, room);
    this.log(`[room ${id}] created (${kind}): ${room.mode} on ${room.map}`);
    return room;
  }

  // ---------------------------------------------------------------- loop

  /** Call often (every few ms). Starts lobbies, steps matches, drops dead clients. */
  update(now: number): void {
    this.lastUpdateAt = now;
    this.roomCost.roll(now);
    const bans = this.opts.moderation?.bansVersion;
    if (bans !== undefined && bans !== this.bansSeen) {
      this.bansSeen = bans;
      this.enforceBans(now);
    }
    // Issue #136: a pass visits every room (the catch-up budget is per pass), but one call stops
    // handing out rooms once its ticks took PASS_SLICE_MS and the next call carries on: while the
    // rooms cost more than the thread has, the event loop still turns often enough to read the
    // sockets (each socket inflates one message per turn) and send to them.
    if (!this.passLeft.length) {
      this.passLeft = [...this.rooms.values()];
      this.passTickMs = 0;
    }
    this.sliceTickMs = 0;
    while (this.passLeft.length && this.sliceTickMs < PASS_SLICE_MS) {
      const room = this.passLeft.shift()!;
      if (this.rooms.get(room.id) !== room) continue; // gone since the pass began
      const last = this.steppedAt.get(room);
      this.steppedAt.set(room, now);
      const elapsed = last === undefined ? 0 : Math.max(0, Math.min(MAX_ROOM_ELAPSED_MS, now - last));
      try {
        this.updateRoom(room, elapsed, now);
      } catch (err) {
        this.roomCrashed(room, err);
      }
      if (room.state === 'closed') {
        this.recordFinished(room);
        this.rooms.delete(room.id);
      }
    }
    // Issue #118: pay that failed (or was left owed at the start) is tried again now and then.
    if (this.unpaidMatches.size || this.owedInStore) {
      if (this.settleRetryAt === null) this.settleRetryAt = now + this.settleRetryMs;
      else if (now >= this.settleRetryAt) {
        this.settleRetryAt = null;
        this.retrySettles();
      }
    }
    // Drained (issue #50): the last match is over, so the ones still connected are only looking
    // at the room list. They are let go with the reason, and the deploy finds nobody connected.
    if (this.draining && this.liveRooms() === 0) {
      for (const c of [...this.clients.values()]) this.refuseUpdating(c, now);
    }
    // Issue #121: queueing parties whose called members did not all come in time go with those
    // there; party views follow where the members are (lobby, battle) about once a second.
    for (const [party, job] of [...this.partyJobs]) if (now >= job.deadline) this.gatherParty(party, now, true);
    if (now - this.lastPartyRefresh >= PARTY_REFRESH_MS) {
      this.lastPartyRefresh = now;
      this.parties.refresh();
    }
    const pushList = now - this.lastRoomList >= ROOM_LIST_INTERVAL_MS;
    if (pushList) this.lastRoomList = now;
    let list: string | null = null;
    // Issue #132: while the server itself is behind, and for the silent timeout after, nobody is
    // dropped as silent: their messages wait unread behind the server's own work.
    const serverSlow = this.behindAt !== null && now - this.behindAt < SILENT_TIMEOUT_MS;
    for (const c of [...this.clients.values()]) {
      // Issue #136: too slow is judged from the TCP socket alone (socketHealth.ts tooSlow).
      const wire = c.conn.wireBuffered ?? c.conn.bufferedAmount;
      c.stuckSince = stuckSince(c.stuckSince, wire, now);
      const stuck = tooSlow(wire, c.stuckSince, now);
      // Issue #122: a silent party member is away from when they were last heard, not from now.
      if (!serverSlow && now - c.lastMessageAt > (c.state === 'idle' ? IDLE_SILENT_TIMEOUT_MS : SILENT_TIMEOUT_MS)) this.kick(c, 1001, 'silent for too long', now, { awaySince: c.lastMessageAt });
      else if (c.state === 'new' && now - c.newSince > HELLO_TIMEOUT_MS) this.kick(c, 1008, 'did not join', now);
      else if (c.state === 'browse' && now - c.browseSince > BROWSE_TIMEOUT_MS) this.kick(c, 1008, 'idle in the lobby browser', now);
      else if (stuck) this.kick(c, 1013, 'connection too slow', now);
      else if (pushList && c.state === 'browse') this.sendRooms(c, (list ??= this.roomListText(now)));
    }
    // Issue #122: the parties' away rules (5-minute grace, leader hand-off after 60 s away).
    this.parties.update(now);
    // Issue #124: friends' presence, at most once a second.
    this.presence.update(this.clients.values(), now);
    // Issue #82: the garage's presence counts and the lobby alerts, once a second.
    if (now - this.lastCountAt >= PRESENCE_COUNT_MS) {
      this.lastCountAt = now;
      this.counts = this.countNow();
      this.opts.lobbyAlerts?.observe(this.draining ? null : this.quickWaiting(), this.wallClock());
    }
  }

  /** Issue #82: GET /api/presence and /config.json — pilots online, in lobbies, in battle, open lobbies; numbers only. */
  presenceCounts(): PresenceCounts {
    return (this.counts ??= this.countNow());
  }

  /** Issue #82: the play night on now, else the next one (null: no PLAY_NIGHTS). */
  playNight(): PlayNightSession | null {
    const schedule = this.opts.playNights;
    if (!schedule?.length) return null;
    const wall = this.wallClock();
    if (!this.playNightCache || wall >= this.playNightCache.end) this.playNightCache = nextPlayNight(schedule, wall);
    return this.playNightCache;
  }

  /** Whether a signed-in pilot is left out of the counts (#124's "Appear offline"; PresenceDesk.hidden). */
  private hiddenPilot(c: Client): boolean {
    const id = c.join?.accountId;
    return !!id && this.presence.hidden(id);
  }

  /** Issue #82: the counts from the sockets and rooms now (presenceCounts.ts countPresence). */
  private countNow(): PresenceCounts {
    const sockets: PilotSocketFacts[] = [];
    for (const c of this.clients.values()) {
      if (!c.join || c.state === 'new' || c.state === 'closed') continue;
      const id = c.join.accountId;
      sockets.push({ pilot: id ? `a:${id}` : (c.partyKey ?? `s:${c.id}`), hidden: this.hiddenPilot(c), socket: c.state === 'idle' ? 'garage' : c.state, left: c.left, room: c.room ? { state: c.room.state } : null });
    }
    return countPresence(sockets, [...this.rooms.values()].map((r) => ({ state: r.state, listed: r.lobby.settings.listed, open: r.open })));
  }

  /** Issue #82: the quick-play lobby with the most humans counted (appear-offline pilots left out), for the lobby alerts. */
  private quickWaiting(): QuickWaiting | null {
    let best: QuickWaiting | null = null;
    for (const r of this.rooms.values()) {
      if (r.kind !== 'quick' || r.state !== 'lobby') continue;
      const humans = r.clients.filter((c) => !this.hiddenPilot(c)).length;
      if (!best || humans > best.humans) best = { humans, seats: r.lobby.settings.teamSize * 2 };
    }
    return best;
  }

  /** Issue #53: resolves once every room's worker has worked through what it was sent (tests, benchmarks). */
  async roomsSynced(): Promise<void> {
    await Promise.all([...this.rooms.values()].map((r) => r.synced()));
  }

  /**
   * Issue #132: a room had to drop overdue ticks. Counted (the admission window, /status) and
   * logged at most every BEHIND_LOG_MS; past a hitch (capacity.ts loopBehind) the loop is behind,
   * and the silent rule waits (update).
   */
  private fellBehind(room: Room, dropped: number, now: number): void {
    this.ticksDropped += dropped;
    this.roomCost.dropped(dropped);
    if (loopBehind(this.roomCost.totals())) this.behindAt = now;
    this.droppedSinceLog += dropped;
    if (now - this.behindLoggedAt < BEHIND_LOG_MS) return;
    this.log(`[server] behind: ${this.droppedSinceLog} overdue room ticks dropped since the last note (room ${room.id} now, ${this.liveRooms()} rooms live)`);
    this.behindLoggedAt = now;
    this.droppedSinceLog = 0;
  }

  /** One room's share of the loop: lobby housekeeping and start, or its match's ticks. */
  private updateRoom(room: Room, elapsed: number, now: number): void {
    if (room.state === 'lobby') {
      const next = room.clients.length === 0 ? null : room.lobbyUpdate(now);
      if (room.clients.length === 0 && emptyLobbyCloses({ now, createdAt: room.createdAt, droppedAt: room.lastDropAt })) room.close('empty');
      // A start that throws is a room error like any other: left 'starting', the room would
      // never close (and would hold a drain open for good).
      else if (next === 'start') void room.start(now).catch((err: unknown) => this.roomCrashed(room, err));
      else if (next === 'expired') {
        for (const c of room.release()) {
          this.toBrowse(c, now);
          this.deny(c, 'lobby-expired', 'The lobby waited too long without starting and was closed');
        }
        room.close('lobby expired');
      }
    } else if (room.state === 'running') {
      // Issue #25: a match whose last pilot only dropped keeps running through the rejoin window
      // (a bot flies for them), so a reload finds it; not while draining — nobody is waited for.
      // Issue #39: a match that owes a pilot account its rewards plays on to its end with nobody
      // connected (bots fly every robot), also while draining, so leaving still pays then.
      const owes = room.owesRewards && !!this.opts.accounts?.settleMatch;
      if (room.clients.length === 0 && !owes && (this.draining || !room.awaitingRejoin(now))) room.close('everyone left');
      else {
        const dropped = room.update(elapsed, this.catchUp);
        if (dropped) this.fellBehind(room, dropped, now);
        this.keepOwedTally(room, now);
        if (room.matchFinished) this.matchOver(room, now);
      }
    }
  }

  /**
   * Issue #39: a match ended (or stopped early): the account store records it and pays its pilot
   * accounts from the server's own results, once per (match, account). Each paid account's sockets
   * — whichever device it is on now — are told what it got. A failure here is logged; it never
   * costs the room its match or anyone the connection.
   *
   * Issue #118: when paying fails, nothing is paid (the settle is all or nothing); the match's real
   * result is kept in the store (so the next start pays it) and in memory, and tried again every
   * SETTLE_RETRY_MS (backing off to SETTLE_RETRY_MAX_MS). Its pilot accounts' sockets are told
   * the pay is delayed (`rewardDelayed`).
   */
  private matchEnded(m: FinishedMatch): void {
    const dir = this.opts.accounts;
    if (!dir?.settleMatch) return;
    let paid: Map<string, RewardSummary>;
    try {
      paid = dir.settleMatch(m);
    } catch (err) {
      this.log(`[room ${m.room}] match ${m.id}: recording and paying it failed: ${describeError(err)} — the pay is kept and tried again`);
      this.payLater(m);
      return;
    }
    this.tellPaid(m.id, paid);
    const accounts = m.pilots.filter((p) => p.accountId).length;
    this.log(`[room ${m.room}] match ${m.id} recorded (${m.pilots.length} pilot(s)); ${paid.size} of ${accounts} pilot account(s) paid by the server`);
  }

  /** The open sockets of these accounts, whichever device each is on now. */
  private socketsOf(accounts: { has(id: string): boolean }): Client[] {
    return [...this.clients.values()].filter((c) => c.state !== 'closed' && !!c.join?.accountId && accounts.has(c.join.accountId));
  }

  /** Issue #39: each paid account's sockets are told what it got. */
  private tellPaid(match: string, paid: Map<string, RewardSummary>): void {
    if (!paid.size) return;
    for (const c of this.socketsOf(paid)) c.send({ t: 'reward', match, summary: paid.get(c.join!.accountId!) as unknown as Record<string, unknown> });
  }

  /** Issue #118: a finished match could not be paid: kept (store and memory) for the retry, and its pilot accounts told. */
  private payLater(m: FinishedMatch): void {
    this.unpaidMatches.set(m.id, m);
    try {
      this.opts.accounts?.saveOwed?.(m, true);
    } catch (err) {
      this.log(`[room ${m.room}] match ${m.id}: keeping its result for the next start failed too (${describeError(err)}) — kept in memory; a restart would pay its last tally`);
    }
    const owed = new Set(m.pilots.map((p) => p.accountId).filter((a): a is string => !!a));
    for (const c of this.socketsOf(owed)) c.send({ t: 'rewardDelayed', match: m.id });
  }

  /**
   * Issue #118: keep the running match's tally for its pilot accounts, once at its start (the
   * first update that sees it) and then every owedSaveMs, so a hard crash still pays them (a draw
   * from it) at the next start. One small write transaction; a failure is logged, never fatal.
   */
  private keepOwedTally(room: Room, now: number): void {
    const dir = this.opts.accounts;
    if (!dir?.saveOwed || !room.matchId || !room.owesRewards) return;
    const every = this.opts.owedSaveMs ?? OWED_SAVE_MS;
    const last = this.owedSaved.get(room);
    if (last && last.match === room.matchId && now - last.at < every) return;
    this.owedSaved.set(room, { match: room.matchId, at: now });
    const m = room.owedTally(OWED_TALLY_REASON);
    if (!m) return;
    try {
      dir.saveOwed(m, false);
    } catch (err) {
      this.log(`[room ${room.id}] match ${m.id}: keeping its owed pay failed: ${describeError(err)} — tried again in ${Math.round(every / 1000)} s`);
    }
  }

  /** Issue #118: pay what the store says is still owed, but not a match this server still runs, nor one it retries from memory. */
  private settleOwedRows(): void {
    const dir = this.opts.accounts;
    if (!dir?.settleOwed) return;
    const here = new Set<string>(this.unpaidMatches.keys());
    for (const r of this.rooms.values()) if (r.matchId) here.add(r.matchId);
    const out = dir.settleOwed((id) => here.has(id));
    for (const { match, paid } of out.settled) {
      this.tellPaid(match.id, paid);
      this.log(`[accounts] match ${match.id}: owed pay settled (${match.reason}); ${paid.size} of ${match.pilots.length} pilot account(s) paid now`);
    }
    if (out.failed) this.log(`[accounts] ${out.failed} match(es) still owe their pilots — tried again later`);
    this.owedInStore = out.failed > 0;
  }

  /** Issue #118: try the matches whose pay failed again (each pays once, whoever got there first), then what the store still owes; back off while something stays unpaid. */
  private retrySettles(): void {
    const dir = this.opts.accounts;
    if (!dir?.settleMatch) return;
    for (const m of [...this.unpaidMatches.values()]) {
      try {
        const paid = dir.settleMatch(m);
        this.unpaidMatches.delete(m.id);
        this.tellPaid(m.id, paid);
        this.log(`[room ${m.room}] match ${m.id} recorded on a retry; ${paid.size} pilot account(s) paid by the server`);
      } catch (err) {
        this.log(`[room ${m.room}] match ${m.id}: paying it failed again: ${describeError(err)}`);
      }
    }
    if (this.owedInStore) this.settleOwedRows();
    this.settleRetryMs = this.unpaidMatches.size || this.owedInStore ? Math.min(SETTLE_RETRY_MAX_MS, this.settleRetryMs * 2) : SETTLE_RETRY_MS;
  }

  /** Issue #39: whether this account flies in a match still running here (its report must wait: the server pays it at the end). */
  liveMatch(matchId: string, accountId: string): boolean {
    for (const r of this.rooms.values()) if (r.flies(matchId, accountId)) return true;
    return false;
  }

  /**
   * A match is over and its end banner has run (issue #20). A custom room goes back to its lobby
   * with the players still here (Room.backToLobby); anyone who left the battle goes back to the
   * room list. A quick-play room closes, but its players stay connected at the room list, so
   * Queue again (`quick`) is one click. While draining (issue #50) every room closes as before
   * and its players are let go: no lobby to go back to before the update.
   */
  private matchOver(room: Room, now: number): void {
    room.wrapUpMatch();
    if (this.draining) {
      // Said before the close, so the results screen says why there is no lobby to go back to.
      room.broadcast({ t: 'denied', code: SERVER_UPDATING_CODE, message: SERVER_UPDATING_MESSAGE });
      return room.close('match over');
    }
    if (room.kind === 'custom') {
      this.recordFinished(room);
      room.resetStats();
      for (const c of room.backToLobby(now, Math.floor(this.random() * 2 ** 31) >>> 0)) this.toBrowse(c, now);
      this.log(`[room ${room.id}] back to the lobby with ${room.humanCount} player(s)`);
      return;
    }
    for (const c of room.release()) {
      c.endMatch();
      this.toBrowse(c, now);
    }
    room.close('match over');
  }

  /**
   * A room's update threw (a bug in the sim, the bots or the room): that room alone ends.
   * One log entry with the stack and what `npm run sim` needs to replay the match, one
   * `match` telemetry record, and its players are closed with 1011 and a readable reason
   * (the client finishes the match offline). The other rooms tick on.
   */
  private roomCrashed(room: Room, err: unknown): void {
    // `tick` is the last tick the world completed (the one that threw is tick + 1).
    const tick = room.matchTick;
    const message = err instanceof Error ? err.message : String(err);
    const stack = describeError(err);
    // The sim script plays the same mode, map, seed and team size with bots in every seat
    // (no human inputs), so it reproduces crashes that do not depend on what pilots did.
    this.log(
      `[room ${room.id}] CRASH (${room.state}) after tick ${tick}: ${room.mode} on ${room.map}, seed ${room.seed} — ` +
        `try it in the all-bot sim: npm run sim -- --modes=${room.mode} --maps=${room.map} --size=${room.lobby.settings.teamSize} ${room.seed}\n${stack}`,
    );
    this.telemetry?.({ kind: 'match', event: 'crash', room: room.id, mode: room.mode, map: room.map, seed: room.seed, tick, state: room.state, message: message.slice(0, 500), stack: stack.slice(0, 2000) });
    // Issue #39: its pilot accounts are paid what they played, as a draw (once: a match that had
    // already ended was settled then).
    try {
      room.abortMatch('The match stopped: server error');
    } catch (payErr) {
      this.log(`[room ${room.id}] settling the stopped match failed: ${describeError(payErr)}`);
    }
    try {
      room.close(ROOM_CRASH_MESSAGE, 1011);
    } catch (closeErr) {
      // Room.close lets the players go and drops the world even when its bookkeeping throws.
      this.log(`[room ${room.id}] closing after the crash failed too: ${describeError(closeErr)}`);
    }
  }

  private lastRoomList = 0;

  /** A match's figures (the room closed, or a custom room went back to its lobby): kept for /status and logged. */
  private recordFinished(room: Room): void {
    this.finished.push({ id: room.id, stats: { ...room.stats, feed: structuredClone(room.stats.feed) }, traffic: [...room.traffic] });
    if (this.finished.length > 50) this.finished.shift();
    this.reportRoom(room);
  }

  private reportRoom(room: Room): void {
    const s = room.stats;
    if (!s.ticks) return;
    const perClient = room.traffic.map((n) => `${n.name} ${Math.round(n.bytes / Math.max(1e-3, n.seconds))} B/s over ${n.seconds.toFixed(0)} s`).join(', ');
    this.log(
      `[stats] room ${room.id}: ${s.ticks} ticks${s.ticksDropped ? ` (${s.ticksDropped} overdue ones dropped)` : ''}, tick avg ${(s.tickMsTotal / s.ticks).toFixed(3)} ms, max ${s.tickMsMax.toFixed(2)} ms; ` +
        `${s.snapshots} snapshots, avg ${Math.round(s.snapshotBytesTotal / Math.max(1, s.snapshots))} B, max ${s.snapshotBytesMax} B` +
        // issue #136: only when a socket was behind (catch-ups also follow a team change)
        (s.feed.skipped || s.feed.catchUp.sends ? ` (${s.feed.skipped} skipped for backed-up sockets, ${s.feed.catchUp.sends} catch-up deltas avg ${Math.round(s.feed.catchUp.bytes / Math.max(1, s.feed.catchUp.sends))} B)` : '') +
        (perClient ? `; server->client during the match: ${perClient}` : ''),
    );
  }

  /** Issue #52: the game's part of GET /metrics and of GET /status's `live` (server/metrics.ts). */
  liveMetrics(): GameMetrics {
    const clients: GameMetrics['clients'] = { new: 0, browse: 0, lobby: 0, match: 0, idle: 0 };
    const pings: number[] = [];
    for (const c of this.clients.values()) {
      if (c.state !== 'closed') clients[c.state]++;
      if (c.state === 'match' && c.rttMs !== null) pings.push(c.rttMs);
    }
    const rooms: GameMetrics['rooms'] = { lobby: 0, starting: 0, running: 0, closed: 0 };
    const roomTicks: GameMetrics['roomTicks'] = [];
    for (const r of this.rooms.values()) {
      rooms[r.state]++;
      if (r.state === 'running') roomTicks.push({ room: r.id, mode: r.mode, map: r.map, ticks: r.ticks.summary() });
    }
    const a = this.admission();
    return { clients, rooms, roomLoad: a.load, admitting: a.ok, ticksDropped: this.ticksDropped, parties: this.parties.size, roomTicks, rttMs: spread(pings), snapshotStalls: { ...this.stalls } };
  }

  /** Small status object for GET /status (local diagnostics and the online checks). */
  status(): unknown {
    const window = this.roomCost.totals();
    return {
      clients: this.clients.size,
      parties: this.parties.size,
      rooms: [...this.rooms.values()].map((r) => ({
        id: r.id,
        kind: r.kind,
        state: r.state,
        mode: r.mode,
        map: r.map,
        humans: r.humanCount,
        tick: r.matchTick,
        phase: r.matchPhase,
        robots: r.statusRobots(),
        tickMsAvg: r.stats.ticks ? r.stats.tickMsTotal / r.stats.ticks : 0,
        // issue #51: the totals too, so a reader can diff two readings for its own window
        ticksTimed: r.stats.ticks,
        tickMsTotal: r.stats.tickMsTotal,
        snapshotBytesAvg: r.stats.snapshots ? r.stats.snapshotBytesTotal / r.stats.snapshots : 0,
        // issue #136: snapshots skipped for backed-up sockets, and the messages sent by kind (totals)
        snapshotFeed: r.stats.feed,
      })),
      tickMs: this.tickMs.toJSON(),
      // issues #54 and #132: the measured headroom new rooms are admitted from, and ticks dropped
      capacity: { ...this.admission(window), window, ticksDropped: this.ticksDropped },
      finished: this.finished,
    };
  }
}
