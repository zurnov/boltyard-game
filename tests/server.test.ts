// Stage 6 online server: abuse tests with fake sockets (no network). The server must stay
// up and a running room must be unaffected by whatever one client sends — or by another room
// that hits a server error (issue #49).

import { EventEmitter } from 'node:events';
import { beforeAll, describe, expect, it } from 'vitest';
import { CRASH_GUARD_MAX_ERRORS, CRASH_GUARD_WINDOW_MS, installCrashGuard } from '../server/crashGuard';
import { GameServer } from '../server/GameServer';
import { BATTLE_MAP_IDS } from '../src/shared/maps';
import { MAX_ERROR_REPORTS, STAT_BURST, type Conn } from '../server/Client';
import { applyPatch, diff, quantize, type Patch } from '../src/shared/net/delta';
import { cleanChat, cleanName, encode, packInput, PROTOCOL_VERSION, unpackInput, type ServerMessage } from '../src/shared/net/protocol';
import { STARTER_LOADOUT, cloneLoadout, computeStats } from '../src/shared/loadout';
import { getEngine, getFrame } from '../src/shared/catalog';
import { checkHello } from '../server/validate';
import { isPrivateAddress } from '../src/shared/net/hosts';
import { emptyInput, type Loadout } from '../src/shared/types';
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
  last(t: string): ServerMessage | undefined {
    return this.messages().filter((m) => m.t === t).pop();
  }
}

let now = 0;
function setup(lobbySeconds = 1): GameServer {
  now = 1000;
  return new GameServer({ lobbySeconds, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42 });
}
function hello(name: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3, ...extra });
}
/** Connect, say hello and press Quick play (protocol 2: hello only opens the room list). */
function join(s: GameServer, name: string, extra: Record<string, unknown> = {}): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  s.message(c, hello(name, extra), false, now);
  if (!c.closed) s.message(c, JSON.stringify({ t: 'quick' }), false, now);
  return c;
}
/** Advance fake time in small steps, letting async room starts resolve. */
async function run(s: GameServer, ms: number, keepAlive: FakeConn[] = []): Promise<void> {
  const end = now + ms;
  while (now < end) {
    now += 16;
    s.update(now);
    reportLoaded(s, now);
    for (const c of keepAlive) if (!c.closed && now % 1000 < 16) s.message(c, JSON.stringify({ t: 'ping', c: now }), false, now);
    await Promise.resolve();
  }
}
async function startedRoom(): Promise<{ s: GameServer; a: FakeConn; b: FakeConn }> {
  const s = setup(1);
  const a = join(s, 'Alpha');
  const b = join(s, 'Bravo');
  await run(s, 1300, [a, b]);
  expect(a.last('start')).toBeTruthy();
  expect(b.last('start')).toBeTruthy();
  return { s, a, b };
}
function roomTick(s: GameServer): number {
  const r = [...s.rooms.values()][0]!;
  return r.world!.tick;
}

beforeAll(async () => {
  await initPhysics();
});

describe('online protocol helpers', () => {
  it('round-trips state through quantize + diff + applyPatch', () => {
    const a = quantize({ robots: [{ pos: [1.23456, 0, 2], hp: 10, ok: true }], list: [1, 2], gone: 1 });
    const b = quantize({ robots: [{ pos: [1.3, 0, 2], hp: 9.5, ok: true }], list: [1, 2, 3], extra: { x: 1 } });
    const p = diff(a, b) as Patch;
    expect(applyPatch(a, p)).toEqual(b);
    expect(diff(b, b)).toBeUndefined();
    expect(applyPatch(undefined, { s: b })).toEqual(b);
  });

  it('clamps input frames and cleans text', () => {
    const f = unpackInput([5, 9, -9, 100, 4, 255, 9]);
    expect(f).toMatchObject({ seq: 5, moveX: 1, moveY: -1, weaponToggle: 4 });
    expect(Math.abs(f!.aimYaw)).toBeLessThanOrEqual(Math.PI);
    expect(f!.aimPitch).toBeLessThanOrEqual(Math.PI / 2);
    expect(unpackInput([1, 'x', null, NaN, {}, -1, 0])).toMatchObject({ moveX: 0, moveY: 0, aimYaw: 0, fireL: false });
    expect(unpackInput('nope')).toBeNull();
    expect(unpackInput(packInput({ ...emptyInput(7), moveY: 1, fireR: true }))).toMatchObject({ seq: 7, moveY: 1, fireR: true, fireL: false });
    expect(cleanName('<img src=x onerror=alert(1)>Bob')).toBe('img srcx onerroralert1Bob'.slice(0, 20));
    expect(cleanName('   ')).toBe('Pilot');
    expect(cleanChat('hi\u0000‮ there\n\n' + 'x'.repeat(500)).length).toBeLessThanOrEqual(120);
  });
});

