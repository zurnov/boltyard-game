// Issue #19: the online session outlives the Online panel. The panel can be closed while the
// player sits in a lobby (the garage shows a chip, the seat is kept); leaving is explicit.
import { describe, expect, it } from 'vitest';
import { fieldedSlot, OnlineSession } from '../src/client/net/onlineSession';
import type { LobbyView, SeatView } from '../src/shared/net/lobby';

const human = (id: number, name: string, ready = false): SeatView => ({ kind: 'human', id, name, level: 3, ready });

function lobby(o: Partial<LobbyView> = {}): LobbyView {
  return {
    room: 'K7QZ',
    kind: 'custom',
    you: 2,
    host: 1,
    settings: { mode: 'tdm', map: 'foundry2', pool: ['foundry2'], teamSize: 5, fill: 'mixed', listed: true },
    teams: { red: [human(1, 'Host', true), { kind: 'bot', skill: 'hard' }], blue: [human(2, 'Me'), human(3, 'Cy')] },
    countdown: null,
    blocker: 'Waiting for Me and Cy to be ready',
    ...o,
  };
}

/** A session seated in `l` with the panel open (the usual way in: open, connect, list, lobby). */
function seated(l = lobby()): OnlineSession {
  const s = new OnlineSession();
  s.showPanel();
  s.connecting({ slot: 0, key: 'patch' });
  s.roomList();
  s.lobbyUpdate(l);
  return s;
}

describe('online session lifetime (issue #19)', () => {
  it('open → connecting → browsing → lobby; closing the panel in a lobby keeps the seat and shows the chip', () => {
    const s = new OnlineSession();
    expect(s.phase).toBe('closed');
    s.showPanel();
    s.connecting({ slot: 0, key: 'patch' });
    expect(s.phase).toBe('connecting');
    s.roomList();
    expect(s.phase).toBe('browsing');
    s.lobbyUpdate(lobby());
    expect(s.phase).toBe('lobby');
    expect(s.held).toBe(false);
    expect(s.chip()).toBeNull();
    s.hidePanel();
    expect(s.held).toBe(true);
    expect(s.orphaned).toBe(false);
    expect(s.chip()).toEqual({ text: 'Online · Room K7QZ · 3 players', status: 'Not ready' });
    s.showPanel();
    expect(s.held).toBe(false);
    expect(s.chip()).toBeNull();
  });

  it('closing the panel with no seat to keep (connecting, browsing) leaves nothing worth a connection', () => {
    const a = new OnlineSession();
    a.showPanel();
    a.connecting({ slot: 0, key: 'patch' });
    a.hidePanel();
    expect(a.orphaned).toBe(true);
    const b = new OnlineSession();
    b.showPanel();
    b.connecting({ slot: 0, key: 'patch' });
    b.roomList();
    b.hidePanel();
    expect(b.orphaned).toBe(true);
    expect(b.held).toBe(false);
  });

  it('sent back to the room list while in the garage (kicked, lobby expired, server updating): the session is orphaned', () => {
    const s = seated();
    s.hidePanel();
    s.roomList();
    expect(s.phase).toBe('browsing');
    expect(s.orphaned).toBe(true);
    expect(s.chip()).toBeNull();
  });

  it('Leave with the panel open goes back to the browser and keeps the connection', () => {
    const s = seated();
    s.leftLobby();
    expect(s.phase).toBe('browsing');
    expect(s.lobby).toBeNull();
    expect(s.orphaned).toBe(false);
    // the server's last lobby update for the room just left changes nothing
    s.lobbyUpdate(lobby());
    expect(s.phase).toBe('browsing');
    s.roomList();
    s.lobbyUpdate(lobby({ room: 'NEW1' }));
    expect(s.phase).toBe('lobby');
  });

  it('the connection ending (lost, refused, or handed to the match) closes the session', () => {
    const s = seated();
    s.hidePanel();
    s.ended();
    expect(s.phase).toBe('closed');
    expect(s.held).toBe(false);
    expect(s.orphaned).toBe(false);
    expect(s.chip()).toBeNull();
  });

  it('the chip says what the lobby is waiting for', () => {
    const chip = (l: LobbyView): string | undefined => {
      const s = seated(l);
      s.hidePanel();
      return s.chip()?.status;
    };
    expect(chip(lobby({ kind: 'quick', host: null, blocker: null, countdown: 8 }))).toBe('Starts in 8 s');
    expect(chip(lobby({ kind: 'quick', host: null, blocker: null, countdown: 0 }))).toBe('Starting…');
    expect(chip(lobby({ teams: { red: [human(1, 'Host', true)], blue: [human(2, 'Me', true)] }, blocker: null }))).toBe('Ready — waiting for the host');
    expect(chip(lobby({ host: 2, blocker: 'Waiting for Cy to be ready' }))).toBe('Waiting for Cy to be ready');
    expect(chip(lobby({ host: 2, blocker: null }))).toBe('Everyone is ready — start when you like');
    const one = seated(lobby({ teams: { red: [], blue: [human(2, 'Me')] } }));
    one.hidePanel();
    expect(one.chip()?.text).toBe('Online · Room K7QZ · 1 player');
  });
});

