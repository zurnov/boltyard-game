// Issue #124 (parties 5/6, presence and privacy): the pure presence model in
// src/shared/net/presence.ts — what a pilot's sockets say about them, what one friend may see,
// the 1/s deltas, the browser's own status, and the Friends panel's grouping by party.

import { describe, expect, it } from 'vitest';
import { derivePresence, friendGroups, pilotStatus, presenceDelta, presenceEntry, presenceLabel, readPresence, type PilotActivity, type PresenceEntry } from '../src/shared/net/presence';

const garage: PilotActivity = { status: 'garage', party: null, play: null };
const room = (over: Partial<NonNullable<NonNullable<PilotActivity['play']>['room']>> = {}) => ({ code: 'K3QZ', kind: 'custom' as const, state: 'lobby' as const, listed: true, open: true, ...over });

describe('derivePresence', () => {
  it('no socket at all is offline', () => {
    expect(derivePresence(null, 'friends')).toEqual({ state: 'offline', partySize: 0, partyMax: 0, joinable: false, room: null, roomListed: false, party: null });
  });

  it('only the garage socket: in the garage, a party of one, joinable', () => {
    expect(derivePresence(garage, 'friends')).toEqual({ state: 'garage', partySize: 1, partyMax: 5, joinable: true, room: null, roomListed: false, party: null });
  });

  it('Appear offline (show online: nobody) reads exactly as offline', () => {
    expect(derivePresence({ ...garage, party: { id: 'P7', size: 2, max: 5 } }, 'nobody')).toEqual(derivePresence(null, 'friends'));
  });

  it('the party: its label and size; a full party is not joinable', () => {
    expect(derivePresence({ ...garage, party: { id: 'P7', size: 3, max: 5 } }, 'friends')).toMatchObject({ state: 'garage', partySize: 3, partyMax: 5, joinable: true, party: 'P7' });
    expect(derivePresence({ ...garage, party: { id: 'P7', size: 5, max: 5 } }, 'friends')).toMatchObject({ partySize: 5, joinable: false });
  });

  it('the room list open is still the garage', () => {
    expect(derivePresence({ ...garage, play: { socket: 'browse', left: false, room: null } }, 'friends').state).toBe('garage');
  });

  it('a quick-play lobby is queueing; a custom lobby is a lobby, joinable while listed and open', () => {
    expect(derivePresence({ ...garage, play: { socket: 'lobby', left: false, room: room({ kind: 'quick' }) } }, 'friends')).toMatchObject({ state: 'queue', joinable: false, room: 'K3QZ', roomListed: true });
    expect(derivePresence({ ...garage, play: { socket: 'lobby', left: false, room: room() } }, 'friends')).toMatchObject({ state: 'lobby', joinable: true, room: 'K3QZ', roomListed: true });
    expect(derivePresence({ ...garage, play: { socket: 'lobby', left: false, room: room({ listed: false }) } }, 'friends')).toMatchObject({ state: 'lobby', joinable: false, roomListed: false });
    expect(derivePresence({ ...garage, play: { socket: 'lobby', left: false, room: room({ open: false }) } }, 'friends')).toMatchObject({ state: 'lobby', joinable: false });
  });

  it('a match, or a lobby that is starting, is a battle; a pilot who left the battle is back in the garage', () => {
    expect(derivePresence({ ...garage, play: { socket: 'match', left: false, room: room({ state: 'running' }) } }, 'friends')).toMatchObject({ state: 'battle', joinable: false, room: 'K3QZ' });
    expect(derivePresence({ ...garage, play: { socket: 'lobby', left: false, room: room({ state: 'starting' }) } }, 'friends').state).toBe('battle');
    expect(derivePresence({ ...garage, play: { socket: 'match', left: true, room: room({ state: 'running' }) } }, 'friends')).toMatchObject({ state: 'garage', room: null });
  });

  it("the browser's status: practising or away, unless the server sees a lobby or a battle", () => {
    expect(derivePresence({ ...garage, status: 'practice' }, 'friends')).toMatchObject({ state: 'practice', joinable: false });
    expect(derivePresence({ ...garage, status: 'away' }, 'friends')).toMatchObject({ state: 'away', joinable: false });
    expect(derivePresence({ ...garage, status: 'away', play: { socket: 'browse', left: false, room: null } }, 'friends').state).toBe('away');
    expect(derivePresence({ ...garage, status: 'practice', play: { socket: 'match', left: false, room: room({ state: 'running' }) } }, 'friends').state).toBe('battle');
  });
});

