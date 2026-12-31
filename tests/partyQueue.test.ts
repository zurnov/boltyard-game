// Issue #121 (parties 2/6, "party queues together"): the pure rules for seating a party, from the
// design on #27 (sections 3.5-3.7). placeParty picks the room and team for a party of k pilots
// from the seats on offer (open quick lobbies first, then running matches with k bots to take
// over); queueBlocker is the leader's "Waiting for…" line.

import { describe, expect, it } from 'vitest';
import { placeParty, queueBlocker, type SeatOffer } from '../src/shared/net/partyQueue';
import type { PartyView } from '../src/shared/net/party';

const offer = (room: string, free: [number, number], humans: [number, number], parties: SeatOffer['parties'] = []): SeatOffer => ({ room, free: { red: free[0], blue: free[1] }, humans: { red: humans[0], blue: humans[1] }, parties });

describe('placeParty', () => {
  it('takes the first room with k free seats on one team, on the side with fewer humans', () => {
    expect(placeParty(3, [offer('AAAA', [2, 2], [3, 3]), offer('BBBB', [4, 3], [1, 2])])).toEqual({ room: 'BBBB', team: 'red' });
    expect(placeParty(3, [offer('BBBB', [3, 4], [2, 1])])).toEqual({ room: 'BBBB', team: 'blue' });
  });

  it('a tie in humans goes to Red', () => {
    expect(placeParty(2, [offer('CCCC', [5, 5], [0, 0])])).toEqual({ room: 'CCCC', team: 'red' });
    expect(placeParty(2, [offer('CCCC', [4, 4], [1, 1])])).toEqual({ room: 'CCCC', team: 'red' });
  });

  it('only a team with room for the whole party: never split', () => {
    // 4 free seats in all, but no team has 3.
    expect(placeParty(3, [offer('DDDD', [2, 2], [3, 3])])).toBeNull();
    // The side with fewer humans is too small: the other side, which fits, takes the party.
    expect(placeParty(3, [offer('EEEE', [2, 4], [3, 1])])).toEqual({ room: 'EEEE', team: 'blue' });
    expect(placeParty(4, [offer('FFFF', [4, 2], [1, 3])])).toEqual({ room: 'FFFF', team: 'red' });
  });

  it('a party of five fills a team of five', () => {
    expect(placeParty(5, [offer('GGGG', [5, 4], [0, 1])])).toEqual({ room: 'GGGG', team: 'red' });
    expect(placeParty(5, [offer('GGGG', [4, 4], [1, 1])])).toBeNull();
  });

  it('a second party goes on the opposite team when it fits there', () => {
    // Red holds a party of 2 (fewer humans than Blue would get, but Red is the party's side).
    expect(placeParty(2, [offer('HHHH', [3, 5], [2, 0], ['red'])])).toEqual({ room: 'HHHH', team: 'blue' });
    expect(placeParty(3, [offer('HHHH', [5, 2], [0, 3], ['blue'])])).toEqual({ room: 'HHHH', team: 'red' });
  });

  it('when a second party only fits the side that already has a party, it goes to the next room', () => {
    expect(placeParty(3, [offer('IIII', [3, 2], [2, 3], ['red']), offer('JJJJ', [5, 5], [0, 0])])).toEqual({ room: 'JJJJ', team: 'red' });
    expect(placeParty(2, [offer('KKKK', [3, 3], [2, 2], ['red', 'blue'])])).toBeNull();
  });

  it('keeps the order it is given: lobbies first, then running matches (the server lists them so)', () => {
    expect(placeParty(2, [offer('LOBY', [2, 0], [3, 5]), offer('RUNN', [4, 4], [0, 0])])).toEqual({ room: 'LOBY', team: 'red' });
  });

  it('nothing on offer: null (the server opens a new room)', () => {
    expect(placeParty(2, [])).toBeNull();
  });
});

const party = (members: { name: string; ready?: boolean; state?: 'garage' | 'practice' | 'lobby' | 'battle' }[], leader = 1): PartyView => ({
  id: 'P1',
  code: 'ABC123',
  leader,
  you: leader,
  max: 5,
  members: members.map((m, i) => ({ id: i + 1, name: m.name, ready: m.ready ?? true, state: m.state ?? 'garage' })),
});

describe('queueBlocker', () => {
  it('nothing to wait for when every member is ready in the garage', () => {
    expect(queueBlocker(party([{ name: 'Ana' }, { name: 'Bo' }, { name: 'Cy' }]))).toBeNull();
  });

  it("names a member in Practice (the design's example)", () => {
    expect(queueBlocker(party([{ name: 'Ana' }, { name: 'Bo', state: 'practice' }]))).toBe('Waiting for Bo (Practice)');
  });

  it('names members who are not ready or in a battle', () => {
    expect(queueBlocker(party([{ name: 'Ana' }, { name: 'Bo', ready: false }, { name: 'Cy', state: 'battle' }]))).toBe('Waiting for Bo (Not ready) and Cy (In a battle)');
  });

  it('issue #152: a member waiting in a lobby does not hold the leader (their queueing brings them)', () => {
    expect(queueBlocker(party([{ name: 'Ana' }, { name: 'Bo', state: 'lobby' }, { name: 'Cy', state: 'lobby' }]))).toBeNull();
    // In a lobby and not ready: Not ready still holds the party.
    expect(queueBlocker(party([{ name: 'Ana' }, { name: 'Bo', state: 'lobby', ready: false }]))).toBe('Waiting for Bo (Not ready)');
    // Beside one in Practice, only the Practice one is named.
    expect(queueBlocker(party([{ name: 'Ana' }, { name: 'Bo', state: 'lobby' }, { name: 'Cy', state: 'practice' }]))).toBe('Waiting for Cy (Practice)');
  });

  it('issue #152: a member in a lobby who is away still holds the party, named as away', () => {
    const v = party([{ name: 'Ana' }, { name: 'Bo', state: 'lobby' }]);
    v.members[1]!.away = true;
    expect(queueBlocker(v)).toBe('Waiting for Bo (Away)');
  });

  it('three or more: the first two and a count', () => {
    expect(queueBlocker(party([{ name: 'Ana' }, { name: 'Bo', ready: false }, { name: 'Cy', ready: false }, { name: 'Dee', state: 'practice' }]))).toBe('Waiting for Bo (Not ready), Cy (Not ready) and 1 more');
  });

  it('the leader is never waited for (pressing the button is their ready)', () => {
    expect(queueBlocker(party([{ name: 'Ana', ready: false, state: 'practice' }, { name: 'Bo' }]))).toBeNull();
    expect(queueBlocker(party([{ name: 'Ana' }, { name: 'Bo', ready: false }], 2))).toBeNull();
  });

  it('a member who is away (their connection dropped, #122) holds the party, named as away', () => {
    const v = party([{ name: 'Ana' }, { name: 'Bo' }, { name: 'Cy', state: 'practice' }]);
    v.members[1]!.away = true;
    expect(queueBlocker(v)).toBe('Waiting for Bo (Away) and Cy (Practice)');
  });

  it('a party of one waits for nobody', () => {
    expect(queueBlocker(party([{ name: 'Ana' }]))).toBeNull();
  });
});
