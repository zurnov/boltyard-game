// Online protocol (Stage 6): message shapes, limits and encode/decode shared by the browser
// client (src/client/net) and the Node server (server/). Pure: no DOM, no Node APIs.
//
// Transport: one WebSocket per player, JSON text frames (binary frames are rejected).
//
// Client -> server
//   hello   {v, name, loadout, ammo?, condition?, level?, input?, code?, token?}  who you
//           are and what you fly (`input` = 'pad' when the last battle was played with a
//           controller, issue #68; `code` = the server's join code when it has one; `token` =
//           the pilot account's session token, protocol 3 / issue #31: with a valid one the
//           server takes the name and level from the account; never in a URL or a log);
//           answered by `rooms` (you are now browsing) or `error` + close. One play socket per
//           account: another is refused (ALREADY_CONNECTED_CODE) unless the account's socket here
//           has been silent past STALE_SOCKET_MS or `resume` (issue #127, optional) is the token
//           of the robot it flies; then that socket is replaced (SEAT_REPLACED_CLOSE)
//   quick   {}                 join an open quick-play room (a new one if none)   -> lobby
//   create  {settings?}        open a custom lobby as its host                    -> lobby
//   join    {room}             join a room by its code (listed or private)        -> lobby | denied
//   Lobby (src/shared/net/lobby.ts has the rules; a refused one is answered by `denied`):
//   team    {team}             switch yourself to a team
//   ready   {ready}            custom rooms: ready / not ready
//   set     {settings}         host: mode, map (= a pool of one), pool, teamSize, fill, listed
//   preset  {id}               host: apply a LOBBY_PRESETS entry
//   bot     {op, team, index?, skill?}  host: op 'add' (skill) | 'remove' (index) | 'skill' (index, skill)
//   move    {player, team}     host: move a player to a team
//   kick    {player}           host: remove a player (back to the browser)
//   start   {}                 host: start the match
//   loadout {loadout}          the robot you fly, changed after `hello` (issue #19): checked like
//                              `hello`'s; while browsing it is kept for the next room, in a lobby
//                              your seat shows it to everyone (custom rooms: you are no longer
//                              ready); refused with `denied` once the match is starting
//   in      {f: PackedInput[], k?}  input frames generated since the last message (≤ 10); flag bit
//                              128 = a controller drove the frame (issue #68: disclosure only).
//                              Protocol 7 (issue #56): a frame's optional 8th element is its view
//                              tick (the server tick the other robots were drawn at, to 1/100), and
//                              `k` the newest snapshot tick the client has (the server times the
//                              round trip with it); both are clamped by the server (shared/lagComp.ts)
//   chat    {text, team}       one line, team-only or all
//   callout {kind, pos, target} middle-click team ping (shared/callouts.ts): kind from
//                              CALLOUT_KINDS, pos = what the crosshair marked, target = the
//                              robot / device / pick-up spot id or null; the room checks the
//                              rules, clamps pos to the map and relays it to the team; a
//                              malformed one is dropped (the player stays)
//   report  {pilot, reason}    issue #38: report a pilot in your room (by name) for one of
//                              REPORT_REASONS; the server keeps it for the operator with the
//                              room's recent chat, answers with `sys` (or `denied` 'report'
//                              when refused or over the limit) and never tells the pilot
//   loaded  {}                 issue #23 (protocol 4): the battle view is built and its shaders
//                              warmed up (sent once per match); the countdown waits for it
//   leave   {}                 in a lobby: back to the browser (`rooms`); in a battle: a bot
//                              takes the robot over, snapshots keep coming so the result can
//                              still be applied (§2.8)
//   ping    {c, r?}            keep-alive in the lobby (and RTT probe), answered by pong; `r` =
//                              this game's last measured round trip (ms; issue #24), shown on
//                              the scoreboard (self-reported: display only, never trusted)
//   stat    {k, d}             telemetry for the server's log: k = 'stats' (a stats window about
//                              every 10 s of a battle), 'client' (what it runs on) or 'err' (an
//                              error it ran into); never answered, and a bad one is
//                              dropped, not punished (server/telemetry.ts picks the fields)
//   Parties (protocol 6, issue #120; rules in src/shared/net/party.ts). They travel on the
//   garage's own socket: `hello` with `idle: true` (no robot needed, never enters a room, counted
//   against MAX_IDLE, not MAX_CLIENTS), answered by `party` (view null: not in a party yet).
//   `hello.party` = the guest party token the server handed out earlier (sessionStorage only;
//   never in a URL or a log): it keeps a guest recognisable across sockets.
//   Issue #122: a pilot still in a party (connected, or away within the 5-minute grace) is
//   re-attached by that hello: by account, or by `hello.party`. A newer party socket of the same
//   pilot takes over; the older one gets `party` {view: null, why: PARTY_MOVED_MESSAGE} and close
//   SEAT_REPLACED_CLOSE (4000).
//   party   {op:'create'}          make a party (you lead it; its code is in the view)
//           {op:'join', code}      join a party by its code (?party=CODE)
//           {op:'leave'}           leave it (a leader leaving promotes the longest-tenured member)
//           {op:'kick', member}    leader: remove a member (no rejoin by code until a new code)
//           {op:'promote', member} leader: make another member the leader
//           {op:'code'}            leader: a new code; the old one stops working
//           {op:'chat', text}      one line of party chat (the chat filter and limit apply)
//           {op:'ready', ready, practice?}  issue #121: your Ready (on by default) and whether
//                                  you are in Practice / the Test Yard (an offline battle the
//                                  server cannot see); either holds the leader's queueing
//   A refused one is answered by `denied` (code 'party', 'party-full', 'party-code', …).
//   Issue #121, queueing as a party: a play socket's `hello.party` (guests; signed-in pilots are
//   known by their account) tells the server which party member it is. `quick`, `create` and
//   `join` from the leader of a party of two or more act for the whole party: it sits on one team
//   (src/shared/net/partyQueue.ts). From another member they are refused (`denied`
//   'party-leader'), except a member's `quick` (or `join` of the party's room) while the party
//   queues or plays: that seats them with it. The leader is refused with 'party-wait' ("Waiting
//   for Bo (Practice)") until every member is ready.
//   Issue #125, invites and joining a friend (account pilots; rules in partyInvite.ts and
//   presence.ts). Additive within protocol 6:
//   party   {op:'invite', account} invite a friend to your party (none yet: one is made); always
//                                  answered `inviteSent` unless a limit refuses it (`denied`): an
//                                  invite the server drops (not friends, blocked, their switch is
//                                  Nobody, offline) reads exactly as sent
//           {op:'ask', account}    ask to join a friend's invite-only party (its leader decides)
//           {op:'answer', invite, accept}  answer an invite (or, as the leader, an ask)
//           {op:'joinFriend', account}  Join from the Friends panel: into the friend's party (made
//                                  for them when they have none), then with it into its room
//           {op:'open', open}      leader: friends can join (true) or invite only (false)
//   status  {s}                issue #124 (garage socket only): what the browser does that the
//                              server cannot see: 'practice' (an offline battle, the Test Yard),
//                              'away' (tab hidden 5 minutes) or 'garage'. Sent on change, at most
//                              every 2 s (the server holds it to that); feeds friends' presence
// Server -> client
//   rooms   {rooms}            browsing: the listed rooms (sent on change, at most 2/s)
//   lobby   {lobby}            in a lobby: the whole lobby as you see it (LobbyView)
//   denied  {code, message}    a request refused; the connection stays (shown to the player);
//                              code 'updating' = the server is draining before a deploy
//                              (no new rooms until it is back; SERVER_UPDATING_*)
//   start   {robotId, config}  the match begins; config builds the client's mirror World. The
//                              first `snap` follows the `loading` that says `go` (issue #23);
//                              config.match is the match id (protocol 5, issue #39)
//   loading {ready, waiting, secondsLeft, go}  issue #23 (protocol 4): after `start`, who has loaded
//                              (`ready`) and who the room still waits for (`waiting`), robot ids;
//                              `secondsLeft` = whole seconds until it stops waiting (LOAD_WAIT_MS).
//                              `go` true = the countdown starts now (everyone loaded, or time is
//                              up: the ones in `waiting` join late, a bot flies their robot until
//                              they send `loaded`). Sent on every change and once a second
//   snap    {k, a, d, ev}      20 Hz: server tick, last input seq applied for this client,
//                              world-state delta (see delta.ts), sim events since last snap
//   chat    {from, team, teamOnly, text}
//   callout {c}                a callout by a teammate (or yourself): only your team gets it
//   sys     {text}             system line for the feed (player left, bot took over…)
//   end     {winner, reason}   sent right after the snapshot that contains the end state; after
//                              the end banner (3 s) the connection stays (issue #20): a custom
//                              room sends `lobby` again (back in its lobby: same code, host and
//                              settings, Ready cleared), quick play sends `rooms` (Queue again =
//                              `quick`); a player who left the battle gets `rooms`. While the
//                              server drains (issue #50) the room closes the connection instead
//   reward  {match, summary}   issue #39 (protocol 5): what the server paid your pilot account
//                              for that match (a RewardSummary: credits, XP, components, levels,
//                              mission progress, crate), sent right after `end` to every socket
//                              of the account. Paid once per match and account, also when no
//                              socket is open; guests get none (their browser pays them)
//   rewardDelayed {match}      issue #118: paying that match failed; the server keeps it and pays
//                              it on a retry or at its next start (then `reward` to any socket of
//                              the account still open); older clients ignore it
//   pong    {c, k, p?, pad?}   `p` (issue #24, during a match only): every connected pilot with
//                              their last round trip, [robot id, ms or null before their first],
//                              for the scoreboard (a pilot missing has left: a bot flies the
//                              robot; bots are never listed); every 2 s per player. `pad`
//                              (issue #68): robots flown with a controller in this match
//   features {chat}            issue #38: what this server has switched off, sent right after
//                              `rooms` only when something is (chat false = CHAT=off: the chat
//                              line is hidden and the server drops chat); older clients ignore it
//   party   {view, token?, why?}  issue #120 (protocol 6): your party as you see it (PartyView),
//                              sent to every member on each change; view null = not in a party
//                              (`why`: you left, were removed, …). `token` (guests only, once):
//                              keep it in sessionStorage and send it as `hello.party`.
//                              `boot` (issue #122, the answer to hello only): this server run's id;
//                              a page that remembers a party and sees a new one knows the server
//                              restarted (parties end with a restart). Members carry `away` while
//                              their connection is gone. Older pages ignore both.
//   partyChat {from, text}     a line of party chat (shown with a Party tag, unlike lobby chat)
//   partyQueue {by, kind}      issue #121, on the party socket: the leader `by` queues the party
//                              (`kind` quick, create or join); a member with no play socket at the
//                              room list opens the online panel and sends `quick` to be seated
//   presence {p}               issue #124 (a signed-in pilot's garage socket): friends' presence
//                              that changed, at most once a second: [account id, state, party size,
//                              party max, joinable, room code | null, party label | null] (rules in
//                              presence.ts). A friend never mentioned is offline. Additive within
//                              protocol 6: an older page ignores it and never sends `status`
//   partyInvite {id, kind, from, size, max, expires}  issue #125 (garage socket): a friend `from`
//                              invites you to their party of `size` (kind 'invite'), or, to a
//                              leader, asks to join yours ('ask'); `expires` = ms left (60 s)
//   partyInviteGone {id, why}  issue #125: that invite is over: 'expired', 'started' (the party
//                              started a match), 'full', 'ended', or 'queued' (you accepted it in
//                              a battle: you join the party when the battle ends)
//   inviteSent {account}       issue #125: your invite or ask went (or was dropped: never told)
//   error   {code, message}    followed by a close