describe('online server abuse', () => {
  it('rejects an illegal loadout and keeps running', async () => {
    const s = setup();
    const bad = cloneLoadout(STARTER_LOADOUT);
    bad.weapons = [{ mechanism: 'grip', barrels: ['longshot'] }, null]; // heavy barrel on a light mechanism
    const c1 = join(s, 'Cheat', { loadout: bad });
    expect(c1.last('error')).toMatchObject({ code: 'bad-loadout' });
    expect(c1.closed).toBeTruthy();
    const unknown = { ...cloneLoadout(STARTER_LOADOUT), head: 'golden_head' };
    const c2 = join(s, 'Cheat2', { loadout: unknown });
    expect(c2.last('error')).toMatchObject({ code: 'bad-loadout' });
    const extraArms = { ...cloneLoadout(STARTER_LOADOUT), weapons: [null, null, null, null] };
    const c3 = join(s, 'Cheat3', { loadout: extraArms });
    expect(c3.last('error')).toMatchObject({ code: 'bad-loadout' });
    // Upgrade levels are clamped, not trusted; paint junk is dropped.
    const ups = { ...cloneLoadout(STARTER_LOADOUT), upgrades: { scoot: 99, rivet: -4, nope: 3 }, paint: { body: 'javascript:1', head: '#ff0000' } };
    const c4 = join(s, 'Tuner', { loadout: ups });
    expect(c4.closed).toBeNull();
    expect(c4.last('lobby')).toBeTruthy();
    await run(s, 1300, [c4]);
    const r = [...s.rooms.values()][0]!;
    const robot = r.world!.robots.find((x) => x.name === 'Tuner')!;
    expect(robot.loadout.upgrades).toEqual({ scoot: 10 });
    expect(robot.loadout.paint).toEqual({ head: '#ff0000' });
    expect(s.clients.size).toBe(1);
  });

  it('drops oversized, garbage and binary messages without hurting the room', async () => {
    const { s, a, b } = await startedRoom();
    const t0 = roomTick(s);
    const big = new FakeConn();
    s.connect(big, now);
    s.message(big, 'x'.repeat(20000), false, now);
    expect(big.closed?.code).toBe(1009);
    const garbage = new FakeConn();
    s.connect(garbage, now);
    s.message(garbage, '{"t":"hello", nope', false, now);
    expect(garbage.last('error')).toMatchObject({ code: 'bad-message' });
    const bin = new FakeConn();
    s.connect(bin, now);
    s.message(bin, new Uint8Array([1, 2, 3]), true, now);
    expect(bin.closed).toBeTruthy();
    // Garbage from a player IN the room: that player is dropped (bot takes over), room runs on.
    s.message(a, '[1,2,3]', false, now);
    expect(a.closed).toBeTruthy();
    s.message(b, JSON.stringify({ t: 'in', f: [['a', 'b'], null, 5, [1, 2, 3, 4, 5, 6, 7, 8]] }), false, now);
    expect(b.closed).toBeNull();
    await run(s, 500, [b]);
    expect(roomTick(s)).toBeGreaterThan(t0 + 20);
    const r = [...s.rooms.values()][0]!;
    expect(r.state).toBe('running');
    expect(r.isPiloted(r.world!.robots.find((x) => x.name === 'Alpha')!.id)).toBe(false); // bot took over
    expect(b.last('sys')).toBeTruthy();
  });

  it('survives an input flood: rate-limited, queue capped, flooder dropped, room unaffected', async () => {
    const { s, a, b } = await startedRoom();
    const r = [...s.rooms.values()][0]!;
    const t0 = r.world!.tick;
    let seq = 1;
    for (let i = 0; i < 5000 && !a.closed; i++) {
      s.message(a, JSON.stringify({ t: 'in', f: Array.from({ length: 50 }, () => packInput({ ...emptyInput(seq++), moveY: 1 })) }), false, now);
    }
    expect(a.closed?.code).toBe(1008);
    expect(s.clients.has(a)).toBe(false);
    // b keeps playing normally.
    for (let k = 0; k < 30; k++) {
      s.message(b, JSON.stringify({ t: 'in', f: [packInput({ ...emptyInput(k + 1), moveY: 1 })] }), false, now);
      await run(s, 16);
    }
    expect(b.closed).toBeNull();
    expect(r.world!.tick).toBeGreaterThan(t0 + 20);
    expect(r.state).toBe('running');
  });

  it('a fast sender cannot speed its robot up (one frame per tick; a lasting backlog is trimmed)', async () => {
    const { s, a } = await startedRoom();
    const r = [...s.rooms.values()][0]!;
    const c = [...s.clients.values()].find((x) => x.conn === a)!;
    let seq = 1;
    for (let i = 0; i < 10; i++) s.message(a, JSON.stringify({ t: 'in', f: Array.from({ length: 10 }, () => packInput({ ...emptyInput(seq++), moveY: 1 })) }), false, now);
    expect(c.queuedInputs).toBeLessThanOrEqual(120);
    const q0 = c.queuedInputs;
    const ack0 = c.ackSeq;
    // A short backlog (a server stall's worth) is worked off one frame per tick...
    for (let k = 0; k < 10; k++) r.tick();
    expect(c.queuedInputs).toBe(q0 - 10);
    expect(c.ackSeq - ack0).toBeLessThanOrEqual(10 + 1);
    // ...one that lasts is trimmed, keeping latency bounded.
    for (let k = 0; k < 15; k++) r.tick();
    expect(c.queuedInputs).toBeLessThanOrEqual(2);
  });

  it('presses in skipped or trimmed frames are not lost', async () => {
    const { s, a } = await startedRoom();
    const r = [...s.rooms.values()][0]!;
    // Late client: the server repeats the last frame for 5 ticks, then the owed frames arrive;
    // a short trigger pull sits in the skipped ones and must still reach the sim.
    const robot = r.world!.robots.find((x) => x.name === 'Alpha')!;
    let seq = 1;
    // Past the countdown, one frame per tick.
    for (let k = 0; k < 60 * 8 && r.world!.mode.phase !== 'active'; k++) {
      s.message(a, JSON.stringify({ t: 'in', f: [packInput(emptyInput(seq++))] }), false, now);
      r.tick();
    }
    expect(r.world!.mode.phase).toBe('active');
    for (let k = 0; k < 5; k++) r.tick();
    const frames = Array.from({ length: 6 }, (_, k) => packInput({ ...emptyInput(seq++), fireL: k === 1 || k === 2 }));
    s.message(a, JSON.stringify({ t: 'in', f: frames }), false, now);
    const seen: boolean[] = [];
    for (let k = 0; k < 2; k++) {
      r.tick();
      seen.push(robot.prevInput.fireL);
    }
    expect(seen).toContain(true);
  });

  it('refuses to join a room whose match has started and takes no late joiners (the player stays connected, and quick play opens a new room)', async () => {
    const { s } = await startedRoom();
    const started = [...s.rooms.values()][0]!;
    // Issue #25: early in a match a late joiner takes over a bot (tests/seatHandoff.test.ts); this
    // room takes none, as a custom room with backfill off or any match past its first 60 s.
    started.lobby.settings.backfill = false;
    const late = new FakeConn();
    s.connect(late, now);
    s.message(late, hello('Late'), false, now);
    s.message(late, JSON.stringify({ t: 'join', room: started.id.toLowerCase() }), false, now);
    expect(late.last('denied')).toMatchObject({ code: 'room-started' });
    expect(late.closed).toBeNull();
    expect(started.clients.some((c) => c.join?.name === 'Late')).toBe(false);
    s.message(late, JSON.stringify({ t: 'quick' }), false, now);
    expect((late.last('lobby') as Extract<ServerMessage, { t: 'lobby' }>).lobby.room).not.toBe(started.id);
    expect(started.state).toBe('running');
  });

  it('rate-limits and cleans chat; team chat stays in the team', async () => {
    const { s, a, b } = await startedRoom();
    for (let i = 0; i < 10; i++) s.message(a, encode({ t: 'chat', text: `<b>hi</b> ${i}\u0007`, team: false }), false, now);
    const got = b.messages().filter((m) => m.t === 'chat');
    expect(got.length).toBe(3);
    expect(got[0]).toMatchObject({ from: 'Alpha', text: '<b>hi</b> 0', teamOnly: false });
    expect(a.messages().some((m) => m.t === 'sys' && /too fast/.test(m.text))).toBe(true);
    // Alpha and Bravo are on different teams (humans split evenly): team chat does not reach Bravo.
    now += 5000;
    s.message(a, encode({ t: 'chat', text: 'secret plan', team: true }), false, now);
    expect(b.messages().some((m) => m.t === 'chat' && m.text === 'secret plan')).toBe(false);
    expect(a.messages().some((m) => m.t === 'chat' && m.text === 'secret plan')).toBe(true);
  });

  it('splits humans evenly, fills 5v5 with bots, and drops silent clients', async () => {
    const { s, a, b } = await startedRoom();
    const r = [...s.rooms.values()][0]!;
    const w = r.world!;
    expect(w.robots.length).toBe(10);
    const humans = w.robots.filter((x) => !x.isBot);
    expect(humans.map((x) => x.team).sort()).toEqual(['blue', 'red']);
    expect(w.robots.filter((x) => x.team === 'red').length).toBe(5);
    // b goes silent; a keeps pinging.
    await run(s, 16000, [a]);
    expect(b.closed?.code).toBe(1001);
    expect(a.closed).toBeNull();
    expect(r.state).toBe('running');
  });

  it('snapshots carry the ack and rebuild the server state on the client side', async () => {
    const { s, a } = await startedRoom();
    let seq = 1;
    for (let k = 0; k < 12; k++) {
      s.message(a, JSON.stringify({ t: 'in', f: [packInput({ ...emptyInput(seq++), moveY: 1 })] }), false, now);
      await run(s, 16, []);
    }
    let state: unknown;
    let ack = 0;
    for (const m of a.messages()) if (m.t === 'snap') {
      state = applyPatch(state, m.d);
      ack = m.a;
    }
    const r = [...s.rooms.values()][0]!;
    const server = quantize(r.world!.snapshot()) as { tick: number };
    const client = state as { tick: number };
    // The client may be up to one snapshot (3 ticks) behind the live server state.
    expect(server.tick - client.tick).toBeLessThanOrEqual(3);
    expect(ack).toBeGreaterThan(0);
  });
});

describe('online loadout check with Stage 7 parts', () => {
  const build = (frame: string, shell: string, batteries: string[], weapons: Loadout['weapons']): Loadout => ({ name: 'S7', chassis: { frame, engine: 'hauler' }, body: { shell, batteries }, head: 'bucket', weapons, devices: [null, null] });
  const hello7 = (l: Loadout) => ({ t: 'hello' as const, v: PROTOCOL_VERSION, name: 'S7', loadout: l, level: 20 });

  it('accepts robots built from the new parts', () => {
    const ok = [
      build('roller', 'citadel', ['tank', 'tank'], [{ mechanism: 'twin', barrels: ['arc', 'arc'] }, { mechanism: 'yoke', barrels: ['churn'] }]),
      build('colossus', 'citadel', ['dynamo', 'tank'], [{ mechanism: 'yoke', barrels: ['sunbeam'] }, { mechanism: 'clamp', barrels: ['thumper'] }]),
      build('skimmer', 'quad', ['tank', 'cell'], [{ mechanism: 'grip', barrels: ['stitch'] }, { mechanism: 'grip', barrels: ['skipper'] }, { mechanism: 'yoke', barrels: ['scatterpack'] }, { mechanism: 'twin', barrels: ['slugger', 'slugger'] }]),
      build('raft', 'boiler', ['cell', 'dynamo'], [{ mechanism: 'clamp', barrels: ['arc'] }, null]),
    ];
    for (const l of ok) expect(checkHello(hello7(l))).toMatchObject({ ok: true });
  });

  it('rejects illegal combinations of them', () => {
    const bad: [Loadout, RegExp][] = [
      // Twin is a medium mechanism; Churn and Sunbeam are heavy barrels, Stitch is light.
      [build('roller', 'citadel', ['tank'], [{ mechanism: 'twin', barrels: ['churn', 'churn'] }, null]), /class/],
      [build('roller', 'citadel', ['tank'], [{ mechanism: 'clamp', barrels: ['sunbeam'] }, null]), /class/],
      [build('roller', 'citadel', ['tank'], [{ mechanism: 'twin', barrels: ['stitch', 'stitch'] }, null]), /class/],
      // Citadel / Crate / Boiler have two battery slots, the others one.
      [build('roller', 'vault', ['tank', 'dynamo'], [null, null]), /too many batteries/],
      [build('scoot', 'tin', ['cell', 'cell'], [null, null]), /too many batteries/],
      [build('roller', 'citadel', ['tank', 'tank', 'cell'], [null, null]), /too many batteries/],
      // A Twin takes two barrels, and they must be the same barrel.
      [build('roller', 'citadel', ['tank'], [{ mechanism: 'twin', barrels: ['arc'] }, null]), /takes 2 barrel/],
      [build('roller', 'citadel', ['tank'], [{ mechanism: 'twin', barrels: ['arc', 'slugger'] }, null]), /must be the same barrel/],
    ];
    for (const [l, why] of bad) {
      const r = checkHello(hello7(l));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message).toMatch(why);
    }
  });

  it('overweight is legal (§2.2) but the server sim runs the robot slower', async () => {
    // Scoot (light wheeler, 130 kg limit) carrying a Citadel with two heavy guns.
    const heavy = build('scoot', 'citadel', ['tank', 'tank'], [{ mechanism: 'yoke', barrels: ['churn'] }, { mechanism: 'yoke', barrels: ['sunbeam'] }]);
    expect(checkHello(hello7(heavy))).toMatchObject({ ok: true });
    const st = computeStats(heavy);
    expect(st.overweight).toBe(true);
    const s = setup();
    const c = join(s, 'Heavy', { loadout: heavy, level: 20 });
    expect(c.closed).toBeNull();
    await run(s, 1300, [c]);
    const robot = [...s.rooms.values()][0]!.world!.robots.find((x) => x.name === 'Heavy')!;
    expect(robot.stats.overweight).toBe(true);
    expect(robot.stats.topSpeed).toBeLessThan(getFrame('scoot').speed * getEngine('hauler').speedMult);
    expect(robot.stats.topSpeed).toBeCloseTo(st.topSpeed, 5);
  });
});

