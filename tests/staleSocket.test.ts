// Issue #127: a signed-in pilot whose network dropped gets back in. The server still holds the
// dead socket (it is dropped only after SILENT_TIMEOUT_MS of silence), so a new play socket of the
// same account replaces it (close 4000 'replaced') when it has been silent past STALE_SOCKET_MS,
// or when the new hello carries the resume token of the robot it flies; a live second tab is still
// refused. A lobby whose last player dropped (not left) is held open for EMPTY_LOBBY_HOLD_MS so the
// reconnect finds it; a drain still closes it. Fake sockets, a real account store on a temp folder.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Accounts } from '../server/accounts';
import type { Conn } from '../server/Client';
import { GameServer, SILENT_TIMEOUT_MS, type ServerOptions } from '../server/GameServer';
import { defaultProfile } from '../src/client/profile/model';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import type { LobbyView, SeatView } from '../src/shared/net/lobby';
import { PROTOCOL_VERSION, SEAT_REPLACED_CLOSE, SEAT_REPLACED_CODE, type ServerMessage } from '../src/shared/net/protocol';
import { EMPTY_LOBBY_HOLD_MS, STALE_SOCKET_MS } from '../src/shared/net/seats';
import { initPhysics } from '../src/sim/physics';
import { reportLoaded } from './helpers';

beforeAll(async () => {
  await initPhysics();
});

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  bufferedAmount = 0;
  readonly ip = '203.0.113.9';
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

async function openAccounts(): Promise<Accounts> {
  const dir = mkdtempSync(join(tmpdir(), 'boltyard-stale-'));
  dirs.push(dir);
  const a = await Accounts.open({ dir, log: () => undefined, watch: false, now: () => 1_800_000_000_000 });
  if (!a) throw new Error('account store did not open');
  stores.push(a);
  return a;
}

/** A pilot account; returns its session token. */
async function account(a: Accounts, name: string): Promise<string> {
  const r = await a.handle({ method: 'POST', path: '/api/account/create', ip: `198.51.100.${Math.floor(Math.random() * 200)}`, body: { name, profile: defaultProfile() } });
  if (r.status !== 200) throw new Error(`create ${name}: ${JSON.stringify(r.body)}`);
  return r.body.token as string;
}

function server(extra: Partial<ServerOptions> = {}): GameServer {
  now = 1000;
  return new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, ...extra });
}

/** Connect and say hello (with the extra fields). */
function hello(s: GameServer, name: string, extra: Record<string, unknown> = {}): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3, ...extra }), false, now);
  return c;
}
const send = (s: GameServer, c: FakeConn, m: Record<string, unknown>): void => s.message(c, JSON.stringify(m), false, now);

/** Advance fake time in small steps; `alive` ping every second (as a live tab does every 2 s); every page in a match reports `loaded`. */
async function run(s: GameServer, ms: number, alive: FakeConn[] = []): Promise<void> {
  const end = now + ms;
  while (now < end) {
    now += 16;
    s.update(now);
    reportLoaded(s, now);
    for (const c of alive) if (!c.closed && now % 1000 < 16) send(s, c, { t: 'ping', c: now });
    await Promise.resolve();
  }
}

type Human = Extract<SeatView, { kind: 'human' }>;
const seats = (l: LobbyView | undefined): Human[] => (l ? [...l.teams.red, ...l.teams.blue].filter((x): x is Human => x.kind === 'human') : []);

