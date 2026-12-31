// Issue #121 (parties 2/6, "party queues together"; design on #27, sections 3.4-3.7): the server
// side, through GameServer with fake sockets. A party lives on the garage's party sockets; each
// member's online panel has its own play socket, which says who it is in `hello` (the account, or
// a guest's party token). Only the leader's play socket queues (quick, create, join), and it acts
// for the whole party: members with a play socket at the room list are seated at once, the others
// are called through their party socket (`partyQueue`) and seated when their panel connects. The
// party sits on one team; solo players fill the other side first.

import { beforeAll, describe, expect, it } from 'vitest';
import type { Conn } from '../server/Client';
import { GameServer, PARTY_GATHER_MS, type PilotDirectory, type ServerOptions } from '../server/GameServer';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import type { LobbyView } from '../src/shared/net/lobby';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import type { Team } from '../src/shared/types';
import { initPhysics } from '../src/sim/physics';
import { reportLoaded } from './helpers';

beforeAll(async () => {
  await initPhysics();
});

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  bufferedAmount = 0;
  send(s: string): void {
    this.sent.push(s);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  messages(): ServerMessage[] {
    return this.sent.map((s) => JSON.parse(s) as ServerMessage);
  }
  all<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }>[] {
    return this.messages().filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t);
  }
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.all(t).pop();
  }
}

let now = 1000;
let seed = 0.42;
let logs: string[] = [];

function server(extra: Partial<ServerOptions> = {}): GameServer {
  now = 1000;
  seed = 0.42;
  logs = [];
  return new GameServer({ lobbySeconds: 20, log: (s) => logs.push(s), mode: 'tdm', map: 'foundry2', random: () => (seed = (seed * 9301 + 0.49297) % 1), ...extra });
}

const send = (s: GameServer, c: FakeConn, m: unknown): void => s.message(c, JSON.stringify(m), false, now);

/** A pilot as the browser has them: the garage's party socket, the guest party token it was given, and (once opened) the online panel's play socket. */
interface Pilot {
  name: string;
  party: FakeConn;
  token: string;
  play: FakeConn | null;
}

function partySocket(s: GameServer, name: string): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name, idle: true });
  return c;
}

/** A party socket that says who it is with a guest party token (a reload re-attaches it, #122). */
function partySocketWith(s: GameServer, name: string, token: string): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name, idle: true, party: token });
  return c;
}

/** A party of guests: the first makes it, the others join by its code. */
function makeParty(s: GameServer, names: string[]): Pilot[] {
  const pilots: Pilot[] = [];
  let code = '';
  for (const [i, name] of names.entries()) {
    const party = partySocket(s, name);
    send(s, party, i === 0 ? { t: 'party', op: 'create' } : { t: 'party', op: 'join', code });
    const msg = party.all('party').find((m) => m.token);
    if (!msg?.token) throw new Error(`${name} got no party token`);
    code ||= msg.view!.code;
    pilots.push({ name, party, token: msg.token, play: null });
  }
  return pilots;
}

/** The pilot opens the online panel: a play socket that says who they are (their party token). */
function openPlay(s: GameServer, p: Pilot): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name: p.name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3, party: p.token });
  p.play = c;
  return c;
}

/** A solo player's play socket. */
function solo(s: GameServer, name: string): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3 });
  return c;
}

const lobbyOf = (c: FakeConn): LobbyView | undefined => c.last('lobby')?.lobby;
/** Messages of type `t` this socket got after its first `mark` messages (a lobby view from before a leave is not a seat). */
function since<T extends ServerMessage['t']>(c: FakeConn, mark: number, t: T): Extract<ServerMessage, { t: T }>[] {
  return c.sent.slice(mark).map((s) => JSON.parse(s) as ServerMessage).filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t);
}
/** Which team each named pilot sits on in this lobby view. */
function teams(l: LobbyView | undefined): Record<string, Team> {
  const out: Record<string, Team> = {};
  if (!l) return out;
  for (const t of ['red', 'blue'] as const) for (const seat of l.teams[t]) if (seat.kind === 'human') out[seat.name] = t;
  return out;
}

