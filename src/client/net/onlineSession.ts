// The online session's lifetime, apart from the Online panel that shows it (issue #19). Pure:
// no DOM, no socket. OnlineFlow (net/OnlineFlow.ts) feeds it what happens and asks it what to do.
//
//   closed      no connection
//   connecting  the socket is opening and `hello` is on its way
//   browsing    the server sent the room list
//   lobby       seated in a room (quick play or a custom lobby)
//   returning   a match just ended and its connection came back (issue #20): the server is
//               about to seat the player in the custom room's lobby again (`lobby`) or send it
//               to the room list after quick play (`browsing`)
//   reconnecting a held seat's connection dropped (issue #119): attempts 1, 3 and 7 s apart
//               (connectionState.ts RetryRun) open a new connection and join the same room by
//               code; back in, `lobby` again with the team and Ready put back (lobbyUpdate)
//
// The panel can be open or closed on top of any phase. Closed while seated, the session is
// HELD: the connection and the seat stay, and the garage shows a chip (chip()) from which the
// lobby opens again or is left. Closed in any other phase there is nothing to keep (`orphaned`):
// the connection is dropped, as it always was. A held seat whose connection drops by itself is
// reconnecting (connectionLost); the chip then says "Reconnecting… attempt n of 3". Close code
// 4000 (another tab took over), a deliberate close and a server refusal are never retried (save
// "already connected", issue #127: a signed-in pilot's dropped socket not yet let go), and a
// run that fails ends the session as a drop always did. Leaving is explicit: Leave in the lobby
// (back to the browser) or on the chip; Escape and the panel's close buttons only close the panel.
//
// It also remembers which robot the server has for this player (the one `hello` carried, then
// each `loadout` sent), so a robot picked in the garage is sent once, and only when it differs.
//
// Issue #152: a held seat whose party leader queues the party is taken out of its lobby by the
// server (room list) and seated with the party (`lobby`). partyCalled() marks the wait, so that
// room list does not count as orphaned; a seat in another room (or partyWaitOver: refused, or
// PARTY_FOLLOW_MS gone) ends it, and so does a seat still in a lobby PARTY_PULL_MS after the call
// (partyPullMissed: it was never pulled).
//
// After a match (issue #20) the results screen is on top: while it shows (matchOver until
// leftResults) the connection is kept whatever the phase, and postMatch() says where the player
// stands for the screen's choices (net/postMatch.ts), also once the connection has closed.

import { sameParts } from '../../shared/loadout';
import { humanSeats, TEAMS, type HumanSeat, type LobbyView, type RoomKind } from '../../shared/net/lobby';
import type { Loadout, Team } from '../../shared/types';
import { canAutoRetry, LOBBY_RETRY_MS, retryableRefusal, RetryRun } from './connectionState';
import type { PostMatchState } from './postMatch';

export type SessionPhase = 'closed' | 'connecting' | 'browsing' | 'lobby' | 'returning' | 'reconnecting';

/**
 * Issue #152: how long a held seat called by the party's leader waits at the room list for the
 * party's seat before it is let go: the server's gathering (PARTY_GATHER_MS, 15 s) and a margin.
 */
export const PARTY_FOLLOW_MS = 20_000;
/** Issue #152: the server takes a called seat out of its lobby in the same moment as the call; one not out by then was not pulled. */
export const PARTY_PULL_MS = 2000;

/** A lobby command that puts a seat back as it was after a reconnect (issue #119). */
export type SeatFix = { t: 'team'; team: Team } | { t: 'ready'; ready: true };

/** The seat a dropped connection left (issue #119): the room to join again, and the team and Ready to put back. */
interface LostSeat {
  room: string;
  kind: RoomKind;
  team: Team | null;
  ready: boolean;
}

/** A robot as sent to the server: the profile slot it came from and its loadout as text (the comparison key). */
export interface SentRobot {
  slot: number;
  key: string;
}

/** The garage's session chip. */
export interface SessionChip {
  /** "Online · Room K7QZ · 3 players" */
  text: string;
  /** What the lobby is waiting for: the countdown, Ready, the host… */
  status: string;
}