import { isCalloutKind, type Callout, type CalloutKind } from '../callouts';
import type { InputFrame, Loadout, ModuleSlot, PlayerSpec, RobotId, Team, Vec3 } from '../types';
import type { Patch } from './delta';
import type { LobbySettings, LobbyView, RoomKind, RoomSummary } from './lobby';
import type { PartyView } from './party';
import { PILOT_STATUSES, type PilotStatus, type PresenceEntry } from './presence';

/**
 * 3: hello's session token and verified seats (issue #31); the `loadout` message and the robot on each lobby seat (issue #19).
 * 4: `loaded` and `loading` (issue #23): the countdown waits for every player's battle view. A
 *    protocol-3 tab would never send `loaded` (holding every match it joins), and a protocol-4 tab
 *    would be dropped by an older server for it, so each is told to reload instead.
 * 5: the match id in the config and the `reward` message (issue #39): the server pays signed-in
 *    pilots' online battles, so a page of an older build (which paid them itself) must reload.
 * 6: parties (issue #120): `hello.idle` / `hello.party`, and the `party` / `partyChat` messages. A
 *    protocol-5 server would drop a garage's party socket as malformed, so each side reloads.
 * 7: lag compensation (issue #56): an input frame may carry an 8th element, its view tick, and
 *    `in` its `k`. A protocol-6 server would drop every 8-element frame, so each side reloads.
 */
