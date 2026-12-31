// Pure helpers for scripts/server-bench.ts (issue #129), kept apart so they can be tested.

import { percentile } from '../src/shared/math';

/** Tick times (ms) summarised: mean, nearest-rank median / p95 / p99, and the worst. */
export interface TickSummary {
  n: number;
  avg: number;
  median: number;
  p95: number;
  p99: number;
  worst: number;
}

export function tickSummary(samples: readonly number[]): TickSummary {
  if (!samples.length) return { n: 0, avg: 0, median: 0, p95: 0, p99: 0, worst: 0 };
  const sorted = [...samples].sort((a, b) => a - b);
  const avg = sorted.reduce((s, x) => s + x, 0) / sorted.length;
  return { n: sorted.length, avg, median: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), p99: percentile(sorted, 0.99), worst: sorted[sorted.length - 1]! };
}

/** What `npm run bench:server -- key=value ...` asks for. */
export interface BenchArgs {
  /** Seconds of play for the single-room half (it stops early if the match ends). */
  seconds: number;
  /** Room counts for the multi-room half, each run on every map. */
  rooms: number[];
  /** Ticks measured per multi-room run, after the countdown. */
  ticks: number;
  /** Maps for the multi-room half; null = the whole rotation. */
  maps: string[] | null;
  mode: string;
}

/** `seconds=180 rooms=1,4,8,16 ticks=1200 maps=foundry2,gulch2 mode=tdm`; also the old positional `<seconds> <rooms>`. */
export function parseBenchArgs(argv: readonly string[]): BenchArgs {
  const out: BenchArgs = { seconds: 180, rooms: [1, 4, 8, 16], ticks: 1200, maps: null, mode: 'tdm' };
  const positiveInt = (key: string, v: string): number => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw new Error(`${key}: "${v}" is not a positive whole number`);
    return n;
  };
  const positional = ['seconds', 'rooms'];
  for (const arg of argv) {
    const eq = arg.indexOf('=');
    const key = eq < 0 ? positional.shift() : arg.slice(0, eq);
    const value = eq < 0 ? arg : arg.slice(eq + 1);
    if (key === 'seconds') out.seconds = positiveInt(key, value);
    else if (key === 'ticks') out.ticks = positiveInt(key, value);
    else if (key === 'rooms') out.rooms = value.split(',').map((v) => positiveInt(key, v));
    else if (key === 'maps') out.maps = value.split(',').filter(Boolean);
    else if (key === 'mode') out.mode = value;
    else throw new Error(`Unknown argument "${arg}" (seconds=, rooms=, ticks=, maps=, mode=)`);
  }
  return out;
}
