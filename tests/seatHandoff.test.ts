// Issue #25: seats handed between humans and bots mid-match — rejoin after a drop, AFK hand-off
// and backfill — driven through GameServer's public surface with fake sockets.

import { beforeAll, describe, expect, it } from 'vitest';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { applyPatch, quantize, type Patch } from '../src/shared/net/delta';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';
import { reportLoaded } from './helpers';

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  bufferedAmount = 0;
  send(s: string): void {
    if (this.closed) throw new Error('send after close');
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
  all<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }>[] {
    return this.messages().filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t);
  }
  sysText(): string {
    return this.all('sys')
      .map((m) => m.text)
      .join(' | ');
  }
}

type Start = Extract<ServerMessage, { t: 'start' }>;
/** A snapshot carrying the whole world state (not a delta). */
const isFull = (d: Patch): boolean => !!d && typeof d === 'object' && !Array.isArray(d) && 's' in d;

let now = 1000;
let seed = 0.42;
function setup(): GameServer {
  now = 1000;
  seed = 0.42;
  return new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => (seed = (seed * 9301 + 0.49297) % 1) });
}
function connect(s: GameServer, name: string, extra: Record<string, unknown> = {}): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3, ...extra }), false, now);
  return c;
}
const send = (s: GameServer, c: FakeConn, m: Record<string, unknown>): void => s.message(c, JSON.stringify(m), false, now);

/**
 * Advance fake time in small steps (async room starts resolve between steps); `alive` keep pinging.
 * Every page in a match reports `loaded` once its battle is built (issue #23), unless `except` lists it.
 */
async function run(s: GameServer, ms: number, alive: FakeConn[] = [], except: FakeConn[] = []): Promise<void> {
  const end = now + ms;
  while (now < end) {
    now += 16;
    s.update(now);
    reportLoaded(s, now, except);
    for (const c of alive) if (!c.closed && now % 1000 < 16) send(s, c, { t: 'ping', c: now });
    await Promise.resolve();
  }
}

/** Alpha and Bravo in one quick-play match (5v5, the rest bots), running. */
async function quickMatch(): Promise<{ s: GameServer; a: FakeConn; b: FakeConn; room: string }> {
  const s = setup();
  const a = connect(s, 'Alpha');
  const b = connect(s, 'Bravo');
  send(s, a, { t: 'quick' });
  send(s, b, { t: 'quick' });
  await run(s, 1300, [a, b]);
  const room = a.last('start')!.config.room;
  return { s, a, b, room };
}

/** End the room's running match now (time runs out), then let its end banner run. */
async function finishMatch(s: GameServer, room: string, alive: FakeConn[]): Promise<void> {
  const r = s.rooms.get(room)!;
  r.world!.mode.state.phase = 'active';
  r.world!.mode.state.timer = 0.05;
  for (let i = 0; i < 40 && s.rooms.get(room)?.state === 'running'; i++) await run(s, 160, alive);
}

/** Next input frame number per connection. */
const seqOf = new Map<FakeConn, number>();
/** One input frame: turning (yaw grows 0.1 rad a frame: meaningful), `still` (aim and stick at rest) or `move` (forward). */
function frame(s: GameServer, c: FakeConn, kind: 'turn' | 'still' | 'move'): void {
  const seq = (seqOf.get(c) ?? 0) + 1;
  seqOf.set(c, seq);
  const yaw = kind === 'turn' ? ((seq * 0.1) % 6) - 3 : 0;
  send(s, c, { t: 'in', f: [[seq, kind === 'move' ? 1 : 0, 0, yaw, 0, 0, 0]] });
}
/** Like run(), and every step each of `turners` sends a turning frame, each of `idlers` a frame at rest. */
async function play(s: GameServer, ms: number, turners: FakeConn[], idlers: FakeConn[] = []): Promise<void> {
  const end = now + ms;
  while (now < end) {
    now += 16;
    for (const c of turners) if (!c.closed) frame(s, c, 'turn');
    for (const c of idlers) if (!c.closed) frame(s, c, 'still');
    s.update(now);
    reportLoaded(s, now);
    for (const c of [...turners, ...idlers]) if (!c.closed && now % 1000 < 16) send(s, c, { t: 'ping', c: now });
    await Promise.resolve();
  }
}
/** Host Alpha vs Bravo, 1v1 with no bots (nobody shoots), running and past its countdown. */
async function duel(settings: Record<string, unknown> = {}): Promise<{ s: GameServer; a: FakeConn; b: FakeConn; room: string }> {
  const s = setup();
  const a = connect(s, 'Alpha');
  const b = connect(s, 'Bravo');
  send(s, a, { t: 'create', settings: { teamSize: 1, fill: 'off', ...settings } });
  const room = a.last('lobby')!.lobby.room;
  send(s, b, { t: 'join', room });
  send(s, b, { t: 'ready', ready: true });
  send(s, a, { t: 'start' });
  await run(s, 300, [a, b]);
  for (let i = 0; i < 100 && s.rooms.get(room)!.world!.mode.phase !== 'active'; i++) await play(s, 100, [a, b]);
  return { s, a, b, room };
}

