// Issue #51: the load test's summary — what the bot clients measured over the window and the
// two /status readings that bracket it, boiled down to the figures #53 and #54 need.

import { describe, expect, it } from 'vitest';
import { Histogram } from '../server/histogram';
import { formatSummary, summarise, type ClientSample, type ServerReading } from '../scripts/load-test-stats';

const hist = (...ms: number[]) => {
  const h = new Histogram();
  for (const x of ms) h.add(x);
  return h;
};

const client = (over: Partial<ClientSample>): ClientSample => ({ room: 'AAAA', kind: 'custom', wireDown: 0, wireUp: 0, rawDown: 0, rawUp: 0, snaps: 0, snapGapsMs: [], rttMs: [], closed: null, ...over });

function readings(): { start: ServerReading; end: ServerReading } {
  const ticks = hist(0.4, 0.4);
  const gaps = hist(4, 4);
  const update = hist(0.5);
  const at = (uptimeMs: number, cpuUs: number, rss: number) => ({ gapMs: gaps.toJSON(), updateMs: update.toJSON(), cpuUserUs: cpuUs, cpuSystemUs: cpuUs / 4, rssBytes: rss, heapUsedBytes: rss / 2, uptimeMs });
  const start: ServerReading = { tickMs: ticks.toJSON(), rooms: [], process: at(5_000, 800_000, 100 * 2 ** 20) };
  // in the window: 8 ticks (one slow), 4 loop gaps (one late), and 2 s of CPU in 10 s
  for (const ms of [0.6, 0.6, 0.6, 0.6, 0.6, 0.6, 0.9, 12]) ticks.add(ms);
  for (const ms of [4, 4, 4, 30]) gaps.add(ms);
  update.add(1);
  const end: ServerReading = {
    tickMs: ticks.toJSON(),
    rooms: [
      { id: 'AAAA', kind: 'custom', state: 'running', humans: 2, robots: [{}, {}, {}, {}, {}, {}, {}, {}, {}, {}], tickMsAvg: 0.61, snapshotBytesAvg: 2100 },
      { id: 'BBBB', kind: 'quick', state: 'running', humans: 1, robots: [{}, {}], tickMsAvg: 0.33, snapshotBytesAvg: 900 },
    ],
    process: at(15_000, 2_400_000, 150 * 2 ** 20),
  };
  return { start, end };
}