describe('internet-facing server options (Stage 8)', () => {
  const make = (o: Record<string, unknown>): GameServer => {
    now = 1000;
    return new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, ...o });
  };
  const joinFrom = (s: GameServer, ip: string, name: string, extra: Record<string, unknown> = {}): FakeConn => {
    const c = new FakeConn();
    (c as unknown as { ip: string }).ip = ip;
    s.connect(c, now);
    s.message(c, hello(name, extra), false, now);
    if (!c.closed) s.message(c, JSON.stringify({ t: 'quick' }), false, now);
    return c;
  };

  it('join code: missing / wrong refused with a clear message, right one joins', () => {
    const s = make({ joinCode: 'open sesame' });
    const none = joinFrom(s, '1.1.1.1', 'NoCode');
    expect(none.last('error')).toMatchObject({ code: 'join-code', message: expect.stringMatching(/needs a join code/) });
    expect(none.closed).toBeTruthy();
    const wrong = joinFrom(s, '1.1.1.1', 'Wrong', { code: 'open says me' });
    expect(wrong.last('error')).toMatchObject({ code: 'join-code', message: expect.stringMatching(/Wrong join code/) });
    const right = joinFrom(s, '1.1.1.1', 'Right', { code: ' open sesame ' });
    expect(right.closed).toBeNull();
    expect(right.last('rooms')).toBeTruthy();
  });

  it('join code attempts are rate-limited per address (even the right code waits)', () => {
    const s = make({ joinCode: 'k3y' });
    for (let i = 0; i < 5; i++) expect(joinFrom(s, '2.2.2.2', `G${i}`, { code: `guess${i}` }).last('error')).toMatchObject({ code: 'join-code' });
    expect(joinFrom(s, '2.2.2.2', 'Late', { code: 'k3y' }).last('error')).toMatchObject({ code: 'join-code-limit' });
    // Another address is not affected; after the window the first may try again.
    expect(joinFrom(s, '3.3.3.3', 'Other', { code: 'k3y' }).closed).toBeNull();
    now += 61_000;
    expect(joinFrom(s, '2.2.2.2', 'Later', { code: 'k3y' }).closed).toBeNull();
  });

  it('a socket that never joins is closed, even if it keeps pinging; a joined player is not', async () => {
    const s = make({});
    const idle = new FakeConn();
    s.connect(idle, now);
    const player = joinFrom(s, '4.4.4.4', 'Player');
    await run(s, 19_000, [idle, player]);
    expect(idle.closed).toBeNull();
    await run(s, 2_000, [idle, player]);
    expect(idle.closed).toMatchObject({ code: 1008 });
    expect(player.closed).toBeNull();
    expect(s.clients.size).toBe(1);
  });

  it('only loopback and private addresses count as local (who may read /status)', () => {
    for (const ip of ['127.0.0.1', '::1', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.0.46', '169.254.1.1', 'fd12:3456::1', 'fe80::1']) expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.0.1', '11.0.0.1', '2001:4860::1', 'unknown', '', '10.0.0.1.evil']) expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it('caps clients and rooms with readable refusals', async () => {
    const s = make({ maxClients: 2 });
    joinFrom(s, '4.4.4.4', 'A');
    joinFrom(s, '4.4.4.5', 'B');
    const third = joinFrom(s, '4.4.4.6', 'C');
    expect(third.last('error')).toMatchObject({ code: 'server-full' });
    expect(s.clients.size).toBe(2);

    const r = make({ maxRooms: 1 });
    const a = joinFrom(r, '5.5.5.5', 'A');
    r.message(a, JSON.stringify({ t: 'quick' }), false, now);
    await run(r, 1300, [a]); // room starts -> no longer open
    // Issue #25: and it takes no late joiners here (else B would take over one of its bots)
    [...r.rooms.values()][0]!.lobby.settings.backfill = false;
    const b = joinFrom(r, '5.5.5.6', 'B');
    r.message(b, JSON.stringify({ t: 'quick' }), false, now);
    expect(b.last('denied')).toMatchObject({ code: 'server-full', message: expect.stringMatching(/rooms are busy/) });
    r.message(b, JSON.stringify({ t: 'create' }), false, now);
    expect(b.last('denied')).toMatchObject({ code: 'server-full' });
    expect(b.closed).toBeNull();
    expect(r.rooms.size).toBe(1);
  });

  it('shutdown tells every client, ends the rooms and refuses new connections', async () => {
    const s = make({});
    const a = joinFrom(s, '6.6.6.6', 'A');
    await run(s, 1300, [a]);
    s.shutdown('The server is restarting — try again in a minute');
    expect(a.messages().some((m) => m.t === 'sys' && /restarting/.test(m.text))).toBe(true);
    expect(a.closed).toBeTruthy();
    expect([...s.rooms.values()].every((x) => x.state === 'closed')).toBe(true);
    const late = joinFrom(s, '6.6.6.7', 'Late');
    expect(late.last('error')).toMatchObject({ code: 'restarting' });
  });
});

