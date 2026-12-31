// What one player's game did over the last few seconds of an online battle, summed up for the
// server's telemetry log (`stat` message, src/shared/net/protocol.ts). Pure: Game feeds it
// frame times and the driver's figures and sends what close() returns.

import { percentile } from '../../shared/math';
import type { NetStats } from './NetDriver';

/** A frame longer than this is a hitch (ms): three frames at 60 fps, plainly visible. */
export const HITCH_MS = 50;

/** One stats window as it is sent (the `stats` record of the telemetry log; server/telemetry.ts picks the same fields). */
export interface StatWindow {
  /** Length of the window (s). */
  secs: number;
  /** Frames drawn, and their times (ms): median, 95th and 99th percentile, worst. */
  frames: number;
  frameMs: { p50: number; p95: number; p99: number; max: number };
  /** Frames over HITCH_MS. */
  hitches: number;
  /** Round trip (ms): at the end of the window, and the highest seen in it. Null before the first pong. */
  rttMs: number | null;
  rttMaxMs: number | null;
  /** Snapshots received. */
  snapshots: number;
  /** Times the server's state differed from the prediction (any size), and times the interpolation ran dry. */
  corrections: number;
  underruns: number;
  /** Most inputs awaiting the server's answer at once. */
  unackedMax: number;
  /** Corrections over 5 cm: [metres, inputs replayed, metres to the nearest robot]. At most MAX_LISTED. */
  bigCorrections: [number, number, number][];
  /** Stalls (ms without a snapshot). At most MAX_LISTED. */
  stallsMs: number[];
}

/** Corrections and stalls listed per window; a window with more is in deep trouble anyway. */
export const MAX_LISTED = 20;

type Counters = Pick<NetStats, 'snapshots' | 'corrections' | 'interpUnderruns'>;
/** What a counter gained; a counter that was reset (the automated checks do that) starts again from 0. */
const gained = (now: number, before: number): number => (now >= before ? now - before : now);

const r1 = (v: number): number => Math.round(v * 10) / 10;

/** Gathers one stats window at a time: frame() and sample() while it runs, close() to sum it up and start the next. */
export class SessionStats {
  private startMs: number;
  private frameTimes: number[] = [];
  private rttMax: number | null = null;
  private unackedMax = 0;
  private before: Counters = { snapshots: 0, corrections: 0, interpUnderruns: 0 };

  /** `nowMs`: the clock the driver's figures are stamped with (performance.now()). */
  constructor(nowMs: number) {
    this.startMs = nowMs;
  }

  /** One drawn frame: the time since the frame before it (ms). */
  frame(ms: number): void {
    this.frameTimes.push(ms);
  }

  /** Once a frame: the driver's figures that are only worth their highest value. */
  sample(net: NetStats): void {
    if (net.rttMs !== null) this.rttMax = Math.max(this.rttMax ?? 0, net.rttMs);
    this.unackedMax = Math.max(this.unackedMax, net.unacked);
  }

  /** Sum up the window that ends now and start the next one. */
  close(nowMs: number, net: NetStats): StatWindow {
    this.sample(net);
    const since = this.startMs;
    const sorted = this.frameTimes.sort((a, b) => a - b);
    const w: StatWindow = {
      secs: Math.round((nowMs - this.startMs) / 100) / 10,
      frames: sorted.length,
      frameMs: { p50: r1(percentile(sorted, 0.5)), p95: r1(percentile(sorted, 0.95)), p99: r1(percentile(sorted, 0.99)), max: r1(sorted.length ? sorted[sorted.length - 1]! : 0) },
      hitches: sorted.filter((ms) => ms > HITCH_MS).length,
      rttMs: net.rttMs === null ? null : Math.round(net.rttMs),
      rttMaxMs: this.rttMax === null ? null : Math.round(this.rttMax),
      snapshots: gained(net.snapshots, this.before.snapshots),
      corrections: gained(net.corrections, this.before.corrections),
      underruns: gained(net.interpUnderruns, this.before.interpUnderruns),
      unackedMax: this.unackedMax,
      bigCorrections: net.big.filter(([at]) => at >= since).slice(-MAX_LISTED).map(([, len, replayed, near]) => [len, replayed, near]),
      stallsMs: net.stalls.filter(([at]) => at >= since).slice(-MAX_LISTED).map(([, gap]) => gap),
    };
    this.startMs = nowMs;
    this.frameTimes = [];
    this.rttMax = null;
    this.unackedMax = 0;
    this.before = { snapshots: net.snapshots, corrections: net.corrections, interpUnderruns: net.interpUnderruns };
    return w;
  }
}