describe('load test summary', () => {
  it('server: CPU of one core, tick and loop percentiles over the window only, memory at the end', () => {
    const { start, end } = readings();
    const s = summarise({ seconds: 10, clients: [], start, end });
    expect(s.server).not.toBeNull();
    const sv = s.server!;
    expect(sv.cpuPct).toBeCloseTo(20, 9);
    expect(sv.tick.n).toBe(8);
    expect(sv.tick.p50).toBeCloseTo(0.6, 9);
    expect(sv.tick.p95).toBe(12);
    expect(sv.tick.max).toBe(12);
    expect(sv.tick.avg).toBeCloseTo(2.0625, 9);
    expect(sv.loopGap.p50).toBe(4);
    expect(sv.loopGap.max).toBe(30);
    expect(sv.rssMB).toBe(150);
    // two rooms running owe 120 ticks a second; 8 in 10 s is a server that fell behind
    expect(sv.ticksPerSec).toBeCloseTo(0.8, 9);
    expect(sv.ticksDuePerSec).toBe(120);
    expect(sv.heapMB).toBe(75);
  });

  it('per client: wire bytes per second down and up, how much deflate saved, snapshot gaps, stalls and round trips', () => {
    const clients = [
      client({ wireDown: 100_000, wireUp: 30_000, rawDown: 300_000, rawUp: 60_000, snaps: 200, snapGapsMs: [50, 50, 50, 200], rttMs: [2, 4] }),
      client({ wireDown: 140_000, wireUp: 30_000, rawDown: 420_000, snaps: 199, snapGapsMs: [49, 51, 160], rttMs: [6, 8] }),
      client({ room: 'BBBB', kind: 'quick', wireDown: 60_000, wireUp: 30_000, rawDown: 180_000, snaps: 200, snapGapsMs: [50], rttMs: [3], closed: 'error 1008' }),
    ];
    const s = summarise({ seconds: 10, clients, start: null, end: null });
    expect(s.server).toBeNull();
    expect(s.clients.n).toBe(3);
    expect(s.clients.downKBs.avg).toBeCloseTo(10, 9);
    expect(s.clients.downKBs.max).toBeCloseTo(14, 9);
    expect(s.clients.upKBs.avg).toBeCloseTo(3, 9);
    expect(s.clients.deflateRatio).toBeCloseTo(3, 9);
    expect(s.clients.upDeflateRatio).toBeCloseTo(60 / 90, 9);
    expect(s.clients.snapsPerSec).toBeCloseTo(19.9667, 3);
    expect(s.clients.snapGap.p50).toBe(50);
    expect(s.clients.snapGap.max).toBe(200);
    expect(s.clients.stalls).toBe(2);
    // each client's own p99 (200, 160, 50): the typical client's and the worst client's
    expect(s.clients.snapGapClientP99).toEqual({ p50: 160, max: 200 });
    expect(s.clients.rtt.p50).toBe(4);
    expect(s.clients.rtt.max).toBe(8);
    expect(s.clients.closed).toEqual(['error 1008']);
  });

  it('per room: the bot clients in it and what they got, beside what the server says of it', () => {
    const { start, end } = readings();
    const clients = [client({ wireDown: 100_000, snaps: 200 }), client({ wireDown: 140_000, snaps: 200 }), client({ room: 'BBBB', kind: 'quick', wireDown: 60_000, snaps: 200 })];
    const s = summarise({ seconds: 10, clients, start, end });
    expect(s.rooms).toEqual([
      { id: 'AAAA', kind: 'custom', clients: 2, humans: 2, robots: 10, downKBs: 12, tickMsAvg: 0.61, snapshotBytesAvg: 2100 },
      { id: 'BBBB', kind: 'quick', clients: 1, humans: 1, robots: 2, downKBs: 6, tickMsAvg: 0.33, snapshotBytesAvg: 900 },
    ]);
  });

  it("per room: the tick average over the window when both readings saw the room's match, else what the server says", () => {
    const { start, end } = readings();
    start.rooms = [{ id: 'AAAA', kind: 'custom', state: 'running', humans: 2, robots: [], tickMsAvg: 0.5, snapshotBytesAvg: 2000, ticksTimed: 100, tickMsTotal: 50 }];
    end.rooms[0] = { ...end.rooms[0]!, ticksTimed: 700, tickMsTotal: 470 };
    const s = summarise({ seconds: 10, clients: [], start, end });
    expect(s.rooms.map((r) => [r.id, r.tickMsAvg])).toEqual([
      ['AAAA', 0.7],
      ['BBBB', 0.33],
    ]);
  });

  it('issue #136: snapshots skipped for backed-up sockets and the snapshot messages sent, by kind, over the window (a room new in the window counts in full)', () => {
    const { start, end } = readings();
    const feed = (skipped: number, d: [number, number], c: [number, number], f: [number, number]) => ({ skipped, delta: { sends: d[0], bytes: d[1] }, catchUp: { sends: c[0], bytes: c[1] }, full: { sends: f[0], bytes: f[1] } });
    start.rooms = [{ ...end.rooms[0]!, snapshotFeed: feed(10, [100, 100_000], [2, 4000], [2, 20_000]) }];
    end.rooms[0] = { ...end.rooms[0]!, snapshotFeed: feed(40, [300, 300_000], [12, 34_000], [2, 20_000]) };
    end.rooms[1] = { ...end.rooms[1]!, snapshotFeed: feed(0, [100, 50_000], [0, 0], [1, 9000]) };
    const s = summarise({ seconds: 10, clients: [], start, end });
    expect(s.snapshotFeed).toEqual({ skipped: 30, delta: { n: 300, avgB: 833 }, catchUp: { n: 10, avgB: 3000 }, full: { n: 1, avgB: 9000 } });
    const text = formatSummary(s);
    expect(text).toMatch(/snapshots held\s+30 skipped for backed-up sockets/);
    expect(text).toContain('catch-up 10 avg 3000 B');
  });

  it('prints one table a person can read and paste', () => {
    const { start, end } = readings();
    const text = formatSummary(summarise({ seconds: 10, clients: [client({ wireDown: 100_000, wireUp: 30_000, rawDown: 300_000, snaps: 200, snapGapsMs: [50], rttMs: [2] })], start, end, bot: { cpuPct: 7.5, loopGap: { p50: 5, p99: 16, max: 31 } } }));
    expect(text).toContain('server CPU');
    expect(text).toContain('20.0% of one core');
    expect(text).toMatch(/tick ms\s+p50 0\.60\s+p95 12\.00\s+p99 12\.00\s+worst 12\.00/);
    expect(text).toContain('wire down');
    expect(text).toMatch(/per-client p99 typical 50 worst 50/);
    expect(text).toContain('10.0 KB/s');
    expect(text).toContain('AAAA');
    expect(text).toContain('load client CPU 7.5%');
    expect(text).toContain('BEHIND: 1 of 120 ticks a second run');
  });
});
