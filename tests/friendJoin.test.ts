// Issue #125 (parties 6/6): the join rules. Which friends show Join (their open party with a free
// slot, wherever it is, or them alone in an open listed custom lobby), which show Ask to join (an
// invite-only party with a free slot), which can be invited, as worked out from what the server
// sees (presence.ts) and read on a Friends panel row. Literal examples only.

import { describe, expect, it } from 'vitest';
import { derivePresence, presenceEntry, readPresence, friendActions, type PilotActivity, type PresenceEntry } from '../src/shared/net/presence';

const garage: PilotActivity = { status: 'garage', party: null, play: null };
const room = (over: Partial<NonNullable<NonNullable<PilotActivity['play']>['room']>> = {}) => ({ code: 'K3QZ', kind: 'custom' as const, state: 'lobby' as const, listed: false, open: true, ...over });
const party = (size: number, open = true) => ({ id: 'P7', size, max: 5, ...(open ? {} : { open: false }) });

describe('joinable: who shows Join', () => {
  it("a party of two or more, open to friends with a free slot, is joinable in the garage, a lobby (listed or not), queueing or mid-battle", () => {
    expect(derivePresence({ ...garage, party: party(2) }, 'friends').joinable).toBe(true);
    expect(derivePresence({ ...garage, party: party(3), play: { socket: 'lobby', left: false, room: room() } }, 'friends')).toMatchObject({ state: 'lobby', joinable: true });
    expect(derivePresence({ ...garage, party: party(2), play: { socket: 'lobby', left: false, room: room({ kind: 'quick' }) } }, 'friends')).toMatchObject({ state: 'queue', joinable: true });
    expect(derivePresence({ ...garage, party: party(4), play: { socket: 'match', left: false, room: room({ state: 'running' }) } }, 'friends')).toMatchObject({ state: 'battle', joinable: true });
  });

  it('not joinable: a full party, an away or practising friend, a solo friend in a battle or an unlisted lobby, Appear offline', () => {
    expect(derivePresence({ ...garage, party: party(5), play: { socket: 'match', left: false, room: room({ state: 'running' }) } }, 'friends').joinable).toBe(false);
    expect(derivePresence({ ...garage, party: party(2), status: 'away' }, 'friends').joinable).toBe(false);
    expect(derivePresence({ ...garage, party: party(2), status: 'practice' }, 'friends').joinable).toBe(false);
    expect(derivePresence({ ...garage, play: { socket: 'match', left: false, room: room({ state: 'running', listed: true }) } }, 'friends').joinable).toBe(false);
    expect(derivePresence({ ...garage, play: { socket: 'lobby', left: false, room: room() } }, 'friends').joinable).toBe(false);
    expect(derivePresence({ ...garage, party: party(2) }, 'nobody').joinable).toBe(false);
    // A full or invite-only party in a listed lobby: not joinable by the room's code either (invite only asks).
    expect(derivePresence({ ...garage, party: party(5), play: { socket: 'lobby', left: false, room: room({ listed: true }) } }, 'friends').joinable).toBe(false);
    expect(derivePresence({ ...garage, party: party(2, false), play: { socket: 'lobby', left: false, room: room({ listed: true }) } }, 'friends')).toMatchObject({ joinable: false, ask: true });
  });

  it("an invite-only party with a free slot shows Ask to join (the 8th entry field), never Join", () => {
    const p = derivePresence({ ...garage, party: party(2, false) }, 'friends');
    expect(p).toMatchObject({ joinable: false, ask: true });
    expect(presenceEntry('acct-a', p, null)).toEqual(['acct-a', 'garage', 2, 5, false, null, 'P7', true]);
    // A party of one that is invite-only too; a full one asks nothing; away asks nothing.
    expect(derivePresence({ ...garage, party: party(1, false) }, 'friends')).toMatchObject({ joinable: false, ask: true });
    expect(derivePresence({ ...garage, party: party(5, false) }, 'friends').ask).toBeUndefined();
    expect(derivePresence({ ...garage, party: party(2, false), status: 'away' }, 'friends').ask).toBeUndefined();
  });

  it('a member of the same party is never offered Join or Ask on their own party', () => {
    const p = derivePresence({ ...garage, party: party(2) }, 'friends');
    expect(presenceEntry('acct-a', p, 'P7')).toEqual(['acct-a', 'garage', 2, 5, false, null, 'P7']);
    expect(presenceEntry('acct-a', p, 'P9')).toEqual(['acct-a', 'garage', 2, 5, true, null, 'P7']);
  });

  it('readPresence keeps the 8th field when it is true and reads 7-field entries as before', () => {
    expect(readPresence([['a', 'garage', 2, 5, false, null, 'P7', true], ['b', 'garage', 1, 5, true, null, null], ['c', 'garage', 1, 5, true, null, null, 'x']])).toEqual([
      ['a', 'garage', 2, 5, false, null, 'P7', true],
      ['b', 'garage', 1, 5, true, null, null],
      ['c', 'garage', 1, 5, true, null, null],
    ]);
  });
});

describe('friendActions: the buttons on a friend row', () => {
  const e = (over: Partial<Record<number, unknown>>): PresenceEntry => Object.assign(['f', 'garage', 1, 5, true, null, null] as PresenceEntry, over);
  it('Join a party (the server seats you in it), or the lobby by its code when the friend is alone in a listed lobby', () => {
    expect(friendActions(e({}), null)).toEqual({ join: 'party', invite: true });
    expect(friendActions(e({ 1: 'lobby', 5: 'K3QZ' }), null)).toEqual({ join: 'room', room: 'K3QZ', invite: true });
    expect(friendActions(e({ 1: 'battle', 2: 3, 6: 'P7' }), null)).toEqual({ join: 'party', invite: true });
  });

  it('Ask to join for an invite-only party; nothing to join otherwise; no Invite for an offline friend or one in your party', () => {
    expect(friendActions(['f', 'garage', 2, 5, false, null, 'P7', true], null)).toEqual({ join: 'ask', invite: true });
    expect(friendActions(e({ 4: false, 1: 'practice' }), null)).toEqual({ join: null, invite: true });
    expect(friendActions(undefined, null)).toEqual({ join: null, invite: false });
    expect(friendActions(e({ 1: 'offline', 4: false }), null)).toEqual({ join: null, invite: false });
    expect(friendActions(e({ 2: 2, 4: false, 6: 'P7' }), 'P7')).toEqual({ join: null, invite: false, together: true });
  });
});
