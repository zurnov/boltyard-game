// Issue #125 (parties 6/6, "invite friends and join a friend"; design on #27, 3.6-3.9): through
// GameServer with fake sockets, on a real account store in a temp DATA_DIR (friends, blocks and the
// invite switch come from it, as in production). An invite arrives on the friend's garage socket
// and Join puts them in the party; the invite switch and blocks drop invites silently; an expired
// invite reads expired; Join from presence seats you in the friend's party and then in their
// lobby; accepting during a battle waits for the battle's end. The pure rules are in
// tests/partyInvite.test.ts and tests/friendJoin.test.ts.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Accounts, type ApiResponse } from '../server/accounts';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';
import { reportLoaded } from './helpers';

beforeAll(async () => {
  await initPhysics();
});

const dirs: string[] = [];
const stores: Accounts[] = [];
afterEach(() => {
  for (const s of stores.splice(0)) s.close();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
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
  all<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }>[] {
    return this.sent.map((s) => JSON.parse(s) as ServerMessage).filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t);
  }
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.all(t).pop();
  }
}

const clock = 1_800_000_000_000;
let now = 1000;

async function world(lobbySeconds = 20): Promise<{ a: Accounts; s: GameServer }> {
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-invite-'));
  dirs.push(dir);
  let s: GameServer | null = null;
  const a = await Accounts.open({ dir, log: () => undefined, now: () => clock, watch: false, maxAccounts: 100, socialChanged: (ids) => s?.socialChanged(ids) });
  if (!a) throw new Error('store did not open');
  stores.push(a);
  now = 1000;
  s = new GameServer({ lobbySeconds, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, accounts: a });
  return { a, s };
}

interface Pilot {
  name: string;
  token: string;
  id: string;
}
let ipN = 0;
async function pilot(a: Accounts, name: string): Promise<Pilot> {
  const r = await a.handle({ method: 'POST', path: '/api/account/create', ip: `198.51.100.${++ipN % 250}`, body: { name } });
  if (r.status !== 200) throw new Error(`create ${name}: ${JSON.stringify(r.body)}`);
  const token = String(r.body.token);
  return { name, token, id: a.authToken(token)!.id };
}
const call = (a: Accounts, token: string, method: string, path: string, body?: unknown): Promise<ApiResponse> => a.handle({ method, path, ip: '203.0.113.7', auth: `Bearer ${token}`, body });
async function befriend(a: Accounts, x: Pilot, y: Pilot): Promise<void> {
  expect((await call(a, x.token, 'POST', '/api/friends/request', { name: y.name })).status).toBe(200);
  expect((await call(a, y.token, 'POST', '/api/friends/answer', { id: x.id, accept: true })).status).toBe(200);
}

const send = (s: GameServer, c: FakeConn, m: unknown): void => s.message(c, JSON.stringify(m), false, now);
function garage(s: GameServer, p: Pilot): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name: p.name, idle: true, token: p.token });
  return c;
}
function play(s: GameServer, p: Pilot): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name: p.name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3, token: p.token });
  return c;
}
/** Server time passes in small steps (presence flushes, invites expire); `alive` keep pinging. */
async function run(s: GameServer, ms: number, alive: FakeConn[] = []): Promise<void> {
  const end = now + ms;
  while (now < end) {
    now += 50;
    s.update(now);
    reportLoaded(s, now);
    for (const c of alive) if (!c.closed && now % 1000 < 50) send(s, c, { t: 'ping', c: now });
    await Promise.resolve();
  }
}
const members = (c: FakeConn): string[] => (c.last('party')?.view?.members ?? []).map((m) => m.name);