const robotOf = (s: GameServer, room: string, id: number) => (s.status() as { rooms: { id: string; robots: { id: number; piloted: boolean; alive: boolean }[] }[] }).rooms.find((r) => r.id === room)!.robots.find((r) => r.id === id)!;

beforeAll(async () => {
  await initPhysics();
});

describe('AFK hand-off (issue #25)', () => {
  it('a pilot idle for 30 s of the active phase is warned, at 40 s a bot takes over, and their input takes the robot back', async () => {
    const { s, a, b, room } = await duel();
    const id = a.last('start')!.robotId;
    // Alpha's page still sends frames, but nothing meaningful (aim and stick at rest)
    await play(s, 29_000, [b], [a]);
    expect(a.sysText()).not.toMatch(/bot takes over in/);
    await play(s, 1_500, [b], [a]);
    expect(a.sysText()).toMatch(/Move or a bot takes over in 10 s/);
    expect(b.sysText()).not.toMatch(/Move or a bot/);
    expect(robotOf(s, room, id).piloted).toBe(true);
    await play(s, 9_000, [b], [a]);
    expect(robotOf(s, room, id).piloted).toBe(true);
    await play(s, 1_500, [b], [a]);
    expect(robotOf(s, room, id).piloted).toBe(false);
    expect(a.last('autopilot')).toEqual({ t: 'autopilot', on: true, why: 'idle' });
    expect(b.sysText()).toMatch(/Alpha is idle — a bot takes over/);
    // Bravo, active all along, was never touched
    expect(robotOf(s, room, b.last('start')!.robotId).piloted).toBe(true);
    // the bot flies Alpha's robot meanwhile; one meaningful frame and it is Alpha's again
    frame(s, a, 'move');
    await play(s, 100, [b]);
    expect(robotOf(s, room, id).piloted).toBe(true);
    expect(a.last('autopilot')).toEqual({ t: 'autopilot', on: false });
    expect(b.sysText()).toMatch(/Alpha took back control/);
  }, 120_000);

  it('a custom room whose host turned AFK hand-off off never hands an idle pilot to a bot', async () => {
    const { s, a, b, room } = await duel({ afk: false });
    expect(a.all('lobby').pop()!.lobby.settings.afk).toBe(false);
    await play(s, 45_000, [b], [a]);
    expect(robotOf(s, room, a.last('start')!.robotId).piloted).toBe(true);
    expect(a.sysText()).not.toMatch(/Move or a bot/);
  }, 120_000);
});

