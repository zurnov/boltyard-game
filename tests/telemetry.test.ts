// Telemetry: the pure parts on the client — the on-screen network readout and the per-window
// stats summary sent to the server. (The server side is in tests/server.test.ts and
// tests/telemetryLog.test.ts; the driver's own figures in tests/netPrediction.test.ts.)
import { describe, expect, it } from 'vitest';
import { netReadoutLevel, netReadoutLines, netReadoutOf } from '../src/client/net/netReadout';
import { SessionStats } from '../src/client/net/sessionStats';
import type { NetStats } from '../src/client/net/NetDriver';

describe('network readout', () => {
  it('a quiet connection reads as ping, no corrections, steady stream', () => {
    const r = netReadoutOf({ rttMs: 48.4, big: [], stalls: [] }, 90_000);
    expect(netReadoutLines(r)).toEqual([
      ['Ping', '48 ms'],
      ['Corrections', 'none in the last minute'],
      ['Stream', 'steady'],
    ]);
  });

  it('counts only the last minute: corrections and stalls older than that drop out', () => {
    // [clock ms, metres, inputs replayed, metres to the nearest robot] and [clock ms, ms waited]
    const stats = { rttMs: 131.6, big: [[20_000, 1.4, 12, 3], [70_000, 0.31, 12, 9], [85_000, 0.12, 11, 2]] as [number, number, number, number][], stalls: [[25_000, 900], [80_000, 420]] as [number, number][] };
    expect(netReadoutLines(netReadoutOf(stats, 90_000))).toEqual([
      ['Ping', '132 ms'],
      ['Corrections', '2 in the last minute · largest 0.31 m'],
      ['Stream', 'stalled 0.4 s'],
    ]);
  });

  it('before the first pong the ping shows as pending', () => {
    expect(netReadoutLines(netReadoutOf({ rttMs: null, big: [], stalls: [] }, 1000))[0]).toEqual(['Ping', '…']);
  });

  it('colours: good under 80 ms and quiet, warn from 80 ms or after a visible correction, bad from 150 ms or after a stall', () => {
    const at = (rttMs: number | null, corrections = 0, stallMs = 0) => netReadoutLevel({ rttMs, corrections, largestM: corrections ? 0.3 : 0, stallMs });
    expect(at(48)).toBe('good');
    expect(at(null)).toBe('good');
    expect(at(80)).toBe('warn');
    expect(at(48, 1)).toBe('warn');
    expect(at(150)).toBe('bad');
    expect(at(48, 0, 400)).toBe('bad');
  });
});

/** The driver's figures as they stand at some moment of a match (cumulative since its start). */
const net = (o: Partial<NetStats> = {}): NetStats => ({ snapshots: 0, corrections: 0, maxCorrection: 0, sumCorrection: 0, maxCorrectionStep: 0, replayedMax: 0, kept: 0, unacked: 0, interpUnderruns: 0, rttMs: null, snapGapMaxMs: 0, stalls: [], big: [], fire: { ids: [], server: [0, 0, 0, 0], shown: [0, 0, 0, 0], serverEventsDropped: 0 }, ...o });

describe('stats window sent to the server', () => {
  it('frame times: median, 95th and 99th percentile, worst, and hitches over 50 ms', () => {
    const s = new SessionStats(0);
    // 100 frames: 94 at 16 ms, 4 at 20 ms, one of 60 ms and one of 120 ms
    for (let i = 0; i < 94; i++) s.frame(16);
    for (let i = 0; i < 4; i++) s.frame(20);
    s.frame(60);
    s.frame(120);
    const w = s.close(10_000, net());
    expect(w.secs).toBe(10);
    expect(w.frames).toBe(100);
    // sorted, the 50th value is 16, the 95th is 20, the 99th is 60
    expect(w.frameMs).toEqual({ p50: 16, p95: 20, p99: 60, max: 120 });
    expect(w.hitches).toBe(2);
  });

  it('connection figures cover this window only: what the counters gained, and the corrections and stalls stamped inside it', () => {
    const s = new SessionStats(0);
    s.close(10_000, net({ snapshots: 200, corrections: 50, interpUnderruns: 3, big: [[4_000, 0.4, 12, 9]], stalls: [[5_000, 300]] }));
    // two frames of the second window: the ping fell from 90 to 60 ms, 14 then 11 inputs were unanswered
    s.sample(net({ rttMs: 90, unacked: 14 }));
    s.sample(net({ rttMs: 60, unacked: 11 }));
    const w = s.close(
      20_000,
      net({ snapshots: 398, corrections: 61, interpUnderruns: 4, rttMs: 60, big: [[4_000, 0.4, 12, 9], [12_500, 0.31, 12, 9.2], [18_000, 0.07, 11, 1.5]], stalls: [[5_000, 300], [15_000, 420]] }),
    );
    expect(w.snapshots).toBe(198);
    expect(w.corrections).toBe(11);
    expect(w.underruns).toBe(1);
    expect(w.rttMs).toBe(60);
    expect(w.rttMaxMs).toBe(90);
    expect(w.unackedMax).toBe(14);
    // [metres, inputs replayed, metres to the nearest robot]
    expect(w.bigCorrections).toEqual([[0.31, 12, 9.2], [0.07, 11, 1.5]]);
    expect(w.stallsMs).toEqual([420]);
  });
});
