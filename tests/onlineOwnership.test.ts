// Issue #37: online, a signed-in pilot flies only what their account owns. GameServer checks
// the robot in `hello` and in later `loadout` messages against the account's progress on the
// server: a part the account does not own, or an upgrade above its own, is refused with a
// readable message. Guests play as before and are shown unverified. Fake sockets, a real
// account store on a temp folder.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Accounts } from '../server/accounts';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import type { LobbyView, SeatView } from '../src/shared/net/lobby';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import type { Loadout } from '../src/shared/types';
import { initPhysics } from '../src/sim/physics';

beforeAll(async () => {
  await initPhysics();
});

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  bufferedAmount = 0;
  readonly ip = '203.0.113.30';
  send(s: string): void {
    this.sent.push(s);
  }
  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.sent
      .map((s) => JSON.parse(s) as ServerMessage)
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

async function setup(): Promise<{ s: GameServer; token: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-own-'));
  dirs.push(dir);
  const a = await Accounts.open({ dir, log: () => undefined, watch: false });
  if (!a) throw new Error('account store did not open');
  stores.push(a);
  // A fresh account: it owns exactly the starter robot (Patch) and no upgrades.
  const r = await a.handle({ method: 'POST', path: '/api/account/create', ip: '198.51.100.30', body: { name: 'Wrench' } });
  const s = new GameServer({ lobbySeconds: 5, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, accounts: a });
  return { s, token: String(r.body.token) };
}

const patch = (): Loadout => cloneLoadout(STARTER_LOADOUT);
/** Patch with a Ping device the account does not own instead of its second (empty) device slot. */
const withPing = (): Loadout => ({ ...patch(), devices: [STARTER_LOADOUT.devices[0] ?? null, 'ping'] });

function hello(s: GameServer, loadout: Loadout, token?: string): FakeConn {
  const c = new FakeConn();
  s.connect(c, 1000);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'Wrench', loadout, level: 30, ...(token ? { token } : {}) }), false, 1000);
  return c;
}

type Human = Extract<SeatView, { kind: 'human' }>;
const mySeat = (c: FakeConn): Human | undefined => {
  const l: LobbyView | undefined = c.last('lobby')?.lobby;
  return l ? [...l.teams.red, ...l.teams.blue].find((x): x is Human => x.kind === 'human' && x.id === l.you) : undefined;
};

describe('online robots are checked against the account (issue #37)', () => {
  it('an account pilot flying the robot it owns joins as before', async () => {
    const { s, token } = await setup();
    const c = hello(s, patch(), token);
    expect(c.closed).toBeNull();
    s.message(c, JSON.stringify({ t: 'quick' }), false, 1000);
    expect(mySeat(c)).toMatchObject({ name: 'Wrench', verified: true });
  });

  it('a part the account does not own is refused with a message naming it', async () => {
    const { s, token } = await setup();
    const c = hello(s, withPing(), token);
    expect(c.closed).not.toBeNull();
    const e = c.last('error');
    expect(e?.code).toBe('not-owned');
    expect(e?.message).toMatch(/does not own: Ping/);
    expect(e?.message).toMatch(/Saved/);
  });

  it('an upgrade above the account\'s own is refused', async () => {
    const { s, token } = await setup();
    const c = hello(s, { ...patch(), upgrades: { rivet: 3 } }, token);
    expect(c.last('error')?.message).toMatch(/Rivet at level 3 \(yours is 0\)/);
  });

  it('a later robot change (loadout message) with an unowned part is refused; the robot stays', async () => {
    const { s, token } = await setup();
    const c = hello(s, patch(), token);
    s.message(c, JSON.stringify({ t: 'quick' }), false, 1000);
    s.message(c, JSON.stringify({ t: 'loadout', loadout: withPing() }), false, 1500);
    expect(c.closed).toBeNull();
    expect(c.last('denied')).toMatchObject({ code: 'not-owned' });
    expect(mySeat(c)?.robot?.look.devices).toEqual(patch().devices);
  });

  it('guests are not checked (as before) and show as unverified', async () => {
    const { s } = await setup();
    const c = hello(s, withPing());
    expect(c.closed).toBeNull();
    s.message(c, JSON.stringify({ t: 'quick' }), false, 1000);
    expect(mySeat(c)?.verified).toBe(false);
  });
});