describe('telemetry: what players\' games report (the server stamps and passes it to its log)', () => {
  /** A stats window as the client sends it (src/client/net/sessionStats.ts). */
  const statsWindow = (o: Record<string, unknown> = {}): Record<string, unknown> => ({
    secs: 10, frames: 600, frameMs: { p50: 16.7, p95: 18.1, p99: 33.4, max: 61.2 }, hitches: 1,
    rttMs: 48, rttMaxMs: 55, snapshots: 200, corrections: 31, underruns: 0, unackedMax: 9,
    bigCorrections: [[0.31, 12, 9.2]], stallsMs: [420], tier: 'medium', renderScale: 0.85, ...o,
  });
  async function roomWithLog(): Promise<{ s: GameServer; a: FakeConn; records: Record<string, unknown>[] }> {
    now = 1000;
    const records: Record<string, unknown>[] = [];
    const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, telemetry: (r) => records.push(r) });
    const a = join(s, 'Alpha');
    await run(s, 1300, [a]);
    expect(a.last('start')).toBeTruthy();
    return { s, a, records };
  }
  const ofKind = (records: Record<string, unknown>[], kind: string): Record<string, unknown>[] => records.filter((r) => r.kind === kind);

  it('a stats window from a player in a match is logged once, with the room, the server tick and the pilot', async () => {
    const { s, a, records } = await roomWithLog();
    const room = [...s.rooms.values()][0]!;
    s.message(a, JSON.stringify({ t: 'stat', k: 'stats', d: statsWindow() }), false, now);
    expect(ofKind(records, 'stats')).toEqual([{ kind: 'stats', room: room.id, tick: roomTick(s), pilot: 'Alpha', ...statsWindow(), input: 'kbm' }]); // issue #68: the device, stamped by the server
  });

  it('only the listed fields get in, numbers within bounds; nonsense is dropped and the player stays in the match', async () => {
    const { s, a, records } = await roomWithLog();
    const send = (m: unknown): void => s.message(a, JSON.stringify(m), false, now);
    send({ t: 'stat', k: 'stats', d: statsWindow({ secs: -5, frames: 1e12, rttMs: 'fast', tier: 'x'.repeat(500), password: 'hunter2', bigCorrections: [[0.3, 12, 9], 'x', [1, 2]], stallsMs: [420, null] }) });
    const [r] = ofKind(records, 'stats');
    expect(r).toMatchObject({ secs: 0, frames: 1e6, tier: 'x'.repeat(12), bigCorrections: [[0.3, 12, 9]], stallsMs: [420] });
    expect(r).not.toHaveProperty('rttMs');
    expect(r).not.toHaveProperty('password');
    // an unknown kind, no fields at all, fields of the wrong shape: nothing is logged
    send({ t: 'stat', k: 'shell', d: { cmd: 'rm -rf' } });
    send({ t: 'stat', k: 'stats' });
    send({ t: 'stat', k: 'stats', d: [1, 2, 3] });
    send({ t: 'stat', k: 7, d: statsWindow() });
    send({ t: 'stat' });
    expect(records.filter((x) => x.kind !== 'match')).toHaveLength(1);
    expect(a.closed).toBeNull();
    expect(a.last('error')).toBeUndefined();
  });

  it('a client that reports far more often than the game does is cut off at its allowance, not kicked', async () => {
    const { s, a, records } = await roomWithLog();
    // the game sends one window every 10 s; 100 in the same instant is a broken or hostile client
    for (let k = 0; k < 100; k++) s.message(a, JSON.stringify({ t: 'stat', k: 'stats', d: statsWindow() }), false, now);
    expect(ofKind(records, 'stats')).toHaveLength(STAT_BURST);
    expect(STAT_BURST).toBeLessThanOrEqual(10);
    expect(a.closed).toBeNull();
    // and it is let in again at the game's own pace
    await run(s, 10_000, [a]);
    s.message(a, JSON.stringify({ t: 'stat', k: 'stats', d: statsWindow() }), false, now);
    expect(ofKind(records, 'stats').length).toBeGreaterThan(STAT_BURST);
  });

  it('a room reports every 10 s of play: how long its ticks took, and per pilot the ticks it ran without a fresh input', async () => {
    now = 1000;
    const records: Record<string, unknown>[] = [];
    const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, telemetry: (r) => records.push(r) });
    const a = join(s, 'Alpha');
    const b = join(s, 'Bravo');
    await run(s, 1300, [a, b]);
    const room = [...s.rooms.values()][0]!;
    // Alpha's game sends one input and then freezes; Bravo's sends one for every tick, as a healthy one does
    let seq = 1;
    let sentAt = roomTick(s);
    s.message(a, JSON.stringify({ t: 'in', f: [packInput({ ...emptyInput(1), moveY: 1 })] }), false, now);
    // the second report: the first also covers the ticks before Bravo's game had started sending
    while (ofKind(records, 'room').length < 2 && now < 40_000) {
      now += 16;
      s.update(now);
      reportLoaded(s, now);
      for (; sentAt < roomTick(s); sentAt++) s.message(b, JSON.stringify({ t: 'in', f: [packInput({ ...emptyInput(seq++), moveY: 1 })] }), false, now);
      // Alpha's socket stays alive (pings are not inputs), or the server would drop it as silent
      if (now % 1000 < 16) s.message(a, JSON.stringify({ t: 'ping', c: now }), false, now);
      await Promise.resolve();
    }
    const [first, r] = ofKind(records, 'room') as [{ pilots: { pilot: string; starved: number }[] }, { room: string; tick: number; ticks: number; tickMs: { p50: number; p99: number; max: number }; over: number; pilots: { pilot: string; starved: number }[] }];
    expect(r.room).toBe(room.id);
    // 10 s at 60 ticks a second
    expect(r.ticks).toBe(600);
    expect(r.tick).toBe(1200);
    expect(r.tickMs.p50).toBeGreaterThan(0);
    expect(r.tickMs.p50).toBeLessThanOrEqual(r.tickMs.p99);
    expect(r.tickMs.p99).toBeLessThanOrEqual(r.tickMs.max);
    expect(r.over).toBeGreaterThanOrEqual(0);
    const starved = Object.fromEntries(r.pilots.map((p) => [p.pilot, p.starved]));
    expect(starved.Alpha).toBe(600);
    expect(starved.Bravo).toBe(0);
    // the ticks before a game's first input (it is still loading the match) are not held against it
    expect(first.pilots.find((p) => p.pilot === 'Bravo')!.starved).toBe(0);
  });

  it('the start of a match is logged: the room, mode, map and seed, who flies and how many bots fill in', async () => {
    const { s, records } = await roomWithLog();
    const room = [...s.rooms.values()][0]!;
    // 5 against 5 with one human
    expect(ofKind(records, 'match')).toEqual([{ kind: 'match', event: 'start', room: room.id, mode: 'tdm', map: 'foundry2', seed: room.seed, humans: ['Alpha'], bots: 9 }]);
  });

  it('issue #83: the end of a match is logged with what every robot did, humans and bots marked, no names', async () => {
    const { s, a, records } = await roomWithLog();
    const room = [...s.rooms.values()][0]!;
    const world = room.world!;
    const me = world.getRobot(1)!;
    const foe = world.robots.find((r) => r.team !== me.team)!;
    // a hit from the pilot's robot on an enemy, as the sim reports it
    world.emit({ type: 'damage', targetId: foe.id, slot: 'body', amount: 25, sourceId: me.id, weaponId: 'rivet', pos: [0, 0, 0], splash: false });
    world.mode.state.phase = 'active';
    world.mode.state.timer = 0.05;
    const end = (): Record<string, unknown> | undefined => records.find((r) => r.kind === 'match' && r.event === 'end');
    while (!end() && now < 60_000) await run(s, 160, [a]);
    const rec = end()! as { mode: string; map: string; winner: string; robots: Record<string, unknown>[] };
    expect(rec).toMatchObject({ mode: 'tdm', map: 'foundry2', winner: 'draw', reason: 'time' });
    expect(rec.robots).toHaveLength(10);
    expect(rec.robots.filter((r) => r.human).map((r) => r.seat)).toEqual([1]);
    expect(rec.robots.find((r) => r.seat === 1)).toMatchObject({ team: me.team, result: 'draw', dmg: 25, dmgBy: { rivet: 25 }, parts: { frame: STARTER_LOADOUT.chassis.frame, shell: STARTER_LOADOUT.body.shell } });
    expect(rec.robots.find((r) => r.seat === foe.id)).toMatchObject({ human: false, taken: 25 });
    // no pilot or robot names in it (the start record names the pilots, as it did before)
    expect(JSON.stringify(rec)).not.toContain('Alpha');
    expect(JSON.stringify(rec)).not.toContain(STARTER_LOADOUT.name);
  });

  it('an error a player\'s game ran into is logged with its text, cut to a sane length', async () => {
    const { s, a, records } = await roomWithLog();
    const room = [...s.rooms.values()][0]!;
    s.message(a, JSON.stringify({ t: 'stat', k: 'err', d: { what: 'error', message: 'm'.repeat(5000), stack: 'TypeError: x is undefined\n    at Hud.update (hud.js:10:5)', state: 'match', build: 'ab12cd3', agoSecs: 1.5, cookie: 'secret' } }), false, now);
    expect(ofKind(records, 'err')).toEqual([
      { kind: 'err', room: room.id, tick: roomTick(s), pilot: 'Alpha', what: 'error', message: 'm'.repeat(500), stack: 'TypeError: x is undefined\n    at Hud.update (hud.js:10:5)', state: 'match', build: 'ab12cd3', agoSecs: 1.5 },
    ]);
  });

  it('what a player plays on is logged when its game says so: build, browser, graphics card, screen', async () => {
    const { s, a, records } = await roomWithLog();
    const d = { build: 'ab12cd3', ua: 'Mozilla/5.0 (Macintosh) Chrome/142', gpu: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)', screen: [1728, 1117, 2], cores: 10 };
    s.message(a, JSON.stringify({ t: 'stat', k: 'client', d: { ...d, screen: [1728, 1117, 2, 99, 'x'], fingerprint: 'nope' } }), false, now);
    expect(ofKind(records, 'client')).toMatchObject([{ kind: 'client', pilot: 'Alpha', ...d }]);
    expect(ofKind(records, 'client')[0]).not.toHaveProperty('fingerprint');
  });

  it('a log that fails (a full or broken disk) costs neither the player the connection nor the room its match', async () => {
    now = 1000;
    const said: string[] = [];
    const s = new GameServer({ lobbySeconds: 1, log: (m) => said.push(m), mode: 'tdm', map: 'foundry2', random: () => 0.42, telemetry: () => { throw new Error('disk on fire'); } });
    const a = join(s, 'Alpha');
    await run(s, 1300, [a]);
    expect(a.last('start')).toBeTruthy();
    s.message(a, JSON.stringify({ t: 'stat', k: 'stats', d: statsWindow() }), false, now);
    // past the room's own 10 s report
    await run(s, 11_000, [a]);
    expect(a.closed).toBeNull();
    expect(a.last('error')).toBeUndefined();
    expect([...s.rooms.values()][0]!.state).toBe('running');
    expect(roomTick(s)).toBeGreaterThan(600);
    // said once, not once per record
    expect(said.filter((m) => m.includes('disk on fire'))).toHaveLength(1);
  });

  it('errors are capped per connection, so a game stuck in an error loop cannot use up the log\'s room for the day', async () => {
    const { s, a, records } = await roomWithLog();
    // one error every 2 s for over three minutes (the pace the allowance refills at)
    for (let k = 0; k < 100; k++) {
      now += 2000;
      s.message(a, JSON.stringify({ t: 'stat', k: 'err', d: { what: 'error', message: `boom ${k}`, stack: 'x'.repeat(2000) } }), false, now);
    }
    expect(ofKind(records, 'err')).toHaveLength(MAX_ERROR_REPORTS);
    expect(MAX_ERROR_REPORTS).toBeLessThanOrEqual(50);
    // its stats still get through
    s.message(a, JSON.stringify({ t: 'stat', k: 'stats', d: statsWindow() }), false, now);
    expect(ofKind(records, 'stats')).toHaveLength(1);
    expect(a.closed).toBeNull();
  });
});