export class OnlineSession {
  private _phase: SessionPhase = 'closed';
  private _panel = false;
  private _lobby: LobbyView | null = null;
  /** Left this room: its lobby updates still on the way are ignored until the room list comes. */
  private leftRoom: string | null = null;
  /** The robot the server has: the slot it came from, and its key (null: not known, send the next pick). */
  private sentSlotNo: number | null = null;
  private sentKey: string | null = null;
  /** The match whose results are on screen (issue #20): its room's code and kind, and how many humans played it. */
  private results: { room: string; kind: RoomKind; players: number } | null = null;
  /** The server said it is updating (draining before a deploy): no new rooms. */
  private draining = false;
  /** Reconnecting (issue #119): the seat to get back, and the attempts with their waits. */
  private lost: LostSeat | null = null;
  private retry: RetryRun | null = null;
  /** Issue #152: waiting to be seated with the party (the leader queued it while the panel was closed); the room it was called from. */
  private partyWait: { from: string | null } | null = null;

  /** `random`: the retry waits' jitter (tests pass a constant). */
  constructor(private readonly random: () => number = Math.random) {}

  get phase(): SessionPhase {
    return this._phase;
  }

  get panelOpen(): boolean {
    return this._panel;
  }

  /** The lobby as last seen (null unless seated). */
  get lobby(): LobbyView | null {
    return this._lobby;
  }

  /** Seated with the panel closed: the garage shows the chip. */
  get held(): boolean {
    return this._phase === 'lobby' && !this._panel;
  }

  /** A connection nobody sees and with no seat to keep: drop it. (Not while a match's results show: they offer Queue again.) */
  get orphaned(): boolean {
    return !this._panel && !this.results && !this.partyWait && (this._phase === 'connecting' || this._phase === 'browsing');
  }

  /**
   * Issue #152: the party's leader queued the party while the panel is closed and the session
   * still has its connection (held in a lobby, or just sent to the room list by that queueing:
   * the two arrive on different sockets, in either order). The server takes the seat out of its
   * lobby and seats it with the party, so the room list in between is not the end of the session.
   * True when it now waits for that (lobbyUpdate in another room, or partyWaitOver, ends it).
   */
  partyCalled(): boolean {
    if (this._panel || this.results || (this._phase !== 'lobby' && this._phase !== 'browsing')) return false;
    this.partyWait = { from: this._lobby?.room ?? null };
    return true;
  }

  /** Issue #152: waiting to be seated with the party (partyCalled). */
  get waitingForParty(): boolean {
    return this.partyWait !== null;
  }

  /** Issue #152: the party's seat did not come (refused, or too long): the session is what it was before the call. */
  partyWaitOver(): void {
    this.partyWait = null;
  }

  /**
   * Issue #152: PARTY_PULL_MS after the call. A seat still in a lobby was not taken out (the leader
   * came to this very room, or the seat had already moved before the call arrived): the wait ends.
   * One at the room list was pulled and waits on for the party's seat.
   */
  partyPullMissed(): void {
    if (this._phase === 'lobby') this.partyWait = null;
  }

  /** The profile slot of the robot the server was last sent (null when closed). */
  get sentSlot(): number | null {
    return this.sentSlotNo;
  }

  showPanel(): void {
    this._panel = true;
  }

  hidePanel(): void {
    this._panel = false;
  }

  /** The socket is opening; `hello` carries `robot` (null: none could be read, the server's hello check decides). */
  connecting(robot: SentRobot | null): void {
    this._phase = 'connecting';
    this._lobby = null;
    this.leftRoom = null;
    this.sentSlotNo = robot?.slot ?? null;
    this.sentKey = robot?.key ?? null;
  }

  /** The room list arrived: browsing (after hello, Leave, a kick, an expired lobby or a drain). */
  roomList(): void {
    // Reconnecting (issue #119): the attempt's first room list comes before its join (rejoinRoom).
    if (this._phase === 'closed' || this._phase === 'reconnecting') return;
    this._phase = 'browsing';
    this._lobby = null;
    this.leftRoom = null;
  }

