// Issue #120 (parties 1/6, "party by link"): the server side of parties, through GameServer
// with fake sockets. A party socket says `hello` with `idle: true`: it needs no robot, never
// enters a room, is not dropped by the room-list timeout, and counts against MAX_IDLE rather
// than MAX_CLIENTS. Parties live in memory only.

import { beforeAll, describe, expect, it } from 'vitest';
import type { Conn } from '../server/Client';
import { GameServer, MAX_BAD_ROOM_CODES, type ModerationDesk, type PilotDirectory, type ServerOptions } from '../server/GameServer';
import type { ReportRecord } from '../server/moderation';
import { PARTY_INVITES_PER_ADDRESS_HOUR } from '../server/PartyDesk';
import { TextFilter } from '../server/textFilter';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import type { PartyView } from '../src/shared/net/party';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';

beforeAll(async () => {
  await initPhysics();
});

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  bufferedAmount = 0;
  constructor(readonly ip = '203.0.113.9') {}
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
  view(): PartyView | null | undefined {
    return this.last('party')?.view;
  }
}

let now = 1000;
let logs: string[] = [];

/** Two pilot accounts: tokens tok-ana and tok-bo. */
const directory: PilotDirectory = {
  authToken: (t) => (t === 'tok-ana' ? { id: 'acct-ana', name: 'Ana', level: 9 } : t === 'tok-bo' ? { id: 'acct-bo', name: 'Bo', level: 4 } : null),
  isRegisteredName: (n) => ['ana', 'bo'].includes(n.toLowerCase()),
};

function server(extra: Partial<ServerOptions> = {}): GameServer {
  now = 1000;
  logs = [];
  return new GameServer({ lobbySeconds: 20, log: (s) => logs.push(s), mode: 'tdm', map: 'foundry2', random: () => 0.42, ...extra });
}

const send = (s: GameServer, c: FakeConn, m: unknown): void => s.message(c, JSON.stringify(m), false, now);

/** A garage party socket: hello with idle (and no robot). */
function partySocket(s: GameServer, name: string, extra: Record<string, unknown> = {}, ip?: string): FakeConn {
  const c = new FakeConn(ip);
  s.connect(c, now);
  send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name, idle: true, ...extra });
  return c;
}

/** A play socket (the online panel's): hello with a robot. */
function playSocket(s: GameServer, name: string, extra: Record<string, unknown> = {}): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3, ...extra });
  return c;
}

/** A leader with a fresh party → [server, leader socket, code]. */
function withParty(extra: Partial<ServerOptions> = {}): { s: GameServer; lead: FakeConn; code: string } {
  const s = server(extra);
  const lead = partySocket(s, 'Lead');
  send(s, lead, { t: 'party', op: 'create' });
  const code = lead.view()?.code;
  if (!code) throw new Error('no party code');
  return { s, lead, code };
}

const names = (c: FakeConn): string[] => c.view()?.members.map((m) => m.name) ?? [];
const memberId = (c: FakeConn, name: string): number => c.view()!.members.find((m) => m.name === name)!.id;

