// Issue #20: what the results screen offers after a match, as a pure function of where the
// player stands: offline, or online with the room's kind, the connection and a draining server.
import { describe, expect, it } from 'vitest';
import { postMatchChoices, seatedByParty, type PostMatchState } from '../src/client/net/postMatch';
import type { LobbyView, SeatView } from '../src/shared/net/lobby';

const human = (id: number, name: string, ready = false): SeatView => ({ kind: 'human', id, name, level: 3, ready });
const lobby = (o: Partial<LobbyView> = {}): LobbyView => ({
  room: 'K7QZ',
  kind: 'custom',
  you: 2,
  host: 1,
  settings: { mode: 'tdm', map: 'foundry2', pool: ['foundry2'], teamSize: 2, fill: 'mixed', listed: true },
  teams: { red: [human(1, 'Host', true), human(2, 'Me')], blue: [human(3, 'Cy', true)] },
  countdown: null,
  blocker: 'Waiting for Me to be ready',
  ...o,
});
const online = (o: Partial<PostMatchState>): PostMatchState => ({ kind: 'custom', room: 'K7QZ', link: 'lobby', draining: false, lobby: lobby(), players: 4, ...o });
/** The buttons as "label" with * for the primary one and (off) for a disabled one. */
const buttons = (s: PostMatchState | null): string[] => postMatchChoices(s).buttons.map((b) => `${b.label}${b.primary ? '*' : ''}${b.disabled ? ' (off)' : ''}`);

describe('results screen choices (issue #20)', () => {
  it('offline: Continue, as always', () => {
    expect(buttons(null)).toEqual(['Continue*']);
    expect(postMatchChoices(null).line).toBeNull();
  });

  it('a custom room back in its lobby: Back to lobby first, Garage beside it, and who is back', () => {
    const v = postMatchChoices(online({}));
    expect(buttons(online({}))).toEqual(['Back to lobby*', 'Garage']);
    expect(v.buttons.map((b) => b.action)).toEqual(['lobby', 'garage']);
    // 3 of the match's 4 pilots are still in the room; Cy has said Ready again (the host's seat does not count)
    expect(v.line).toBe('3 of 4 players are back in room K7QZ · 1 ready');
  });

  it('the line counts in good English for one player', () => {
    const solo = lobby({ host: 2, teams: { red: [human(2, 'Me', true)], blue: [] } });
    expect(postMatchChoices(online({ lobby: solo, players: 1 })).line).toBe('1 of 1 player is back in room K7QZ');
    expect(postMatchChoices(online({ lobby: solo, players: 4 })).line).toBe('1 of 4 players is back in room K7QZ');
  });

  it('a newcomer who joined by the code makes it more players than played: just the number', () => {
    expect(postMatchChoices(online({ players: 2 })).line).toBe('3 players are in room K7QZ · 1 ready');
  });

  it('the server has not said yet where the player is: the choice is shown but waits', () => {
    expect(buttons(online({ link: 'waiting', lobby: null }))).toEqual(['Back to lobby* (off)', 'Garage']);
    expect(buttons(online({ kind: 'quick', link: 'waiting', lobby: null }))).toEqual(['Queue again* (off)', 'Garage']);
  });

  it('quick play, back at the room list: Queue again first, Garage beside it', () => {
    const s = online({ kind: 'quick', link: 'browsing', lobby: null });
    expect(buttons(s)).toEqual(['Queue again*', 'Garage']);
    expect(postMatchChoices(s).buttons.map((b) => b.action)).toEqual(['queue', 'garage']);
  });

  it('no longer in the custom room (removed by the host): only Garage, and why', () => {
    const s = online({ link: 'browsing', lobby: null });
    expect(buttons(s)).toEqual(['Garage*']);
    expect(postMatchChoices(s).line).toMatch(/no longer in that room/);
  });

  it('the connection is gone: only Garage, whatever the room was', () => {
    for (const kind of ['custom', 'quick'] as const) {
      const s = online({ kind, link: 'closed', lobby: null });
      expect(buttons(s)).toEqual(['Garage*']);
      expect(postMatchChoices(s).line).toMatch(/closed/);
    }
  });

  it('the server is draining for an update: only Garage, with the server-updating line, even while still connected', () => {
    for (const link of ['lobby', 'browsing', 'waiting', 'closed'] as const) {
      const s = online({ link, draining: true });
      expect(buttons(s)).toEqual(['Garage*']);
      expect(postMatchChoices(s).line).toBe('Server updating — back in a few minutes');
    }
  });
});

describe('issue #152: a party member pulled from a custom room by the leader', () => {
  const party = { leader: false, leaderName: 'Ana', blocker: null, queueing: true };
  const elsewhere = online({ room: 'K7QZ', lobby: lobby({ room: 'P4RT' }) });

  it("seated in the party's new room while the old match's results show: To the lobby, and Game moves on by itself", () => {
    expect(postMatchChoices(elsewhere, party).buttons.map((b) => b.label)).toEqual(['To the lobby', 'Garage']);
    expect(postMatchChoices(elsewhere, party).line).toBe('Your party is in room P4RT');
    expect(seatedByParty(elsewhere, true)).toBe(true);
  });

  it('back in the room the match was played in: its own lobby, as always (not pulled)', () => {
    const back = online({ room: 'K7QZ' });
    expect(postMatchChoices(back, party).buttons[0]!.label).toBe('Back to lobby');
    expect(seatedByParty(back, true)).toBe(false);
  });

  it("not in a party: a new room is not the party's", () => {
    expect(seatedByParty(elsewhere, false)).toBe(false);
  });
});
