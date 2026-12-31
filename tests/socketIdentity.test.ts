// Issue #31: the game socket is bound to the signed-in pilot account. `hello` may carry the
// session token the accounts API issued; the server (GameServer + Accounts) then takes the
// pilot's name and level from the account record, not from what the client says. Guests can
// still play, but never under a registered pilot name. Fake sockets, a real account store on a
// temp folder, no network.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Accounts, TOKEN_IDLE_MS } from '../server/accounts';
import type { Conn } from '../server/Client';
import { GameServer, type ServerOptions } from '../server/GameServer';
import { defaultProfile } from '../src/client/profile/model';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import type { LobbyView, SeatView } from '../src/shared/net/lobby';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';
import { reportLoaded } from './helpers';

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
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.messages()
      .filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t)
      .pop();
  }
}

const dirs: string[] = [];
const stores: Accounts[] = [];
afterEach(async () => {
  for (const s of stores.splice(0)) {
    await s.flush();
    s.close();
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

let now = 1000;
const logs: string[] = [];

/** The account store's clock (token expiry). */
let clock = 1_800_000_000_000;

async function openAccounts(): Promise<Accounts> {
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-sock-'));
  dirs.push(dir);
  const a = await Accounts.open({ dir, log: () => undefined, watch: false, now: () => clock });
  if (!a) throw new Error('account store did not open');
  stores.push(a);
  return a;
}

/** A pilot account with this much XP; returns its session token. */
async function account(a: Accounts, name: string, xp = 0): Promise<string> {
  const profile = { ...defaultProfile(), xp };
  const r = await a.handle({ method: 'POST', path: '/api/account/create', ip: `198.51.100.${Math.floor(Math.random() * 200)}`, body: { name, profile } });
  if (r.status !== 200) throw new Error(`create ${name}: ${JSON.stringify(r.body)}`);
  return r.body.token as string;
}

function server(extra: Partial<ServerOptions> = {}): GameServer {
  now = 1000;
  logs.length = 0;
  return new GameServer({ lobbySeconds: 5, log: (s) => logs.push(s), mode: 'tdm', map: 'foundry2', random: () => 0.42, ...extra });
}

/** Connect and say hello (with the extra fields); then press Quick play if still connected. */
function enter(s: GameServer, name: string, extra: Record<string, unknown> = {}): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 30, ...extra }), false, now);
  if (!c.closed) s.message(c, JSON.stringify({ t: 'quick' }), false, now);
  return c;
}

type Human = Extract<SeatView, { kind: 'human' }>;
const seats = (l: LobbyView | undefined): Human[] => (l ? [...l.teams.red, ...l.teams.blue].filter((x): x is Human => x.kind === 'human') : []);
const me = (c: FakeConn): Human | undefined => {
  const l = c.last('lobby')?.lobby;
  return seats(l).find((x) => x.id === l?.you);
};