describe('a friend invite (issue #125)', () => {
  it('arrives as a partyInvite on the friend\'s garage socket, and their Join puts them in the party', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    await befriend(a, ana, bo);
    const anaG = garage(s, ana);
    const boG = garage(s, bo);
    // Ana has no party yet: inviting makes one (she leads it).
    send(s, anaG, { t: 'party', op: 'invite', account: bo.id });
    expect(anaG.last('inviteSent')).toEqual({ t: 'inviteSent', account: bo.id });
    expect(members(anaG)).toEqual(['Ana']);
    const inv = boG.last('partyInvite');
    expect(inv).toEqual({ t: 'partyInvite', id: 1, kind: 'invite', from: 'Ana', size: 1, max: 5, expires: 60_000 });
    send(s, boG, { t: 'party', op: 'answer', invite: inv!.id, accept: true });
    expect(members(boG)).toEqual(['Ana', 'Bolt']);
    expect(members(anaG)).toEqual(['Ana', 'Bolt']);
    expect(boG.last('party')!.view!.leader).toBe(anaG.last('party')!.view!.you);
  });

  it('an invite not answered within 60 s reads "expired"; answering it then changes nothing', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    await befriend(a, ana, bo);
    const anaG = garage(s, ana);
    const boG = garage(s, bo);
    send(s, anaG, { t: 'party', op: 'invite', account: bo.id });
    const id = boG.last('partyInvite')!.id;
    await run(s, 59_900, [anaG, boG]);
    expect(boG.last('partyInviteGone')).toBeUndefined();
    await run(s, 200, [anaG, boG]);
    expect(boG.last('partyInviteGone')).toEqual({ t: 'partyInviteGone', id, why: 'expired' });
    send(s, boG, { t: 'party', op: 'answer', invite: id, accept: true });
    expect(boG.all('partyInviteGone').length).toBe(2);
    expect(members(anaG)).toEqual(['Ana']);
    expect(boG.last('party')?.view ?? null).toBeNull();
  });

  it('the invites switch Nobody, a block either way and a pilot who is no friend drop invites silently ("sent" all the same); a code still works', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    const cy = await pilot(a, 'Cyra');
    const dee = await pilot(a, 'Deena');
    await befriend(a, ana, bo);
    await befriend(a, ana, cy);
    const anaG = garage(s, ana);
    const boG = garage(s, bo);
    const cyG = garage(s, cy);
    const deeG = garage(s, dee);
    expect((await call(a, bo.token, 'POST', '/api/friends/settings', { invites: 'nobody' })).status).toBe(200);
    expect((await call(a, cy.token, 'POST', '/api/friends/block', { name: 'Ana' })).status).toBe(200);
    for (const target of [bo, cy, dee]) {
      send(s, anaG, { t: 'party', op: 'invite', account: target.id });
      expect(anaG.last('inviteSent')).toEqual({ t: 'inviteSent', account: target.id });
    }
    expect(anaG.last('denied')).toBeUndefined();
    for (const c of [boG, cyG, deeG]) expect(c.last('partyInvite')).toBeUndefined();
    // Bolt (invites: Nobody) still joins by the code.
    send(s, boG, { t: 'party', op: 'join', code: anaG.last('party')!.view!.code });
    expect(members(anaG)).toEqual(['Ana', 'Bolt']);
    // Bolt is in the party now: inviting him again is refused as pointless.
    expect((await call(a, bo.token, 'POST', '/api/friends/settings', { invites: 'friends' })).status).toBe(200);
    send(s, anaG, { t: 'party', op: 'invite', account: bo.id });
    expect(anaG.last('denied')?.message).toMatch(/already in your party/);
  });

  it('a member who blocked a pilot keeps them out: another member\'s invite is dropped, and an earlier invite cannot be accepted', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    const cy = await pilot(a, 'Cyra');
    await befriend(a, ana, bo);
    await befriend(a, ana, cy);
    await befriend(a, bo, cy);
    const anaG = garage(s, ana);
    const boG = garage(s, bo);
    const cyG = garage(s, cy);
    send(s, anaG, { t: 'party', op: 'invite', account: cy.id });
    const early = cyG.last('partyInvite')!.id;
    send(s, boG, { t: 'party', op: 'join', code: anaG.last('party')!.view!.code });
    // Bolt (a member, not the inviter) blocks Cyra; the block ends their friendship only.
    expect((await call(a, bo.token, 'POST', '/api/friends/block', { name: 'Cyra' })).status).toBe(200);
    send(s, cyG, { t: 'party', op: 'answer', invite: early, accept: true });
    expect(cyG.last('denied')?.code).toBe('party');
    expect(members(anaG)).toEqual(['Ana', 'Bolt']);
    await run(s, 31_000, [anaG, boG, cyG]);
    send(s, anaG, { t: 'party', op: 'invite', account: cy.id });
    expect(anaG.last('inviteSent')).toEqual({ t: 'inviteSent', account: cy.id });
    expect(cyG.all('partyInvite').length).toBe(1);
  });

  it('an invite refused by a limit leaves no party behind', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    await befriend(a, ana, bo);
    const anaG = garage(s, ana);
    garage(s, bo);
    send(s, anaG, { t: 'party', op: 'invite', account: bo.id });
    send(s, anaG, { t: 'party', op: 'leave' });
    send(s, anaG, { t: 'party', op: 'invite', account: bo.id });
    expect(anaG.last('denied')?.code).toBe('party-limit');
    expect(anaG.last('party')?.view ?? null).toBeNull();
  });

  it('the invite is withdrawn when the party fills', async () => {
    const { a, s } = await world();
    const ps = await Promise.all(['Ana', 'Bolt', 'Cyra', 'Deena', 'Eko', 'Fynn'].map((n) => pilot(a, n)));
    const [ana, bo] = ps as [Pilot, Pilot];
    await befriend(a, ana, bo);
    const anaG = garage(s, ana);
    const boG = garage(s, bo);
    send(s, anaG, { t: 'party', op: 'invite', account: bo.id });
    const id = boG.last('partyInvite')!.id;
    const code = anaG.last('party')!.view!.code;
    for (const p of ps.slice(2)) send(s, garage(s, p), { t: 'party', op: 'join', code });
    expect(members(anaG).length).toBe(5);
    await run(s, 1100, [anaG, boG]);
    expect(boG.last('partyInviteGone')).toEqual({ t: 'partyInviteGone', id, why: 'full' });
  });
});

