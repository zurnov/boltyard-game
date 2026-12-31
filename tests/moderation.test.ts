// Issue #38 on the server: the name and chat filter applied by GameServer, the chat off switch,
// reports and bans. Driven through GameServer's public surface with fake sockets; the
// moderation store (server/moderation.ts) and the account store run on temp folders.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Conn } from '../server/Client';
import { GameServer, type ServerOptions } from '../server/GameServer';
import { Accounts } from '../server/accounts';
import { Moderation } from '../server/moderation';
import { runAdminCli } from '../server/moderationAdmin';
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
  of<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }>[] {
    return this.messages().filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t);
  }
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.of(t).pop();
  }
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'boltyard-mod-'));
  dirs.push(d);
  return d;
}

let now = 1000;
const logs: string[] = [];

function server(extra: Partial<ServerOptions> = {}): GameServer {
  now = 1000;
  logs.length = 0;
  return new GameServer({ lobbySeconds: 5, log: (s) => logs.push(s), mode: 'tdm', map: 'foundry2', random: () => 0.42, ...extra });
}

function send(s: GameServer, c: FakeConn, m: Record<string, unknown>): void {
  s.message(c, JSON.stringify(m), false, now);
}

/** Connect and say hello; then create a custom lobby (first player) or join `room`. */
function enter(s: GameServer, name: string, o: { room?: string; ip?: string; extra?: Record<string, unknown> } = {}): FakeConn {
  const c = new FakeConn(o.ip);
  s.connect(c, now);
  send(s, c, { t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3, ...o.extra });
  if (c.closed) return c;
  if (o.room) send(s, c, { t: 'join', room: o.room });
  else send(s, c, { t: 'create' });
  return c;
}

const roomOf = (c: FakeConn): string => c.last('lobby')!.lobby.room;
type Human = Extract<SeatView, { kind: 'human' }>;
const seats = (l: LobbyView | undefined): Human[] => (l ? [...l.teams.red, ...l.teams.blue].filter((x): x is Human => x.kind === 'human') : []);

describe('name filter at hello (#38)', () => {
  it('a guest with a rude or reserved name is refused with a neutral message', () => {
    const s = server();
    for (const name of ['sh1t', 'Adm1n', 'BOLTYARD']) {
      const c = enter(s, name);
      expect(c.closed, name).not.toBeNull();
      expect(c.last('error')).toMatchObject({ code: 'bad-name', message: 'That pilot name is not allowed on this server — pick another one' });
    }
    expect(enter(s, 'Scunthorpe').closed).toBeNull();
  });

  it('a rude robot name is shown as "Robot"; a clean one is kept', () => {
    const s = server();
    const a = enter(s, 'Alpha', { extra: { loadout: { ...cloneLoadout(STARTER_LOADOUT), name: 'Fuckbot' } } });
    expect(seats(a.last('lobby')?.lobby)[0]?.robot?.name).toBe('Robot');
    send(s, a, { t: 'loadout', loadout: { ...cloneLoadout(STARTER_LOADOUT), name: 'B1tch' } });
    expect(seats(a.last('lobby')?.lobby)[0]?.robot?.name).toBe('Robot');
    send(s, a, { t: 'loadout', loadout: { ...cloneLoadout(STARTER_LOADOUT), name: 'Cockpit King' } });
    expect(seats(a.last('lobby')?.lobby)[0]?.robot?.name).toBe('Cockpit King');
  });
});

describe('CHAT=off (#38)', () => {
  it('the server tells each player chat is off and drops every chat line', () => {
    const s = server({ chatOff: true });
    const a = enter(s, 'Alpha');
    const b = enter(s, 'Bravo', { room: roomOf(a) });
    expect(a.last('features')).toEqual({ t: 'features', chat: false });
    send(s, a, { t: 'chat', text: 'hello', team: false });
    expect(b.of('chat')).toEqual([]);
    expect(a.of('chat')).toEqual([]);
    // with chat on, no notice is sent (older clients never see the new message)
    const on = server();
    expect(enter(on, 'Charlie').of('features')).toEqual([]);
  });
});

