// Issue #68: pad use is disclosed to the server and shown in the lobby and on the scoreboard, and
// a custom room's host may turn aim slowdown off for everyone in it. Within protocol 6, all
// additive: an input frame's flag bit 128 says "a controller drove this frame", `hello.input` says
// which device the pilot last played with (the old, never-used `aimAssist` is gone), a lobby
// seat carries `pad`, a match's pong lists the robots flown with a controller (`pad`), the
// lobby's settings carry `slowdown` and the match config `slowdown: false` when it is off. A
// client that sends none of it joins and plays as before. Driven through the protocol's
// encode/decode and GameServer's public surface with fake sockets.

import { beforeAll, describe, expect, it } from 'vitest';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { LobbyModel } from '../src/shared/net/lobby';
import { isPadFrame, packInput, PROTOCOL_VERSION, unpackInput, type ServerMessage } from '../src/shared/net/protocol';
import { emptyInput, type InputFrame } from '../src/shared/types';
import { initPhysics } from '../src/sim/physics';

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
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.sent
      .map((s) => JSON.parse(s) as ServerMessage)
      .filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t)
      .pop();
  }
}

let now = 1000;
function setup(): GameServer {
  now = 1000;
  let seed = 0.42;
  return new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => (seed = (seed * 9301 + 0.49297) % 1) });
}
function connect(s: GameServer, name: string, extra: Record<string, unknown> = {}): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3, ...extra }), false, now);
  return c;
}
const send = (s: GameServer, c: FakeConn, m: Record<string, unknown>): void => s.message(c, JSON.stringify(m), false, now);

async function run(s: GameServer, ms: number): Promise<void> {
  const end = now + ms;
  while (now < end) {
    now += 16;
    s.update(now);
    await Promise.resolve();
  }
}

async function quickMatch(): Promise<{ s: GameServer; a: FakeConn; b: FakeConn; aId: number; bId: number }> {
  const s = setup();
  const a = connect(s, 'Alpha');
  const b = connect(s, 'Bravo');
  send(s, a, { t: 'quick' });
  send(s, b, { t: 'quick' });
  await run(s, 1300);
  return { s, a, b, aId: a.last('start')!.robotId, bId: b.last('start')!.robotId };
}

const frame = (seq: number, o: Partial<InputFrame> = {}): InputFrame => ({ ...emptyInput(seq), moveY: 1, fireL: true, zoom: true, ...o });

beforeAll(async () => {
  await initPhysics();
});

describe('the "pad drove this frame" bit (#68)', () => {
  it('a mouse frame packs exactly as before; a pad frame adds bit 128 and nothing else', () => {
    const f = frame(7);
    const mouse = packInput(f);
    expect(mouse[5]).toBe(1 | 64);
    const pad = packInput(f, true);
    expect(pad[5]).toBe(1 | 64 | 128);
    expect(pad.filter((_, i) => i !== 5)).toEqual(mouse.filter((_, i) => i !== 5));
    expect(isPadFrame(pad)).toBe(true);
    expect(isPadFrame(mouse)).toBe(false);
  });

  it('the bit never turns on a button: a pad frame decodes to the same frame as the mouse one', () => {
    const f = frame(7);
    expect(unpackInput(packInput(f, true))).toEqual(unpackInput(packInput(f)));
    expect(unpackInput(packInput(emptyInput(3), true))).toEqual(emptyInput(3));
  });

  it('a nonsense flags value is clamped and never read as a pad frame unless bit 128 is set', () => {
    expect(isPadFrame([1, 0, 0, 0, 0, 999, 0])).toBe(true); // clamped to 255
    expect(isPadFrame([1, 0, 0, 0, 0, -4, 0])).toBe(false);
    expect(isPadFrame([1, 0, 0, 0, 0, 'x', 0])).toBe(false);
    expect(isPadFrame('junk')).toBe(false);
    expect(unpackInput([1, 0, 0, 0, 0, 255, 0])!.fireL).toBe(true);
  });
});

