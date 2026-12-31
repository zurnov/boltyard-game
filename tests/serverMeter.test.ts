// Issue #51: what /status tells a load test about the server's own cost — every room tick timed
// into one histogram (GameServer.status().tickMs), and the loop's gaps and cost plus the
// process's CPU and memory (LoopMeter, added by the server entries).

import { beforeAll, describe, expect, it } from 'vitest';
import type { Conn } from '../server/Client';
import { GameServer } from '../server/GameServer';
import type { HistogramData } from '../server/histogram';
import { LoopMeter } from '../server/LoopMeter';
import { STARTER_LOADOUT, cloneLoadout } from '../src/shared/loadout';
import { PROTOCOL_VERSION } from '../src/shared/net/protocol';
import { initPhysics } from '../src/sim/physics';
import { reportLoaded } from './helpers';

const conn = (): Conn => ({ bufferedAmount: 0, send: () => undefined, close: () => undefined });

describe('server meter', () => {
  beforeAll(async () => {
    await initPhysics();
  });

  it('counts every room tick in the status tick histogram', async () => {
    let now = 1000;
    const s = new GameServer({ lobbySeconds: 0, log: () => undefined, mode: 'tdm', map: 'foundry2', random: () => 0.42 });
    const c = conn();
    s.connect(c, now);
    s.message(c, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION, name: 'Meter', loadout: cloneLoadout(STARTER_LOADOUT), level: 3 }), false, now);
    s.message(c, JSON.stringify({ t: 'quick' }), false, now);
    for (let i = 0; i < 120; i++) {
      now += 1000 / 60;
      s.update(now);
      reportLoaded(s, now);
      await Promise.resolve();
    }
    const room = [...s.rooms.values()][0]!;
    expect(room.stats.ticks).toBeGreaterThan(30);
    const tickMs = (s.status() as { tickMs: HistogramData }).tickMs;
    expect(tickMs.n).toBe(room.stats.ticks);
    expect(tickMs.sum).toBeCloseTo(room.stats.tickMsTotal, 6);
  });

  it('times the loop: the gap from the start of one run to the next and what each run cost; with the process CPU and memory', () => {
    const m = new LoopMeter();
    let clock = 100;
    const work = (): void => {
      clock += 2;
    };
    m.run(clock, work, () => clock);
    clock = 110;
    m.run(clock, work, () => clock);
    clock = 130;
    m.run(clock, work, () => clock);
    const st = m.status();
    expect(st.gapMs.n).toBe(2);
    expect(st.gapMs.sum).toBe(10 + 20);
    expect(st.updateMs.n).toBe(3);
    expect(st.updateMs.sum).toBe(6);
    expect(st.cpuUserUs).toBeGreaterThan(0);
    expect(st.rssBytes).toBeGreaterThan(0);
    expect(st.heapUsedBytes).toBeGreaterThan(0);
  });
});