export const PROTOCOL_VERSION = 7;
/** A guest's party token (issue #120): 96 random bits, base64url (16 characters). */
export const PARTY_TOKEN_RE = /^[A-Za-z0-9_-]{16}$/;
/** Issue #23: longest the room waits after `start` for its players to load before the countdown starts anyway. */
export const LOAD_WAIT_MS = 15_000;

/** What a match id looks like (MatchConfig.match, and a reported battle's `match`; issue #39). */
export const MATCH_ID_RE = /^[A-Za-z0-9_-]{8,40}$/;
export const DEFAULT_PORT = 8787;

/**
 * A server draining before a deploy (issue #50) refuses new rooms with `denied` and, once its
 * last match is over, lets everyone go with `error` + close 1012 — both with this code and text.
 */
export const SERVER_UPDATING_CODE = 'updating';
export const SERVER_UPDATING_MESSAGE = 'Server updating — back in a few minutes';

/**
 * Issue #45: a `hello` from a page built from other rules (its `sim` differs from the server's
 * SIM_HASH, a tab left open across a deploy) is refused with `error` and this code and text; the
 * page then offers a Reload button.
 */
export const GAME_UPDATED_CODE = 'updated';
export const GAME_UPDATED_MESSAGE = 'The game was updated. Reload the page to play online.';

/**
 * A `loadout` (issue #19) sent once the match is starting is refused with `denied` and this code
 * and text; an illegal robot is refused with code 'bad-loadout', as in `hello`.
 */
export const ROBOT_LOCKED_CODE = 'robot-locked';
/**
 * Issue #37: a signed-in pilot's robot uses a part their account does not own, or an upgrade
 * above its own: `hello` is refused (`error`) and a later `loadout` is refused (`denied`).
 */