describe('the lobby marks pad pilots (#68)', () => {
  it('a pilot whose last battle was played with a controller shows the mark in the lobby; others and old clients do not', () => {
    const s = setup();
    const a = connect(s, 'Alpha', { input: 'pad' });
    const b = connect(s, 'Bravo');
    const c = connect(s, 'Charlie', { input: 'kbm', aimAssist: true });
    send(s, a, { t: 'create' });
    const room = a.last('lobby')!.lobby.room;
    send(s, b, { t: 'join', room });
    send(s, c, { t: 'join', room });
    const seats = Object.values(a.last('lobby')!.lobby.teams).flat();
    const byName = (n: string) => seats.find((x) => x.kind === 'human' && x.name === n) as { pad?: boolean } | undefined;
    expect(byName('Alpha')?.pad).toBe(true);
    expect(byName('Bravo')).toBeDefined();
    expect(byName('Bravo')!.pad).toBeUndefined();
    expect(byName('Charlie')!.pad).toBeUndefined();
    expect(b.last('error')).toBeUndefined();
  });

  it('back in the lobby after a match, the mark says whether a controller was used in it, as the scoreboard did', async () => {
    const s = setup();
    const a = connect(s, 'Alpha');
    const b = connect(s, 'Bravo', { input: 'pad' });
    send(s, a, { t: 'create' });
    const room = a.last('lobby')!.lobby.room;
    send(s, b, { t: 'join', room });
    send(s, b, { t: 'ready', ready: true });
    send(s, a, { t: 'start' });
    await run(s, 300);
    // Alpha drives with a pad and ends on the mouse; Bravo (pad in its hello) plays with the mouse
    send(s, a, { t: 'in', f: [packInput(frame(1), true), packInput(frame(2))] });
    send(s, b, { t: 'in', f: [packInput(frame(1))] });
    const r = [...s.rooms.values()].find((x) => x.id === room)!;
    r.wrapUpMatch();
    r.backToLobby(now, 7);
    const seats = Object.values(a.last('lobby')!.lobby.teams).flat() as { kind: string; name?: string; pad?: boolean }[];
    expect(seats.find((x) => x.name === 'Alpha')?.pad).toBe(true);
    expect(seats.find((x) => x.name === 'Bravo')?.pad).toBeUndefined();
  }, 60_000);

  it('the lobby model keeps the mark per member and shows it only when on', () => {
    const l = new LobbyModel({ kind: 'custom', settings: { mode: 'tdm', map: 'foundry2', pool: ['foundry2'], teamSize: 5, fill: 'mixed', listed: true }, modes: ['tdm'], maps: ['foundry2'] });
    l.addHuman({ id: 1, name: 'A', level: 1, pad: true });
    l.addHuman({ id: 2, name: 'B', level: 1 });
    const seat = (id: number) => Object.values(l.view(1, 'R', null).teams).flat().find((x) => x.kind === 'human' && x.id === id) as { pad?: boolean };
    expect(seat(1).pad).toBe(true);
    expect(seat(2).pad).toBeUndefined();
    l.setPad(1, false);
    l.setPad(2, true);
    expect(seat(1).pad).toBeUndefined();
    expect(seat(2).pad).toBe(true);
  });
});

describe('the scoreboard marks robots flown with a controller (#68)', () => {
  it("a match's pong lists the robots whose pilot sent a pad frame this match; a mouse pilot is never listed", async () => {
    const { s, a, b, aId, bId } = await quickMatch();
    send(s, a, { t: 'ping', c: 1 });
    expect(a.last('pong')!.pad).toBeUndefined();
    send(s, a, { t: 'in', f: [packInput(frame(1)), packInput(frame(2), true)] });
    send(s, b, { t: 'in', f: [packInput(frame(1)), packInput(frame(2))] });
    send(s, b, { t: 'ping', c: 2 });
    expect(b.last('pong')!.pad).toEqual([aId]);
    // the mark stays for the match once a controller was used, also after going back to the mouse
    send(s, a, { t: 'in', f: [packInput(frame(3))] });
    send(s, b, { t: 'in', f: [packInput(frame(3), true)] });
    send(s, a, { t: 'ping', c: 3 });
    expect([...a.last('pong')!.pad!].sort()).toEqual([aId, bId].sort());
  }, 60_000);
});

describe('the telemetry log carries the input device (#68)', () => {
  it("a stats window gets the device and the server's own share of controller frames since the last window", async () => {
    now = 1000;
    const records: Record<string, unknown>[] = [];
    let seed = 0.42;
    const s = new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => (seed = (seed * 9301 + 0.49297) % 1), telemetry: (r) => records.push(r) });
    const a = connect(s, 'Alpha');
    send(s, a, { t: 'quick' });
    await run(s, 1300);
    send(s, a, { t: 'stat', k: 'client', d: { build: 'test' } });
    send(s, a, { t: 'in', f: [packInput(frame(1)), packInput(frame(2), true), packInput(frame(3), true), packInput(frame(4), true)] });
    send(s, a, { t: 'stat', k: 'stats', d: { secs: 10 } });
    now += 5000; // the stat allowance
    send(s, a, { t: 'in', f: [packInput(frame(5))] });
    send(s, a, { t: 'stat', k: 'stats', d: { secs: 10 } });
    const of = (k: string) => records.filter((r) => r.kind === k);
    expect(of('client')[0]).toMatchObject({ input: 'kbm' });
    expect(of('stats').map((r) => [r.input, r.padShare])).toEqual([
      ['pad', 0.75],
      ['kbm', 0],
    ]);
  }, 60_000);
});

describe("the host's aim slowdown setting (#68)", () => {
  it('on by default; the host turns it off for the room and the match config says so to every client', async () => {
    const s = setup();
    const a = connect(s, 'Alpha');
    const b = connect(s, 'Bravo');
    send(s, a, { t: 'create' });
    const room = a.last('lobby')!.lobby.room;
    send(s, b, { t: 'join', room });
    expect(a.last('lobby')!.lobby.settings.slowdown).not.toBe(false);
    send(s, b, { t: 'set', settings: { slowdown: false } }); // not the host: refused
    expect(a.last('lobby')!.lobby.settings.slowdown).not.toBe(false);
    send(s, a, { t: 'set', settings: { slowdown: false } });
    expect(b.last('lobby')!.lobby.settings.slowdown).toBe(false);
    send(s, b, { t: 'ready', ready: true });
    send(s, a, { t: 'start' });
    await run(s, 300);
    expect(a.last('start')!.config.slowdown).toBe(false);
    expect(b.last('start')!.config.slowdown).toBe(false);
  }, 60_000);

  it('quick play allows it (no slowdown: false in the config)', async () => {
    const { a, b } = await quickMatch();
    expect(a.last('start')!.config.slowdown).toBeUndefined();
    expect(b.last('start')!.config.slowdown).toBeUndefined();
  }, 60_000);
});