describe('the robot the server has (issue #19)', () => {
  it('a robot picked in the garage is sent once, only when it differs from the last one sent, and only once connected', () => {
    const s = new OnlineSession();
    expect(s.robotPicked({ slot: 1, key: 'octo' })).toBeNull(); // closed
    s.showPanel();
    s.connecting({ slot: 0, key: 'patch' });
    expect(s.robotPicked({ slot: 1, key: 'octo' })).toBeNull(); // hello is already on its way
    s.roomList();
    s.lobbyUpdate(lobby());
    s.hidePanel();
    expect(s.robotPicked({ slot: 0, key: 'patch' })).toBeNull(); // hello carried it
    expect(s.robotPicked({ slot: 1, key: 'octo' })).toEqual({ slot: 1, key: 'octo' });
    expect(s.sentSlot).toBe(1);
    expect(s.robotPicked({ slot: 1, key: 'octo' })).toBeNull();
    expect(s.robotPicked(null)).toBeNull(); // an unfinished robot is never sent; the seat keeps the last one
    expect(s.sentSlot).toBe(1);
    // the same robot on another platform needs no message, but that is now the platform it flies from
    expect(s.robotPicked({ slot: 2, key: 'octo' })).toBeNull();
    expect(s.sentSlot).toBe(2);
  });

  it('after a refusal the same robot is sent again when picked again', () => {
    const s = seated();
    expect(s.robotPicked({ slot: 1, key: 'odd' })).not.toBeNull();
    s.robotRefused();
    expect(s.robotPicked({ slot: 1, key: 'odd' })).toEqual({ slot: 1, key: 'odd' });
  });

  it('while browsing a picked robot is sent too (the server keeps it for the next room)', () => {
    const s = new OnlineSession();
    s.showPanel();
    s.connecting({ slot: 0, key: 'patch' });
    s.roomList();
    expect(s.robotPicked({ slot: 1, key: 'octo' })).toEqual({ slot: 1, key: 'octo' });
  });
});

describe('after an online match (issue #20)', () => {
  /** Seated, then the match started (the connection went to it), and now its results are on screen. */
  function afterMatch(kind: 'custom' | 'quick', players = 3): OnlineSession {
    const s = seated(lobby({ kind }));
    s.hidePanel();
    s.ended(); // handed to the match
    s.matchOver({ code: 'K7QZ', kind }, players);
    return s;
  }

  it('custom room: results → the server seats the player in the lobby again → Back to lobby opens it', () => {
    const s = afterMatch('custom');
    expect(s.phase).toBe('returning');
    expect(s.postMatch()).toEqual({ kind: 'custom', room: 'K7QZ', link: 'waiting', draining: false, lobby: null, players: 3 });
    expect(s.orphaned).toBe(false);
    const back = lobby({ blocker: 'Waiting for Me and Cy to be ready' });
    s.lobbyUpdate(back);
    expect(s.phase).toBe('lobby');
    expect(s.postMatch()).toMatchObject({ link: 'lobby', lobby: back });
    // Back to lobby: the results are done with and the panel shows the lobby
    s.leftResults();
    s.showPanel();
    expect(s.postMatch()).toBeNull();
    expect(s.phase).toBe('lobby');
    expect(s.lobby).toBe(back);
    expect(s.held).toBe(false);
  });

  it('quick play: at the room list while the results show, the connection is kept (not orphaned) until a choice', () => {
    const s = afterMatch('quick', 4);
    s.roomList();
    expect(s.postMatch()).toEqual({ kind: 'quick', room: 'K7QZ', link: 'browsing', draining: false, lobby: null, players: 4 });
    expect(s.orphaned).toBe(false);
    // Queue again: the panel opens on the way to the new room
    s.leftResults();
    s.showPanel();
    expect(s.orphaned).toBe(false);
    s.lobbyUpdate(lobby({ room: 'NEW1', kind: 'quick' }));
    expect(s.lobby?.room).toBe('NEW1');
  });

  it('removed from the room (kicked by the host) while the results show: no longer in its lobby', () => {
    const s = afterMatch('custom');
    s.lobbyUpdate(lobby());
    s.roomList(); // removed by the host while on the results screen
    expect(s.postMatch()).toMatchObject({ link: 'browsing', lobby: null });
  });

  it('the server draining and then closing the connection: the results still know the room kind and why', () => {
    const s = afterMatch('custom');
    s.lobbyUpdate(lobby());
    s.serverUpdating();
    expect(s.postMatch()).toMatchObject({ link: 'lobby', draining: true });
    s.ended();
    expect(s.postMatch()).toMatchObject({ kind: 'custom', link: 'closed', draining: true });
    s.leftResults();
    expect(s.postMatch()).toBeNull();
  });

  it('the robot the server has is not known after a match: the next pick is sent', () => {
    const s = afterMatch('custom');
    s.lobbyUpdate(lobby());
    expect(s.robotPicked({ slot: 0, key: 'patch' })).toEqual({ slot: 0, key: 'patch' });
  });
});