export const NOT_OWNED_CODE = 'not-owned';
export const ROBOT_LOCKED_MESSAGE = 'The match is starting — your robot is set for this one';
/**
 * Issue #25: the pilot's robot was taken back by another connection holding their resume token
 * (a reload, or another tab) while this one still flew it: this one gets `error` with this code
 * and is closed with SEAT_REPLACED_CLOSE. It should not reconnect by itself (two tabs would take
 * the robot from each other in turn).
 */
export const SEAT_REPLACED_CODE = 'replaced';
export const SEAT_REPLACED_MESSAGE = 'Your robot is now flown from another tab or device';
export const SEAT_REPLACED_CLOSE = 4000;
/**
 * Issue #31: a signed-in pilot's second play socket while the first is live is refused (`error`
 * with this code, close 1008). Issue #127: it only means "not yet" — once the first has gone (or
 * gone silent) the next try gets in, so a reconnect tries again rather than giving up.
 */
export const ALREADY_CONNECTED_CODE = 'already-connected';
/** Issue #122: a newer party socket of the same pilot took the party over (this one is closed with SEAT_REPLACED_CLOSE). */
export const PARTY_MOVED_MESSAGE = 'Your party is now open in another tab or device';

/** Hard cap on one incoming message (bytes of UTF-8 text). */
export const MAX_CLIENT_MESSAGE_BYTES = 8 * 1024;
/** Input frames accepted per `in` message. */
export const MAX_FRAMES_PER_MESSAGE = 10;
export const MAX_NAME_LENGTH = 20;
export const MAX_CHAT_LENGTH = 120;
export const ROOM_SIZE = 10;
export const TEAM_SIZE = 5;
/** Snapshots per second (every 3rd sim tick at 60 Hz). */
export const SNAPSHOT_RATE = 20;
/** Why a pilot is reported (issue #38); anything else arriving is read as 'other'. */
export const REPORT_REASONS = ['name', 'chat', 'cheating', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const TICKS_PER_SNAPSHOT = 3;
/** Issue #24: a reported round trip is clamped to this (ms) before anyone is shown it. */
export const MAX_REPORTED_RTT_MS = 9999;

export interface MatchConfig {
  room: string;
  mode: string;
  map: string;
  seed: number;
  players: PlayerSpec[];
  /** Robot ids flown by humans when the match started (others are bots). */
  humans: RobotId[];
  /** Player level of each of those humans (shown in the results tables). */
  levels: number[];
  /**
   * Issue #31: per human, whether the pilot flies a signed-in account (true) or is a guest
   * (false); absent when the server has no accounts. The scoreboard marks verified pilots.
   */
  verified?: boolean[];
  /**
   * Issue #39: this match's id (MATCH_ID_RE): new for every match, the same for everyone in it.
   * The server pays an account pilot's online battle once per (match, account).
   */
  match: string;
  /** Issue #68: false when the room's host turned controller aim slowdown off; absent = allowed. Every client honours it. */
  slowdown?: false;
}

/** InputFrame packed as [seq, moveX, moveY, aimYaw, aimPitch, flags, weaponToggle, viewTick?] (issue #56: the view tick when the frame has one). */
export type PackedInput = [number, number, number, number, number, number, number] | [number, number, number, number, number, number, number, number];

export type ClientMessage =
  | {
      t: 'hello';
      v: number;
      name: string;
      loadout: Loadout;
      ammo?: (number | null)[];
      condition?: Partial<Record<ModuleSlot, number>>;
      level?: number;
      /**
       * Issue #68: the device this pilot played their last battle with (the lobby's pad mark until
       * this socket's own frames say otherwise). Absent = keyboard and mouse. Replaces the old
       * `aimAssist`, which nothing ever read (a client still sending it is not refused).
       */
      input?: 'kbm' | 'pad';
      /** The server's join code (friends-only servers, env JOIN_CODE). */
      code?: string;
      /**
       * The pilot account's session token (issue #31), sent only to the page's own server. A
       * valid one binds the socket to that account; an invalid or expired one joins as a guest
       * (or is refused where the server requires accounts).
       */
      token?: string;
      /**
       * Issue #120: the garage's party socket. It needs no robot (`loadout` may be left out), never
       * enters a room, and counts against the server's MAX_IDLE, not MAX_CLIENTS.
       */
      idle?: boolean;
      /** Issue #120: the guest party token a `party` message gave this tab (PARTY_TOKEN_RE). */
      party?: string;
      /**
       * Issue #45: the sim fingerprint this page was built with (SIM_HASH, src/shared/build.ts).
       * A server built from other rules refuses the hello with GAME_UPDATED_CODE. Optional, so
       * the protocol version stays: pages from before it and unbuilt pages send none.
       */
      sim?: string;
      /**
       * Issue #127: a battle reconnect's resume token (the one `start` gave, also sent with the
       * `join` that follows). With a valid `token`, it lets this socket replace the account's
       * socket still flying that robot (close SEAT_REPLACED_CLOSE) instead of being refused as
       * already connected. Optional: an older server ignores it.
       */
      resume?: string;
    }
  | { t: 'quick' }
  | { t: 'create'; settings?: Partial<LobbySettings> }
  /** `resume`: the token a `start` gave this pilot (issue #25), to take their robot back after a drop. */
  | { t: 'join'; room: string; resume?: string }
  | { t: 'team'; team: Team }
  | { t: 'ready'; ready: boolean }
  | { t: 'set'; settings: Partial<LobbySettings> }
  | { t: 'preset'; id: string }
  | { t: 'bot'; op: 'add' | 'remove' | 'skill'; team: Team; index?: number; skill?: string }
  | { t: 'move'; player: number; team: Team }
  | { t: 'kick'; player: number }
  | { t: 'start' }
  /** Untrusted until server/validate.ts has rebuilt it (a non-object is refused there, with `denied`). */
  | { t: 'loadout'; loadout: Loadout }
  | { t: 'in'; f: PackedInput[]; k?: number }
  | { t: 'chat'; text: string; team: boolean }
  /** `kind` null: a malformed callout, decoded so the server can drop it without dropping the player. */
  | { t: 'callout'; kind: CalloutKind | null; pos: Vec3; target: number | null }
  | { t: 'report'; pilot: string; reason: ReportReason }
  | { t: 'loaded' }
  | { t: 'leave' }
  /** `r`: the sender's last measured round trip, ms (issue #24; 0..MAX_REPORTED_RTT_MS, absent before the first). */
  | { t: 'ping'; c: number; r?: number }
  | { t: 'stat'; k: string; d: Record<string, unknown> }
  /** Issue #124: the browser's own status (garage socket only). */
  | { t: 'status'; s: PilotStatus }
  | PartyCommand;

/** Issue #120: what a party socket asks of its party (`party` messages from the client). */
export type PartyCommand =
  | { t: 'party'; op: 'create' | 'leave' | 'code' }
  | { t: 'party'; op: 'join'; code: string }
  | { t: 'party'; op: 'kick' | 'promote'; member: number }
  | { t: 'party'; op: 'chat'; text: string }
  /** Issue #121: your Ready, and whether you are in Practice / the Test Yard (which holds the leader's queueing). */
  | { t: 'party'; op: 'ready'; ready: boolean; practice: boolean }
  /** Issue #125: invite a friend, ask to join their party, or Join it (by their account id). */
  | { t: 'party'; op: 'invite' | 'ask' | 'joinFriend'; account: string }
  /** Issue #125: answer an invite (or, as the leader, an ask). */
  | { t: 'party'; op: 'answer'; invite: number; accept: boolean }
  /** Issue #125: leader: open to friends, or invite only. */
  | { t: 'party'; op: 'open'; open: boolean };

/** Issue #125: an account id as the client names a friend (the account store's ids). */
export const ACCOUNT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** Issue #125: why an invite is over (`partyInviteGone`). */
export type InviteGoneWhy = 'expired' | 'started' | 'full' | 'ended' | 'queued';

/** Issue #121: what the party's leader queued for (the `partyQueue` message). */
export type PartyQueueKind = 'quick' | 'create' | 'join';
/** Issue #121: a member's `quick` / `create` / `join` refused: only the party's leader queues. */
export const PARTY_LEADER_CODE = 'party-leader';
/** Issue #121: the leader's queueing refused until every member is ready ("Waiting for…"). */
export const PARTY_WAIT_CODE = 'party-wait';

/** Issue #23: a room's word on who has loaded (the `loading` message without its type). */
export interface LoadProgress {
  ready: RobotId[];
  waiting: RobotId[];
  secondsLeft: number;
  go: boolean;
}

/** One server tick's sim events: [tick, events]. Events are SimEvent objects (sim/events.ts). */
export type TickEvents = [number, unknown[]];

export type ServerMessage =
  | { t: 'rooms'; rooms: RoomSummary[] }
  | { t: 'lobby'; lobby: LobbyView }
  | { t: 'denied'; code: string; message: string }
  | {
      t: 'start';
      robotId: RobotId;
      config: MatchConfig;
      /**
       * Issue #25: this pilot's resume token for this match. Sent to this pilot only, never logged;
       * with it (`join {room, resume}`) a pilot whose connection dropped takes the robot back
       * within REJOIN_GRACE_MS (seats.ts). A new one comes with every start, rejoins included.
       */
      resume?: string;
      /** Issue #25: the match was already running and you took your own robot back. */
      rejoin?: true;
      /** Issue #25: the match was already running and you took over a bot's robot (backfill). */
      late?: true;
      /** Issue #25, with `rejoin` or `late`: the room's kind (no lobby was seen on the way in; issue #20 needs it after the match). */
      kind?: RoomKind;
    }
  | ({ t: 'loading' } & LoadProgress)
  | { t: 'snap'; k: number; a: number; d: Patch; ev: TickEvents[] }
  | { t: 'chat'; from: string; team: Team; teamOnly: boolean; text: string }
  | { t: 'callout'; c: Callout }
  | { t: 'sys'; text: string }
  | { t: 'end'; winner: Team | 'draw'; reason: string }
  /** `p` (issue #24): during a match, every connected pilot's last round trip, [robot id, ms or null before the first]. */
  /** `pad` (issue #68, during a match only, when any): robots whose pilot used a controller in this match (the scoreboard's mark). */
  | { t: 'pong'; c: number; k: number; p?: [RobotId, number | null][]; pad?: RobotId[] }
  | { t: 'features'; chat: boolean }
  /**
   * Issue #25: whether a bot flies your robot now. on + why 'idle': no meaningful input for
   * AFK_HANDOFF_SECONDS (seats.ts); any meaningful input while the robot lives takes it back (on: false).
   */
  | { t: 'autopilot'; on: boolean; why?: 'idle' }
  /** Issue #39: what the server paid this pilot account for the match: a RewardSummary (client/profile/model.ts; untyped here, shared code does not import the client). */
  | { t: 'reward'; match: string; summary: Record<string, unknown> }
  /** Issue #118: the server could not pay this match to the pilot account yet; it keeps it and pays it later (a `reward` follows if a socket of the account is still open). */
  | { t: 'rewardDelayed'; match: string }
  /** Issue #120: your party (null: none); `token` = a guest's party token, sent once; `why` = why you are no longer in one. */
  | { t: 'party'; view: PartyView | null; token?: string; why?: string; boot?: string }
  /** Issue #120: one line of party chat. */
  | { t: 'partyChat'; from: string; text: string }
  /** Issue #121: the leader `by` queues the party; a member not at the room list opens the panel and sends `quick`. */
  | { t: 'partyQueue'; by: string; kind: PartyQueueKind }
  /** Issue #124: friends' presence that changed (presence.ts). */
  | { t: 'presence'; p: PresenceEntry[] }
  /** Issue #125: an invite to a party, or (to its leader) a friend asking to join it; `expires` = ms left. */
  | { t: 'partyInvite'; id: number; kind: 'invite' | 'ask'; from: string; size: number; max: number; expires: number }
  /** Issue #125: that invite is over. */
  | { t: 'partyInviteGone'; id: number; why: InviteGoneWhy }
  /** Issue #125: your invite or ask to this account went. */
  | { t: 'inviteSent'; account: string }
  | { t: 'error'; code: string; message: string };

// ------------------------------------------------------------------ inputs

const F_FIRE_L = 1;
const F_FIRE_R = 2;
const F_SPRINT = 4;
const F_DEVICE1 = 8;
const F_DEVICE2 = 16;
const F_INTERACT = 32;
const F_ZOOM = 64;
/**
 * Issue #68: a controller drove this frame (disclosure, not an action: it never reaches the sim).
 * A server built before it would clamp 128+ to 127 (every button), but such a pair never plays
 * together: protocol.ts is part of the sim fingerprint, so #45 refuses the hello of a page built
 * from other sources ("The game was updated").
 */
const F_PAD = 128;

const r4 = (v: number): number => Math.round(v * 1e4) / 1e4;

/** Pack a frame; `pad`: a controller drove it (issue #68: flag bit 128). A mouse frame packs exactly as before. */
export function packInput(f: InputFrame, pad = false): PackedInput {
  const flags =
    (f.fireL ? F_FIRE_L : 0) |
    (f.fireR ? F_FIRE_R : 0) |
    (f.sprint ? F_SPRINT : 0) |
    (f.device1 ? F_DEVICE1 : 0) |
    (f.device2 ? F_DEVICE2 : 0) |
    (f.interact ? F_INTERACT : 0) |
    (f.zoom ? F_ZOOM : 0) |
    (pad ? F_PAD : 0);
  const p: PackedInput = [f.seq, r4(f.moveX), r4(f.moveY), r4(f.aimYaw), r4(f.aimPitch), flags, f.weaponToggle];
  // issue #56: the view tick to 1/100 of a tick (0.17 ms; a robot at 15 m/s moves 2.5 mm in it)
  return f.viewTick === undefined ? p : [...p, Math.round(f.viewTick * 100) / 100] as PackedInput;
}

/** Issue #68: whether a packed frame from the network says a controller drove it (flags clamped to 0..255 first). */
export function isPadFrame(p: unknown): boolean {
  return Array.isArray(p) && (Math.floor(num(p[5], 0, 255)) & F_PAD) !== 0;
}

const num = (v: unknown, lo: number, hi: number, dflt = 0): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : dflt);