describe('a room that hits a server error ends alone (issue #49)', () => {
  it('room A\'s world throws on tick 100: its players get 1011 and the reason, room B plays on to tick 1000 without a gap', async () => {
    now = 1000;
    const said: string[] = [];
    const records: Record<string, unknown>[] = [];
    const s = new GameServer({ lobbySeconds: 1, log: (m) => said.push(m), mode: 'tdm', map: 'foundry2', random: () => 0.42, telemetry: (r) => records.push(r) });
    const a1 = join(s, 'Alpha');
    const a2 = join(s, 'Bravo');
    await run(s, 1300, [a1, a2]);
    expect(a1.last('start')).toBeTruthy();
    // Issue #25: room A takes no late joiners here, so the next two do not take over its bots
    [...s.rooms.values()][0]!.lobby.settings.backfill = false;
    // room A is running, so quick play opens room B for the next two
    const b1 = join(s, 'Charlie');
    const b2 = join(s, 'Delta');
    const all = [a1, a2, b1, b2];
    await run(s, 1300, all);
    expect(b1.last('start')).toBeTruthy();
    expect(s.rooms.size).toBe(2);
    const [roomA, roomB] = [...s.rooms.values()];
    expect(roomA!.clients.map((c) => c.join!.name)).toEqual(['Alpha', 'Bravo']);
    // a bug in the sim: room A's world throws on its 100th tick
    const world = roomA!.world!;
    const step = world.step.bind(world);
    world.step = (inputs) => {
      if (world.tick + 1 >= 100) throw new Error('sim bug: robot fell through the floor');
      step(inputs);
    };

    while (roomB!.world && roomB!.world.tick < 1000) await run(s, 160, all);
    expect(roomB!.state).toBe('running');
    expect(roomB!.world!.tick).toBeGreaterThanOrEqual(1000);

    // room A: closed for its own players with 1011 and a readable reason, and gone from the server
    for (const c of [a1, a2]) expect(c.closed).toEqual({ code: 1011, reason: 'This match hit a server error — sorry' });
    expect(s.rooms.has(roomA!.id)).toBe(false);
    expect(roomA!.state).toBe('closed');

    // room B: still connected, and every snapshot from its start to tick 1000 arrived (one per TICKS_PER_SNAPSHOT ticks)
    for (const c of [b1, b2]) {
      expect(c.closed).toBeNull();
      const ticks = c.messages().filter((m) => m.t === 'snap').map((m) => (m as Extract<ServerMessage, { t: 'snap' }>).k);
      expect(ticks.length).toBeGreaterThan(300);
      for (let i = 1; i < ticks.length; i++) expect(ticks[i]! - ticks[i - 1]!).toBe(3);
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(999);
    }

    // one log entry with the stack, the room, mode, map, seed and tick, so `npm run sim` can replay it
    const crash = said.filter((m) => m.includes('sim bug'));
    expect(crash).toHaveLength(1);
    expect(crash[0]).toContain(`[room ${roomA!.id}]`);
    expect(crash[0]).toContain(`seed ${roomA!.seed}`);
    expect(crash[0]).toContain('tdm on foundry2');
    expect(crash[0]).toContain('after tick 99');
    expect(crash[0]).toContain(`npm run sim -- --modes=tdm --maps=foundry2 --size=5 ${roomA!.seed}`);
    expect(crash[0]).toMatch(/\n\s+at /); // the stack trace
    // and one `match` telemetry record saying so
    expect(records.filter((r) => r.kind === 'match' && r.event === 'crash')).toEqual([
      expect.objectContaining({ kind: 'match', event: 'crash', room: roomA!.id, mode: 'tdm', map: 'foundry2', seed: roomA!.seed, tick: 99, message: 'sim bug: robot fell through the floor' }),
    ]);
  }, 60_000);

  it('a lobby whose housekeeping throws is closed the same way; the server keeps serving', async () => {
    now = 1000;
    const said: string[] = [];
    const s = new GameServer({ lobbySeconds: 30, log: (m) => said.push(m), mode: 'tdm', map: 'foundry2', random: () => 0.42 });
    const a = join(s, 'Alpha');
    const room = [...s.rooms.values()][0]!;
    room.lobbyUpdate = () => {
      throw new Error('lobby bug');
    };
    await run(s, 100, [a]);
    expect(a.closed).toEqual({ code: 1011, reason: 'This match hit a server error — sorry' });
    expect(s.rooms.size).toBe(0);
    expect(said.filter((m) => m.includes('lobby bug'))).toHaveLength(1);
    // the next player gets a fresh room
    const b = join(s, 'Bravo');
    expect(b.last('lobby')).toBeTruthy();
  });
});

describe('errors outside rooms (process guard, issue #49)', () => {
  function guarded(): { proc: EventEmitter; said: string[]; exits: number[]; guard: ReturnType<typeof installCrashGuard>; at: { t: number } } {
    const proc = new EventEmitter();
    const said: string[] = [];
    const exits: number[] = [];
    const at = { t: 0 };
    const guard = installCrashGuard({ proc, log: (m) => said.push(m), exit: (code) => exits.push(code), now: () => at.t });
    return { proc, said, exits, guard, at };
  }

  it('once serving, an uncaught exception or unhandled rejection is logged with its stack and the server keeps going', () => {
    const { proc, said, exits, guard } = guarded();
    guard.serving();
    proc.emit('uncaughtException', new Error('socket hiccup'));
    proc.emit('unhandledRejection', new Error('a promise nobody awaited'));
    proc.emit('unhandledRejection', 'not even an Error');
    expect(exits).toEqual([]);
    expect(said).toHaveLength(3);
    expect(said[0]).toContain('socket hiccup');
    expect(said[0]).toMatch(/\n\s+at /);
    expect(said[1]).toContain('a promise nobody awaited');
    expect(said[2]).toContain('not even an Error');
  });

  it('truly fatal states still end the process so the scheduled task restarts it: an error before serving, or a storm of them', () => {
    const early = guarded();
    early.proc.emit('uncaughtException', Object.assign(new Error('listen EADDRINUSE'), { code: 'EADDRINUSE' }));
    expect(early.exits).toEqual([1]);

    const storm = guarded();
    storm.guard.serving();
    for (let i = 0; i < CRASH_GUARD_MAX_ERRORS; i++) {
      storm.at.t += 1000;
      storm.proc.emit('uncaughtException', new Error(`loop bug ${i}`));
    }
    expect(storm.exits).toEqual([]);
    // spread out, they never add up to a storm
    storm.at.t += CRASH_GUARD_WINDOW_MS;
    storm.proc.emit('uncaughtException', new Error('much later'));
    expect(storm.exits).toEqual([]);
    for (let i = 0; i < CRASH_GUARD_MAX_ERRORS; i++) storm.proc.emit('uncaughtException', new Error('again and again'));
    expect(storm.exits).toEqual([1]);
    expect(storm.said.at(-1)).toMatch(/restart/i);
  });
});