describe('backfill (issue #25)', () => {
  /** Robot id -> team, humans at the start, from a start message. */
  const teams = (st: Start) => new Map(st.config.players.map((p, i) => [i + 1, p.team]));

  it('a player who presses Quick match while a quick-play match is in its first 60 s takes over a living bot on the team with fewer humans', async () => {
    const { s, a, b, room } = await quickMatch();
    const cfg = a.last('start')!;
    const team = teams(cfg);
    const humanTeams = [cfg.robotId, b.last('start')!.robotId].map((id) => team.get(id)!);
    // Bravo leaves for good: their team now has fewer humans
    send(s, b, { t: 'leave' });
    s.disconnect(b, now);
    await run(s, 3000, [a]);
    const c = connect(s, 'Cy');
    send(s, c, { t: 'quick' });
    const st = c.last('start')!;
    expect(st.late).toBe(true);
    expect(st.config.room).toBe(room);
    expect(st.robotId).not.toBe(cfg.robotId);
    const fewer = humanTeams[0] === 'red' ? 'blue' : 'red';
    expect(team.get(st.robotId)).toBe(fewer);
    // the bot keeps flying while Cy's page builds the battle (issue #23's late loader), then Cy does
    expect(robotOf(s, room, st.robotId)).toMatchObject({ piloted: false, alive: true });
    send(s, c, { t: 'loaded' });
    expect(robotOf(s, room, st.robotId)).toMatchObject({ piloted: true, alive: true });
    expect(a.sysText()).toMatch(/Cy joined the battle and takes over/);
    // full state first, as for a rejoin
    const snap = c.messages().find((m) => m.t === 'snap') as Extract<ServerMessage, { t: 'snap' }>;
    expect(isFull(snap.d)).toBe(true);
    // and the late joiner can come back after a drop like anyone
    s.disconnect(c, now);
    const c2 = connect(s, 'Cy');
    send(s, c2, { t: 'join', room, resume: st.resume });
    expect(c2.last('start')?.robotId).toBe(st.robotId);
  }, 60_000);

  it('after 60 s of the active phase no seat is taken: Quick match opens a new lobby, a room code is refused', async () => {
    const { s, a, b, room } = await quickMatch();
    for (let i = 0; i < 100 && s.rooms.get(room)!.world!.mode.phase !== 'active'; i++) await run(s, 100, [a, b]);
    await run(s, 60_500, [a, b]);
    const c = connect(s, 'Cy');
    send(s, c, { t: 'join', room });
    expect(c.last('start')).toBeUndefined();
    expect(c.last('denied')?.code).toBe('room-started');
    send(s, c, { t: 'quick' });
    expect(c.last('start')).toBeUndefined();
    const l = c.last('lobby')!.lobby;
    expect(l.room).not.toBe(room);
  }, 120_000);

  it('joining a running match by its code early on is backfill too; a custom room whose host turned backfill off refuses it', async () => {
    const quick = await quickMatch();
    const c = connect(quick.s, 'Cy');
    send(quick.s, c, { t: 'join', room: quick.room });
    expect(c.last('start')?.late).toBe(true);

    const d = await duel({ backfill: false, fill: 'normal', teamSize: 2 });
    const e = connect(d.s, 'Eve');
    send(d.s, e, { t: 'join', room: d.room });
    expect(e.last('start')).toBeUndefined();
    expect(e.last('denied')?.code).toBe('room-started');
  }, 60_000);

  it('a custom-room late joiner is seated in the lobby when the room goes back to it (issue #20)', async () => {
    const d = await duel({ fill: 'normal', teamSize: 2 });
    const e = connect(d.s, 'Eve');
    send(d.s, e, { t: 'join', room: d.room });
    expect(e.last('start')?.late).toBe(true);
    await finishMatch(d.s, d.room, [d.a, d.b, e]);
    const l = e.last('lobby')!.lobby;
    expect(l.room).toBe(d.room);
    const names = [...l.teams.red, ...l.teams.blue].flatMap((x) => (x.kind === 'human' ? [x.name] : []));
    expect(names.sort()).toEqual(['Alpha', 'Bravo', 'Eve']);
  }, 60_000);
});