describe('Join from the Friends panel (issue #125)', () => {
  it("seats you in the friend's party (made for them when they had none), then with it in its lobby", async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    await befriend(a, ana, bo);
    const anaG = garage(s, ana);
    const boG = garage(s, bo);
    await run(s, 1100, [anaG, boG]);
    // Bolt alone in the garage: Ana's Join makes him a party (he leads it) and seats her in it.
    send(s, anaG, { t: 'party', op: 'joinFriend', account: bo.id });
    expect(members(boG)).toEqual(['Bolt', 'Ana']);
    expect(boG.last('party')!.view!.leader).toBe(boG.last('party')!.view!.you);
    // Ana leaves; Bolt (leader of his party of one) opens an unlisted custom lobby and Cyra joins
    // the party by its code; Ana's Join puts her in the party and calls her into its room; her
    // online panel's `quick` seats her there.
    send(s, anaG, { t: 'party', op: 'leave' });
    const boP = play(s, bo);
    send(s, boP, { t: 'create', settings: { listed: false } });
    const room = boP.last('lobby')!.lobby.room;
    send(s, garage(s, await pilot(a, 'Cyra')), { t: 'party', op: 'join', code: boG.last('party')!.view!.code });
    await run(s, 1100, [anaG, boG, boP]);
    send(s, anaG, { t: 'party', op: 'joinFriend', account: bo.id });
    expect(members(anaG)).toEqual(['Bolt', 'Cyra', 'Ana']);
    expect(anaG.last('partyQueue')).toEqual({ t: 'partyQueue', by: 'Bolt', kind: 'join' });
    const anaP = play(s, ana);
    send(s, anaP, { t: 'quick' });
    expect(anaP.last('lobby')?.lobby.room).toBe(room);
  });

  it('is refused for an invite-only party (Ask to join goes to its leader instead), and for a pilot who blocked you', async () => {
    const { a, s } = await world();
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    const cy = await pilot(a, 'Cyra');
    await befriend(a, ana, bo);
    await befriend(a, cy, bo);
    const anaG = garage(s, ana);
    const boG = garage(s, bo);
    const cyG = garage(s, cy);
    send(s, boG, { t: 'party', op: 'create' });
    send(s, boG, { t: 'party', op: 'open', open: false });
    expect(boG.last('party')!.view!.open).toBe(false);
    await run(s, 1100, [anaG, boG, cyG]);
    send(s, anaG, { t: 'party', op: 'joinFriend', account: bo.id });
    expect(anaG.last('denied')?.code).toBe('party');
    expect(members(boG)).toEqual(['Bolt']);
    send(s, anaG, { t: 'party', op: 'ask', account: bo.id });
    expect(anaG.last('inviteSent')).toEqual({ t: 'inviteSent', account: bo.id });
    const ask = boG.last('partyInvite')!;
    expect(ask).toMatchObject({ kind: 'ask', from: 'Ana', size: 1 });
    send(s, boG, { t: 'party', op: 'answer', invite: ask.id, accept: true });
    expect(members(boG)).toEqual(['Bolt', 'Ana']);
    // Open again; Cyra blocked by Bolt: her Join is refused, the party unchanged.
    send(s, boG, { t: 'party', op: 'open', open: true });
    expect((await call(a, bo.token, 'POST', '/api/friends/block', { name: 'Cyra' })).status).toBe(200);
    await run(s, 1100, [anaG, boG, cyG]);
    send(s, cyG, { t: 'party', op: 'joinFriend', account: bo.id });
    expect(cyG.last('denied')?.code).toBe('party');
    expect(members(boG)).toEqual(['Bolt', 'Ana']);
  });
});