/**
 * Unpack and CLAMP an input frame from the network: movement to [-1, 1], aim to finite
 * angles (yaw wrapped to ±π, pitch ±90°), toggle to 0..4, seq to a non-negative integer.
 * Returns null if the value is not a packed frame at all.
 */
export function unpackInput(p: unknown): InputFrame | null {
  if (!Array.isArray(p) || (p.length !== 7 && p.length !== 8)) return null;
  // issue #56: a view tick that is not a tick number is no view tick (the server clamps a real one)
  const vt = p[7];
  const viewTick = typeof vt === 'number' && Number.isFinite(vt) && vt >= 0 && vt <= 2 ** 31 ? vt : undefined;
  const seq = Math.floor(num(p[0], 0, 2 ** 31));
  const yaw = num(p[3], -1e4, 1e4);
  // 0..255: bit 128 is the pad disclosure (isPadFrame), never a button
  const flags = Math.floor(num(p[5], 0, 255));
  const toggle = Math.floor(num(p[6], 0, 4));
  return {
    seq,
    moveX: num(p[1], -1, 1),
    moveY: num(p[2], -1, 1),
    aimYaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)),
    aimPitch: num(p[4], -Math.PI / 2, Math.PI / 2),
    fireL: (flags & F_FIRE_L) !== 0,
    fireR: (flags & F_FIRE_R) !== 0,
    sprint: (flags & F_SPRINT) !== 0,
    device1: (flags & F_DEVICE1) !== 0,
    device2: (flags & F_DEVICE2) !== 0,
    interact: (flags & F_INTERACT) !== 0,
    zoom: (flags & F_ZOOM) !== 0,
    weaponToggle: toggle,
    ...(viewTick !== undefined ? { viewTick } : {}),
  };
}