  /**
   * A lobby update: seated (unless it is for the room just left). Back in the room lost (issue
   * #119), it returns what to send to put the seat back as it was: its team, and Ready in a custom
   * room. Otherwise nothing.
   */
  lobbyUpdate(l: LobbyView): SeatFix[] {
    if (this._phase === 'closed' || l.room === this.leftRoom) return [];
    const lost = this._phase === 'reconnecting' ? this.lost : null;
    if (lost && l.room !== lost.room) return [];
    this._phase = 'lobby';
    this._lobby = l;
    if (this.partyWait && this.partyWait.from !== l.room) this.partyWait = null;
    if (!lost) return [];
    this.lost = null;
    this.retry = null;
    const fixes: SeatFix[] = [];
    if (lost.team && seatTeam(l) !== lost.team) fixes.push({ t: 'team', team: lost.team });
    if (lost.ready && lost.kind === 'custom' && !mySeat(l)?.ready) fixes.push({ t: 'ready', ready: true });
    return fixes;
  }

  /** The player pressed Leave in the lobby: back to the browser, the connection stays. */
  leftLobby(): void {
    if (this._phase !== 'lobby') return;
    this.leftRoom = this._lobby?.room ?? null;
    this._phase = 'browsing';
    this._lobby = null;
  }

  /**
   * The connection closed by itself (issue #119). Held in the garage and dropped by the network, the
   * session starts reconnecting: the seat is remembered and attempts come 1, 3 and 7 s apart
   * (LOBBY_RETRY_MS). While reconnecting, it is the attempt that closed: the next one is scheduled.
   * `refused`: the server said no (an `error`), which never changes by trying again; nor does close
   * code 4000 (another tab took over) or a deliberate close (canAutoRetry). `refused` may be the
   * refusal's code instead: issue #127, "already connected" (retryableRefusal) only means the
   * account's dropped socket has not gone yet, so the run goes on. True while reconnecting, false
   * when the session is over (ended).
   */
  connectionLost(closeCode: number | null, refused: boolean | string, now: number): boolean {
    const final = typeof refused === 'string' ? !retryableRefusal(refused) : refused || !canAutoRetry(closeCode);
    if (this._phase === 'reconnecting' && this.retry) {
      this.retry.failed(now, final);
      if (!this.retry.exhausted) return true;
    } else if (this.held && this._lobby && !final) {
      const l = this._lobby;
      // A host never pressed Ready (the host's seat counts as ready): back as a guest, it is not.
      this.lost = { room: l.room, kind: l.kind, team: seatTeam(l), ready: l.host !== l.you && !!mySeat(l)?.ready };
      this.retry = new RetryRun(LOBBY_RETRY_MS, now, this.random);
      this._phase = 'reconnecting';
      this._lobby = null;
      this.sentSlotNo = null;
      this.sentKey = null;
      return true;
    }
    this.ended();
    return false;
  }

  /** Reconnecting: true when the next attempt should start now (it then counts as under way). */
  retryDue(now: number): boolean {
    return this._phase === 'reconnecting' && !!this.retry?.due(now);
  }

  /** Reconnecting: the attempt's socket is opening and its `hello` carries `robot` (as connecting() does). */
  attempting(robot: SentRobot | null): void {
    if (this._phase !== 'reconnecting') return;
    this.sentSlotNo = robot?.slot ?? null;
    this.sentKey = robot?.key ?? null;
  }

  /** Reconnecting: milliseconds until the next attempt (null when none is waiting). */
  msUntilRetry(now: number): number | null {
    return this._phase === 'reconnecting' ? (this.retry?.msUntilNext(now) ?? null) : null;
  }

  /** Reconnecting: the room to join once the attempt's room list arrives. */
  get rejoinRoom(): string | null {
    return this._phase === 'reconnecting' ? (this.lost?.room ?? null) : null;
  }

  /** The connection is gone: lost, refused, closed by the player, or handed to the match. A match's results keep what they show. */
  ended(): void {
    this._phase = 'closed';
    this._lobby = null;
    this.leftRoom = null;
    this.sentSlotNo = null;
    this.sentKey = null;
    this.lost = null;
    this.retry = null;
    this.partyWait = null;
  }

