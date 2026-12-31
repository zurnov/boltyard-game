// Issue #121 (parties 2/6, "party queues together"; the design on #27, sections 3.5-3.7): the
// pure rules for queueing as a party. Pure (no DOM, no Node, no sim imports), like lobby.ts: the
// server seats parties with them and the browser draws the leader's "Waiting for…" line.
//
//   placeParty   where a party of k pilots sits: the first room on offer with k free seats on one
//                team. The server offers open quick lobbies first (free human seats), then running
//                quick matches inside their backfill window (#25: bots on a team to take over).
//                The party side is the team with fewer humans; a tie goes to Red. A team already
//                holding another party is not offered to a second one, so two parties play on
//                opposite teams; a party that would only fit beside another goes to the next room.
//                None on offer: the server opens a new room. Solo players then join the side with
//                fewer humans (lobby.ts, today's rule), so they fill the side without the party.
//   queueBlocker the leader's Quick match / Create lobby / Join waits until every member is ready:
//                connected (not away, #122), not in a battle, not in Practice or the Test Yard, and
//                not marked Not ready. The line names who it waits for. Issue #152: a member
//                waiting in a lobby (any room's, its match not started) does not hold the party:
//                the leader's queueing takes them out of that lobby and seats them with the party
//                (and a leader who joins the room the members sit in sits down on their team). The
//                party strip still shows "In a lobby" beside them. Leaving a lobby moves nobody:
//                only the leader's next queueing does.

import type { Team } from '../types';
import type { PartyMemberState, PartyView } from './party';

/** A room the server could seat a party in: free seats and humans per team, and teams already holding a party. */
export interface SeatOffer {
  room: string;
  /** Lobby: free human seats per team. Running match: bots a newcomer may take over per team (#25). */
  free: Record<Team, number>;
  humans: Record<Team, number>;
  /** Teams already holding another party (of two or more) in that room. */
  parties: readonly Team[];
}

/** Where a member is when it holds the party's queueing (the strip shows the same words). */
export const PARTY_STATE_LABEL: Record<Exclude<PartyMemberState, 'garage'>, string> = { practice: 'Practice', battle: 'In a battle', lobby: 'In a lobby' };

/**
 * Why the leader cannot queue the party yet ("Waiting for Bo (Practice)"), or null. The leader is
 * never waited for. Issue #152: a member in a lobby is not waited for (the server brings them).
 */
export function queueBlocker(view: PartyView): string | null {
  const waiting = view.members
    .filter((m) => m.id !== view.leader)
    .map((m) => {
      const why = m.away ? 'Away' : m.state === 'practice' || m.state === 'battle' ? PARTY_STATE_LABEL[m.state] : m.ready === false ? 'Not ready' : null;
      return why ? `${m.name} (${why})` : null;
    })
    .filter((x): x is string => x !== null);
  if (!waiting.length) return null;
  if (waiting.length <= 2) return `Waiting for ${waiting.join(' and ')}`;
  return `Waiting for ${waiting[0]}, ${waiting[1]} and ${waiting.length - 2} more`;
}

/** The room and team for a party of `size`, or null (no room on offer fits: open a new one, where the party takes Red). */
export function placeParty(size: number, offers: readonly SeatOffer[]): { room: string; team: Team } | null {
  for (const o of offers) {
    const fits = (['red', 'blue'] as const).filter((t) => o.free[t] >= size && !o.parties.includes(t));
    if (!fits.length) continue;
    const team = fits.length === 2 && o.humans.blue < o.humans.red ? 'blue' : fits[0]!;
    return { room: o.room, team };
  }
  return null;
}