/** Every socket of these pilots (play and party), to keep alive. */
const socketsOf = (pilots: Pilot[]): FakeConn[] => pilots.flatMap((p) => (p.play ? [p.party, p.play] : [p.party]));

/** Advance fake time in small steps (async room starts resolve between steps); `alive` keep pinging. */
async function run(s: GameServer, ms: number, alive: FakeConn[]): Promise<void> {
  const end = now + ms;
  while (now < end) {
    now += 16;
    s.update(now);
    reportLoaded(s, now);
    for (const c of alive) if (!c.closed && now % 1000 < 16) send(s, c, { t: 'ping', c: now });
    await Promise.resolve();
  }
}

/** End the room's running match now (time runs out), then let its end banner run. */
async function finishMatch(s: GameServer, room: string, alive: FakeConn[]): Promise<void> {
  const r = s.rooms.get(room)!;
  r.world!.mode.state.phase = 'active';
  r.world!.mode.state.timer = 0.05;
  for (let i = 0; i < 40 && s.rooms.get(room)?.state === 'running'; i++) await run(s, 160, alive);
}

describe('the leader queues for the party (quick play)', () => {
  it("the leader's Quick match seats the whole party on one team of one room", () => {
    const s = server();
    const [ana, bo, cy] = makeParty(s, ['Ana', 'Bo', 'Cy']);
    // Everyone has the online panel open at the room list.
    for (const p of [ana!, bo!, cy!]) openPlay(s, p);
    send(s, ana!.play!, { t: 'quick' });
    expect(s.rooms.size).toBe(1);
    const seated = teams(lobbyOf(ana!.play!));
    expect(Object.keys(seated).sort()).toEqual(['Ana', 'Bo', 'Cy']);
    expect(new Set(Object.values(seated)).size).toBe(1);
    for (const p of [bo!, cy!]) expect(lobbyOf(p.play!)?.room).toBe(lobbyOf(ana!.play!)?.room);
  });

  it('members still in the garage are called through their party socket and seated with the party; a solo joiner goes to the other team', () => {
    const s = server();
    const [ana, bo, cy] = makeParty(s, ['Ana', 'Bo', 'Cy']);
    openPlay(s, ana!);
    send(s, ana!.play!, { t: 'quick' });
    // Not seated yet: the party is gathered first.
    expect(lobbyOf(ana!.play!)).toBeUndefined();
    for (const p of [bo!, cy!]) {
      expect(p.party.last('partyQueue')).toEqual({ t: 'partyQueue', by: 'Ana', kind: 'quick' });
      expect(p.party.all('sys').map((m) => m.text)).toContain('Ana is finding a quick play match for the party…');
    }
    expect(ana!.party.last('partyQueue')).toBeUndefined();
    // Their browsers open the online panel and send `quick`: the last one in seats everyone.
    openPlay(s, bo!);
    send(s, bo!.play!, { t: 'quick' });
    expect(lobbyOf(ana!.play!)).toBeUndefined();
    openPlay(s, cy!);
    send(s, cy!.play!, { t: 'quick' });
    const room = lobbyOf(ana!.play!)!.room;
    const seated = teams(lobbyOf(ana!.play!));
    expect(new Set([seated.Ana, seated.Bo, seated.Cy]).size).toBe(1);
    // A solo player's Quick match: the same room, the side without the party.
    const dee = solo(s, 'Dee');
    send(s, dee, { t: 'quick' });
    expect(lobbyOf(dee)?.room).toBe(room);
    expect(teams(lobbyOf(dee)).Dee).not.toBe(seated.Ana);
    expect(s.rooms.size).toBe(1);
  });

  it('a member who does not come in time: the others go, and the late one follows to the party\'s team', () => {
    const s = server();
    const [ana, bo, cy] = makeParty(s, ['Ana', 'Bo', 'Cy']);
    openPlay(s, ana!);
    openPlay(s, bo!);
    send(s, ana!.play!, { t: 'quick' });
    expect(lobbyOf(ana!.play!)).toBeUndefined();
    now += PARTY_GATHER_MS + 10;
    for (const p of [ana!, bo!]) send(s, p.play!, { t: 'ping', c: 1 });
    for (const p of [ana!, bo!, cy!]) send(s, p.party, { t: 'ping', c: 1 });
    s.update(now);
    const seated = teams(lobbyOf(ana!.play!));
    expect(Object.keys(seated).sort()).toEqual(['Ana', 'Bo']);
    expect(seated.Bo).toBe(seated.Ana);
    openPlay(s, cy!);
    send(s, cy!.play!, { t: 'quick' });
    expect(teams(lobbyOf(cy!.play!)).Cy).toBe(seated.Ana);
  });

  it('a party member cannot switch teams on their own in quick play', () => {
    const s = server();
    const [ana, bo] = makeParty(s, ['Ana', 'Bo']);
    for (const p of [ana!, bo!]) openPlay(s, p);
    send(s, ana!.play!, { t: 'quick' });
    const side = teams(lobbyOf(bo!.play!)).Bo!;
    send(s, bo!.play!, { t: 'team', team: side === 'red' ? 'blue' : 'red' });
    expect(bo!.play!.last('denied')).toMatchObject({ code: 'lobby', message: expect.stringMatching(/party stays together/) });
    expect(teams(lobbyOf(bo!.play!)).Bo).toBe(side);
  });

  it('two parties play on opposite teams', () => {
    const s = server();
    const first = makeParty(s, ['Ana', 'Bo', 'Cy']);
    for (const p of first) openPlay(s, p);
    send(s, first[0]!.play!, { t: 'quick' });
    // Three solo players even the teams up (3 v 3): a tie would put the next party on Red.
    for (const name of ['Xan', 'Yul', 'Zed']) send(s, solo(s, name), { t: 'quick' });
    const second = makeParty(s, ['Eve', 'Fay']);
    for (const p of second) openPlay(s, p);
    send(s, second[0]!.play!, { t: 'quick' });
    expect(s.rooms.size).toBe(1);
    const seated = teams(lobbyOf(second[0]!.play!));
    expect(Object.values(seated).filter((t) => t === 'red').length).toBe(3);
    expect(seated.Eve).toBe(seated.Fay);
    expect(new Set([seated.Ana, seated.Bo, seated.Cy]).size).toBe(1);
    expect(seated.Eve).not.toBe(seated.Ana);
  });
});