describe('a lobby whose last player dropped is held open briefly (issue #127)', () => {
  /** Sprocket alone in a custom lobby; returns the server, the socket and the room code. */
  function solo(extra: Partial<ServerOptions> = {}): { s: GameServer; c: FakeConn; room: string } {
    const s = server(extra);
    const c = hello(s, 'Sprocket');
    send(s, c, { t: 'create', settings: { teamSize: 2, mode: 'bombs' } });
    return { s, c, room: c.last('lobby')!.lobby.room };
  }

  it('a solo seated player whose socket drops finds the same lobby, with its settings, on reconnecting 11 s later', async () => {
    const { s, c, room } = solo();
    await run(s, 2000, [c]);
    s.disconnect(c, now);
    await run(s, 11_000);
    expect(s.rooms.get(room)?.state).toBe('lobby');
    const back = hello(s, 'Sprocket');
    send(s, back, { t: 'join', room });
    const l = back.last('lobby')!.lobby;
    expect(l.room).toBe(room);
    expect(l.settings).toMatchObject({ teamSize: 2, mode: 'bombs' });
    expect(l.host).toBe(l.you);
  });

  it('nobody back within EMPTY_LOBBY_HOLD_MS: the lobby closes', async () => {
    const { s, c, room } = solo();
    s.disconnect(c, now);
    await run(s, EMPTY_LOBBY_HOLD_MS - 500);
    expect(s.rooms.get(room)?.state).toBe('lobby');
    await run(s, 1000);
    expect(s.rooms.has(room)).toBe(false);
  });

  it('a socket dropped as silent is held from when it was last heard, so it is not kept on longer than the hold', async () => {
    const { s, c, room } = solo();
    await run(s, SILENT_TIMEOUT_MS + 200);
    expect(c.closed).not.toBeNull();
    // Silent for 15 s already, more than the hold: nothing left to wait for.
    await run(s, 100);
    expect(s.rooms.has(room)).toBe(false);
  });

  it('a player who leaves on purpose does not hold the lobby: it closes as before', async () => {
    const { s, c, room } = solo();
    await run(s, 2000, [c]);
    send(s, c, { t: 'leave' });
    await run(s, 100, [c]);
    expect(s.rooms.has(room)).toBe(false);
  });

  it('one player drops, then the other leaves on purpose: the lobby is still held for the one reconnecting', async () => {
    const { s, c, room } = solo();
    const other = hello(s, 'Bolt');
    send(s, other, { t: 'join', room });
    await run(s, 1000, [c, other]);
    s.disconnect(c, now);
    await run(s, 500, [other]);
    send(s, other, { t: 'leave' });
    await run(s, 3000, [other]);
    expect(s.rooms.get(room)?.state).toBe('lobby');
    const back = hello(s, 'Sprocket');
    send(s, back, { t: 'join', room });
    expect(back.last('lobby')?.lobby.room).toBe(room);
  });

  it('a drain still wins: a held lobby closes with the others, and the reconnect is told the server is updating', async () => {
    const { s, c, room } = solo();
    s.disconnect(c, now);
    await run(s, 1000);
    s.drain(now);
    await run(s, 100);
    expect(s.rooms.has(room)).toBe(false);
    const back = hello(s, 'Sprocket');
    expect(back.last('error')?.code ?? back.last('denied')?.code).toBe('updating');
  });

  it("a signed-in pilot's stale socket replaced while alone in the lobby holds it too, so the reconnect gets the same room", async () => {
    const a = await openAccounts();
    const token = await account(a, 'Wrench');
    const s = server({ accounts: a });
    const old = hello(s, 'x', { token });
    send(s, old, { t: 'create', settings: { teamSize: 1 } });
    const room = old.last('lobby')!.lobby.room;
    await run(s, STALE_SOCKET_MS + 100);
    const fresh = hello(s, 'x', { token });
    expect(old.closed?.code).toBe(SEAT_REPLACED_CLOSE);
    // The room list comes first; the client joins the room once it has it.
    await run(s, 600, [fresh]);
    send(s, fresh, { t: 'join', room });
    expect(fresh.last('lobby')?.lobby.room).toBe(room);
  });
});