// ------------------------------------------------------------------ text

/**
 * Pilot names: letters, digits, space and - _ . only (other robots' names reach every
 * client's HUD), trimmed, 1..MAX_NAME_LENGTH chars. Falls back to `fallback`.
 */
export function cleanName(v: unknown, fallback = 'Pilot'): string {
  if (typeof v !== 'string') return fallback;
  const s = v
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} _.-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH)
    .trim();
  return s || fallback;
}

/** Pilot names compared for mutes, reports and bans (issue #38): any casing or width ("ＷＲＥＮＣＨ" is "wrench"). */
export const pilotKey = (name: string): string => name.normalize('NFKC').toLowerCase().trim();

/** Chat text: control / format characters removed, whitespace collapsed, capped. '' = drop. */
export function cleanChat(v: unknown): string {
  if (typeof v !== 'string') return '';
  return v
    .slice(0, MAX_CHAT_LENGTH * 4)
    .normalize('NFC')
    .replace(/[\p{C}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CHAT_LENGTH);
}

// ------------------------------------------------------------------ encode / decode

export function encode(m: ClientMessage | ServerMessage): string {
  return JSON.stringify(m);
}

/** UTF-8 byte length of a string (no TextEncoder needed). */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const isTeam = (v: unknown): v is Team => v === 'red' || v === 'blue';
const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 2 ** 31;

/** Lobby settings from untrusted JSON: known fields with the right types only (values are checked by LobbyModel). */
function cleanSettings(o: Record<string, unknown>): Partial<LobbySettings> {
  const s: Partial<LobbySettings> = {};
  if (typeof o.mode === 'string') s.mode = o.mode.slice(0, 32);
  if (typeof o.map === 'string') s.map = o.map.slice(0, 32);
  if (Array.isArray(o.pool)) s.pool = o.pool.slice(0, 64).filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, 32));
  if (typeof o.teamSize === 'number') s.teamSize = o.teamSize;
  if (typeof o.fill === 'string') s.fill = o.fill.slice(0, 16) as LobbySettings['fill'];
  if (typeof o.listed === 'boolean') s.listed = o.listed;
  if (typeof o.afk === 'boolean') s.afk = o.afk;
  if (typeof o.backfill === 'boolean') s.backfill = o.backfill;
  if (typeof o.slowdown === 'boolean') s.slowdown = o.slowdown;
  return s;
}