describe('only the leader queues', () => {
  it("a member's quick, create or join is refused with the reason; they leave the party to play alone", () => {
    const s = server();
    const [, bo] = makeParty(s, ['Ana', 'Bo']);
    openPlay(s, bo!);
    const other = solo(s, 'Zed');
    send(s, other, { t: 'create' });
    const code = lobbyOf(other)!.room;
    for (const m of [{ t: 'quick' }, { t: 'create' }, { t: 'join', room: code }]) {
      send(s, bo!.play!, m);
      expect(bo!.play!.last('denied')).toEqual({ t: 'denied', code: 'party-leader', message: 'Ana leads your party, so they start its matches — leave the party to play alone' });
    }
    expect(lobbyOf(bo!.play!)).toBeUndefined();
    expect(s.rooms.size).toBe(1);
    // Out of the party, Bo queues alone.
    send(s, bo!.party, { t: 'party', op: 'leave' });
    send(s, bo!.play!, { t: 'quick' });
    expect(lobbyOf(bo!.play!)?.kind).toBe('quick');
  });

  it('a member in Practice holds the queueing, and the leader is told who it waits for', () => {
    const s = server();
    const [ana, bo, cy] = makeParty(s, ['Ana', 'Bo', 'Cy']);
    send(s, bo!.party, { t: 'party', op: 'ready', ready: true, practice: true });
    expect(ana!.party.last('party')!.view!.members.find((m) => m.name === 'Bo')).toMatchObject({ ready: true, state: 'practice' });
    openPlay(s, ana!);
    send(s, ana!.play!, { t: 'quick' });
    expect(ana!.play!.last('denied')).toEqual({ t: 'denied', code: 'party-wait', message: 'Waiting for Bo (Practice)' });
    expect(s.rooms.size).toBe(0);
    expect(cy!.party.last('partyQueue')).toBeUndefined();
    // Back in the garage (and Cy not ready): still waiting; then everyone ready: it goes.
    send(s, bo!.party, { t: 'party', op: 'ready', ready: true, practice: false });
    send(s, cy!.party, { t: 'party', op: 'ready', ready: false, practice: false });
    send(s, ana!.play!, { t: 'quick' });
    expect(ana!.play!.last('denied')?.message).toBe('Waiting for Cy (Not ready)');
    send(s, cy!.party, { t: 'party', op: 'ready', ready: true, practice: false });
    send(s, ana!.play!, { t: 'quick' });
    expect(bo!.party.last('partyQueue')).toMatchObject({ kind: 'quick' });
  });

  it('a member who is away (#122: their party socket dropped) holds the queueing until they are back', () => {
    const s = server();
    const [ana, bo] = makeParty(s, ['Ana', 'Bo']);
    s.disconnect(bo!.party, now);
    openPlay(s, ana!);
    send(s, ana!.play!, { t: 'quick' });
    expect(ana!.play!.last('denied')).toEqual({ t: 'denied', code: 'party-wait', message: 'Waiting for Bo (Away)' });
    // Still a member while away: Bo cannot queue alone either.
    openPlay(s, bo!);
    send(s, bo!.play!, { t: 'quick' });
    expect(bo!.play!.last('denied')?.code).toBe('party-leader');
    // Back (the tab's party token re-attaches them): the leader's Quick match takes both.
    bo!.party = partySocketWith(s, 'Bo', bo!.token);
    send(s, ana!.play!, { t: 'quick' });
    const seated = teams(lobbyOf(ana!.play!));
    expect(Object.keys(seated).sort()).toEqual(['Ana', 'Bo']);
    expect(seated.Bo).toBe(seated.Ana);
  });

  it('a party view shows where each member is: in a lobby once seated', () => {
    const s = server();
    const [ana, bo] = makeParty(s, ['Ana', 'Bo']);
    for (const p of [ana!, bo!]) openPlay(s, p);
    send(s, ana!.play!, { t: 'quick' });
    now += 1100;
    s.update(now);
    expect(ana!.party.last('party')!.view!.members.map((m) => m.state)).toEqual(['lobby', 'lobby']);
  });
});