describe("a signed-in pilot's reconnect replaces its own stale socket (issue #127)", () => {
  it('a new play socket of the account replaces one silent past STALE_SOCKET_MS with close 4000 "replaced"', async () => {
    const a = await openAccounts();
    const token = await account(a, 'Wrench');
    const s = server({ accounts: a });
    const old = hello(s, 'x', { token });
    send(s, old, { t: 'create', settings: { teamSize: 1 } });
    const room = old.last('lobby')!.lobby.room;
    // The network dies: the old socket says nothing more, and the server does not know yet.
    await run(s, STALE_SOCKET_MS + 100);
    expect(old.closed).toBeNull();
    const fresh = hello(s, 'x', { token });
    expect(fresh.closed).toBeNull();
    expect(fresh.last('rooms')).toBeTruthy();
    expect(old.closed?.code).toBe(SEAT_REPLACED_CLOSE);
    expect(old.last('error')?.code).toBe(SEAT_REPLACED_CODE);
    // ...and gets back into the same lobby, whose settings are as they were.
    send(s, fresh, { t: 'join', room });
    const l = fresh.last('lobby')!.lobby;
    expect(l.room).toBe(room);
    expect(seats(l).map((x) => x.name)).toEqual(['Wrench']);
  });

  it('a live second tab is still refused (already connected), and the live one keeps its seat', async () => {
    const a = await openAccounts();
    const token = await account(a, 'Wrench');
    const s = server({ accounts: a });
    const first = hello(s, 'x', { token });
    send(s, first, { t: 'create', settings: { teamSize: 1 } });
    // Pinging all along, long past the stale threshold.
    await run(s, STALE_SOCKET_MS * 3, [first]);
    send(s, first, { t: 'ping', c: now });
    // Just short of the threshold since its last word: still live.
    await run(s, STALE_SOCKET_MS - 200);
    const second = hello(s, 'y', { token });
    expect(second.closed?.code).toBe(1008);
    expect(second.last('error')?.code).toBe('already-connected');
    expect(first.closed).toBeNull();
    expect(seats(first.last('lobby')!.lobby).map((x) => x.name)).toEqual(['Wrench']);
  });

  it('in a battle, a hello carrying the resume token of the robot replaces a socket that is not silent yet; it then rejoins that robot', async () => {
    const a = await openAccounts();
    const token = await account(a, 'Wrench');
    const s = server({ accounts: a });
    const old = hello(s, 'x', { token });
    send(s, old, { t: 'quick' });
    await run(s, 1500, [old]);
    const start = old.last('start')!;
    expect(start.resume).toBeTruthy();
    // A blip: the page's socket closed at once (1006) and it retries half a second later,
    // long before the server would call the old one silent.
    await run(s, 500);
    const wrong = hello(s, 'x', { token, resume: 'not-the-token-of-that-robot' });
    expect(wrong.last('error')?.code).toBe('already-connected');
    expect(old.closed).toBeNull();
    const back = hello(s, 'x', { token, resume: start.resume });
    expect(back.closed).toBeNull();
    expect(old.closed?.code).toBe(SEAT_REPLACED_CLOSE);
    send(s, back, { t: 'join', room: start.config.room, resume: start.resume });
    const again = back.last('start')!;
    expect(again).toMatchObject({ robotId: start.robotId, rejoin: true });
  });

  it('on a full server the stale socket being replaced frees its own place: the reconnect is not refused as full', async () => {
    const a = await openAccounts();
    const token = await account(a, 'Wrench');
    // MAX_IDLE set, as in production (default 60): the connect-time hard stop then leaves room, and hello's count decides.
    const s = server({ accounts: a, maxClients: 1, maxIdle: 5 });
    const old = hello(s, 'x', { token });
    expect(old.last('rooms')).toBeTruthy();
    expect(hello(s, 'Sprocket').last('error')?.code).toBe('server-full');
    await run(s, STALE_SOCKET_MS + 100);
    const fresh = hello(s, 'x', { token });
    expect(fresh.closed).toBeNull();
    expect(old.closed?.code).toBe(SEAT_REPLACED_CLOSE);
  });

  it("a guest's hello is never refused or replacing on account grounds, resume or not", async () => {
    const a = await openAccounts();
    const s = server({ accounts: a });
    const one = hello(s, 'Sprocket');
    const two = hello(s, 'Sprocket', { resume: 'whatever' });
    expect(one.closed).toBeNull();
    expect(two.closed).toBeNull();
  });
});
