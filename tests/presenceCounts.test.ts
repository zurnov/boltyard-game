// Issue #82: the garage's "3 pilots online · 1 lobby open", counted from the server's sockets
// (src/shared/net/presenceCounts.ts). Pure: no names, an "Appear offline" pilot is in no count.
// Through GameServer with fake sockets: tests/presenceCountsServer.test.ts.

import { describe, expect, it } from 'vitest';
import { countPresence, presenceCountsLabel, readPresenceCounts, type PilotSocketFacts } from '../src/shared/net/presenceCounts';

const garage = (pilot: string, hidden = false): PilotSocketFacts => ({ pilot, hidden, socket: 'garage', left: false, room: null });
const browse = (pilot: string, hidden = false): PilotSocketFacts => ({ pilot, hidden, socket: 'browse', left: false, room: null });
const lobby = (pilot: string, state: 'lobby' | 'starting' = 'lobby', hidden = false): PilotSocketFacts => ({ pilot, hidden, socket: 'lobby', left: false, room: { state } });
const match = (pilot: string, left = false, hidden = false): PilotSocketFacts => ({ pilot, hidden, socket: 'match', left, room: { state: 'running' } });

describe('countPresence (issue #82)', () => {
  it('counts each pilot once, by where they are: in battle over in a lobby over just online', () => {
    const counts = countPresence(
      [
        garage('a:ana'),
        browse('a:ana'), // Ana's garage socket and her room list: one pilot
        garage('a:bo'),
        lobby('a:bo'), // Bo queues: in a lobby
        lobby('g:guest1'),
        match('a:cy'),
        garage('a:cy'), // Cy fights: in battle
        lobby('a:dee', 'starting'), // a lobby already starting is a battle
        match('a:eve', true), // Eve left her battle (a bot flies it): only online
      ],
      [],
    );
    expect(counts).toEqual({ online: 6, lobby: 2, battle: 2, lobbies: 0 });
  });

  it('leaves an "Appear offline" pilot out of every count, on all their sockets', () => {
    const counts = countPresence([garage('a:ana'), garage('a:bo', true), lobby('a:bo'), match('a:cy', false, true), lobby('a:dee', 'lobby', true)], []);
    expect(counts).toEqual({ online: 1, lobby: 0, battle: 0, lobbies: 0 });
  });

  it('counts the open lobbies the room list shows: listed, still in their lobby and not full', () => {
    const rooms = [
      { state: 'lobby' as const, listed: true, open: true },
      { state: 'lobby' as const, listed: false, open: true }, // private: not counted
      { state: 'lobby' as const, listed: true, open: false }, // full
      { state: 'running' as const, listed: true, open: false },
      { state: 'lobby' as const, listed: true, open: true },
    ];
    expect(countPresence([], rooms).lobbies).toBe(2);
  });

  it('holds numbers only: no name, id or room code leaves the server', () => {
    const counts = countPresence([lobby('a:ana'), match('a:bo')], [{ state: 'lobby', listed: true, open: true }]);
    expect(Object.values(counts).every((v) => typeof v === 'number')).toBe(true);
    expect(JSON.stringify(counts)).not.toMatch(/ana|bo/);
  });
});

describe('the garage line (issue #82)', () => {
  it('reads like the issue asks', () => {
    expect(presenceCountsLabel({ online: 3, lobby: 0, battle: 0, lobbies: 1 })).toBe('3 pilots online · 1 lobby open');
    expect(presenceCountsLabel({ online: 1, lobby: 0, battle: 0, lobbies: 0 })).toBe('1 pilot online');
    expect(presenceCountsLabel({ online: 7, lobby: 2, battle: 4, lobbies: 2 })).toBe('7 pilots online · 4 in battle · 2 lobbies open');
    expect(presenceCountsLabel({ online: 0, lobby: 0, battle: 0, lobbies: 0 })).toBe('No pilots online right now');
  });

  it("reads the server's answer, well-formed only", () => {
    expect(readPresenceCounts({ online: 3, lobby: 1, battle: 0, lobbies: 1, extra: 'x' })).toEqual({ online: 3, lobby: 1, battle: 0, lobbies: 1 });
    expect(readPresenceCounts({ online: -1, lobby: 0, battle: 0, lobbies: 0 })).toBeNull();
    expect(readPresenceCounts({ online: 2 })).toBeNull();
    expect(readPresenceCounts(null)).toBeNull();
  });
});