describe('a held seat reconnects by itself (issue #119)', () => {
  /** Seated in `l`, then the panel closed: the garage chip holds the session. No jitter: the waits are exactly 1, 3 and 7 s. */
  function held(l = lobby()): OnlineSession {
    const s = new OnlineSession(() => 0);
    s.showPanel();
    s.connecting({ slot: 0, key: 'patch' });
    s.roomList();
    s.lobbyUpdate(l);
    s.hidePanel();
    return s;
  }

  it('a dropped socket (1006) starts reconnecting: the chip says so, the first attempt comes 1 s after the drop', () => {
    const s = held();
    expect(s.connectionLost(1006, false, 10_000)).toBe(true);
    expect(s.phase).toBe('reconnecting');
    expect(s.chip()).toEqual({ text: 'Online · Room K7QZ', status: 'Reconnecting… attempt 1 of 3' });
    expect(s.msUntilRetry(10_000)).toBe(1000);
    expect(s.retryDue(10_999)).toBe(false);
    expect(s.retryDue(11_000)).toBe(true);
    expect(s.rejoinRoom).toBe('K7QZ');
  });

  it('a failed attempt waits 3 s, then 7 s; the chip follows; the third failure ends the session', () => {
    const s = held();
    s.connectionLost(1006, false, 0);
    expect(s.retryDue(1000)).toBe(true);
    s.attempting({ slot: 0, key: 'patch' });
    expect(s.chip()?.status).toBe('Reconnecting… attempt 1 of 3');
    expect(s.connectionLost(1006, false, 1500)).toBe(true);
    expect(s.chip()?.status).toBe('Reconnecting… attempt 2 of 3');
    expect(s.msUntilRetry(1500)).toBe(3000);
    expect(s.retryDue(4499)).toBe(false);
    expect(s.retryDue(4500)).toBe(true);
    expect(s.connectionLost(null, false, 5000)).toBe(true);
    expect(s.chip()?.status).toBe('Reconnecting… attempt 3 of 3');
    expect(s.msUntilRetry(5000)).toBe(7000);
    expect(s.retryDue(12_000)).toBe(true);
    expect(s.connectionLost(1006, false, 12_500)).toBe(false);
    expect(s.phase).toBe('closed');
    expect(s.chip()).toBeNull();
    expect(s.rejoinRoom).toBeNull();
  });

  it('close code 4000 (another tab took over), a deliberate close (1000), a policy close (1008) and a server refusal are never retried', () => {
    for (const [code, refused] of [
      [4000, false],
      [1000, false],
      [1008, false],
      [1006, true],
    ] as const) {
      const s = held();
      expect(s.connectionLost(code, refused, 0)).toBe(false);
      expect(s.phase).toBe('closed');
      expect(s.retryDue(60_000)).toBe(false);
      expect(s.chip()).toBeNull();
    }
  });

  it('an attempt the server refuses (an error, or 4000) ends the run at once, with attempts left', () => {
    const a = held();
    a.connectionLost(1006, false, 0);
    a.retryDue(1000);
    expect(a.connectionLost(1006, true, 1200)).toBe(false);
    expect(a.phase).toBe('closed');
    const b = held();
    b.connectionLost(1006, false, 0);
    b.retryDue(1000);
    expect(b.connectionLost(4000, false, 1200)).toBe(false);
    expect(b.phase).toBe('closed');
  });

  it('issue #127: an attempt refused as already connected (the account\'s dropped socket is not gone yet) is tried again; the next one gets in', () => {
    const s = held();
    s.connectionLost(1006, false, 0);
    expect(s.retryDue(1000)).toBe(true);
    expect(s.connectionLost(1008, 'already-connected', 1200)).toBe(true);
    expect(s.phase).toBe('reconnecting');
    expect(s.chip()?.status).toBe('Reconnecting… attempt 2 of 3');
    expect(s.retryDue(4200)).toBe(true);
    expect(s.lobbyUpdate(lobby())).toEqual([]);
    expect(s.phase).toBe('lobby');
    // Any other refusal (by its code) still ends the run.
    const t = held();
    t.connectionLost(1006, false, 0);
    t.retryDue(1000);
    expect(t.connectionLost(1008, 'signed-out', 1200)).toBe(false);
    expect(t.phase).toBe('closed');
  });

  it('only a held seat reconnects: a drop with the panel open, or while browsing in the background, is not this run', () => {
    const open = held();
    open.showPanel();
    expect(open.connectionLost(1006, false, 0)).toBe(false);
    const browsing = held();
    browsing.roomList();
    expect(browsing.connectionLost(1006, false, 0)).toBe(false);
    expect(browsing.phase).toBe('closed');
  });

  it('back in: the room list on the way is not a lost seat; the same room by code seats the player again, held, and puts back team and Ready', () => {
    // Seated on Blue and Ready (id 2) in K7QZ.
    const s = held(lobby({ teams: { red: [human(1, 'Host', true)], blue: [human(2, 'Me', true), human(3, 'Cy')] } }));
    s.connectionLost(1006, false, 0);
    s.retryDue(1000);
    s.attempting({ slot: 1, key: 'octo' });
    s.roomList(); // the new connection's room list, before the join
    expect(s.phase).toBe('reconnecting');
    expect(s.orphaned).toBe(false);
    expect(s.rejoinRoom).toBe('K7QZ');
    // The new socket is a new player (id 7), seated on Red, not ready.
    const back = lobby({ you: 7, teams: { red: [human(1, 'Host', true), human(7, 'Me')], blue: [human(3, 'Cy')] } });
    expect(s.lobbyUpdate(back)).toEqual([
      { t: 'team', team: 'blue' },
      { t: 'ready', ready: true },
    ]);
    expect(s.phase).toBe('lobby');
    expect(s.held).toBe(true);
    expect(s.chip()).toEqual({ text: 'Online · Room K7QZ · 3 players', status: 'Not ready' });
    expect(s.rejoinRoom).toBeNull();
    // The robot hello carried is the one the server has.
    expect(s.sentSlot).toBe(1);
    expect(s.robotPicked({ slot: 1, key: 'octo' })).toBeNull();
    // Later updates ask for nothing more.
    expect(s.lobbyUpdate(back)).toEqual([]);
  });

  it('a host who dropped and came back as a guest of the new host is not made Ready (a host never pressed Ready)', () => {
    // Me (id 2) hosts K7QZ; the host's seat counts as ready.
    const s = held(lobby({ host: 2, teams: { red: [human(2, 'Me', true)], blue: [human(3, 'Cy')] } }));
    s.connectionLost(1006, false, 0);
    s.retryDue(1000);
    // Cy hosts now; Me is back (id 7) on Red, not ready.
    expect(s.lobbyUpdate(lobby({ you: 7, host: 3, teams: { red: [human(7, 'Me')], blue: [human(3, 'Cy', true)] } }))).toEqual([]);
  });

  it('back in a quick play room: the team comes back, Ready does not (quick play starts on its own); a seat as it was needs nothing', () => {
    const quick = lobby({ kind: 'quick', host: null, countdown: 20, blocker: null, teams: { red: [human(2, 'Me')], blue: [human(3, 'Cy')] } });
    const s = held(quick);
    s.connectionLost(1006, false, 0);
    s.retryDue(1000);
    expect(s.lobbyUpdate({ ...quick, you: 9, teams: { red: [], blue: [human(3, 'Cy'), human(9, 'Me')] } })).toEqual([{ t: 'team', team: 'red' }]);
    const t = held();
    t.connectionLost(1006, false, 0);
    t.retryDue(1000);
    expect(t.lobbyUpdate(lobby({ you: 8, teams: { red: [human(1, 'Host', true)], blue: [human(8, 'Me'), human(3, 'Cy')] } }))).toEqual([]);
  });
});

