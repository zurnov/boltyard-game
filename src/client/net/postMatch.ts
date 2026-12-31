// What the results screen offers once a battle is over (issue #20). Pure: the screen
// (ui/results/Results.ts) draws the buttons, Game carries them out.
//
//   offline                      Continue (to the garage, as always)
//   custom room, back in lobby   Back to lobby (same room, players and settings) · Garage
//   quick play, at the room list Queue again (a new quick-play room in one click) · Garage
//   anything else online         Garage, with a line saying why (room left, connection closed,
//                                server updating for a deploy)
//   issue #121, in a party of two or more, quick play:
//     the leader                 Queue again (waits, with the line, while a member is not ready) · Garage
//     a member                   Garage, with "Ana leads your party…" ("Ana is queueing again…")
//     seated by the leader       To the lobby · Garage (Game goes on to the lobby by itself)
//   issue #152, a party member seated in another room after a custom match (the leader took
//   the party on): the same, To the lobby · Garage
// Garage online leaves the room and closes the connection. While the server has not yet said
// where the player is (the end banner runs on both sides at once), the main choice is shown
// but waits.

import { humanSeats, type LobbyView, type RoomKind } from '../../shared/net/lobby';
import { SERVER_UPDATING_MESSAGE } from '../../shared/net/protocol';

export type PostMatchAction = 'continue' | 'lobby' | 'queue' | 'garage';

/**
 * Where the online session stands while the results are on screen: the server has yet to say
 * (`waiting`), it seated the player in the room's lobby again, sent it to the room list, or the
 * connection is gone.
 */
export type PostMatchLink = 'waiting' | 'lobby' | 'browsing' | 'closed';

export interface PostMatchState {
  /** The kind of room the match was played in. */
  kind: RoomKind;
  /** The code of the room the match was played in (issue #152: a seat in another room is the party's). */
  room: string;
  link: PostMatchLink;
  /** The server is draining before a deploy (issue #50): no new rooms. */
  draining: boolean;
  /** The room's lobby as last seen (custom rooms, once back). */
  lobby: LobbyView | null;
  /** Humans who played the match. */
  players: number;
}

export interface PostMatchButton {
  action: PostMatchAction;
  label: string;
  primary: boolean;
  disabled: boolean;
  title: string;
}

export interface PostMatchView {
  buttons: PostMatchButton[];
  /** One line under the buttons (who is back, why the choice is gone), or null. */
  line: string | null;
}

const button = (action: PostMatchAction, label: string, primary: boolean, title: string, disabled = false): PostMatchButton => ({ action, label, primary, disabled, title });
const garage = (primary: boolean): PostMatchButton => button('garage', 'Garage', primary, 'Leave the lobby and go to the garage');

/**
 * Issue #121: the player's party (two or more), for the results screen: only the leader queues
 * again; a member waits for them and is seated with the party when they do.
 */
export interface PostMatchParty {
  leader: boolean;
  leaderName: string;
  /** The leader's queueing waits for someone ("Waiting for Bo (Practice)"), or null. */
  blocker: string | null;
  /** The leader just queued the party again (a member's line says so). */
  queueing: boolean;
}

/**
 * Whether the party's queueing seated this player while the results show (the design's "pulled
 * from results": Game goes on to the lobby by itself): after quick play any seat is the party's;
 * issue #152, after a custom room, a seat in another room (the leader took the party on).
 */
export function seatedByParty(s: PostMatchState | null, grouped: boolean): boolean {
  if (!s || !grouped || s.link !== 'lobby') return false;
  return s.kind === 'quick' || (!!s.lobby && s.lobby.room !== s.room);
}

/** The results screen's buttons and line; `s` null = an offline battle; `party` (issue #121) when in a party of two or more. */
export function postMatchChoices(s: PostMatchState | null, party: PostMatchParty | null = null): PostMatchView {
  if (!s) return { buttons: [button('continue', 'Continue', true, 'To the garage')], line: null };
  if (s.draining) return { buttons: [garage(true)], line: SERVER_UPDATING_MESSAGE };
  if (s.link === 'closed') return { buttons: [garage(true)], line: 'The lobby has closed. PLAY finds a new battle.' };
  const waiting = s.link === 'waiting';
  // Seated by the party's queueing (Game moves on to the lobby by itself).
  if (seatedByParty(s, !!party)) return { buttons: [button('lobby', 'To the lobby', true, 'Your party is in a new lobby'), garage(false)], line: s.lobby ? `Your party is in room ${s.lobby.room}` : null };
  if (party && s.kind === 'quick') {
    if (!party.leader) return { buttons: [garage(true)], line: party.queueing ? `${party.leaderName} is queueing again…` : `${party.leaderName} leads your party — you join when they queue again` };
    if (party.blocker && !waiting) return { buttons: [button('queue', 'Queue again', true, party.blocker, true), garage(false)], line: party.blocker };
  }
  if (s.kind === 'custom') {
    if (s.link === 'browsing') return { buttons: [garage(true)], line: 'You are no longer in that room.' };
    if (waiting || s.link === 'lobby') {
      const room = s.lobby?.room;
      const back = button('lobby', 'Back to lobby', true, room ? `Back to room ${room}: same players and settings` : 'Back to the lobby', waiting);
      return { buttons: [back, garage(false)], line: waiting ? 'Waiting for the server…' : s.lobby && lobbyLine(s.lobby, s.players) };
    }
  } else if (waiting || s.link === 'browsing') {
    return { buttons: [button('queue', 'Queue again', true, 'Find a new quick play match', waiting), garage(false)], line: waiting ? 'Waiting for the server…' : null };
  }
  return { buttons: [garage(true)], line: null };
}

/** "3 of 4 players are back in room K7QZ · 1 ready" (the host's seat always shows ready: not counted). */
function lobbyLine(l: LobbyView, players: number): string {
  const seats = humanSeats(l);
  const n = seats.length;
  const ready = seats.filter((s) => s.ready && s.id !== l.host).length;
  const who = n <= players ? `${n} of ${players} player${players === 1 ? '' : 's'} ${n === 1 ? 'is' : 'are'} back in room ${l.room}` : `${n} players are in room ${l.room}`;
  return ready ? `${who} · ${ready} ready` : who;
}
