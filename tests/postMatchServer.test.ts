// Issue #20: after an online match a custom room goes back to its lobby with the same players,
// host and settings (no new code to share); quick-play players stay connected at the room list
// so Queue again is one click. Driven through GameServer's public surface with fake sockets.

import { beforeAll, describe, expect, it } from 'vitest';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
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
  /** Messages sent after the first `from` ones. */
  since(from: number): ServerMessage[] {
    return this.messages().slice(from);
  }
}

type Lobby = Extract<ServerMessage, { t: 'lobby' }>['lobby'];

let now = 1000;
let seed = 0.42;
function setup(): GameServer {
  now = 1000;
  seed = 0.42;
  // A different "random" each call: rooms get new seeds and codes like on the real server.
  return new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => (seed = (seed * 9301 + 0.49297) % 1) });
}
function connect(s: GameServer, name: string): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3 }), false, now);
  return c;
}
const send = (s: GameServer, c: FakeConn, m: Record<string, unknown>): void => s.message(c, JSON.stringify(m), false, now);
const lobbyOf = (c: FakeConn): Lobby => c.last('lobby')!.lobby;
const seats = (l: Lobby) => [...l.teams.red, ...l.teams.blue];
const humans = (l: Lobby) => seats(l).flatMap((x) => (x.kind === 'human' ? [x] : []));

/** Advance fake time in small steps (async room starts resolve between steps); `alive` keep pinging. */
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
/** End the room's running match now (time runs out), then let its end banner run. */
async function finishMatch(s: GameServer, room: string, alive: FakeConn[]): Promise<void> {
  const r = s.rooms.get(room)!;
  r.world!.mode.state.phase = 'active';
  r.world!.mode.state.timer = 0.05;
  for (let i = 0; i < 40 && s.rooms.get(room)?.state === 'running'; i++) await run(s, 160, alive);
}

/** Host + two guests in a custom 2v2 with a placed hard bot and Easy fill, everyone ready, match running. */
async function customMatch(): Promise<{ s: GameServer; host: FakeConn; b: FakeConn; c: FakeConn; room: string }> {
  const s = setup();
  const host = connect(s, 'Host');
  const b = connect(s, 'Bravo');
  const c = connect(s, 'Cy');
  send(s, host, { t: 'create', settings: { teamSize: 3, fill: 'easy' } });
  const room = lobbyOf(host).room;
  send(s, b, { t: 'join', room });
  send(s, c, { t: 'join', room });
  send(s, host, { t: 'bot', op: 'add', team: 'blue', skill: 'hard' });
  send(s, b, { t: 'ready', ready: true });
  send(s, c, { t: 'ready', ready: true });
  send(s, host, { t: 'start' });
  await run(s, 300, [host, b, c]);
  expect(host.last('start')).toBeTruthy();
  return { s, host, b, c, room };
}

beforeAll(async () => {
  await initPhysics();
});

describe('after a custom-lobby match (issue #20)', () => {
  it('the room goes back to its lobby: same code, host, settings and placed bot; everyone seated, nobody ready; nobody disconnected', async () => {
    const { s, host, b, c, room } = await customMatch();
    const before = lobbyOf(host);
    const sent = [host, b, c].map((x) => x.sent.length);
    await finishMatch(s, room, [host, b, c]);

    expect(s.rooms.get(room)?.state).toBe('lobby');
    for (const [i, x] of [host, b, c].entries()) {
      expect(x.closed).toBeNull();
      expect(x.since(sent[i]!).map((m) => m.t)).toContain('end');
      const l = lobbyOf(x);
      expect(l.room).toBe(room);
      expect(l.host).toBe(before.host);
      expect(l.settings).toMatchObject({ mode: before.settings.mode, teamSize: 3, fill: 'easy', pool: before.settings.pool });
      expect(humans(l).map((h) => h.id).sort()).toEqual(humans(before).map((h) => h.id).sort());
      // the host's seat always shows ready; the others must say so again
      expect(humans(l).filter((h) => h.id !== l.host).every((h) => !h.ready)).toBe(true);
      expect(seats(l)).toContainEqual({ kind: 'bot', skill: 'hard' });
    }
    expect(lobbyOf(host).blocker).toMatch(/Waiting for/);
  }, 60_000);

  it('the host starts a second match in the same room without anyone entering a code', async () => {
    const { s, host, b, c, room } = await customMatch();
    const first = host.last('start')!.config;
    await finishMatch(s, room, [host, b, c]);
    send(s, b, { t: 'ready', ready: true });
    send(s, c, { t: 'ready', ready: true });
    const n = host.sent.length;
    send(s, host, { t: 'start' });
    await run(s, 300, [host, b, c]);
    const second = host.since(n).find((m): m is Extract<ServerMessage, { t: 'start' }> => m.t === 'start');
    expect(second?.config.room).toBe(room);
    expect(s.rooms.get(room)?.state).toBe('running');
    // a new match, not a replay of the first: its own seed
    expect(second!.config.seed).not.toBe(first.seed);
    // inputs flow again (the input queue starts afresh with the new match's frame numbers)
    const r = s.rooms.get(room)!;
    const id = second!.robotId;
    const p0 = [...r.world!.getRobot(id)!.pos];
    r.world!.mode.state.phase = 'active';
    for (let seq = 1; seq <= 60; seq++) send(s, host, { t: 'in', f: [[seq, 1, 0, 0, 0, 0, 0]] });
    await run(s, 600, [host, b, c]);
    const p1 = r.world!.getRobot(id)!.pos;
    expect(Math.hypot(p1[0] - p0[0]!, p1[2] - p0[2]!)).toBeGreaterThan(0.3);
  }, 60_000);
});