describe('reports (#38)', () => {
  const WALL = 1_800_000_000_000;
  async function desk(): Promise<{ m: Moderation; dir: string }> {
    const dir = tempDir();
    const m = (await Moderation.open({ dir, log: () => undefined, watch: false, now: () => WALL }))!;
    return { m, dir };
  }
  const reportsIn = (dir: string): Record<string, unknown>[] => {
    const file = join(dir, 'reports.jsonl');
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>) : [];
  };

  it('a report is one JSONL line with the time, room, reason, both pilots and the room\'s last chat lines; only the reporter hears of it', async () => {
    const { m, dir } = await desk();
    const s = server({ moderation: m, clock: () => WALL });
    const a = enter(s, 'Alpha');
    const b = enter(s, 'Bravo', { room: roomOf(a) });
    for (const text of ['first', 'you shit', 'third']) {
      send(s, b, { t: 'chat', text, team: false });
      now += 2000;
    }
    send(s, a, { t: 'report', pilot: 'Bravo', reason: 'chat' });
    await m.flush();
    const lines = reportsIn(dir);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ at: WALL, room: roomOf(a), reason: 'chat', reporter: { name: 'Alpha', account: null }, target: { name: 'Bravo', account: null } });
    // the chat as typed (the operator needs to see what was masked), oldest first
    expect((lines[0]!.chat as { from: string; text: string }[]).map((l) => `${l.from}: ${l.text}`)).toEqual(['Bravo: first', 'Bravo: you shit', 'Bravo: third']);
    expect(a.last('sys')?.text).toMatch(/report was sent/i);
    expect(JSON.stringify(b.messages())).not.toMatch(/report/i);
  });

  it('keeps the last 20 chat lines of the room', async () => {
    const { m, dir } = await desk();
    const s = server({ moderation: m, clock: () => WALL });
    const a = enter(s, 'Alpha');
    const b = enter(s, 'Bravo', { room: roomOf(a) });
    for (let i = 1; i <= 25; i++) {
      send(s, b, { t: 'chat', text: `line ${i}`, team: false });
      now += 2000;
    }
    send(s, a, { t: 'report', pilot: 'Bravo', reason: 'chat' });
    await m.flush();
    const chat = reportsIn(dir)[0]!.chat as { text: string }[];
    expect(chat).toHaveLength(20);
    expect(chat[0]!.text).toBe('line 6');
    expect(chat[19]!.text).toBe('line 25');
  });

  it('is limited: 3 per player per room, one per target, never yourself, only pilots in the room', async () => {
    const { m, dir } = await desk();
    const s = server({ moderation: m, clock: () => WALL });
    const a = enter(s, 'Alpha');
    const room = roomOf(a);
    for (const n of ['Bravo', 'Charlie', 'Delta', 'Echo']) enter(s, n, { room });
    send(s, a, { t: 'report', pilot: 'Alpha', reason: 'other' });
    expect(a.last('denied')?.code).toBe('report');
    send(s, a, { t: 'report', pilot: 'Nobody', reason: 'other' });
    expect(a.last('denied')?.code).toBe('report');
    send(s, a, { t: 'report', pilot: 'Bravo', reason: 'name' });
    send(s, a, { t: 'report', pilot: 'Bravo', reason: 'cheating' }); // the same target again
    send(s, a, { t: 'report', pilot: 'Charlie', reason: 'name' });
    send(s, a, { t: 'report', pilot: 'Delta', reason: 'name' });
    send(s, a, { t: 'report', pilot: 'Echo', reason: 'name' }); // a 4th
    await m.flush();
    expect(reportsIn(dir).map((r) => (r.target as { name: string }).name)).toEqual(['Bravo', 'Charlie', 'Delta']);
    expect(a.closed).toBeNull();
  });
});

describe('chat filter on the server (#38)', () => {
  it('rude words are masked for everyone in the room; clean lines pass unchanged', () => {
    const s = server();
    const a = enter(s, 'Alpha');
    const b = enter(s, 'Bravo', { room: roomOf(a) });
    send(s, a, { t: 'chat', text: 'you fucking noob', team: false });
    now += 2000;
    send(s, a, { t: 'chat', text: 'Scunthorpe gg', team: false });
    expect(b.of('chat').map((m) => m.text)).toEqual(['you *** noob', 'Scunthorpe gg']);
  });
});