describe('custom lobbies and joining by code', () => {
  it("the leader's Create lobby brings the party onto the host's team", () => {
    const s = server();
    const [ana, bo, cy] = makeParty(s, ['Ana', 'Bo', 'Cy']);
    for (const p of [ana!, bo!, cy!]) openPlay(s, p);
    send(s, ana!.play!, { t: 'create', settings: { mode: 'tdm' } });
    const l = lobbyOf(ana!.play!)!;
    expect(l.kind).toBe('custom');
    expect(l.host).toBe(l.you);
    const seated = teams(l);
    expect(Object.keys(seated).sort()).toEqual(['Ana', 'Bo', 'Cy']);
    expect(new Set(Object.values(seated)).size).toBe(1);
  });

  it("joining by code takes the whole party, or says how many seats there are", () => {
    const s = server();
    const host = solo(s, 'Host');
    send(s, host, { t: 'create', settings: { teamSize: 2 } });
    const room = lobbyOf(host)!.room;
    const [ana, bo, cy] = makeParty(s, ['Ana', 'Bo', 'Cy']);
    for (const p of [ana!, bo!, cy!]) openPlay(s, p);
    const extra = solo(s, 'Ike');
    send(s, extra, { t: 'join', room });
    send(s, ana!.play!, { t: 'join', room });
    expect(ana!.play!.last('denied')).toEqual({ t: 'denied', code: 'room-full', message: 'Room has 2 free seats; your party is 3' });
    send(s, extra, { t: 'leave' });
    send(s, ana!.play!, { t: 'join', room });
    const seated = teams(lobbyOf(ana!.play!));
    expect(Object.keys(seated).sort()).toEqual(['Ana', 'Bo', 'Cy', 'Host']);
    // A team of two: the party fills the side without the host, and the third sits beside the host.
    expect(['Ana', 'Bo', 'Cy'].filter((n) => seated[n] !== seated.Host)).toEqual(['Ana', 'Bo']);
  });
});