describe('who stays after a custom-lobby match (issue #20)', () => {
  it('a player who disconnected mid-match is gone from the lobby, and if it was the host the role passes on', async () => {
    const { s, host, b, c, room } = await customMatch();
    const ids = { b: lobbyOf(b).you, c: lobbyOf(c).you };
    s.disconnect(host, now);
    await finishMatch(s, room, [b, c]);
    const l = lobbyOf(b);
    expect(humans(l).map((h) => h.id).sort()).toEqual([ids.b, ids.c].sort());
    expect(l.host).toBe(ids.b);
    // the placed bot stays; the empty seat is filled at the next start by the room's fill (Easy)
    expect(seats(l)).toContainEqual({ kind: 'bot', skill: 'hard' });
    send(s, c, { t: 'ready', ready: true });
    send(s, b, { t: 'start' });
    await run(s, 300, [b, c]);
    const cfg = s.rooms.get(room)!.config!;
    expect(cfg.players.filter((p) => !p.isBot).map((p) => p.name).sort()).toEqual(['Bravo', 'Cy']);
    expect(cfg.players.filter((p) => p.isBot).map((p) => p.difficulty).sort()).toEqual(['easy', 'easy', 'easy', 'hard']);
  }, 60_000);

  it('a player who left the battle (a bot finished it) goes back to the room list, still connected', async () => {
    const { s, host, b, c, room } = await customMatch();
    const bId = lobbyOf(b).you;
    send(s, b, { t: 'leave' });
    const n = b.sent.length;
    await finishMatch(s, room, [host, b, c]);
    expect(b.closed).toBeNull();
    expect(b.since(n).map((m) => m.t)).toContain('rooms');
    expect(humans(lobbyOf(host)).map((h) => h.id)).not.toContain(bId);
    // from the room list it can come back by the code like anyone else
    send(s, b, { t: 'join', room });
    expect(lobbyOf(b).room).toBe(room);
  }, 60_000);

  it('while the server drains for a deploy (issue #50) the room does not go back to its lobby: it closes as before', async () => {
    const { s, host, b, c, room } = await customMatch();
    s.drain(now);
    await finishMatch(s, room, [host, b, c]);
    await run(s, 100);
    expect(s.rooms.get(room)).toBeUndefined();
    for (const x of [host, b, c]) {
      // told why before the close, so the results screen says the server is updating
      expect(x.last('denied')).toEqual({ t: 'denied', code: 'updating', message: 'Server updating — back in a few minutes' });
      expect(x.closed).toEqual({ code: 1000, reason: 'match over' });
    }
    expect(s.health()).toEqual({ draining: true, rooms: 0, clients: 0 });
  }, 60_000);
});

describe('after a quick-play match (issue #20)', () => {
  async function quickMatch(): Promise<{ s: GameServer; a: FakeConn; b: FakeConn; room: string }> {
    const s = setup();
    const a = connect(s, 'Alpha');
    const b = connect(s, 'Bravo');
    send(s, a, { t: 'quick' });
    send(s, b, { t: 'quick' });
    await run(s, 1300, [a, b]);
    const room = a.last('start')!.config.room;
    expect(b.last('start')!.config.room).toBe(room);
    return { s, a, b, room };
  }

  it('the room closes but its players stay connected, back at the room list', async () => {
    const { s, a, b, room } = await quickMatch();
    const sent = [a.sent.length, b.sent.length];
    await finishMatch(s, room, [a, b]);
    expect(s.rooms.get(room)).toBeUndefined();
    for (const [i, x] of [a, b].entries()) {
      expect(x.closed).toBeNull();
      expect(x.since(sent[i]!).map((m) => m.t)).toContain('rooms');
    }
  }, 60_000);

  it('Queue again is one `quick`: a new quick-play room, and players who queue together land in the same one', async () => {
    const { s, a, b, room } = await quickMatch();
    await finishMatch(s, room, [a, b]);
    send(s, a, { t: 'quick' });
    send(s, b, { t: 'quick' });
    const next = lobbyOf(a);
    expect(next.kind).toBe('quick');
    expect(next.room).not.toBe(room);
    expect(lobbyOf(b).room).toBe(next.room);
    await run(s, 1300, [a, b]);
    expect(a.last('start')!.config.room).toBe(next.room);
  }, 60_000);

  it('a player who goes to the garage instead disconnects cleanly; the other one queues alone', async () => {
    const { s, a, b, room } = await quickMatch();
    await finishMatch(s, room, [a, b]);
    s.disconnect(b, now);
    expect(s.clients.size).toBe(1);
    send(s, a, { t: 'quick' });
    expect(humans(lobbyOf(a)).map((h) => h.name)).toEqual(['Alpha']);
  }, 60_000);
});