describe('a party that starts a match (issue #125)', () => {
  it('withdraws the invites out then ("started"); an ask to its leader stays, and an invite sent while it plays is not withdrawn', async () => {
    const { a, s } = await world(1);
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    const cy = await pilot(a, 'Cyra');
    await befriend(a, ana, bo);
    await befriend(a, ana, cy);
    const anaG = garage(s, ana);
    const boG = garage(s, bo);
    const cyG = garage(s, cy);
    send(s, anaG, { t: 'party', op: 'invite', account: bo.id });
    const id = boG.last('partyInvite')!.id;
    send(s, anaG, { t: 'party', op: 'open', open: false });
    await run(s, 1100, [anaG, boG, cyG]);
    send(s, cyG, { t: 'party', op: 'ask', account: ana.id });
    expect(anaG.last('partyInvite')).toMatchObject({ kind: 'ask', from: 'Cyra' });
    // Ana, alone in her party, plays quick: her match starts.
    const anaP = play(s, ana);
    send(s, anaP, { t: 'quick' });
    const room = anaP.last('lobby')!.lobby.room;
    await run(s, 2500, [anaG, boG, cyG, anaP]);
    expect(s.rooms.get(room)?.state).toBe('running');
    expect(boG.last('partyInviteGone')).toEqual({ t: 'partyInviteGone', id, why: 'started' });
    expect(anaG.last('partyInviteGone')).toBeUndefined();
    await run(s, 30_000, [anaG, boG, cyG, anaP]);
    // Back in the garage socket, Ana invites again while her match runs: it stays.
    send(s, anaG, { t: 'party', op: 'invite', account: bo.id });
    const again = boG.last('partyInvite')!.id;
    await run(s, 1100, [anaG, boG, cyG, anaP]);
    expect(boG.all('partyInviteGone').map((g) => g.id)).toEqual([id]);
    expect(again).not.toBe(id);
  }, 60_000);
});

describe('accepting during a battle (issue #125)', () => {
  it('waits for the end of the battle, then seats the pilot in the party', async () => {
    const { a, s } = await world(1);
    const ana = await pilot(a, 'Ana');
    const bo = await pilot(a, 'Bolt');
    await befriend(a, ana, bo);
    const anaG = garage(s, ana);
    const boG = garage(s, bo);
    const boP = play(s, bo);
    send(s, boP, { t: 'quick' });
    const room = boP.last('lobby')!.lobby.room;
    await run(s, 1500, [anaG, boG, boP]);
    expect(s.rooms.get(room)?.state).toBe('running');
    send(s, anaG, { t: 'party', op: 'invite', account: bo.id });
    const id = boG.last('partyInvite')!.id;
    send(s, boG, { t: 'party', op: 'answer', invite: id, accept: true });
    expect(boG.last('partyInviteGone')).toEqual({ t: 'partyInviteGone', id, why: 'queued' });
    expect(members(anaG)).toEqual(['Ana']);
    // The battle ends: Bolt is in Ana's party.
    const r = s.rooms.get(room)!;
    r.world!.mode.state.phase = 'active';
    r.world!.mode.state.timer = 0.05;
    for (let i = 0; i < 40 && s.rooms.get(room)?.state === 'running'; i++) await run(s, 160, [anaG, boG, boP]);
    await run(s, 200, [anaG, boG, boP]);
    expect(members(anaG)).toEqual(['Ana', 'Bolt']);
  }, 60_000);
});