describe('issue #152: a leader who left the party\'s lobby', () => {
  /** Ana leads Bo and Cy into her custom lobby, then leaves it (host passes to a member); Bo and Cy stay seated. */
  function leaderLeftLobby(s: GameServer): { pilots: Pilot[]; room: string } {
    const pilots = makeParty(s, ['Ana', 'Bo', 'Cy']);
    for (const p of pilots) openPlay(s, p);
    send(s, pilots[0]!.play!, { t: 'create' });
    const room = lobbyOf(pilots[0]!.play!)!.room;
    send(s, pilots[0]!.play!, { t: 'leave' });
    for (const p of pilots.slice(1)) expect(lobbyOf(p.play!)?.room).toBe(room);
    // The party views catch up (Bo and Cy: in a lobby).
    now += 1100;
    s.update(now);
    return { pilots, room };
  }

  it("leaving moves nobody; joining the room back seats the leader on the members' team, with no wait", () => {
    const s = server();
    const { pilots, room } = leaderLeftLobby(s);
    const [ana, bo, cy] = pilots as [Pilot, Pilot, Pilot];
    expect(ana.party.last('party')!.view!.members.map((m) => m.state)).toEqual(['garage', 'lobby', 'lobby']);
    const side = teams(lobbyOf(bo.play!)).Bo!;
    const mark = ana.play!.sent.length;
    send(s, ana.play!, { t: 'join', room });
    expect(since(ana.play!, mark, 'denied')).toEqual([]);
    const l = since(ana.play!, mark, 'lobby').pop()?.lobby;
    expect(l?.room).toBe(room);
    const seated = teams(l);
    expect(Object.keys(seated).sort()).toEqual(['Ana', 'Bo', 'Cy']);
    expect(seated.Ana).toBe(side);
    expect(seated.Cy).toBe(side);
    // Bo and Cy never left their seats.
    for (const p of [bo, cy]) expect(p.play!.all('rooms').length).toBe(1);
    expect(s.rooms.size).toBe(1);
  });

  it("then Create lobby: the members are taken out of the old lobby, told why, and seated on the new host's team", () => {
    const s = server();
    const { pilots, room: old } = leaderLeftLobby(s);
    const [ana, bo, cy] = pilots as [Pilot, Pilot, Pilot];
    const marks = pilots.map((p) => p.play!.sent.length);
    send(s, ana.play!, { t: 'create' });
    expect(since(ana.play!, marks[0]!, 'denied')).toEqual([]);
    const l = since(ana.play!, marks[0]!, 'lobby').pop()?.lobby;
    expect(l?.room).not.toBe(old);
    expect(l?.host).toBe(l?.you);
    const seated = teams(l);
    expect(Object.keys(seated).sort()).toEqual(['Ana', 'Bo', 'Cy']);
    expect(new Set(Object.values(seated)).size).toBe(1);
    for (const [i, p] of [bo, cy].entries()) {
      expect(since(p.play!, marks[i + 1]!, 'sys').map((m) => m.text)).toContain('Ana is taking the party to a new match');
      expect(since(p.play!, marks[i + 1]!, 'lobby').pop()?.lobby.room).toBe(l?.room);
    }
    // The old lobby, left empty, closes as any empty lobby does.
    now += 1100;
    s.update(now);
    expect(s.rooms.has(old)).toBe(false);
  });

  it('then Quick play: the members are taken out of the old lobby and come along, on one team', () => {
    const s = server();
    const { pilots, room: old } = leaderLeftLobby(s);
    const [ana, bo, cy] = pilots as [Pilot, Pilot, Pilot];
    const mark = ana.play!.sent.length;
    send(s, ana.play!, { t: 'quick' });
    const l = since(ana.play!, mark, 'lobby').pop()?.lobby;
    expect(l?.kind).toBe('quick');
    const seated = teams(l);
    expect(Object.keys(seated).sort()).toEqual(['Ana', 'Bo', 'Cy']);
    expect(new Set(Object.values(seated)).size).toBe(1);
    for (const p of [bo, cy]) expect(lobbyOf(p.play!)?.room).toBe(l?.room);
    expect(s.rooms.get(old)?.humanCount ?? 0).toBe(0);
  });

  it("a Join of some other room takes lobby-seated members along too; another pilot's seat in the old lobby stays", () => {
    const s = server();
    const { pilots, room: old } = leaderLeftLobby(s);
    const [ana, bo, cy] = pilots as [Pilot, Pilot, Pilot];
    const stays = solo(s, 'Zed');
    send(s, stays, { t: 'join', room: old });
    const host = solo(s, 'Host');
    send(s, host, { t: 'create' });
    const other = lobbyOf(host)!.room;
    send(s, ana.play!, { t: 'join', room: other });
    const seated = teams(lobbyOf(host));
    expect(Object.keys(seated).sort()).toEqual(['Ana', 'Bo', 'Cy', 'Host']);
    expect(new Set([seated.Ana, seated.Bo, seated.Cy]).size).toBe(1);
    for (const p of [bo, cy]) expect(lobbyOf(p.play!)?.room).toBe(other);
    // Zed, not in the party, still sits in the old lobby (now its host).
    expect(lobbyOf(stays)?.room).toBe(old);
    expect(Object.keys(teams(lobbyOf(stays)))).toEqual(['Zed']);
  });

  it("a member in a running battle still holds the party (\"In a battle\"), and nobody is moved", async () => {
    const s = server();
    const { pilots, room } = leaderLeftLobby(s);
    const [ana, bo, cy] = pilots as [Pilot, Pilot, Pilot];
    // Bo (host now) starts the match with bots; Cy is Ready.
    send(s, cy.play!, { t: 'ready', ready: true });
    send(s, bo.play!, { t: 'start' });
    await run(s, 1100, socketsOf(pilots));
    expect(s.rooms.get(room)?.state).toBe('running');
    const mark = ana.play!.sent.length;
    const called = bo.party.sent.length;
    for (const m of [{ t: 'quick' }, { t: 'create' }, { t: 'join', room }]) {
      send(s, ana.play!, m);
      expect(since(ana.play!, mark, 'denied').pop()).toEqual({ t: 'denied', code: 'party-wait', message: 'Waiting for Bo (In a battle) and Cy (In a battle)' });
    }
    expect(s.rooms.size).toBe(1);
    expect(since(bo.party, called, 'partyQueue')).toEqual([]);
    expect(bo.play!.last('start')).toBeTruthy();
  }, 60_000);

  it('a lobby whose match is starting counts as a battle: it holds the party and nobody is pulled out of it', async () => {
    const s = server();
    const { pilots, room } = leaderLeftLobby(s);
    const [ana, bo, cy] = pilots as [Pilot, Pilot, Pilot];
    send(s, cy.play!, { t: 'ready', ready: true });
    send(s, bo.play!, { t: 'start' });
    // One loop pass: the room begins building its match (async) and is 'starting' until it is built.
    now += 16;
    s.update(now);
    expect(s.rooms.get(room)?.state).toBe('starting');
    const mark = ana.play!.sent.length;
    send(s, ana.play!, { t: 'quick' });
    expect(since(ana.play!, mark, 'denied').pop()?.message).toBe('Waiting for Bo (In a battle) and Cy (In a battle)');
    await run(s, 300, socketsOf(pilots));
    expect(s.rooms.get(room)?.state).toBe('running');
    expect(bo.play!.last('start')).toBeTruthy();
  }, 60_000);
});