describe("the party leader's queueing takes a held seat along (issue #152)", () => {
  /** Seated in K7QZ with the panel closed: the garage shows the chip. */
  function heldIn(l = lobby()): OnlineSession {
    const s = seated(l);
    s.hidePanel();
    return s;
  }
  const partyRoom = lobby({ room: 'P4RT', host: 2, teams: { red: [human(2, 'Me', true), human(5, 'Ana')], blue: [] } });

  it('pulled out of the held lobby for the party: the room list that comes is not the end; seated with the party, held again', () => {
    const s = heldIn();
    expect(s.partyCalled()).toBe(true);
    // The server takes the seat out of K7QZ (room list), then seats it in the party's room.
    s.roomList();
    expect(s.orphaned).toBe(false);
    s.lobbyUpdate(partyRoom);
    expect(s.held).toBe(true);
    expect(s.chip()?.text).toBe('Online · Room P4RT · 2 players');
    // Seated with the party: a later trip to the room list (kicked, say) lets the connection go as always.
    s.roomList();
    expect(s.orphaned).toBe(true);
  });

  it("the pull's room list may come before the call (two sockets): the call still keeps the session", () => {
    const s = heldIn();
    s.roomList();
    expect(s.orphaned).toBe(true);
    expect(s.partyCalled()).toBe(true);
    expect(s.orphaned).toBe(false);
    s.lobbyUpdate(partyRoom);
    expect(s.held).toBe(true);
  });

  it('the leader came back into this very room: no pull came in the pull window (partyPullMissed), so the wait ends and leaving goes as always', () => {
    const s = heldIn();
    expect(s.partyCalled()).toBe(true);
    // The leader sits down in K7QZ: the lobby updates, the seat never moved.
    s.lobbyUpdate(lobby({ teams: { red: [human(1, 'Host', true), human(6, 'Ana')], blue: [human(2, 'Me'), human(3, 'Cy')] } }));
    expect(s.waitingForParty).toBe(true);
    s.partyPullMissed();
    expect(s.waitingForParty).toBe(false);
    s.roomList();
    expect(s.orphaned).toBe(true);
  });

  it('the call came after the seat had already moved to the party\'s room (rooms, lobby, then the call): no pull follows, so the wait ends too', () => {
    const s = heldIn();
    s.roomList();
    s.lobbyUpdate(partyRoom);
    expect(s.partyCalled()).toBe(true);
    s.partyPullMissed();
    expect(s.waitingForParty).toBe(false);
  });

  it('pulled in the window (at the room list now): the pull window passing does not end the wait for the seat', () => {
    const s = heldIn();
    s.partyCalled();
    s.roomList();
    s.partyPullMissed();
    expect(s.waitingForParty).toBe(true);
    expect(s.orphaned).toBe(false);
  });

  it('nothing to keep: the panel open (the server seats it), no connection, or a results screen (it has its own way)', () => {
    const open = seated();
    expect(open.partyCalled()).toBe(false);
    const closed = new OnlineSession();
    expect(closed.partyCalled()).toBe(false);
    const results = heldIn();
    results.matchOver({ code: 'K7QZ', kind: 'quick' }, 4);
    results.roomList();
    expect(results.partyCalled()).toBe(false);
  });

  it('a session that ends forgets the wait', () => {
    const s = heldIn();
    s.partyCalled();
    s.ended();
    expect(s.waitingForParty).toBe(false);
  });
});

describe('fieldedSlot: which platform the match plays (issue #19)', () => {
  const patch = { name: 'Patch', chassis: { frame: 'scoot', engine: 'stocker' }, body: { shell: 'tin', batteries: ['cell'] }, head: 'bucket', weapons: [{ mechanism: 'grip', barrels: ['rivet'] }, { mechanism: 'grip', barrels: ['rivet'] }], devices: ['mine', null] as [string | null, string | null] };
  const octo = { ...patch, name: 'Octopus', head: 'lantern', devices: ['pal', 'ping'] as [string | null, string | null] };

  it('finds the slot with the same parts, whatever the server did to the name, paint or upgrade levels', () => {
    expect(fieldedSlot([patch, null, octo], { ...octo, name: 'Octopus 2', paint: { all: '#ff0000' }, upgrades: { rivet: 2 } })).toBe(2);
  });

  it('prefers the given slots when several platforms carry the same robot, and says null when none does any more', () => {
    expect(fieldedSlot([patch, patch, octo], patch, [1])).toBe(1);
    expect(fieldedSlot([patch, patch], patch, [null, 5])).toBe(0);
    expect(fieldedSlot([patch, null], octo, [0])).toBeNull();
  });
});
