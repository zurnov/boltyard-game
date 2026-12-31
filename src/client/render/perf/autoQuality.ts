// Auto quality, step 2 (Stage 10): the start-up benchmark's decision rule and the per-device
// record of its result. Pure (unit-tested in tests/perf.test.ts); PerfManager runs the
// measurements and keeps the record in localStorage (`boltyard.perf.v1`).
//
// The benchmark renders the garage scene (behind the garage UI, right after it opens) with
// GPU-synced timing (render, gl.finish, 1-pixel readPixels) at the current window size, inside
// the normal frame loop (so GPU clocking is as in play), and takes the lower quartile of ~20
// frames (other work on the machine only ever adds time). The garage is lighter than a
// 10-robot battle, but since the two-pass pipeline (Stage 13) not by much: on the reference
// machine (Apple M1 Pro, 1512×834 @2, measured the same way) a garage frame costs Medium
// 8.6–9.7 ms and High 9.5–10.5 ms, a battle frame Medium 9.0–10.9 and High 10.2–11.7, so
// GARAGE_TO_BATTLE = 1.15 turns a garage time into a predicted battle time. A level is accepted
// when that prediction is ≤ TARGET_MS: synced timing includes a readback stall that a normal
// pipelined frame does not pay. The next level up is tried when the device guess allows it and
// the current one predicts ≤ TRY_UP_MS: one level up costs at least ~1.2× (High over Medium on
// a Retina display; more where High supersamples), so above TARGET_MS / 1.2 it could not fit.
// A try that fails only costs one more measurement, once per device.

import { higherLevel, isQualityLevel, lowerLevel, type QualityLevel } from '../world/qualityLevels';

/** Bump when the benchmark or its thresholds change: every device measures again. */
export const BENCH_VERSION = 2;
export const GARAGE_TO_BATTLE = 1.15;
export const TARGET_MS = 14.5;
export const TRY_UP_MS = 12;

const RANK: Record<QualityLevel, number> = { low: 0, medium: 1, high: 2 };

export interface AutoRecord {
  v: number;
  /** WebGL renderer string the record was made on (a GPU / driver change re-runs it). */
  renderer: string;
  /** The level Auto uses on this device. */
  tier: QualityLevel;
  /** How it was decided: the benchmark, or a later step-down during play. */
  source: 'benchmark' | 'stepdown';
  /** The device guess at the time. */
  guess: QualityLevel;
  ceiling: QualityLevel;
  /** Measured garage frame time per level tried (ms). */
  measured: Partial<Record<QualityLevel, number>>;
  /** Window size it was measured at (CSS px × dpr). */
  pixels: number;
  at: string;
}

export interface BenchState {
  tier: QualityLevel;
  ceiling: QualityLevel;
  /** Garage ms per level measured so far. */
  tried: Partial<Record<QualityLevel, number>>;
}

export type BenchStep = { done: true; tier: QualityLevel } | { done: false; next: QualityLevel };

export const predictBattleMs = (garageMs: number): number => garageMs * GARAGE_TO_BATTLE;

/** Record the measurement for `s.tier` and decide: finished (with the level) or measure `next`. */
export function benchStep(s: BenchState, garageMs: number): BenchStep {
  s.tried[s.tier] = garageMs;
  const fits = (l: QualityLevel): boolean => s.tried[l] !== undefined && predictBattleMs(s.tried[l]!) <= TARGET_MS;
  const pred = predictBattleMs(garageMs);
  if (pred > TARGET_MS) {
    const lower = lowerLevel(s.tier);
    if (!lower) return { done: true, tier: 'low' };
    if (s.tried[lower] === undefined) return { done: false, next: lower };
    return { done: true, tier: lower }; // came down from a failed try up, or nothing fits: lowest tried
  }
  const up = higherLevel(s.tier);
  if (up && RANK[up] <= RANK[s.ceiling] && s.tried[up] === undefined && pred <= TRY_UP_MS) return { done: false, next: up };
  if (up && fits(up)) return { done: true, tier: up };
  return { done: true, tier: s.tier };
}

/** A stored record is used only if it is current and was made on this GPU. */
export function recordValid(r: unknown, renderer: string): r is AutoRecord {
  if (!r || typeof r !== 'object') return false;
  const x = r as Partial<AutoRecord>;
  return x.v === BENCH_VERSION && x.renderer === renderer && isQualityLevel(x.tier);
}