describe('party sockets (idle)', () => {
  it('a party socket needs no robot, gets no room list and is told it is in no party yet', () => {
    const s = server();
    const c = partySocket(s, 'Cy');
    expect(c.closed).toBeNull();
    expect(c.all('rooms')).toEqual([]);
    expect(c.last('party')).toEqual({ t: 'party', view: null, boot: expect.any(String) });
  });

  it('a party socket cannot enter a room; a play socket cannot run a party', () => {
    const s = server();
    const idle = partySocket(s, 'Cy');
    send(s, idle, { t: 'quick' });
    send(s, idle, { t: 'create' });
    expect(s.rooms.size).toBe(0);
    const play = playSocket(s, 'Dee');
    send(s, play, { t: 'party', op: 'create' });
    expect(play.last('denied')).toMatchObject({ code: 'party' });
    expect(play.last('party')).toBeUndefined();
  });

  it('an old page (protocol 5) is told to reload', () => {
    const s = server();
    const c = new FakeConn();
    s.connect(c, now);
    send(s, c, { t: 'hello', v: 5, name: 'Old', idle: true });
    expect(c.last('error')).toMatchObject({ code: 'version', message: expect.stringMatching(/protocol 7; reload/) });
    expect(c.closed).toBeTruthy();
  });

  it('stays connected past the room-list and 15 s silence limits while it pings, and is dropped after 60 s of silence', () => {
    const s = server();
    const c = partySocket(s, 'Cy');
    // 16 minutes, a ping every 25 s (the browser's party heartbeat).
    for (let t = 0; t < 16 * 60; t++) {
      now += 1000;
      if (t % 25 === 0) send(s, c, { t: 'ping', c: now });
      s.update(now);
    }
    expect(c.closed).toBeNull();
    send(s, c, { t: 'ping', c: now });
    now += 59_000;
    s.update(now);
    expect(c.closed).toBeNull();
    now += 2000;
    s.update(now);
    expect(c.closed).toBeTruthy();
    expect(s.clients.size).toBe(0);
  });

  it('counts against MAX_IDLE, not MAX_CLIENTS', () => {
    const s = server({ maxClients: 1, maxIdle: 2 });
    const a = partySocket(s, 'A');
    const b = partySocket(s, 'B');
    const third = partySocket(s, 'C');
    expect(a.closed).toBeNull();
    expect(b.closed).toBeNull();
    expect(third.last('error')).toMatchObject({ code: 'server-full', message: expect.stringMatching(/part(y|ies)/i) });
    // Two party sockets do not use up the one play seat.
    const play = playSocket(s, 'Play');
    expect(play.closed).toBeNull();
    expect(play.last('rooms')).toBeTruthy();
    const play2 = playSocket(s, 'Play2');
    expect(play2.last('error')).toMatchObject({ code: 'server-full' });
  });

  it('a server with MAX_IDLE 0 has parties off', () => {
    const s = server({ maxIdle: 0 });
    const c = partySocket(s, 'A');
    expect(c.last('error')).toMatchObject({ code: 'parties-off' });
  });

  it('a signed-in pilot may hold a party socket and a play socket at once, but not two party sockets (#122: the newer takes over)', () => {
    const s = server({ accounts: directory });
    const party = partySocket(s, 'whoever', { token: 'tok-ana' });
    const play = playSocket(s, 'whoever', { token: 'tok-ana' });
    expect(party.closed).toBeNull();
    expect(play.closed).toBeNull();
    const second = partySocket(s, 'whoever', { token: 'tok-ana' });
    expect(second.closed).toBeNull();
    expect(party.closed?.code).toBe(4000);
    expect(play.closed).toBeNull();
  });
});