describe('seats taken while the room waits for its pilots to load (issues #23 and #25)', () => {
  /** Alpha and Bravo in one quick-play match whose room still waits for their `loaded`. */
  async function loadingMatch(): Promise<{ s: GameServer; a: FakeConn; b: FakeConn; room: string }> {
    const s = setup();
    const a = connect(s, 'Alpha');
    const b = connect(s, 'Bravo');
    send(s, a, { t: 'quick' });
    send(s, b, { t: 'quick' });
    await run(s, 1300, [a, b], [a, b]);
    const room = a.last('start')!.config.room;
    expect(a.last('loading')?.go).toBe(false);
    expect(a.all('snap')).toHaveLength(0);
    return { s, a, b, room };
  }

  it('a rejoin during the wait gets no half snapshot, does not hold the countdown, and flies once loaded', async () => {
    const { s, a, b, room } = await loadingMatch();
    const first = a.last('start')!;
    s.disconnect(a, now);
    const a2 = connect(s, 'Alpha');
    send(s, a2, { t: 'join', room, resume: first.resume });
    expect(a2.last('start')?.rejoin).toBe(true);
    expect(a2.last('loading')?.go).toBe(false);
    // nothing has been sent yet, so nothing is sent in full either: the first snapshot comes with the go
    expect(a2.all('snap')).toHaveLength(0);
    // Bravo loads: the room goes without waiting for the rejoined page
    send(s, b, { t: 'loaded' });
    expect(b.last('loading')?.go).toBe(true);
    expect(a2.last('loading')?.go).toBe(true);
    const snap = a2.all('snap')[0]!;
    expect(isFull(snap.d) && (snap.d as { s: unknown }).s !== null).toBe(true);
    // a bot flies until Alpha's page is ready, then Alpha does
    await run(s, 500, [a2, b], [a2]);
    expect(robotOf(s, room, first.robotId).piloted).toBe(false);
    send(s, a2, { t: 'loaded' });
    expect(robotOf(s, room, first.robotId).piloted).toBe(true);
  }, 60_000);

  it('a late joiner during the wait does not hold the countdown either', async () => {
    const { s, a, b, room } = await loadingMatch();
    const c = connect(s, 'Cy');
    send(s, c, { t: 'quick' });
    const st = c.last('start')!;
    expect(st.late).toBe(true);
    expect(st.config.room).toBe(room);
    send(s, a, { t: 'loaded' });
    send(s, b, { t: 'loaded' });
    expect(a.last('loading')).toMatchObject({ go: true, waiting: [] });
    expect(robotOf(s, room, st.robotId).piloted).toBe(false);
    send(s, c, { t: 'loaded' });
    expect(robotOf(s, room, st.robotId).piloted).toBe(true);
  }, 60_000);

  it('the AFK clock runs neither during the wait nor while a pilot is still loading after the go; it starts at their `loaded`', async () => {
    const s = setup();
    const a = connect(s, 'Alpha');
    const b = connect(s, 'Bravo');
    send(s, a, { t: 'create', settings: { teamSize: 1, fill: 'off' } });
    const room = a.last('lobby')!.lobby.room;
    send(s, b, { t: 'join', room });
    send(s, b, { t: 'ready', ready: true });
    send(s, a, { t: 'start' });
    // Bravo loads; Alpha's page takes long: the room waits its full 15 s, then goes without Alpha
    await run(s, 16_000, [a, b], [a]);
    expect(b.sysText()).toMatch(/Still loading: Alpha/);
    // 45 s of the active phase pass while Alpha still loads: not idle, never handed to the AFK rules
    await run(s, 50_000, [a, b], [a]);
    expect(s.rooms.get(room)!.world!.mode.phase).toBe('active');
    expect(a.sysText()).not.toMatch(/Move or a bot/);
    expect(a.last('autopilot')).toBeUndefined();
    send(s, a, { t: 'loaded' });
    const id = a.last('start')!.robotId;
    expect(robotOf(s, room, id).piloted).toBe(true);
    // from `loaded` on the clock runs as usual: no warning before 30 s, one after
    await play(s, 29_000, [b], [a]);
    expect(a.sysText()).not.toMatch(/Move or a bot/);
    await play(s, 1_500, [b], [a]);
    expect(a.sysText()).toMatch(/Move or a bot takes over in 10 s/);
  }, 120_000);
});