describe('after the match (issue #20)', () => {
  it('Queue again after a quick match seats the whole party again, on one team', async () => {
    const s = server({ lobbySeconds: 1 });
    const party = makeParty(s, ['Ana', 'Bo', 'Cy']);
    for (const p of party) openPlay(s, p);
    const [ana, bo, cy] = party as [Pilot, Pilot, Pilot];
    send(s, ana.play!, { t: 'quick' });
    const first = lobbyOf(ana.play!)!.room;
    await run(s, 1500, socketsOf(party));
    expect(s.rooms.get(first)?.state).toBe('running');
    await finishMatch(s, first, socketsOf(party));
    // Quick play: the room is gone and everyone is back at the room list, still connected.
    expect(s.rooms.has(first)).toBe(false);
    for (const p of party) expect(p.play!.last('rooms')).toBeTruthy();
    // A member's Queue again is the leader's to press; the leader's takes everyone.
    send(s, bo.play!, { t: 'quick' });
    expect(bo.play!.last('denied')?.code).toBe('party-leader');
    const sent = cy.play!.sent.length;
    send(s, ana.play!, { t: 'quick' });
    const again = lobbyOf(ana.play!)!;
    expect(again.room).not.toBe(first);
    const seated = teams(again);
    expect(Object.keys(seated).sort()).toEqual(['Ana', 'Bo', 'Cy']);
    expect(new Set(Object.values(seated)).size).toBe(1);
    // Cy was seated without pressing anything; the call still came (the results screen says who queues).
    expect(cy.play!.sent.slice(sent).some((m) => m.includes('"t":"lobby"'))).toBe(true);
    expect(cy.party.last('partyQueue')).toEqual({ t: 'partyQueue', by: 'Ana', kind: 'quick' });
  }, 60_000);

  it('a custom lobby brings the party in and they are still seated after the match', async () => {
    const s = server();
    const party = makeParty(s, ['Ana', 'Bo', 'Cy']);
    for (const p of party) openPlay(s, p);
    const [ana, bo, cy] = party as [Pilot, Pilot, Pilot];
    send(s, ana.play!, { t: 'create' });
    const room = lobbyOf(ana.play!)!.room;
    send(s, bo.play!, { t: 'ready', ready: true });
    send(s, cy.play!, { t: 'ready', ready: true });
    send(s, ana.play!, { t: 'start' });
    await run(s, 300, socketsOf(party));
    expect(s.rooms.get(room)?.state).toBe('running');
    await finishMatch(s, room, socketsOf(party));
    expect(s.rooms.get(room)?.state).toBe('lobby');
    const seated = teams(lobbyOf(ana.play!));
    expect(Object.keys(seated).sort()).toEqual(['Ana', 'Bo', 'Cy']);
    expect(new Set(Object.values(seated)).size).toBe(1);
    for (const p of party) expect(lobbyOf(p.play!)?.room).toBe(room);
  }, 60_000);
});