describe('lobbies (protocol 2): browse, create, join, host controls', () => {
  type Lobby = Extract<ServerMessage, { t: 'lobby' }>['lobby'];
  type Rooms = Extract<ServerMessage, { t: 'rooms' }>['rooms'];
  const connect = (s: GameServer, name: string): FakeConn => {
    const c = new FakeConn();
    s.connect(c, now);
    s.message(c, hello(name), false, now);
    return c;
  };
  const send = (s: GameServer, c: FakeConn, m: Record<string, unknown>): void => s.message(c, JSON.stringify(m), false, now);
  const lobbyOf = (c: FakeConn): Lobby => (c.last('lobby') as Extract<ServerMessage, { t: 'lobby' }>).lobby;
  const roomsOf = (c: FakeConn): Rooms => (c.last('rooms') as Extract<ServerMessage, { t: 'rooms' }>).rooms;
  const humanIds = (l: Lobby, t: 'red' | 'blue'): number[] => l.teams[t].flatMap((x) => (x.kind === 'human' ? [x.id] : []));
  const startOf = (c: FakeConn) => (c.last('start') as Extract<ServerMessage, { t: 'start' }>).config;

  it('hello opens the room list; a new custom lobby appears in it; private lobbies are joined by code only', async () => {
    const s = setup(20);
    const host = connect(s, 'Host');
    expect(roomsOf(host)).toEqual([]);
    const other = connect(s, 'Other');
    send(s, host, { t: 'create' });
    const l = lobbyOf(host);
    expect(l).toMatchObject({ kind: 'custom', host: l.you, countdown: null, blocker: null, settings: { teamSize: 5, fill: 'mixed', listed: true } });
    await run(s, 600, [host, other]);
    expect(roomsOf(other)).toEqual([expect.objectContaining({ id: l.room, kind: 'custom', name: "Host's lobby", state: 'lobby', humans: 1, seats: 10 })]);
    send(s, host, { t: 'set', settings: { listed: false } });
    await run(s, 600, [host, other]);
    expect(roomsOf(other)).toEqual([]);
    send(s, other, { t: 'join', room: l.room });
    expect(lobbyOf(other)).toMatchObject({ room: l.room, host: l.you });
    expect(lobbyOf(host).teams.red.length + lobbyOf(host).teams.blue.length).toBe(2);
  });

  it('host builds the match: teams, a placed hard bot, no fill, Ready — and the server plays exactly that', async () => {
    const s = setup(20);
    const a = connect(s, 'Alpha');
    const b = connect(s, 'Bravo');
    send(s, a, { t: 'create', settings: { teamSize: 2, fill: 'off' } });
    const room = lobbyOf(a).room;
    send(s, b, { t: 'join', room });
    const aId = lobbyOf(a).you;
    const bId = lobbyOf(b).you;
    const mine = humanIds(lobbyOf(a), 'red').includes(aId) ? 'red' : 'blue';
    const theirs = mine === 'red' ? 'blue' : 'red';
    send(s, b, { t: 'set', settings: { teamSize: 4 } });
    expect(b.last('denied')).toMatchObject({ code: 'lobby', message: expect.stringMatching(/host/) });
    send(s, a, { t: 'move', player: bId, team: mine });
    send(s, a, { t: 'bot', op: 'add', team: theirs, skill: 'hard' });
    expect(humanIds(lobbyOf(b), mine).sort()).toEqual([aId, bId].sort());
    expect(lobbyOf(b).teams[theirs]).toEqual([{ kind: 'bot', skill: 'hard' }]);
    send(s, a, { t: 'start' });
    expect(a.last('denied')).toMatchObject({ message: expect.stringMatching(/Waiting for Bravo/) });
    expect(lobbyOf(a).blocker).toMatch(/Bravo/);
    send(s, b, { t: 'ready', ready: true });
    expect(lobbyOf(a).blocker).toBeNull();
    send(s, a, { t: 'start' });
    await run(s, 300, [a, b]);
    expect(a.last('start')).toBeTruthy();
    const cfg = startOf(a);
    expect(cfg.players.length).toBe(3);
    expect(cfg.players.filter((p) => !p.isBot).map((p) => p.team)).toEqual([mine, mine]);
    expect(cfg.players.filter((p) => p.isBot)).toEqual([expect.objectContaining({ team: theirs, difficulty: 'hard' })]);
    expect(s.rooms.get(room)!.world!.robots.length).toBe(3);
  });

  it('empty seats are filled with bots of the chosen skill', async () => {
    const s = setup(20);
    const a = connect(s, 'Solo');
    send(s, a, { t: 'create', settings: { teamSize: 3, fill: 'easy' } });
    send(s, a, { t: 'bot', op: 'add', team: 'red', skill: 'hard' });
    send(s, a, { t: 'start' });
    await run(s, 300, [a]);
    const cfg = startOf(a);
    expect(cfg.players.length).toBe(6);
    const bots = cfg.players.filter((p) => p.isBot);
    expect(bots.filter((p) => p.difficulty === 'hard').length).toBe(1);
    expect(bots.filter((p) => p.difficulty === 'easy').length).toBe(4);
  });

  it('leave and kick send players back to the room list; the host role passes on', () => {
    const s = setup(20);
    const a = connect(s, 'Ann');
    const b = connect(s, 'Bob');
    const c = connect(s, 'Cy');
    send(s, a, { t: 'create' });
    const room = lobbyOf(a).room;
    send(s, b, { t: 'join', room });
    send(s, c, { t: 'join', room });
    const cyId = lobbyOf(c).you;
    c.sent.length = 0;
    send(s, a, { t: 'kick', player: cyId });
    expect(c.last('denied')).toMatchObject({ code: 'kicked' });
    expect(c.last('rooms')).toBeTruthy();
    expect(c.closed).toBeNull();
    send(s, b, { t: 'kick', player: lobbyOf(a).you });
    expect(b.last('denied')).toMatchObject({ code: 'lobby' });
    a.sent.length = 0;
    send(s, a, { t: 'leave' });
    expect(a.last('rooms')).toBeTruthy();
    expect(lobbyOf(b).host).toBe(lobbyOf(b).you);
    expect(b.messages().some((m) => m.t === 'sys' && /Bob is now the host/.test(m.text))).toBe(true);
    // Cy can come back.
    send(s, c, { t: 'join', room });
    expect(lobbyOf(c).room).toBe(room);
  });

  it('quick play rooms take no host commands and start on their own', async () => {
    const s = setup(1);
    const a = connect(s, 'Q1');
    send(s, a, { t: 'quick' });
    expect(lobbyOf(a)).toMatchObject({ kind: 'quick', host: null, blocker: null });
    expect(typeof lobbyOf(a).countdown).toBe('number');
    send(s, a, { t: 'set', settings: { teamSize: 1 } });
    expect(a.last('denied')).toBeTruthy();
    send(s, a, { t: 'ready', ready: true });
    send(s, a, { t: 'start' });
    expect(a.last('start')).toBeUndefined();
    await run(s, 1300, [a]);
    expect(a.last('start')).toBeTruthy();
  });

  it('guessing room codes is capped; lobby command floods are slowed; a stale custom lobby closes', async () => {
    const s = setup(20);
    const g = connect(s, 'Guess');
    for (let i = 0; i < 20; i++) {
      now += 200; // within the lobby command allowance: only the wrong codes count
      send(s, g, { t: 'join', room: `ZZ${i}` });
    }
    expect(g.closed).toBeNull();
    expect(g.last('denied')).toMatchObject({ code: 'no-room' });
    now += 200;
    send(s, g, { t: 'join', room: 'ZZZZ' });
    expect(g.closed).toBeTruthy();

    const h = connect(s, 'Host');
    send(s, h, { t: 'create' });
    for (let i = 0; i < 40; i++) send(s, h, { t: 'set', settings: { listed: i % 2 === 0 } });
    expect(h.messages().some((m) => m.t === 'denied' && m.code === 'too-fast')).toBe(true);
    expect(h.closed).toBeNull();

    const room = s.rooms.get(lobbyOf(h).room)!;
    room.lobbyDeadline = now;
    await run(s, 50, [h]);
    expect(h.last('denied')).toMatchObject({ code: 'lobby-expired' });
    expect(h.closed).toBeNull();
    expect(s.rooms.has(room.id)).toBe(false);
  });

  it('a new custom lobby offers the rotation maps as its pool; the match is played on one drawn from the host pool', async () => {
    const s = new GameServer({ lobbySeconds: 20, log: () => undefined, mode: 'tdm', random: () => 0.42 });
    now = 1000;
    const a = connect(s, 'Pooler');
    send(s, a, { t: 'create' });
    expect([...lobbyOf(a).settings.pool].sort()).toEqual([...BATTLE_MAP_IDS].sort());
    send(s, a, { t: 'set', settings: { pool: ['drydock2', 'gulch2', 'frostworks2'], teamSize: 1, fill: 'easy' } });
    const pool = lobbyOf(a).settings.pool;
    expect(pool.sort()).toEqual(['drydock2', 'frostworks2', 'gulch2']);
    send(s, a, { t: 'start' });
    await run(s, 400, [a]);
    const cfg = startOf(a);
    expect(pool).toContain(cfg.map);
    expect([...s.rooms.values()][0]!.world!.map.id).toBe(cfg.map);
  });

  it('a lobby setting or a server option naming a map that has left the game is refused, and rooms keep known maps', async () => {
    // Old clients, remembered settings and start scripts may still name the old small maps.
    const s = new GameServer({ lobbySeconds: 20, log: () => undefined, mode: 'tdm', random: () => 0.42 });
    now = 1000;
    const a = connect(s, 'Oldtimer');
    send(s, a, { t: 'create', settings: { pool: ['highmark', 'gulch'] } });
    expect(a.last('denied')).toMatchObject({ code: 'bad-settings' });
    expect([...lobbyOf(a).settings.pool].sort()).toEqual([...BATTLE_MAP_IDS].sort());
    send(s, a, { t: 'set', settings: { map: 'foundry' } });
    expect(a.last('denied')).toMatchObject({ code: 'lobby', message: 'Unknown map' });
    expect([...lobbyOf(a).settings.pool].sort()).toEqual([...BATTLE_MAP_IDS].sort());
    // a server started with a removed map plays a rotation map instead
    const old = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'wrenfield', random: () => 0.42 });
    now = 1000;
    const b = join(old, 'Bravo');
    await run(old, 1300, [b]);
    expect(BATTLE_MAP_IDS).toContain(startOf(b).map);
  });

  it('nonsense lobby messages are cleaned or refused, never crash', () => {
    const s = setup(20);
    const a = connect(s, 'Fuzz');
    send(s, a, { t: 'create', settings: { teamSize: 'many', mode: 42, fill: {}, listed: 'yes' } });
    expect(lobbyOf(a).settings).toMatchObject({ teamSize: 5, fill: 'mixed', listed: true });
    send(s, a, { t: 'bot', op: 'remove', team: 'red', index: 99 });
    expect(a.last('denied')).toMatchObject({ code: 'lobby' });
    send(s, a, { t: 'move', player: -1, team: 'green' });
    expect(a.last('error')).toMatchObject({ code: 'bad-message' });
  });
});