describe('presenceEntry (what one friend sees)', () => {
  const inLobby = derivePresence({ ...garage, party: { id: 'P7', size: 2, max: 5 }, play: { socket: 'lobby', left: false, room: room({ listed: false }) } }, 'friends');

  it('an unlisted room code goes only to a friend in the same party', () => {
    // Issue #125: the open party (2 of 5) is joinable by friends outside it, though its room is unlisted (they follow the party in).
    expect(presenceEntry('acct-a', inLobby, null)).toEqual(['acct-a', 'lobby', 2, 5, true, null, 'P7']);
    expect(presenceEntry('acct-a', inLobby, 'P9')).toEqual(['acct-a', 'lobby', 2, 5, true, null, 'P7']);
    expect(presenceEntry('acct-a', inLobby, 'P7')).toEqual(['acct-a', 'lobby', 2, 5, false, 'K3QZ', 'P7']);
  });

  it('a listed room code goes to every friend', () => {
    const listed = derivePresence({ ...garage, play: { socket: 'lobby', left: false, room: room() } }, 'friends');
    expect(presenceEntry('acct-a', listed, null)).toEqual(['acct-a', 'lobby', 1, 5, true, 'K3QZ', null]);
  });

  it('offline', () => {
    expect(presenceEntry('acct-a', derivePresence(null, 'friends'), null)).toEqual(['acct-a', 'offline', 0, 0, false, null, null]);
  });
});

describe('presenceDelta (the 1/s batch for one watcher)', () => {
  const g = (id: string): PresenceEntry => [id, 'garage', 1, 5, true, null, null];
  const off = (id: string): PresenceEntry => [id, 'offline', 0, 0, false, null, null];

  it('first batch: only friends who are not offline (offline is what the browser assumes)', () => {
    const sent = new Map<string, PresenceEntry>();
    expect(presenceDelta(sent, [g('a'), off('b')])).toEqual([g('a')]);
  });

  it('then only what changed; nothing changed is an empty batch', () => {
    const sent = new Map<string, PresenceEntry>();
    presenceDelta(sent, [g('a'), off('b')]);
    expect(presenceDelta(sent, [g('a'), off('b')])).toEqual([]);
    const battle: PresenceEntry = ['a', 'battle', 1, 5, false, 'K3QZ', null];
    expect(presenceDelta(sent, [battle, g('b')])).toEqual([battle, g('b')]);
    expect(presenceDelta(sent, [off('a'), g('b')])).toEqual([off('a')]);
  });

  it('a friend no longer watched (removed, blocked) is sent offline once, then forgotten', () => {
    const sent = new Map<string, PresenceEntry>();
    presenceDelta(sent, [g('a'), g('b')]);
    expect(presenceDelta(sent, [g('b')])).toEqual([off('a')]);
    expect(presenceDelta(sent, [g('b')])).toEqual([]);
    expect([...sent.keys()]).toEqual(['b']);
  });

  it('a partial batch (only the friends who changed) forgets nobody it was not given', () => {
    const sent = new Map<string, PresenceEntry>();
    presenceDelta(sent, [g('a'), g('b')]);
    const away: PresenceEntry = ['b', 'away', 1, 5, false, null, null];
    expect(presenceDelta(sent, [away], false)).toEqual([away]);
    expect(presenceDelta(sent, [away], false)).toEqual([]);
    expect([...sent.keys()]).toEqual(['a', 'b']);
  });
});