describe('hello binds the socket to the signed-in account (issue #31)', () => {
  it('with a valid token the pilot flies under the account name and the level its progress earned, whatever hello says', async () => {
    const a = await openAccounts();
    const token = await account(a, 'Wrench', 4000); // 4000 XP = level 7
    const s = server({ accounts: a });
    const c = enter(s, 'Impostor', { token });
    expect(c.closed).toBeNull();
    expect(me(c)).toMatchObject({ name: 'Wrench', level: 7, verified: true });
  });

  it('a guest cannot appear under a registered pilot name in any casing: they fly as Guest-<name> and are told why', async () => {
    const a = await openAccounts();
    await account(a, 'Wrench');
    const s = server({ accounts: a });
    for (const typed of ['Wrench', 'wRENCH', '  WRENCH ', 'ＷＲＥＮＣＨ']) {
      const c = enter(s, typed);
      expect(c.closed).toBeNull();
      const seat = me(c)!;
      expect(seat.name.toLowerCase()).not.toBe('wrench');
      expect(seat.name).toBe(`Guest-${typed.trim()}`);
      expect(seat.verified).toBe(false);
      expect(c.last('sys')?.text).toMatch(/registered pilot/);
    }
  });

  it('a guest with a free name keeps it, marked as a guest; with no accounts nobody is marked', async () => {
    const a = await openAccounts();
    await account(a, 'Wrench');
    const withAccounts = enter(server({ accounts: a }), 'Sprocket');
    expect(me(withAccounts)).toMatchObject({ name: 'Sprocket', level: 30, verified: false });
    const plain = enter(server(), 'Wrench');
    expect(me(plain)).toMatchObject({ name: 'Wrench', level: 30 });
    expect(me(plain)!.verified).toBeUndefined();
  });

  it('an invalid or expired token joins as a guest under the name sent, with a readable line saying so', async () => {
    const a = await openAccounts();
    const token = await account(a, 'Wrench', 4000);
    const s = server({ accounts: a });
    const forged = enter(s, 'Sprocket', { token: 'A'.repeat(43) });
    expect(forged.closed).toBeNull();
    expect(me(forged)).toMatchObject({ name: 'Sprocket', level: 30, verified: false });
    expect(forged.last('sys')?.text).toMatch(/sign.?in/i);
    clock += TOKEN_IDLE_MS + 1;
    const expired = enter(s, 'Wrench', { token });
    expect(expired.closed).toBeNull();
    expect(me(expired)).toMatchObject({ name: 'Guest-Wrench', verified: false });
    expect(expired.last('sys')?.text).toMatch(/sign.?in/i);
  });

  it('ACCOUNTS_REQUIRED: no token, or an invalid one, is refused with a readable message; a valid one plays', async () => {
    const a = await openAccounts();
    const token = await account(a, 'Wrench');
    const s = server({ accounts: a, accountsRequired: true });
    const none = enter(s, 'Sprocket');
    expect(none.closed).not.toBeNull();
    expect(none.last('error')?.message).toMatch(/account/i);
    const bad = enter(s, 'Sprocket', { token: 'not a token' });
    expect(bad.closed).not.toBeNull();
    expect(bad.last('error')?.message).toMatch(/sign.?in/i);
    const ok = enter(s, 'whatever', { token });
    expect(ok.closed).toBeNull();
    expect(me(ok)).toMatchObject({ name: 'Wrench', verified: true });
    // Accounts required but the store is off (DATA_DIR not writable): nobody gets in as a guest.
    const off = enter(server({ accountsRequired: true }), 'Sprocket', { token });
    expect(off.closed).not.toBeNull();
    expect(off.last('error')?.message).toMatch(/account/i);
  });

  it('one account flies one robot: a second socket with the same token is refused while the first is connected, and gets in once it is gone', async () => {
    const a = await openAccounts();
    const token = await account(a, 'Wrench');
    const s = server({ accounts: a });
    const first = enter(s, 'x', { token });
    const second = enter(s, 'y', { token });
    expect(second.closed).not.toBeNull();
    expect(second.last('error')?.message).toMatch(/already/i);
    expect(first.closed).toBeNull();
    expect(me(first)).toMatchObject({ name: 'Wrench', verified: true });
    s.disconnect(first, now);
    const third = enter(s, 'z', { token });
    expect(third.closed).toBeNull();
    expect(me(third)).toMatchObject({ name: 'Wrench', verified: true });
  });

  it('telemetry names the account by its id, never the token; neither the log nor any record holds the token', async () => {
    const a = await openAccounts();
    const token = await account(a, 'Wrench');
    const id = a.authToken(token)!.id;
    const records: Record<string, unknown>[] = [];
    const s = server({ accounts: a, telemetry: (r) => records.push(r), lobbySeconds: 1 });
    const pilot = enter(s, 'x', { token });
    const guest = enter(s, 'Sprocket');
    for (let t = 0; t < 1500; t += 16) {
      now += 16;
      s.update(now);
      reportLoaded(s, now);
      if (t % 1000 < 16) for (const c of [pilot, guest]) s.message(c, JSON.stringify({ t: 'ping', c: now }), false, now);
      await Promise.resolve();
    }
    expect(pilot.last('start')).toBeTruthy();
    for (const c of [pilot, guest]) s.message(c, JSON.stringify({ t: 'stat', k: 'client', d: { build: 'ab12cd3', cores: 8 } }), false, now);
    const client = records.filter((r) => r.kind === 'client');
    expect(client).toEqual([expect.objectContaining({ pilot: 'Wrench', account: id }), expect.objectContaining({ pilot: 'Sprocket' })]);
    expect(client[1]).not.toHaveProperty('account');
    expect(records.find((r) => r.kind === 'match' && r.event === 'start')).toMatchObject({ humans: ['Wrench', 'Sprocket'], accounts: [id, null] });
    // the start config marks who is verified (the scoreboard's ✓)
    expect(pilot.last('start')!.config.verified).toEqual([true, false]);
    expect(JSON.stringify(records)).not.toContain(token);
    expect(logs.join('\n')).not.toContain(token);
  });
});