describe('draining before a deploy (issue #50)', () => {
  const UPDATING = { code: 'updating', message: 'Server updating — back in a few minutes' };
  const connect = (s: GameServer, name: string): FakeConn => {
    const c = new FakeConn();
    s.connect(c, now);
    s.message(c, hello(name), false, now);
    return c;
  };
  const send = (s: GameServer, c: FakeConn, m: Record<string, unknown>): void => s.message(c, JSON.stringify(m), false, now);
  const after = (c: FakeConn, from: number): ServerMessage[] => c.messages().slice(from);

  it('one running match and one lobby: the lobby closes with the message, the match plays to its end, then nobody is left and nobody gets in', async () => {
    now = 1000;
    const records: Record<string, unknown>[] = [];
    const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, telemetry: (r) => records.push(r) });
    const a = join(s, 'Alpha');
    const b = join(s, 'Bravo');
    await run(s, 1300, [a, b]);
    expect(a.last('start')).toBeTruthy();
    const host = connect(s, 'Host');
    send(s, host, { t: 'create' });
    expect(host.last('lobby')).toBeTruthy();
    const browsing = connect(s, 'Browser');
    expect(s.health()).toEqual({ draining: false, rooms: 2, clients: 4 });

    const seen = [a, b, host, browsing].map((c) => c.sent.length);
    s.drain(now);

    // the lobby is closed and its player is back in the room list, told why; the socket stays
    const toHost = after(host, seen[2]!);
    expect(toHost.map((m) => m.t)).toContain('rooms');
    expect(toHost.at(-1)).toEqual({ t: 'denied', ...UPDATING });
    expect(host.closed).toBeNull();
    // the browsing player is told too, and no new room opens for anyone
    expect(after(browsing, seen[3]!)).toContainEqual({ t: 'denied', ...UPDATING });
    for (const m of [{ t: 'quick' }, { t: 'create' }]) {
      const n = browsing.sent.length;
      send(s, browsing, m);
      expect(after(browsing, n)).toEqual([{ t: 'denied', ...UPDATING }]);
    }
    // the players in the match learn that it is the last one before the update
    for (const [i, c] of [a, b].entries()) expect(after(c, seen[i]!)).toContainEqual({ t: 'sys', text: expect.stringMatching(/update/i) });
    await run(s, 100, [a, b, host, browsing]);
    expect(s.health()).toEqual({ draining: true, rooms: 1, clients: 4 });
    expect(a.closed).toBeNull();

    // the match ends normally (time runs out) and both players get the result
    const room = [...s.rooms.values()][0]!;
    room.world!.mode.state.phase = 'active';
    room.world!.mode.state.timer = 0.05;
    while (s.rooms.size) await run(s, 160, [a, b, host, browsing]);
    for (const c of [a, b]) {
      expect(c.last('end')).toMatchObject({ t: 'end', winner: 'draw', reason: 'time' });
      expect(c.closed).toEqual({ code: 1000, reason: 'match over' });
    }
    expect(records.filter((r) => r.kind === 'match' && r.event === 'end')).toEqual([expect.objectContaining({ reason: 'time' })]);

    // drained: the ones still looking at the room list are let go with the message, so the deploy can go ahead
    await run(s, 100, [host, browsing]);
    for (const c of [host, browsing]) {
      expect(c.last('error')).toEqual({ t: 'error', ...UPDATING });
      expect(c.closed).toEqual({ code: 1012, reason: UPDATING.message });
    }
    expect(s.health()).toEqual({ draining: true, rooms: 0, clients: 0 });
    const late = connect(s, 'Late');
    expect(late.last('error')).toMatchObject({ code: 'updating' });
    expect(late.closed).toMatchObject({ code: 1012 });
    expect(s.health().clients).toBe(0);
  }, 60_000);

  it('someone arriving while a match finishes sees the room list and the message; calling the drain off opens rooms again', async () => {
    const s = setup(1);
    const a = join(s, 'Alpha');
    await run(s, 1300, [a]);
    expect(a.last('start')).toBeTruthy();
    s.drain(now);
    s.drain(now); // a second request changes nothing
    const newcomer = connect(s, 'Newcomer');
    expect(newcomer.messages().map((m) => m.t)).toEqual(['rooms', 'denied']);
    expect(newcomer.last('denied')).toEqual({ t: 'denied', ...UPDATING });
    expect(newcomer.closed).toBeNull();

    s.resume();
    expect(s.health().draining).toBe(false);
    send(s, newcomer, { t: 'quick' });
    // a seat again: a new lobby, or (issue #25) a bot's robot in Alpha's match, still in its first minute
    expect(newcomer.last('lobby') ?? newcomer.last('start')).toBeTruthy();
    expect(a.closed).toBeNull();
  });

  it('a match that fails to start is closed like a crashed room, so it cannot hold a drain open', async () => {
    now = 1000;
    const said: string[] = [];
    const s = new GameServer({ lobbySeconds: 1, log: (m) => said.push(m), mode: 'tdm', map: 'foundry2', random: () => 0.42 });
    const a = join(s, 'Alpha');
    const room = [...s.rooms.values()][0]!;
    room.start = async () => {
      room.state = 'starting';
      throw new Error('world failed to build');
    };
    await run(s, 1300, [a]);
    expect(a.closed).toEqual({ code: 1011, reason: 'This match hit a server error — sorry' });
    expect(said.filter((m) => m.includes('world failed to build'))).toHaveLength(1);
    s.drain(now);
    await run(s, 50);
    expect(s.health()).toEqual({ draining: true, rooms: 0, clients: 0 });
  });

  it('an empty server drains at once, and after the drain is called off it takes players again', async () => {
    const s = setup(1);
    const browsing = connect(s, 'Browser');
    s.drain(now);
    await run(s, 50, [browsing]);
    expect(browsing.closed).toEqual({ code: 1012, reason: UPDATING.message });
    expect(s.health()).toEqual({ draining: true, rooms: 0, clients: 0 });
    s.resume();
    const back = join(s, 'Back');
    expect(back.closed).toBeNull();
    expect(back.last('lobby')).toBeTruthy();
  });
});

