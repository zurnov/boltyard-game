// Issue #24: the scoreboard shows each human pilot's ping. Every player's game already pings
// the server every 2 s and times the pong; the ping now carries that last round trip (`r`), and
// during a match the pong lists the room's connected pilots with their latest round trips (`p`:
// [robot id, ms or null before their first report]), so a pilot missing from it has left.
// Bots are never listed. Driven through GameServer's public surface with fake sockets.

import { beforeAll, describe, expect, it } from 'vitest';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { PROTOCOL_VERSION, type ServerMessage } from '../src/shared/net/protocol';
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
function connect(s: GameServer, name: string): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3 }), false, now);
  return c;
}
const send = (s: GameServer, c: FakeConn, m: Record<string, unknown>): void => s.message(c, JSON.stringify(m), false, now);

async function run(s: GameServer, ms: number, alive: FakeConn[]): Promise<void> {
  const end = now + ms;
  while (now < end) {
    now += 16;
    s.update(now);
    for (const c of alive) if (now % 1000 < 16) send(s, c, { t: 'ping', c: now });
    await Promise.resolve();
  }
}

/** Two humans in a quick-play match (bots fill the other seats). */
async function quickMatch(): Promise<{ s: GameServer; a: FakeConn; b: FakeConn; aId: number; bId: number }> {
  const s = setup();
  const a = connect(s, 'Alpha');
  const b = connect(s, 'Bravo');
  send(s, a, { t: 'quick' });
  send(s, b, { t: 'quick' });
  await run(s, 1300, [a, b]);
  const sa = a.last('start')!;
  const sb = b.last('start')!;
  return { s, a, b, aId: sa.robotId, bId: sb.robotId };
}

beforeAll(async () => {
  await initPhysics();
});

describe('pilot pings for the scoreboard (issue #24)', () => {
  it("a match's pong lists every connected pilot's last reported round trip, never a bot's", async () => {
    const { s, a, b, aId, bId } = await quickMatch();
    send(s, a, { t: 'ping', c: 1, r: 41.6 });
    send(s, b, { t: 'ping', c: 2, r: 120 });
    send(s, a, { t: 'ping', c: 3, r: 42 });
    const p = a.last('pong')!.p;
    expect(p).toBeDefined();
    expect(new Map(p)).toEqual(
      new Map([
        [aId, 42],
        [bId, 120],
      ]),
    );
    expect(a.last('start')!.config.players.length).toBeGreaterThan(2); // bots in the room, none in the list
  }, 60_000);

  it('a pilot who has not reported a round trip yet is listed with null (connected, no ping yet)', async () => {
    const { s, a, aId, bId } = await quickMatch();
    send(s, a, { t: 'ping', c: 1, r: 30 });
    expect(new Map(a.last('pong')!.p)).toEqual(
      new Map([
        [aId, 30],
        [bId, null],
      ]),
    );
  }, 60_000);

  it('a nonsense round trip is ignored or clamped, never echoed raw', async () => {
    const { s, a, aId, bId } = await quickMatch();
    const mine = () => new Map(a.last('pong')!.p).get(aId);
    send(s, a, { t: 'ping', c: 1, r: 'fast' });
    expect(new Map(a.last('pong')!.p)).toEqual(new Map([[aId, null], [bId, null]]));
    send(s, a, { t: 'ping', c: 2, r: -5 });
    expect(mine()).toBe(0);
    send(s, a, { t: 'ping', c: 3, r: 1e9 });
    expect(mine()).toBe(9999);
  }, 60_000);

  it('outside a match (browsing, in a lobby) the pong carries no pings', () => {
    const s = setup();
    const a = connect(s, 'Alpha');
    send(s, a, { t: 'ping', c: 1, r: 50 });
    expect(a.last('pong')).toEqual({ t: 'pong', c: 1, k: 0 });
    send(s, a, { t: 'create' });
    send(s, a, { t: 'ping', c: 2, r: 50 });
    expect(a.last('pong')!.p).toBeUndefined();
  });

  it('a pilot who left the battle drops out of the list', async () => {
    const { s, a, b, aId } = await quickMatch();
    send(s, a, { t: 'ping', c: 1, r: 30 });
    send(s, b, { t: 'ping', c: 2, r: 60 });
    send(s, b, { t: 'leave' });
    send(s, a, { t: 'ping', c: 3, r: 31 });
    expect(a.last('pong')!.p).toEqual([[aId, 31]]);
  }, 60_000);
});