describe('party by code', () => {
  it('create: you lead a party of one and see its code; a guest gets a party token, an account pilot none', () => {
    const s = server({ accounts: directory });
    const guest = partySocket(s, 'Cy');
    send(s, guest, { t: 'party', op: 'create' });
    const g = guest.last('party')!;
    expect(g.view).toMatchObject({ code: expect.stringMatching(/^[0-9A-Z]{6}$/), max: 5, members: [{ name: 'Cy', verified: false }] });
    expect(g.view!.leader).toBe(g.view!.you);
    expect(g.token).toMatch(/^[A-Za-z0-9_-]{16}$/);
    const ana = partySocket(s, 'x', { token: 'tok-ana' });
    send(s, ana, { t: 'party', op: 'create' });
    const a = ana.last('party')!;
    expect(a.view!.members).toEqual([{ id: a.view!.you, name: 'Ana', verified: true, ready: true, state: 'garage' }]);
    expect(a.token).toBeUndefined();
  });

  it('three pilots (one a guest) form a party by its code; everyone sees the same members; the log has counts, never names or codes', () => {
    const s = server({ accounts: directory });
    const ana = partySocket(s, 'x', { token: 'tok-ana' });
    send(s, ana, { t: 'party', op: 'create' });
    const code = ana.view()!.code;
    const bo = partySocket(s, 'x', { token: 'tok-bo' });
    send(s, bo, { t: 'party', op: 'join', code: code.toLowerCase() });
    const cy = partySocket(s, 'Cy');
    send(s, cy, { t: 'party', op: 'join', code });
    for (const c of [ana, bo, cy]) expect(names(c)).toEqual(['Ana', 'Bo', 'Cy']);
    expect(cy.view()!.code).toBe(code);
    expect(logs.filter((l) => l.includes('[party'))).toEqual(['[party P1] formed (2)', '[party P1] 3 pilots']);
    expect(logs.join('\n')).not.toContain(code);
  });

  it('a sixth pilot is refused', () => {
    const { s, code } = withParty();
    for (const n of ['B', 'C', 'D', 'E']) partySocket(s, n, {}, `198.51.100.${n.charCodeAt(0)}`);
    for (const c of [...s.clients.keys()].slice(1) as FakeConn[]) send(s, c, { t: 'party', op: 'join', code });
    const sixth = partySocket(s, 'F');
    send(s, sixth, { t: 'party', op: 'join', code });
    expect(sixth.last('denied')).toMatchObject({ code: 'party-full' });
    expect(sixth.view()).toBeNull();
    expect(sixth.closed).toBeNull();
  });

  it('wrong codes count toward the room-code guessing limit, per socket and per address', () => {
    const { s } = withParty();
    const c = partySocket(s, 'Guess', {}, '192.0.2.50');
    for (let i = 0; i < MAX_BAD_ROOM_CODES; i++) {
      send(s, c, { t: 'party', op: 'join', code: `ZZZZ${String(i).padStart(2, '0')}` });
      now += 200;
    }
    expect(c.last('denied')).toMatchObject({ code: 'party-code' });
    expect(c.closed).toBeNull();
    send(s, c, { t: 'party', op: 'join', code: 'ZZZZZZ' });
    expect(c.closed).toBeTruthy();
    // A new socket from the same address gets no fresh allowance.
    const again = partySocket(s, 'Guess2', {}, '192.0.2.50');
    send(s, again, { t: 'party', op: 'join', code: 'YYYYYY' });
    expect(again.closed).toBeTruthy();
  });

  it("the leader's Leave promotes the longest-tenured member; the leaver is told and is in no party", () => {
    const { s, lead, code } = withParty();
    const b = partySocket(s, 'Bee');
    send(s, b, { t: 'party', op: 'join', code });
    const c = partySocket(s, 'Cee');
    send(s, c, { t: 'party', op: 'join', code });
    send(s, lead, { t: 'party', op: 'leave' });
    expect(lead.last('party')).toMatchObject({ view: null, why: expect.stringMatching(/left/) });
    expect(b.view()!.leader).toBe(memberId(b, 'Bee'));
    expect(names(c)).toEqual(['Bee', 'Cee']);
    expect(b.all('sys').map((m) => m.text)).toContain('Lead left the party. You lead it now.');
    // The leaver's socket stays (it may start a new party).
    expect(lead.closed).toBeNull();
  });

  it('a member whose socket goes is kept (#122) until the grace runs out; the last one out ends it', () => {
    const { s, lead, code } = withParty();
    const b = partySocket(s, 'Bee');
    send(s, b, { t: 'party', op: 'join', code });
    s.disconnect(lead, now);
    expect(names(b)).toEqual(['Lead', 'Bee']);
    now += 60_000;
    send(s, b, { t: 'ping', c: now });
    s.update(now);
    expect(b.view()!.leader).toBe(memberId(b, 'Bee'));
    s.disconnect(b, now);
    now += 300_000;
    s.update(now);
    expect(logs).toContain('[party P1] disbanded');
    const c = partySocket(s, 'Cee');
    send(s, c, { t: 'party', op: 'join', code });
    expect(c.last('denied')).toMatchObject({ code: 'party-code' });
  });

  it('joining another party leaves the first one', () => {
    const { s, code } = withParty();
    const other = partySocket(s, 'Other');
    send(s, other, { t: 'party', op: 'create' });
    const b = partySocket(s, 'Bee');
    send(s, b, { t: 'party', op: 'join', code });
    send(s, b, { t: 'party', op: 'join', code: other.view()!.code });
    expect(names(b)).toEqual(['Other', 'Bee']);
    expect(names([...s.clients.keys()][0] as FakeConn)).toEqual(['Lead']);
  });

  it('kick and promote are for the leader; a kicked guest cannot rejoin by the code, even from a new socket, until a new code', () => {
    const { s, lead, code } = withParty();
    const b = partySocket(s, 'Bee');
    send(s, b, { t: 'party', op: 'join', code });
    const token = b.last('party')!.token!;
    const c = partySocket(s, 'Cee');
    send(s, c, { t: 'party', op: 'join', code });
    send(s, b, { t: 'party', op: 'kick', member: memberId(b, 'Cee') });
    expect(b.last('denied')).toMatchObject({ code: 'party' });
    send(s, lead, { t: 'party', op: 'kick', member: memberId(lead, 'Bee') });
    expect(b.last('party')).toMatchObject({ view: null, why: expect.stringMatching(/removed/) });
    expect(names(lead)).toEqual(['Lead', 'Cee']);
    // Back with the same tab (its party token) on a new socket: still refused.
    s.disconnect(b, now);
    const b2 = partySocket(s, 'Bee', { party: token });
    send(s, b2, { t: 'party', op: 'join', code });
    expect(b2.last('denied')).toMatchObject({ code: 'party-kicked' });
    // A new code: the old one is dead, the kick forgiven.
    send(s, lead, { t: 'party', op: 'code' });
    const fresh = lead.view()!.code;
    expect(fresh).not.toBe(code);
    expect(c.view()!.code).toBe(fresh);
    send(s, b2, { t: 'party', op: 'join', code });
    expect(b2.last('denied')).toMatchObject({ code: 'party-code' });
    send(s, b2, { t: 'party', op: 'join', code: fresh });
    expect(names(lead)).toEqual(['Lead', 'Cee', 'Bee']);
    // Promote.
    send(s, lead, { t: 'party', op: 'promote', member: memberId(lead, 'Cee') });
    expect(c.view()!.leader).toBe(memberId(c, 'Cee'));
    expect(c.all('sys').map((m) => m.text)).toContain('You lead the party now.');
  });

  it('a malformed party token is ignored (the guest gets a fresh one)', () => {
    const s = server();
    const c = partySocket(s, 'Cy', { party: 'not a token!' });
    send(s, c, { t: 'party', op: 'create' });
    expect(c.last('party')!.token).toMatch(/^[A-Za-z0-9_-]{16}$/);
  });

  it('making parties and new codes is limited (10 an hour): over the limit it is refused', () => {
    const s = server();
    const c = partySocket(s, 'Spam');
    for (let i = 0; i < 5; i++) {
      send(s, c, { t: 'party', op: 'create' });
      now += 500;
    }
    for (let i = 0; i < 5; i++) {
      send(s, c, { t: 'party', op: 'code' });
      now += 500;
    }
    expect(c.all('denied')).toEqual([]);
    send(s, c, { t: 'party', op: 'code' });
    expect(c.last('denied')).toMatchObject({ code: 'party-limit' });
    send(s, c, { t: 'party', op: 'create' });
    expect(c.last('denied')).toMatchObject({ code: 'party-limit' });
    // An hour later it is allowed again.
    now += 3600_000;
    send(s, c, { t: 'party', op: 'code' });
    expect(c.all('denied').length).toBe(2);
  });

  it('the limit follows the pilot, not the socket: create, leave and reconnect does not reset it', () => {
    const s = server({ accounts: directory });
    // A guest: each new socket of the tab sends the party token it was given.
    let token: string | undefined;
    for (let i = 0; i < 10; i++) {
      const c = partySocket(s, 'Spam', token ? { party: token } : {}, '198.51.100.7');
      send(s, c, { t: 'party', op: 'create' });
      token ??= c.last('party')!.token;
      expect(c.view(), `create ${i + 1}`).toBeTruthy();
      send(s, c, { t: 'party', op: 'leave' });
      s.disconnect(c, now);
      now += 1000;
    }
    const again = partySocket(s, 'Spam', { party: token }, '198.51.100.7');
    send(s, again, { t: 'party', op: 'create' });
    expect(again.last('denied')).toMatchObject({ code: 'party-limit' });
    // A signed-in pilot likewise, by account.
    for (let i = 0; i < 10; i++) {
      const c = partySocket(s, 'x', { token: 'tok-ana' }, `198.51.100.${20 + i}`);
      send(s, c, { t: 'party', op: 'create' });
      s.disconnect(c, now);
    }
    const ana = partySocket(s, 'x', { token: 'tok-ana' }, '198.51.100.99');
    send(s, ana, { t: 'party', op: 'create' });
    expect(ana.last('denied')).toMatchObject({ code: 'party-limit' });
  });

  it('a guest who throws the token away is still held by the per-address limit', () => {
    const s = server();
    let refused = 0;
    for (let i = 0; i < 40; i++) {
      const c = partySocket(s, `Spam${i}`, {}, '198.51.100.8');
      send(s, c, { t: 'party', op: 'create' });
      if (c.last('denied')?.code === 'party-limit') refused++;
      s.disconnect(c, now);
      now += 1000;
    }
    expect(refused).toBe(40 - PARTY_INVITES_PER_ADDRESS_HOUR);
  });
});