describe("pilotStatus (the browser's own status)", () => {
  it('practising in an offline battle or the Test Yard; away after 5 minutes hidden; else the garage', () => {
    expect(pilotStatus({ practising: false, hiddenSince: null, now: 1_000_000 })).toBe('garage');
    expect(pilotStatus({ practising: true, hiddenSince: null, now: 1_000_000 })).toBe('practice');
    expect(pilotStatus({ practising: false, hiddenSince: 1_000_000 - 299_000, now: 1_000_000 })).toBe('garage');
    expect(pilotStatus({ practising: true, hiddenSince: 1_000_000 - 300_000, now: 1_000_000 })).toBe('away');
  });
});

describe('readPresence (the browser checks the batch)', () => {
  it('keeps well-formed entries only', () => {
    expect(readPresence([['a', 'garage', 1, 5, true, null, null], ['b', 'flying', 1, 5, true, null, null], ['c', 'battle', 2, 5, false, 'K3QZ', 'P7'], 'x', ['d']])).toEqual([
      ['a', 'garage', 1, 5, true, null, null],
      ['c', 'battle', 2, 5, false, 'K3QZ', 'P7'],
    ]);
    expect(readPresence('nope')).toEqual([]);
    // A later server may add fields at the end: this page keeps the seven it knows.
    expect(readPresence([['a', 'lobby', 1, 5, true, 'K3QZ', null, 'later']])).toEqual([['a', 'lobby', 1, 5, true, 'K3QZ', null]]);
  });
});

describe('presenceLabel', () => {
  it('says where a friend is', () => {
    expect(presenceLabel(['a', 'offline', 0, 0, false, null, null])).toBe('Offline');
    expect(presenceLabel(['a', 'garage', 1, 5, true, null, null])).toBe('In the garage');
    expect(presenceLabel(['a', 'garage', 3, 5, true, null, 'P7'])).toBe('In the garage · party of 3');
    expect(presenceLabel(['a', 'queue', 1, 5, false, 'K3QZ', null])).toBe('Queueing for a match');
    expect(presenceLabel(['a', 'lobby', 1, 5, true, 'K3QZ', null])).toBe('In a lobby · K3QZ');
    expect(presenceLabel(['a', 'battle', 2, 5, false, null, 'P7'])).toBe('In a battle · party of 2');
    expect(presenceLabel(['a', 'practice', 1, 5, false, null, null])).toBe('Practising');
    expect(presenceLabel(['a', 'away', 1, 5, false, null, null])).toBe('Away');
  });
});

describe('friendGroups (the panel: friends in one party together)', () => {
  const f = (id: string, name: string) => ({ id, name });
  it('online first (parties together, in name order of their first friend), then offline by name', () => {
    const friends = [f('1', 'Zed'), f('2', 'ana'), f('3', 'Bo'), f('4', 'Cy'), f('5', 'Dee')];
    const presence = new Map<string, PresenceEntry>([
      ['1', ['1', 'battle', 2, 5, false, null, 'P7']],
      ['3', ['3', 'garage', 1, 5, true, null, null]],
      ['4', ['4', 'battle', 2, 5, false, null, 'P7']],
    ]);
    const groups = friendGroups(friends, presence);
    expect(groups.map((g) => ({ party: g.party, names: g.friends.map((x) => x.name) }))).toEqual([
      { party: null, names: ['Bo'] },
      { party: 'P7', names: ['Cy', 'Zed'] },
      { party: null, names: ['ana'] },
      { party: null, names: ['Dee'] },
    ]);
    expect(groups.map((g) => g.online)).toEqual([true, true, false, false]);
  });

  it('one friend in a party of strangers is not a group of its own', () => {
    const groups = friendGroups([f('1', 'Ann')], new Map([['1', ['1', 'garage', 3, 5, true, null, 'P7'] as PresenceEntry]]));
    expect(groups).toEqual([{ party: null, online: true, friends: [f('1', 'Ann')] }]);
  });
});