  /**
   * A match ended and its connection came back with the results on screen (issue #20): the server
   * is about to say where the player is. `room` is the room it was played in, `players` how many
   * humans played it. The robot the server has is not known (it may have changed it), so the next
   * pick is sent.
   */
  matchOver(room: { code: string; kind: RoomKind }, players: number): void {
    this._phase = 'returning';
    this._lobby = null;
    this.leftRoom = null;
    this.sentSlotNo = null;
    this.sentKey = null;
    this.results = { room: room.code, kind: room.kind, players };
    this.draining = false;
  }

  /** The server refused with "updating" (draining before a deploy, issue #50). */
  serverUpdating(): void {
    this.draining = true;
  }

  /** The player made a choice on the results screen (Back to lobby, Queue again, Garage). */
  leftResults(): void {
    this.results = null;
    this.draining = false;
  }

  /** Where the player stands while a match's results show (the screen's choices), else null. */
  postMatch(): PostMatchState | null {
    const r = this.results;
    if (!r) return null;
    const p = this._phase;
    const link = p === 'closed' ? 'closed' : p === 'lobby' ? 'lobby' : p === 'browsing' ? 'browsing' : 'waiting';
    return { kind: r.kind, room: r.room, link, draining: this.draining, lobby: this._lobby, players: r.players };
  }

  /**
   * The garage's selected robot changed (null: it is not a complete robot). Returns the robot
   * to send as `loadout`, or null when the server already has it or there is nothing to send.
   */
  robotPicked(robot: SentRobot | null): SentRobot | null {
    if (!robot || (this._phase !== 'browsing' && this._phase !== 'lobby')) return null;
    this.sentSlotNo = robot.slot; // the same robot on another platform needs no message, but flies from there
    if (this.sentKey === robot.key) return null;
    this.sentKey = robot.key;
    return robot;
  }

  /** The server may not have the last robot sent (refused): the next pick is sent, even the same robot. */
  robotRefused(): void {
    this.sentKey = null;
  }

  /** The garage chip while the session is held, else null. */
  chip(): SessionChip | null {
    if (this._phase === 'reconnecting' && !this._panel && this.lost) {
      const p = this.retry?.progress;
      return { text: `Online · Room ${this.lost.room}`, status: p ? `Reconnecting… attempt ${p.attempt} of ${p.of}` : 'Reconnecting…' };
    }
    const l = this._lobby;
    if (!this.held || !l) return null;
    const n = humanSeats(l).length;
    return { text: `Online · Room ${l.room} · ${n} player${n === 1 ? '' : 's'}`, status: lobbyStatus(l) };
  }
}

/** This player's seat in `l` (undefined: not seated). */
function mySeat(l: LobbyView): HumanSeat | undefined {
  return humanSeats(l).find((s) => s.id === l.you);
}

/** The team of this player's seat in `l` (null: not seated). */
function seatTeam(l: LobbyView): Team | null {
  return TEAMS.find((t) => l.teams[t].some((s) => s.kind === 'human' && s.id === l.you)) ?? null;
}

/** One line on what the lobby is waiting for (the chip's second line). */
function lobbyStatus(l: LobbyView): string {
  if (l.kind === 'quick') return l.countdown === null ? 'Waiting for players…' : l.countdown > 0 ? `Starts in ${l.countdown} s` : 'Starting…';
  if (l.host === l.you) return l.blocker ?? 'Everyone is ready — start when you like';
  return mySeat(l)?.ready ? 'Ready — waiting for the host' : 'Not ready';
}

/**
 * Which profile slot the server's robot is (issue #19: the robot can change in the lobby, so
 * the selected slot at the start is not proof). `slots`: each slot's complete loadout or null;
 * `served`: the robot the match plays for this player; `prefer`: slots to try first when
 * several have the same parts. Null when no slot has those parts any more.
 */
export function fieldedSlot(slots: readonly (Loadout | null)[], served: Loadout, prefer: readonly (number | null)[] = []): number | null {
  const fits = (i: number | null): i is number => i !== null && !!slots[i] && sameParts(slots[i]!, served);
  for (const i of prefer) if (fits(i)) return i;
  for (let i = 0; i < slots.length; i++) if (fits(i)) return i;
  return null;
}