describe('bans (#38)', () => {
  let wall = 1_800_000_000_000;
  const DAY = 86_400_000;
  const stores: { close(): void }[] = [];
  afterEach(() => {
    for (const st of stores.splice(0)) st.close();
  });

  /** DATA_DIR with accounts and moderation, a server bound to both, and the admin command line. */
  async function setup(): Promise<{ s: GameServer; m: Moderation; a: Accounts; admin: (...args: string[]) => Promise<{ code: number; out: string }> }> {
    wall = 1_800_000_000_000;
    const dataDir = tempDir();
    const a = (await Accounts.open({ dir: dataDir, log: () => undefined, watch: false, now: () => wall }))!;
    const m = (await Moderation.open({ dir: join(dataDir, 'moderation'), log: () => undefined, watch: false, now: () => wall }))!;
    stores.push(a, m);
    const s = server({ accounts: a, moderation: m, clock: () => wall });
    const admin = async (...args: string[]): Promise<{ code: number; out: string }> => {
      const out: string[] = [];
      const code = await runAdminCli(dataDir, args, (l) => out.push(l), () => wall);
      await m.poll(); // the running server's folder check
      await a.poll();
      s.update(now);
      reportLoaded(s, now);
      return { code, out: out.join('\n') };
    };
    return { s, m, a, admin };
  }
  async function account(a: Accounts, name: string): Promise<string> {
    const r = await a.handle({ method: 'POST', path: '/api/account/create', ip: `198.51.100.${Math.floor(Math.random() * 200)}`, body: { name } });
    if (r.status !== 200) throw new Error(`create ${name}: ${JSON.stringify(r.body)}`);
    await a.flush(); // on disk, where the admin commands look
    return r.body.token as string;
  }

  it('a banned account is refused at connect with a readable message; unban lets it back in without a restart', async () => {
    const { s, a, admin } = await setup();
    const token = await account(a, 'Wrench');
    expect((await admin('moderation', 'ban', 'Wrench', '3')).code).toBe(0);
    const c = enter(s, 'Anything', { extra: { token } });
    expect(c.closed).not.toBeNull();
    expect(c.last('error')?.code).toBe('banned');
    expect(c.last('error')?.message).toMatch(/banned from this server until 2027-01-18 08:00 UTC/i);
    expect((await admin('moderation', 'unban', 'wrench')).code).toBe(0);
    expect(enter(s, 'Anything', { extra: { token } }).closed).toBeNull();
  });

  it('a ban runs out by itself', async () => {
    const { s, a, admin } = await setup();
    const token = await account(a, 'Wrench');
    await admin('accounts', 'suspend', 'Wrench', '2');
    expect(enter(s, 'Wrench', { extra: { token } }).last('error')?.code).toBe('banned');
    wall += 2 * DAY + 1000;
    expect(enter(s, 'Wrench', { extra: { token } }).closed).toBeNull();
  });

  it('a guest is banned by name, in any casing; a ban without days is permanent', async () => {
    const { s, admin } = await setup();
    const r = await admin('moderation', 'ban', 'Mallory');
    expect(r.out).toMatch(/Mallory.*permanent/i);
    for (const name of ['Mallory', 'MALLORY', 'ｍａｌｌｏｒｙ']) {
      const c = enter(s, name, { ip: '192.0.2.50' });
      expect(c.last('error')?.code, name).toBe('banned');
      expect(c.last('error')?.message).toMatch(/banned from this server/i);
    }
  });

  it('a pilot banned while connected is let go; their address takes no new guests for a day, but signed-in pilots still get in', async () => {
    const { s, a, admin } = await setup();
    const host = enter(s, 'Host');
    const mallory = enter(s, 'Mallory', { room: roomOf(host), ip: '192.0.2.77' });
    expect(mallory.closed).toBeNull();
    await admin('moderation', 'ban', 'Mallory', '30');
    expect(mallory.closed).not.toBeNull();
    expect(mallory.last('error')?.code).toBe('banned');
    // back under another name from the same address: refused
    const again = enter(s, 'Totally New', { ip: '192.0.2.77' });
    expect(again.last('error')?.code).toBe('banned');
    // a different pilot account behind the same router: welcome
    const token = await account(a, 'Sibling');
    expect(enter(s, 'Sibling', { ip: '192.0.2.77', extra: { token } }).closed).toBeNull();
    // and nobody else's address is touched
    expect(enter(s, 'Other', { ip: '192.0.2.78' }).closed).toBeNull();
    // the address hold ends after a day, though the ban runs 30
    wall += DAY + 1000;
    expect(enter(s, 'Totally New', { ip: '192.0.2.77' }).closed).toBeNull();
    expect(enter(s, 'Mallory', { ip: '192.0.2.99' }).last('error')?.code).toBe('banned');
  });

  it('unbanning a guest also lifts the hold on their address', async () => {
    const { s, admin } = await setup();
    const host = enter(s, 'Host');
    enter(s, 'Mallory', { room: roomOf(host), ip: '192.0.2.77' });
    await admin('moderation', 'ban', 'Mallory', '30');
    expect(enter(s, 'Totally New', { ip: '192.0.2.77' }).last('error')?.code).toBe('banned');
    await admin('moderation', 'unban', 'Mallory');
    expect(enter(s, 'Mallory', { ip: '192.0.2.77' }).closed).toBeNull();
    expect(s.accountModeration().createProblem('192.0.2.77')).toBeNull();
  });

  it('the account API refuses rude and reserved names, sign-in while banned, and new accounts from a held address', async () => {
    const { s, a, admin } = await setup();
    // the hooks serve.ts gives the account store
    const hooked = (await Accounts.open({ dir: a.dir, log: () => undefined, watch: false, now: () => wall, moderation: s.accountModeration() }))!;
    stores.push(hooked);
    const create = (name: string, ip = '198.51.100.7') => hooked.handle({ method: 'POST', path: '/api/account/create', ip, body: { name } });
    for (const name of ['Sh1tface', 'Adm1n', 'Sparky-R1']) {
      const r = await create(name);
      expect(r.status, name).toBe(400);
      expect(r.body).toMatchObject({ error: 'bad-name', message: 'That pilot name is not allowed on this server — pick another one' });
    }
    const made = await create('Scunthorpe');
    expect(made.status).toBe(200);
    await hooked.flush();
    await admin('moderation', 'ban', 'Scunthorpe', '5');
    const login = await hooked.handle({ method: 'POST', path: '/api/account/login', ip: '198.51.100.7', body: { name: 'Scunthorpe', pilotCode: made.body.pilotCode } });
    expect(login.status).toBe(403);
    expect(login.body).toMatchObject({ error: 'banned' });
    expect(String(login.body.message)).toMatch(/banned from this server until/);
    await admin('moderation', 'unban', 'Scunthorpe');
    expect((await hooked.handle({ method: 'POST', path: '/api/account/login', ip: '198.51.100.7', body: { name: 'Scunthorpe', pilotCode: made.body.pilotCode } })).status).toBe(200);
    // a banned guest's address takes no new accounts while it is held
    const host = enter(s, 'Host');
    enter(s, 'Mallory', { room: roomOf(host), ip: '192.0.2.77' });
    await admin('moderation', 'ban', 'Mallory', '1');
    const fromHeld = await create('Fresh Start', '192.0.2.77');
    expect(fromHeld.status).toBe(403);
    expect(fromHeld.body).toMatchObject({ error: 'banned' });
  });

  it('`accounts rename` renames a pilot (the filter applies); a running server picks it up', async () => {
    const { s, a, admin } = await setup();
    const token = await account(a, 'Rudename');
    expect((await admin('accounts', 'rename', 'Rudename', 'B1tch')).code).toBe(1);
    const r = await admin('accounts', 'rename', 'rudename', 'Nice Pilot');
    expect(r.code).toBe(0);
    const c = enter(s, 'whatever', { extra: { token } });
    expect(seats(c.last('lobby')?.lobby)[0]?.name).toBe('Nice Pilot');
  });

  it('`moderation reports` lists the kept reports with their chat lines', async () => {
    const { s, m, admin } = await setup();
    const a = enter(s, 'Alpha');
    const b = enter(s, 'Bravo', { room: roomOf(a) });
    send(s, b, { t: 'chat', text: 'rude words here', team: false });
    send(s, a, { t: 'report', pilot: 'Bravo', reason: 'chat' });
    await m.flush();
    const r = await admin('moderation', 'reports');
    expect(r.code).toBe(0);
    expect(r.out).toContain('1 report(s)');
    expect(r.out).toMatch(/Alpha.*reported.*Bravo.*chat/);
    expect(r.out).toContain('Bravo: rude words here');
  });

  it('reports older than 30 days are removed', async () => {
    const { s, m } = await setup();
    const a = enter(s, 'Alpha');
    enter(s, 'Bravo', { room: roomOf(a) });
    send(s, a, { t: 'report', pilot: 'Bravo', reason: 'name' });
    await m.flush();
    wall += 31 * DAY;
    await m.poll();
    await m.flush();
    expect(readFileSync(join(m.dir, 'reports.jsonl'), 'utf8').trim()).toBe('');
  });
});
