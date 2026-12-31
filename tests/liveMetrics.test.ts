// Issue #52: what the game server tells /metrics and /status about itself while it runs: sockets
// and rooms by state, each running room's tick times over its last 10 s, the pilots' pings and
// the pauses their games report; and the event-loop delay in every `room` telemetry record.

import { beforeAll, describe, expect, it } from 'vitest';
import { GameServer, type ServerOptions } from '../server/GameServer';
import type { Conn } from '../server/Client';
import { PROTOCOL_VERSION } from '../src/shared/net/protocol';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { initPhysics } from '../src/sim/physics';
import { reportLoaded } from './helpers';

class FakeConn implements Conn {
  sent: string[] = [];
  closed: { code?: number } | null = null;
  bufferedAmount = 0;
  send(s: string): void {
    this.sent.push(s);
  }
  close(code?: number): void {
    this.closed = { code };
  }
}

let now = 1000;
const server = (o: Partial<ServerOptions> = {}): GameServer => new GameServer({ lobbySeconds: 1, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42, ...o });
const say = (s: GameServer, c: FakeConn, m: unknown): void => s.message(c, JSON.stringify(m), false, now);
function connect(s: GameServer, name: string, quick = true): FakeConn {
  const c = new FakeConn();
  s.connect(c, now);
  say(s, c, { t: 'hello', v: PROTOCOL_VERSION, name, loadout: cloneLoadout(STARTER_LOADOUT), level: 3 });
  if (quick) say(s, c, { t: 'quick' });
  return c;
}
async function run(s: GameServer, ms: number, alive: FakeConn[]): Promise<void> {
  const end = now + ms;
  while (now < end) {
    now += 16;
    s.update(now);
    reportLoaded(s, now);
    if (now % 1000 < 16) for (const c of alive) say(s, c, { t: 'ping', c: now });
    await Promise.resolve();
  }
}

beforeAll(async () => {
  await initPhysics();
});

describe('the game server’s live metrics', () => {
  it('sockets and rooms by state, and a running room’s tick times over its last ticks', async () => {
    now = 1000;
    const s = server();
    const a = connect(s, 'Alpha');
    const b = connect(s, 'Bravo');
    const c = connect(s, 'Charlie', false);
    await run(s, 3000, [a, b, c]);
    const m = s.liveMetrics();
    expect(m.clients).toEqual({ new: 0, browse: 1, lobby: 0, match: 2, idle: 0 });
    expect(m.rooms).toEqual({ lobby: 0, starting: 0, running: 1, closed: 0 });
    const room = [...s.rooms.values()][0]!;
    expect(m.roomTicks).toHaveLength(1);
    const r = m.roomTicks[0]!;
    expect(r).toMatchObject({ room: room.id, mode: 'tdm', map: 'foundry2' });
    expect(r.ticks.count).toBe(Math.min(600, room.world!.tick));
    expect(r.ticks.p50).toBeGreaterThan(0);
    expect(r.ticks.p50).toBeLessThanOrEqual(r.ticks.p99);
    expect(r.ticks.p99).toBeLessThanOrEqual(r.ticks.max);
  });

  it('the pings the pilots in matches last reported', async () => {
    now = 1000;
    const s = server();
    const a = connect(s, 'Alpha');
    const b = connect(s, 'Bravo');
    await run(s, 1500, [a, b]);
    expect(s.liveMetrics().rttMs.count).toBe(0);
    say(s, a, { t: 'ping', c: now, r: 40 });
    say(s, b, { t: 'ping', c: now, r: 90 });
    say(s, a, { t: 'ping', c: now, r: 30 });
    expect(s.liveMetrics().rttMs).toEqual({ count: 2, p50: 30, p90: 90, p99: 90, max: 90 });
  });

  it('pauses in the stream of game updates the players’ games report, counted also with telemetry off', async () => {
    now = 1000;
    const s = server();
    const a = connect(s, 'Alpha');
    await run(s, 1500, [a]);
    say(s, a, { t: 'stat', k: 'stats', d: { secs: 10, stallsMs: [420, 80] } });
    say(s, a, { t: 'stat', k: 'stats', d: { secs: 10, stallsMs: [] } });
    say(s, a, { t: 'stat', k: 'stats', d: { secs: 10, stallsMs: [1000] } });
    expect(s.liveMetrics().snapshotStalls).toEqual({ count: 3, ms: 1500 });
  });

  it('every room telemetry record carries the event-loop delay of the moment', async () => {
    now = 1000;
    const records: Record<string, unknown>[] = [];
    const s = server({ telemetry: (r) => records.push(r), loopLag: () => ({ p50: 1.5, p99: 12.25, max: 30 }) });
    const a = connect(s, 'Alpha');
    await run(s, 1500, [a]);
    while (!records.some((r) => r.kind === 'room') && now < 30_000) await run(s, 16, [a]);
    expect(records.find((r) => r.kind === 'room')).toMatchObject({ loopMs: { p50: 1.5, p99: 12.25, max: 30 } });
  });
});