describe('changing robot in a lobby (issue #19)', () => {
  type Lobby = Extract<ServerMessage, { t: 'lobby' }>['lobby'];
  type Human = Extract<Lobby['teams']['red'][number], { kind: 'human' }>;
  const connect = (s: GameServer, name: string): FakeConn => {
    const c = new FakeConn();
    s.connect(c, now);
    s.message(c, hello(name), false, now);
    return c;
  };
  const send = (s: GameServer, c: FakeConn, m: Record<string, unknown>): void => s.message(c, JSON.stringify(m), false, now);
  const lobbyOf = (c: FakeConn): Lobby => (c.last('lobby') as Extract<ServerMessage, { t: 'lobby' }>).lobby;
  const seatOf = (l: Lobby, id: number): Human => [...l.teams.red, ...l.teams.blue].find((x): x is Human => x.kind === 'human' && x.id === id)!;
  /** A legal robot of a higher rank than the starter: four weapons and two devices (the rich profile's Octopus). */
  const OCTOPUS: Loadout = {
    name: 'Octopus',
    chassis: { frame: 'strut', engine: 'hauler' },
    body: { shell: 'octo', batteries: ['cell', 'dynamo'] },
    head: 'lantern',
    weapons: [
      { mechanism: 'grip', barrels: ['rivet'] },
      { mechanism: 'grip', barrels: ['spritz'] },
      { mechanism: 'twitch', barrels: ['zapper'] },
      { mechanism: 'grip', barrels: ['fizz'] },
    ],
    devices: ['pal', 'ping'],
    paint: { all: '#3f8fd8' },
  };

  it('a guest swaps robot: every seat view shows the new robot and its rank, the guest is no longer ready, and the match plays it', async () => {
    const s = setup(20);
    const a = connect(s, 'Alpha');
    const b = connect(s, 'Bravo');
    send(s, a, { t: 'create', settings: { teamSize: 1, fill: 'off' } });
    send(s, b, { t: 'join', room: lobbyOf(a).room });
    const bId = lobbyOf(b).you;
    expect(seatOf(lobbyOf(a), bId).robot).toMatchObject({ name: 'Patch', rank: 1 });
    send(s, b, { t: 'ready', ready: true });
    expect(seatOf(lobbyOf(a), bId).ready).toBe(true);
    send(s, b, { t: 'loadout', loadout: OCTOPUS });
    expect(b.last('denied')).toBeUndefined();
    for (const viewer of [a, b]) expect(seatOf(lobbyOf(viewer), bId)).toMatchObject({ ready: false, robot: { name: 'Octopus', rank: 4, look: { body: { shell: 'octo' } } } });
    send(s, b, { t: 'ready', ready: true });
    send(s, a, { t: 'start' });
    await run(s, 300, [a, b]);
    const cfg = (b.last('start') as Extract<ServerMessage, { t: 'start' }>).config;
    expect(cfg.players.find((p) => p.name === 'Bravo')!.loadout).toMatchObject({ name: 'Octopus', body: { shell: 'octo' } });
  });

  it('an illegal robot is refused with `denied`: the player stays, keeps the old robot and stays ready', () => {
    const s = setup(20);
    const a = connect(s, 'Alpha');
    const b = connect(s, 'Bravo');
    send(s, a, { t: 'create' });
    send(s, b, { t: 'join', room: lobbyOf(a).room });
    const bId = lobbyOf(b).you;
    send(s, b, { t: 'ready', ready: true });
    const bad = cloneLoadout(STARTER_LOADOUT);
    bad.weapons = [{ mechanism: 'grip', barrels: ['longshot'] }, null]; // heavy barrel on a light mechanism
    for (const loadout of [bad, 'not a robot', { ...cloneLoadout(STARTER_LOADOUT), head: 'golden_head' }]) {
      b.sent.length = 0;
      send(s, b, { t: 'loadout', loadout });
      expect(b.last('denied')).toMatchObject({ code: 'bad-loadout', message: expect.stringMatching(/^Illegal robot/) });
      expect(b.last('lobby')).toBeUndefined();
    }
    expect(b.closed).toBeNull();
    expect(seatOf(lobbyOf(a), bId)).toMatchObject({ ready: true, robot: { name: 'Patch' } });
  });

  it('a repaint or a new name shows on the seat but keeps the player ready; new upgrade levels do not', () => {
    const s = setup(20);
    const a = connect(s, 'Alpha');
    const b = connect(s, 'Bravo');
    send(s, a, { t: 'create' });
    send(s, b, { t: 'join', room: lobbyOf(a).room });
    const bId = lobbyOf(b).you;
    send(s, b, { t: 'ready', ready: true });
    send(s, b, { t: 'loadout', loadout: { ...cloneLoadout(STARTER_LOADOUT), name: 'Shiny', paint: { all: '#ff0000' } } });
    expect(seatOf(lobbyOf(a), bId)).toMatchObject({ ready: true, robot: { name: 'Shiny', look: { paint: { all: '#ff0000' } } } });
    send(s, b, { t: 'loadout', loadout: { ...cloneLoadout(STARTER_LOADOUT), name: 'Shiny', paint: { all: '#ff0000' }, upgrades: { rivet: 3 } } });
    expect(seatOf(lobbyOf(a), bId).ready).toBe(false);
  });

  it('the same robot sent again changes nothing (no broadcast, still ready)', () => {
    const s = setup(20);
    const a = connect(s, 'Alpha');
    const b = connect(s, 'Bravo');
    send(s, a, { t: 'create' });
    send(s, b, { t: 'join', room: lobbyOf(a).room });
    send(s, b, { t: 'ready', ready: true });
    a.sent.length = 0;
    send(s, b, { t: 'loadout', loadout: cloneLoadout(STARTER_LOADOUT) });
    expect(a.last('lobby')).toBeUndefined();
    expect(seatOf(lobbyOf(b), lobbyOf(b).you).ready).toBe(true);
  });

  it('a robot picked while browsing is the one the next room seats and plays', async () => {
    const s = setup(1);
    const c = connect(s, 'Solo');
    send(s, c, { t: 'loadout', loadout: OCTOPUS });
    expect(c.last('denied')).toBeUndefined();
    send(s, c, { t: 'quick' });
    expect(seatOf(lobbyOf(c), lobbyOf(c).you).robot).toMatchObject({ name: 'Octopus', rank: 4 });
    await run(s, 1300, [c]);
    const cfg = (c.last('start') as Extract<ServerMessage, { t: 'start' }>).config;
    expect(cfg.players.find((p) => p.name === 'Solo')!.loadout.name).toBe('Octopus');
  });

  it('once the match is starting the robot is set: refused with `denied`, the battle keeps the old robot', async () => {
    const { s, a } = await startedRoom();
    send(s, a, { t: 'loadout', loadout: OCTOPUS });
    expect(a.last('denied')).toMatchObject({ code: 'robot-locked', message: expect.stringMatching(/starting/) });
    expect(a.closed).toBeNull();
    const robot = [...s.rooms.values()][0]!.world!.robots.find((r) => r.name === 'Alpha')!;
    expect(robot.loadout.name).toBe('Patch');
  });

  it('robot changes share the lobby command allowance: a flood is slowed, not dropped', () => {
    const s = setup(20);
    const a = connect(s, 'Flood');
    send(s, a, { t: 'create' });
    for (let i = 0; i < 40; i++) send(s, a, { t: 'loadout', loadout: i % 2 ? OCTOPUS : cloneLoadout(STARTER_LOADOUT) });
    expect(a.messages().some((m) => m.t === 'denied' && m.code === 'too-fast')).toBe(true);
    expect(a.closed).toBeNull();
  });

  it('a client of an earlier protocol (2; 3 from before issue #23; 4, which paid its own online rewards, from before #39; 5, from before parties in #120; 6, from before lag compensation in #56) gets the "reload the game" refusal', () => {
    const s = setup(20);
    expect(PROTOCOL_VERSION).toBe(7);
    for (const v of [2, 3, 4, 5, 6]) {
      const old = new FakeConn();
      s.connect(old, now);
      s.message(old, hello('Oldie', { v }), false, now);
      expect(old.last('error')).toMatchObject({ code: 'version', message: expect.stringMatching(/reload the game/) });
      expect(old.closed).toBeTruthy();
    }
  });
});