describe('party chat', () => {
  function chatParty(extra: Partial<ServerOptions> = {}): { s: GameServer; lead: FakeConn; b: FakeConn; outsider: FakeConn } {
    const { s, lead, code } = withParty(extra);
    const b = partySocket(s, 'Bee');
    send(s, b, { t: 'party', op: 'join', code });
    const outsider = partySocket(s, 'Out');
    send(s, outsider, { t: 'party', op: 'create' });
    return { s, lead, b, outsider };
  }

  it('goes to the party members only, with rude words masked', () => {
    const { s, lead, b, outsider } = chatParty();
    send(s, b, { t: 'party', op: 'chat', text: 'hi  fuck  team\u0000' });
    for (const c of [lead, b]) expect(c.last('partyChat')).toEqual({ t: 'partyChat', from: 'Bee', text: 'hi *** team' });
    expect(outsider.last('partyChat')).toBeUndefined();
  });

  it('has the chat rate limit', () => {
    const { s, lead, b } = chatParty();
    for (let i = 0; i < 5; i++) send(s, b, { t: 'party', op: 'chat', text: `line ${i}` });
    expect(lead.all('partyChat').length).toBe(3);
    expect(b.last('sys')?.text).toMatch(/too fast/);
  });

  it('CHAT=off drops it and the socket is told chat is off', () => {
    const { s, lead, b } = chatParty({ chatOff: true });
    expect(b.last('features')).toEqual({ t: 'features', chat: false });
    send(s, b, { t: 'party', op: 'chat', text: 'hello' });
    expect(lead.last('partyChat')).toBeUndefined();
  });

  it('is not kept, except the last lines inside a report about a party member', () => {
    const reports: ReportRecord[] = [];
    const desk: ModerationDesk = { filter: new TextFilter(), report: (r) => reports.push(r), banOf: () => null, bansVersion: 0, banInForce: () => true };
    const { s, lead, b } = chatParty({ moderation: desk });
    send(s, b, { t: 'party', op: 'chat', text: 'something rude' });
    send(s, lead, { t: 'report', pilot: 'bee', reason: 'chat' });
    expect(lead.last('sys')?.text).toMatch(/Thanks/);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ room: 'P1', mode: 'party', reason: 'chat', reporter: { name: 'Lead' }, target: { name: 'Bee' }, chat: [{ from: 'Bee', text: 'something rude' }] });
    // Only pilots in the party; not yourself.
    send(s, lead, { t: 'report', pilot: 'Out', reason: 'chat' });
    expect(lead.last('denied')).toMatchObject({ code: 'report' });
    send(s, lead, { t: 'report', pilot: 'Lead', reason: 'chat' });
    expect(lead.last('denied')).toMatchObject({ code: 'report' });
  });
});

