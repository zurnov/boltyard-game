// The on-screen network readout (Settings → "Network readout"): what the connection did over
// the last minute, in words a player can pass on. Pure — the DOM part is NetReadoutOverlay.

import type { NetStats } from './NetDriver';

/** The readout looks this far back (ms). */
export const READOUT_WINDOW_MS = 60_000;

/** The figures the readout shows. */
export interface NetReadout {
  /** Latest round trip (ms); null before the first pong. */
  rttMs: number | null;
  /** Corrections over 5 cm in the window, and the largest of them (m). */
  corrections: number;
  largestM: number;
  /** Longest stall in the window (ms); 0 = none. */
  stallMs: number;
}

/** The last minute of the driver's figures. `nowMs` is on the driver's clock. */
export function netReadoutOf(stats: Pick<NetStats, 'rttMs' | 'big' | 'stalls'>, nowMs: number): NetReadout {
  const since = nowMs - READOUT_WINDOW_MS;
  const big = stats.big.filter(([at]) => at >= since);
  const stalls = stats.stalls.filter(([at]) => at >= since);
  return {
    rttMs: stats.rttMs,
    corrections: big.length,
    largestM: big.reduce((m, [, len]) => Math.max(m, len), 0),
    stallMs: stalls.reduce((m, [, gap]) => Math.max(m, gap), 0),
  };
}

/** The readout as [label, text] rows. */
export function netReadoutLines(r: NetReadout): [string, string][] {
  return [
    ['Ping', r.rttMs === null ? '…' : `${Math.round(r.rttMs)} ms`],
    ['Corrections', r.corrections ? `${r.corrections} in the last minute · largest ${r.largestM.toFixed(2)} m` : 'none in the last minute'],
    ['Stream', r.stallMs ? `stalled ${(r.stallMs / 1000).toFixed(1)} s` : 'steady'],
  ];
}

/** Colour of the readout's ping figure. A stall or a high ping is felt at once; a correction or a middling ping now and then. */
export function netReadoutLevel(r: NetReadout): 'good' | 'warn' | 'bad' {
  const rtt = r.rttMs ?? 0;
  if (rtt >= 150 || r.stallMs > 0) return 'bad';
  if (rtt >= 80 || r.corrections > 0) return 'warn';
  return 'good';
}