describe('drain before a deploy (issue #50) still wins', () => {
  it("the leader's queueing is refused with the update message while draining", () => {
    const s = server();
    const party = makeParty(s, ['Ana', 'Bo']);
    for (const p of party) openPlay(s, p);
    s.drain(now);
    send(s, party[0]!.play!, { t: 'quick' });
    expect(party[0]!.play!.last('denied')?.code).toBe('updating');
    expect(s.rooms.size).toBe(0);
  });

  it('a drain while the party gathers seats nobody', () => {
    const s = server();
    const [ana, bo] = makeParty(s, ['Ana', 'Bo']);
    openPlay(s, ana!);
    send(s, ana!.play!, { t: 'quick' });
    s.drain(now);
    openPlay(s, bo!);
    send(s, bo!.play!, { t: 'quick' });
    expect(s.rooms.size).toBe(0);
    expect(lobbyOf(ana!.play!)).toBeUndefined();
    // Nothing left to play: a new socket is turned away with the same reason.
    expect(bo!.play!.last('error')?.code).toBe('updating');
  });

  it("a member who comes late is not seated in the party's running match while the server drains", async () => {
    const s = server({ lobbySeconds: 1 });
    const party = makeParty(s, ['Ana', 'Bo']);
    const [ana, bo] = party as [Pilot, Pilot];
    openPlay(s, ana);
    send(s, ana.play!, { t: 'quick' });
    now += PARTY_GATHER_MS + 10;
    for (const c of socketsOf(party)) send(s, c, { t: 'ping', c: now });
    await run(s, 1500, socketsOf(party));
    const room = lobbyOf(ana.play!)!.room;
    expect(s.rooms.get(room)?.state).toBe('running');
    s.drain(now);
    openPlay(s, bo);
    for (const m of [{ t: 'quick' }, { t: 'join', room }]) {
      send(s, bo.play!, m);
      expect(bo.play!.last('denied')?.code).toBe('updating');
    }
    expect(bo.play!.last('start')).toBeUndefined();
  }, 60_000);
});