// Issue #122 (parties 3/6): a party survives drops and tabs. A member whose socket goes stays
// `away` for 5 minutes and is re-attached by account, or by the guest party token in `hello`; a
// leader away 60 s passes the lead on; a newer socket of the same pilot takes the party over
// (the older one gets close code 4000); drain and restart are told.
describe('party survives drops and tabs (#122)', () => {
  /** Lead (a guest, with their party token) and Bee in one party. */
  function pair(extra: Partial<ServerOptions> = {}): { s: GameServer; lead: FakeConn; b: FakeConn; code: string; token: string; leadId: number; beeToken: string } {
    const { s, lead, code } = withParty(extra);
    const b = partySocket(s, 'Bee');
    send(s, b, { t: 'party', op: 'join', code });
    return { s, lead, b, code, token: lead.all('party').find((m) => m.token)!.token!, leadId: lead.view()!.leader, beeToken: b.all('party').find((m) => m.token)!.token! };
  }
  const sysTexts = (c: FakeConn): string[] => c.all('sys').map((m) => m.text);

  it('a guest who drops is kept away, and re-attached by their party token with membership and leadership', () => {
    const { s, lead, b, code, token, leadId } = pair();
    s.disconnect(lead, now);
    expect(b.view()!.members).toEqual([
      { id: leadId, name: 'Lead', away: true, ready: true, state: 'garage' },
      { id: memberId(b, 'Bee'), name: 'Bee', ready: true, state: 'garage' },
    ]);
    expect(b.view()!.leader).toBe(leadId);
    expect(sysTexts(b)).toContain('Lead lost the connection. Their place is kept for 5 minutes.');
    now += 30_000;
    s.update(now);
    const again = partySocket(s, 'Lead', { party: token });
    expect(again.view()).toMatchObject({ code, leader: leadId, you: leadId });
    expect(again.view()!.members.map((m) => m.away ?? false)).toEqual([false, false]);
    expect(b.view()!.members[0]).toEqual({ id: leadId, name: 'Lead', ready: true, state: 'garage' });
    expect(sysTexts(b)).toContain('Lead is back.');
  });

  it('a signed-in pilot is re-attached by account', () => {
    const s = server({ accounts: directory });
    const ana = partySocket(s, 'x', { token: 'tok-ana' });
    send(s, ana, { t: 'party', op: 'create' });
    const code = ana.view()!.code;
    const bo = partySocket(s, 'x', { token: 'tok-bo' });
    send(s, bo, { t: 'party', op: 'join', code });
    s.disconnect(bo, now);
    now += 120_000;
    send(s, ana, { t: 'ping', c: now });
    s.update(now);
    const bo2 = partySocket(s, 'x', { token: 'tok-bo' });
    expect(bo2.view()).toMatchObject({ code, you: 2, leader: 1 });
    expect(names(ana)).toEqual(['Ana', 'Bo']);
  });

  it('a leader away 60 s hands the lead to the longest-tenured connected member', () => {
    const { s, lead, b, token, leadId } = pair();
    const c = partySocket(s, 'Cee');
    send(s, c, { t: 'party', op: 'join', code: b.view()!.code });
    s.disconnect(lead, now);
    now += 59_999;
    s.update(now);
    expect(b.view()!.leader).toBe(leadId);
    now += 1;
    s.update(now);
    expect(b.view()!.leader).toBe(memberId(b, 'Bee'));
    expect(c.view()!.leader).toBe(memberId(c, 'Bee'));
    expect(sysTexts(b)).toContain('Lead is away. You lead the party now.');
    expect(sysTexts(c)).toContain('Lead is away, so Bee leads the party now.');
    // Back within the grace: still in the party, no longer leading.
    const again = partySocket(s, 'Lead', { party: token });
    expect(again.view()).toMatchObject({ you: leadId, leader: memberId(b, 'Bee') });
  });

  it('a leader whose network dies is promoted away from 60 s after they were last heard (by 70 s)', () => {
    const { s, lead, b, leadId } = pair();
    send(s, lead, { t: 'ping', c: now });
    send(s, b, { t: 'ping', c: now });
    // The network dies just after that ping; Bee keeps pinging.
    for (let t = 1; t <= 70; t++) {
      now += 1000;
      if (t % 25 === 0) send(s, b, { t: 'ping', c: now });
      s.update(now);
      if (t === 59) expect(b.view()!.leader).toBe(leadId);
    }
    expect(lead.closed).toBeTruthy();
    expect(b.view()!.leader).toBe(memberId(b, 'Bee'));
  });

  it('past 5 minutes away the member is removed; coming back after that finds no party', () => {
    const { s, lead, b, beeToken } = pair();
    s.disconnect(b, now);
    now += 299_999;
    send(s, lead, { t: 'ping', c: now });
    s.update(now);
    expect(names(lead)).toEqual(['Lead', 'Bee']);
    now += 1;
    s.update(now);
    expect(names(lead)).toEqual(['Lead']);
    expect(sysTexts(lead)).toContain('Bee was away too long and left the party.');
    const late = partySocket(s, 'Bee', { party: beeToken });
    expect(late.view()).toBeNull();
  });

  it('a party whose members are all away lasts the grace, then ends', () => {
    const { s, lead, b, code } = pair();
    s.disconnect(lead, now);
    s.disconnect(b, now);
    expect((s.status() as { parties: number }).parties).toBe(1);
    now += 300_000;
    s.update(now);
    expect((s.status() as { parties: number }).parties).toBe(0);
    expect(logs).toContain('[party P1] disbanded');
    const c = partySocket(s, 'Cee');
    send(s, c, { t: 'party', op: 'join', code });
    expect(c.last('denied')).toMatchObject({ code: 'party-code' });
  });

  it('the leader can still remove a member who is away', () => {
    const { s, lead, b } = pair();
    s.disconnect(b, now);
    send(s, lead, { t: 'party', op: 'kick', member: memberId(lead, 'Bee') });
    expect(names(lead)).toEqual(['Lead']);
  });

  it('a newer socket of the same pilot takes the party over; the older one is told and closed with 4000', () => {
    const { s, lead, b, token, leadId } = pair();
    const tab2 = partySocket(s, 'Lead', { party: token });
    expect(tab2.view()).toMatchObject({ you: leadId, leader: leadId });
    expect(lead.last('party')).toMatchObject({ view: null, why: 'Your party is now open in another tab or device' });
    expect(lead.closed?.code).toBe(4000);
    expect(names(b)).toEqual(['Lead', 'Bee']);
    expect(b.view()!.members[0]!.away).toBeUndefined();
    // Account pilots likewise: a second party socket takes over (no longer refused).
    const s2 = server({ accounts: directory });
    const one = partySocket(s2, 'x', { token: 'tok-ana' });
    const two = partySocket(s2, 'x', { token: 'tok-ana' });
    expect(two.closed).toBeNull();
    expect(one.closed?.code).toBe(4000);
  });

  it('every party hello carries the server boot id: the same within a run, new after a restart', () => {
    const s = server();
    const a = partySocket(s, 'A');
    const b = partySocket(s, 'B');
    const boot = a.last('party')!.boot;
    expect(boot).toMatch(/^[A-Za-z0-9_-]{8,}$/);
    expect(b.last('party')!.boot).toBe(boot);
    const restarted = server();
    expect(partySocket(restarted, 'A').last('party')!.boot).not.toBe(boot);
  });

  it('draining tells party members their party ends with the restart; drained, the party socket goes with 1012', () => {
    const { s, lead, b } = pair();
    s.drain(now);
    for (const c of [lead, b]) expect(sysTexts(c)).toContain('The server will restart for an update soon: your party will end then');
    s.update(now);
    expect(lead.last('error')).toMatchObject({ code: 'updating' });
    expect(lead.closed?.code).toBe(1012);
  });

  it('a restart tells party sockets the server is restarting (1012)', () => {
    const { s, lead } = pair();
    s.shutdown();
    expect(lead.last('error')).toMatchObject({ code: 'restarting' });
    expect(lead.closed?.code).toBe(1012);
  });

  it('a banned pilot is taken out of the party at once, not kept away', () => {
    let banned = false;
    const desk: ModerationDesk = {
      filter: new TextFilter(),
      report: () => undefined,
      banOf: (p) => (banned && p.name === 'Bee' ? { id: 'b1', account: null, name: 'Bee', until: null, created: 0 } : null),
      get bansVersion() {
        return banned ? 1 : 0;
      },
      banInForce: () => true,
    };
    const { s, lead, b } = pair({ moderation: desk });
    banned = true;
    s.update(now);
    expect(b.closed).toBeTruthy();
    expect(names(lead)).toEqual(['Lead']);
  });
});