/**
 * Parse a client message. Returns null for anything malformed (not JSON, too big, unknown
 * type, wrong field types). Deep content (loadout, inputs) is validated by the server.
 */
export function decodeClientMessage(raw: string): ClientMessage | null {
  if (typeof raw !== 'string' || utf8Length(raw) > MAX_CLIENT_MESSAGE_BYTES) return null;
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(m) || typeof m.t !== 'string') return null;
  switch (m.t) {
    case 'hello':
      // Issue #120: a party socket (`idle`) needs no robot.
      if (typeof m.v !== 'number' || (!isObj(m.loadout) && m.idle !== true)) return null;
      return m as ClientMessage;
    case 'party':
      return decodeParty(m);
    case 'status':
      return (PILOT_STATUSES as readonly unknown[]).includes(m.s) ? { t: 'status', s: m.s as PilotStatus } : null;
    case 'in':
      if (!Array.isArray(m.f)) return null;
      return typeof m.k === 'number' && Number.isFinite(m.k) ? { t: 'in', f: m.f as PackedInput[], k: m.k } : { t: 'in', f: m.f as PackedInput[] };
    case 'chat':
      if (typeof m.text !== 'string') return null;
      return { t: 'chat', text: m.text, team: m.team === true };
    case 'callout': {
      // lenient like `stat`: a bad ping is dropped (kind null), it never costs a player the match
      const p = m.pos;
      if (!isCalloutKind(m.kind) || !Array.isArray(p) || p.length !== 3 || !p.every((v) => typeof v === 'number' && Number.isFinite(v))) return { t: 'callout', kind: null, pos: [0, 0, 0], target: null };
      return { t: 'callout', kind: m.kind, pos: [p[0], p[1], p[2]] as Vec3, target: isIndex(m.target) ? m.target : null };
    }
    case 'report':
      if (typeof m.pilot !== 'string') return null;
      return { t: 'report', pilot: m.pilot.slice(0, 64), reason: (REPORT_REASONS as readonly unknown[]).includes(m.reason) ? (m.reason as ReportReason) : 'other' };
    case 'leave':
      return { t: 'leave' };
    case 'loaded':
      return { t: 'loaded' };
    case 'quick':
      return { t: 'quick' };
    case 'start':
      return { t: 'start' };
    case 'loadout':
      return { t: 'loadout', loadout: m.loadout as Loadout };
    case 'create':
      return { t: 'create', settings: isObj(m.settings) ? cleanSettings(m.settings) : undefined };
    case 'join':
      if (typeof m.room !== 'string') return null;
      return { t: 'join', room: m.room.slice(0, 16), ...(typeof m.resume === 'string' && m.resume ? { resume: m.resume.slice(0, 64) } : {}) };
    case 'team':
      if (!isTeam(m.team)) return null;
      return { t: 'team', team: m.team };
    case 'ready':
      return { t: 'ready', ready: m.ready === true };
    case 'set':
      if (!isObj(m.settings)) return null;
      return { t: 'set', settings: cleanSettings(m.settings) };
    case 'preset':
      if (typeof m.id !== 'string') return null;
      return { t: 'preset', id: m.id.slice(0, 32) };
    case 'bot':
      if ((m.op !== 'add' && m.op !== 'remove' && m.op !== 'skill') || !isTeam(m.team)) return null;
      return { t: 'bot', op: m.op, team: m.team, ...(isIndex(m.index) ? { index: m.index } : {}), ...(typeof m.skill === 'string' ? { skill: m.skill.slice(0, 16) } : {}) };
    case 'move':
      if (!isIndex(m.player) || !isTeam(m.team)) return null;
      return { t: 'move', player: m.player, team: m.team };
    case 'kick':
      if (!isIndex(m.player)) return null;
      return { t: 'kick', player: m.player };
    case 'ping': {
      const c = typeof m.c === 'number' && Number.isFinite(m.c) ? m.c : 0;
      // Shown to other players: a nonsense round trip is dropped, an out-of-range one clamped.
      return typeof m.r === 'number' && Number.isFinite(m.r) ? { t: 'ping', c, r: Math.round(Math.max(0, Math.min(MAX_REPORTED_RTT_MS, m.r))) } : { t: 'ping', c };
    }
    case 'stat':
      // lenient: telemetry must never cost a player the connection
      return { t: 'stat', k: typeof m.k === 'string' ? m.k : '', d: isObj(m.d) ? m.d : {} };
    default:
      return null;
  }
}