describe('a running match (#25 backfill)', () => {
  it("with no lobby waiting, the leader's Quick match takes over bots on one team of a match in its first minute", async () => {
    const s = server({ lobbySeconds: 1 });
    const x = solo(s, 'Xan');
    send(s, x, { t: 'quick' });
    const room = lobbyOf(x)!.room;
    await run(s, 1500, [x]);
    expect(s.rooms.get(room)?.state).toBe('running');
    const party = makeParty(s, ['Ana', 'Bo', 'Cy']);
    for (const p of party) openPlay(s, p);
    send(s, party[0]!.play!, { t: 'quick' });
    const r = s.rooms.get(room)!;
    const sides = party.map((p) => {
      const start = p.play!.last('start');
      expect(start).toMatchObject({ late: true, config: { room } });
      return r.world!.getRobot(start!.robotId)!.team;
    });
    expect(new Set(sides).size).toBe(1);
    expect(s.rooms.size).toBe(1);
  }, 60_000);
});

describe('pilot accounts', () => {
  it('an account pilot is known by the account on both sockets: the leader takes the account member along', () => {
    const accounts: PilotDirectory = {
      authToken: (t) => (t === 'tok-ana' ? { id: 'acct-ana', name: 'Ana', level: 9 } : t === 'tok-bo' ? { id: 'acct-bo', name: 'Bo', level: 4 } : null),
      isRegisteredName: (n) => ['ana', 'bo'].includes(n.toLowerCase()),
    };
    const s = server({ accounts });
    const sock = (token: string, idle: boolean): FakeConn => {
      const c = new FakeConn();
      s.connect(c, now);
      send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name: 'x', token, ...(idle ? { idle: true } : { loadout: cloneLoadout(STARTER_LOADOUT), level: 3 }) });
      return c;
    };
    const anaParty = sock('tok-ana', true);
    send(s, anaParty, { t: 'party', op: 'create' });
    const boParty = sock('tok-bo', true);
    send(s, boParty, { t: 'party', op: 'join', code: anaParty.last('party')!.view!.code });
    // No party token anywhere: the accounts tell the server who is who.
    expect(boParty.all('party').some((m) => m.token)).toBe(false);
    const anaPlay = sock('tok-ana', false);
    const boPlay = sock('tok-bo', false);
    send(s, boPlay, { t: 'quick' });
    expect(boPlay.last('denied')?.code).toBe('party-leader');
    send(s, anaPlay, { t: 'quick' });
    const seated = teams(lobbyOf(anaPlay));
    expect(Object.keys(seated).sort()).toEqual(['Ana', 'Bo']);
    expect(seated.Bo).toBe(seated.Ana);
  });
});

describe('quick play never splits a party', () => {
  it('joining a quick lobby by code needs one team with room for the whole party', () => {
    const s = server();
    const solos = ['Wes', 'Xan', 'Yul', 'Zed'].map((n) => solo(s, n));
    for (const c of solos) send(s, c, { t: 'quick' });
    const room = lobbyOf(solos[0]!)!.room;
    // 2 v 2: six free seats, but no team has four.
    const party = makeParty(s, ['Ana', 'Bo', 'Cy', 'Dee']);
    for (const p of party) openPlay(s, p);
    send(s, party[0]!.play!, { t: 'join', room });
    expect(party[0]!.play!.last('denied')).toEqual({ t: 'denied', code: 'room-full', message: 'No team in that room has 4 free seats for your party' });
    expect(lobbyOf(party[0]!.play!)).toBeUndefined();
  });
});