describe('seat changes and the sim (issue #25)', () => {
  it('stay deterministic: the same drop, rejoin, backfill and idle hand-off on two servers end in the same world', async () => {
    const script = async (): Promise<string> => {
      const { s, a, b, room } = await quickMatch();
      await play(s, 2000, [a, b]);
      s.disconnect(a, now);
      await play(s, 1500, [b]);
      const a2 = connect(s, 'Alpha');
      send(s, a2, { t: 'join', room, resume: a.last('start')!.resume });
      const c = connect(s, 'Cy');
      send(s, c, { t: 'quick' });
      await play(s, 3000, [a2, b], [c]);
      const w = s.rooms.get(room)!.world!;
      return JSON.stringify({ tick: w.tick, state: quantize(w.snapshot()) });
    };
    const one = await script();
    const two = await script();
    expect(JSON.parse(one).tick).toBeGreaterThan(300);
    expect(two).toBe(one);
  }, 120_000);
});

describe('rejoin after a drop (issue #25)', () => {
  it('a dropped guest reconnects with the resume token from `start` and flies the same robot again, starting from a full snapshot', async () => {
    const { s, a, b, room } = await quickMatch();
    const first = a.last('start')!;
    expect(typeof first.resume).toBe('string');
    expect(first.resume!.length).toBeGreaterThanOrEqual(20);
    s.disconnect(a, now);
    await run(s, 2000, [b]);
    expect(robotOf(s, room, first.robotId).piloted).toBe(false);
    expect(b.sysText()).toMatch(/Alpha lost connection — a bot takes over/);

    const a2 = connect(s, 'Alpha');
    send(s, a2, { t: 'join', room, resume: first.resume });
    const again = a2.last('start') as Start;
    expect(again.robotId).toBe(first.robotId);
    expect(again.config.room).toBe(room);
    expect(again.config.seed).toBe(first.config.seed);
    expect(again.rejoin).toBe(true);
    // the very next message is a full world state, so the mirror World can be built at once
    const after = a2.messages().slice(a2.messages().indexOf(a2.messages().find((m) => m.t === 'start')!) + 1);
    const snap = after.find((m) => m.t === 'snap') as Extract<ServerMessage, { t: 'snap' }>;
    expect(isFull(snap.d)).toBe(true);
    // the room's start gate says go (issue #23), so the loading screen does not wait
    expect(a2.last('loading')?.go).toBe(true);
    // a bot flies until the page has built its battle and says `loaded`
    expect(robotOf(s, room, first.robotId).piloted).toBe(false);
    send(s, a2, { t: 'loaded' });
    expect(robotOf(s, room, first.robotId).piloted).toBe(true);
    expect(b.sysText()).toMatch(/Alpha is back/);
  }, 60_000);

  it('a pilot alone in a match who reloads finds it still running and takes the robot back; with nobody to come back it closes after the window', async () => {
    const s = setup();
    const a = connect(s, 'Solo');
    send(s, a, { t: 'quick' });
    await run(s, 1300, [a]);
    const first = a.last('start')!;
    const room = first.config.room;
    s.disconnect(a, now);
    await run(s, 5000);
    expect(s.rooms.get(room)?.state).toBe('running');
    const a2 = connect(s, 'Solo');
    send(s, a2, { t: 'join', room, resume: first.resume });
    expect(a2.last('start')?.robotId).toBe(first.robotId);
    s.disconnect(a2, now);
    await run(s, 59_000);
    expect(s.rooms.get(room)?.state).toBe('running');
    await run(s, 1_500);
    expect(s.rooms.get(room)).toBeUndefined();
  }, 120_000);

  it('while the server drains for a deploy (issue #50) an empty match closes at once — nobody is waited for', async () => {
    const s = setup();
    const a = connect(s, 'Solo');
    send(s, a, { t: 'quick' });
    await run(s, 1300, [a]);
    const room = a.last('start')!.config.room;
    s.drain(now);
    s.disconnect(a, now);
    await run(s, 100);
    expect(s.rooms.get(room)).toBeUndefined();
    expect(s.health()).toEqual({ draining: true, rooms: 0, clients: 0 });
  }, 60_000);

  it('a dropped pilot may come back while the server drains: their match is playing to its end', async () => {
    const { s, a, b, room } = await quickMatch();
    const first = a.last('start')!;
    s.drain(now);
    s.disconnect(a, now);
    await run(s, 500, [b]);
    const a2 = connect(s, 'Alpha');
    send(s, a2, { t: 'join', room, resume: first.resume });
    expect(a2.last('start')?.robotId).toBe(first.robotId);
    // ...but nothing new starts: quick play is still refused
    const c = connect(s, 'Cy');
    send(s, c, { t: 'quick' });
    expect(c.last('denied')?.code).toBe('updating');
  }, 60_000);

  it('a signed-in pilot is known by the account (issue #31): back on another device without the token, they get their robot', async () => {
    now = 1000;
    seed = 0.42;
    const accounts = {
      authToken: (t: string) => (t === 'session-alpha' ? { id: 'acc-alpha', name: 'Alpha', level: 7 } : null),
      isRegisteredName: (n: string) => n.toLowerCase() === 'alpha',
    };
    const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', accounts, random: () => (seed = (seed * 9301 + 0.49297) % 1) });
    const a = connect(s, 'Alpha', { token: 'session-alpha' });
    const b = connect(s, 'Bravo');
    send(s, a, { t: 'quick' });
    send(s, b, { t: 'quick' });
    await run(s, 1300, [a, b]);
    const first = a.last('start')!;
    const room = first.config.room;
    s.disconnect(a, now);
    // a guest who calls themselves Alpha is not the account (early in the match they may take a bot, never Alpha's robot)
    const fake = connect(s, 'Alpha');
    send(s, fake, { t: 'join', room });
    expect(fake.last('start')?.rejoin).toBeUndefined();
    expect(fake.last('start')?.robotId).not.toBe(first.robotId);
    const a2 = connect(s, 'Alpha', { token: 'session-alpha' });
    send(s, a2, { t: 'join', room });
    expect(a2.last('start')?.robotId).toBe(first.robotId);
  }, 60_000);

  it('the rejoined pilot follows the same world as a pilot who never left: full state, then the shared deltas', async () => {
    const { s, a, b, room } = await quickMatch();
    const first = a.last('start')!;
    s.disconnect(a, now);
    await run(s, 1000, [b]);
    const a2 = connect(s, 'Alpha');
    send(s, a2, { t: 'join', room, resume: first.resume });
    const from = b.sent.length;
    // Bravo has applied every snapshot since the start; Alpha's new page starts from its full one
    const stateOf = (c: FakeConn, upTo: number): unknown => {
      let st: unknown = undefined;
      for (const m of c.messages().slice(0, upTo)) if (m.t === 'snap') st = applyPatch(st, m.d as Patch);
      return st;
    };
    await run(s, 1500, [b, a2]);
    const ticksB = b.all('snap').map((m) => m.k);
    const lastTick = ticksB[ticksB.length - 1]!;
    expect(lastTick).toBeGreaterThan(b.messages().slice(0, from).filter((m) => m.t === 'snap').pop()!.k);
    expect(a2.all('snap').pop()!.k).toBe(lastTick);
    expect(stateOf(a2, a2.sent.length)).toEqual(stateOf(b, b.sent.length));
  }, 60_000);

  it('in a custom room the host who dropped and came back is still the host, seated, when the room goes back to its lobby (issue #20)', async () => {
    const s = setup();
    const host = connect(s, 'Host');
    const g = connect(s, 'Guest');
    send(s, host, { t: 'create', settings: { teamSize: 2 } });
    const room = host.last('lobby')!.lobby.room;
    send(s, g, { t: 'join', room });
    send(s, g, { t: 'ready', ready: true });
    send(s, host, { t: 'start' });
    await run(s, 300, [host, g]);
    const first = host.last('start')!;
    s.disconnect(host, now);
    await run(s, 500, [g]);
    const h2 = connect(s, 'Host');
    send(s, h2, { t: 'join', room, resume: first.resume });
    expect(h2.last('start')?.robotId).toBe(first.robotId);
    await finishMatch(s, room, [h2, g]);
    const l = h2.last('lobby')!.lobby;
    expect(l.room).toBe(room);
    expect(l.host).toBe(l.you);
    const names = [...l.teams.red, ...l.teams.blue].flatMap((x) => (x.kind === 'human' ? [x.name] : []));
    expect(names.sort()).toEqual(['Guest', 'Host']);
  }, 60_000);

  it('after the 60 s window the claim is gone: the token takes nothing back', async () => {
    const { s, a, b, room } = await quickMatch();
    const first = a.last('start')!;
    s.disconnect(a, now);
    await run(s, 60_100, [b]);
    const a2 = connect(s, 'Alpha');
    send(s, a2, { t: 'join', room, resume: first.resume });
    // (this match may still take late joiners: then it is a bot's seat, not a rejoin)
    expect(a2.last('start')?.rejoin).toBeUndefined();
    expect(b.sysText()).not.toMatch(/Alpha is back/);
  }, 120_000);

  it('a wrong token, or a pilot who left the battle on purpose, gets no robot back', async () => {
    const { s, a, b, room } = await quickMatch();
    const ta = a.last('start')!;
    const tb = b.last('start')!;
    // Bravo left on purpose (a bot finishes the battle for them), then closed the tab
    send(s, b, { t: 'leave' });
    s.disconnect(b, now);
    s.disconnect(a, now);
    await run(s, 500);
    expect(s.rooms.get(room)?.state).toBe('running');
    const x = connect(s, 'Mallory');
    send(s, x, { t: 'join', room, resume: 'not-the-token-at-all-0123456789' });
    // early in the match a late joiner may take a bot's seat, but never as a rejoin and never Alpha's (held) robot
    expect(x.last('start')?.rejoin).toBeUndefined();
    expect(x.last('start')?.robotId).not.toBe(ta.robotId);
    const b2 = connect(s, 'Bravo');
    send(s, b2, { t: 'join', room, resume: tb.resume });
    expect(b2.last('start')?.rejoin).toBeUndefined();
    expect(b2.last('start')?.robotId).not.toBe(ta.robotId);
    // Alpha only dropped: still welcome
    const a2 = connect(s, 'Alpha');
    send(s, a2, { t: 'join', room, resume: ta.resume });
    expect(a2.last('start')?.robotId).toBe(ta.robotId);
  }, 60_000);

  it('while the old connection still flies the robot (a lost connection is only seen after 15 s), the token takes it over at once and the old socket is told why', async () => {
    const { s, a, b, room } = await quickMatch();
    const first = a.last('start')!;
    const a2 = connect(s, 'Alpha');
    send(s, a2, { t: 'join', room, resume: first.resume });
    expect(a2.last('start')?.robotId).toBe(first.robotId);
    expect(a.last('error')?.code).toBe('replaced');
    expect(a.closed?.code).toBe(4000);
    send(s, a2, { t: 'loaded' });
    expect(robotOf(s, room, first.robotId).piloted).toBe(true);
    // the feed says the pilot is back, not that a bot took over
    expect(b.sysText()).toMatch(/Alpha is back/);
    expect(b.sysText()).not.toMatch(/bot takes over/);
  }, 60_000);

  it('the resume token is single-use per connection: the one a rejoin gave replaces the old one', async () => {
    const { s, a, b, room } = await quickMatch();
    const first = a.last('start')!;
    s.disconnect(a, now);
    const a2 = connect(s, 'Alpha');
    send(s, a2, { t: 'join', room, resume: first.resume });
    const second = a2.last('start')!;
    expect(second.resume).not.toBe(first.resume);
    s.disconnect(a2, now);
    const stale = connect(s, 'Alpha');
    send(s, stale, { t: 'join', room, resume: first.resume });
    expect(stale.last('start')?.rejoin).toBeUndefined();
    expect(stale.last('start')?.robotId).not.toBe(first.robotId);
    const a3 = connect(s, 'Alpha');
    send(s, a3, { t: 'join', room, resume: second.resume });
    expect(a3.last('start')?.robotId).toBe(first.robotId);
    expect(a3.last('start')?.rejoin).toBe(true);
    void b;
  }, 60_000);
});