/** Issue #120: a `party` message's op and its fields, or null (malformed). */
function decodeParty(m: Record<string, unknown>): PartyCommand | null {
  switch (m.op) {
    case 'create':
    case 'leave':
    case 'code':
      return { t: 'party', op: m.op };
    case 'join':
      return typeof m.code === 'string' ? { t: 'party', op: 'join', code: m.code.slice(0, 16) } : null;
    case 'kick':
    case 'promote':
      return isIndex(m.member) ? { t: 'party', op: m.op, member: m.member } : null;
    case 'chat':
      return typeof m.text === 'string' ? { t: 'party', op: 'chat', text: m.text } : null;
    case 'ready':
      return typeof m.ready === 'boolean' ? { t: 'party', op: 'ready', ready: m.ready, practice: m.practice === true } : null;
    case 'invite':
    case 'ask':
    case 'joinFriend':
      return typeof m.account === 'string' && ACCOUNT_ID_RE.test(m.account) ? { t: 'party', op: m.op, account: m.account } : null;
    case 'answer':
      return isIndex(m.invite) && typeof m.accept === 'boolean' ? { t: 'party', op: 'answer', invite: m.invite, accept: m.accept } : null;
    case 'open':
      return typeof m.open === 'boolean' ? { t: 'party', op: 'open', open: m.open } : null;
    default:
      return null;
  }
}

/** Parse a server message (the client trusts its own server's shapes; only JSON is checked). */
export function decodeServerMessage(raw: string): ServerMessage | null {
  try {
    const m = JSON.parse(raw) as unknown;
    return isObj(m) && typeof m.t === 'string' ? (m as ServerMessage) : null;
  } catch {
    return null;
  }
}
