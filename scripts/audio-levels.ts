// Level rules for the game's sounds, shared by the build (scripts/build-audio.mjs normalises
// each file to its category's target) and the check (scripts/check-audio.ts measures the built
// files). Pure: works on mono PCM in a Float32Array. Plain erasable TypeScript, so Node runs it
// directly.
//
// Loudness is the RMS of the loudest 100 ms window for a one-shot (what a short hit "feels"
// like) and the mean RMS for a loop. High-band energy (hfDb) is the share of energy above 6 kHz;
// a cap on it keeps anything from being shrill.

export interface Category {
  /** Loudness target in dBFS (see above). */
  target: number;
  /** Peak ceiling in dBFS (after the encoder; the build limits 1 dB lower). */
  ceiling: number;
  /** Low-pass applied by the build, Hz. */
  lowpass: number;
  /** Maximum share of energy above 6 kHz, dB. */
  hfMax: number;
  /** Longest allowed file, seconds. */
  maxSeconds: number;
}

/**
 * The mix by construction: weapons and explosions on top, impacts and alerts under them,
 * movement far under (its runtime ceiling lowers it further), UI soft.
 */
export const CATEGORIES: Record<string, Category> = {
  weapon: { target: -15, ceiling: -1, lowpass: 10000, hfMax: -9, maxSeconds: 1.2 },
  weaponLoop: { target: -20, ceiling: -3, lowpass: 7000, hfMax: -12, maxSeconds: 3.5 },
  explosion: { target: -13, ceiling: -1, lowpass: 8000, hfMax: -12, maxSeconds: 1.5 },
  impact: { target: -17, ceiling: -1, lowpass: 9000, hfMax: -9, maxSeconds: 1.0 },
  movement: { target: -20, ceiling: -6, lowpass: 5000, hfMax: -18, maxSeconds: 3.5 },
  step: { target: -19, ceiling: -3, lowpass: 6000, hfMax: -16, maxSeconds: 0.6 },
  device: { target: -18, ceiling: -1, lowpass: 10000, hfMax: -10, maxSeconds: 1.0 },
  pickup: { target: -19, ceiling: -1, lowpass: 10000, hfMax: -10, maxSeconds: 1.0 },
  alert: { target: -18, ceiling: -1, lowpass: 10000, hfMax: -10, maxSeconds: 1.3 },
  ui: { target: -24, ceiling: -3, lowpass: 8000, hfMax: -9, maxSeconds: 0.6 },
};

/** How far a built file may sit from its category's target, dB. */
export const TOLERANCE_DB = 2;

export interface Levels {
  peakDb: number;
  loudDb: number;
  hfDb: number;
  seconds: number;
}

const db = (v: number): number => 20 * Math.log10(Math.max(1e-9, v));

/** High-band share: energy after a 2nd-order Butterworth high-pass at 6 kHz over total energy. */
function hfShare(x: Float32Array, sr: number): number {
  const w = Math.tan((Math.PI * 6000) / sr);
  const k = 1 / (1 + Math.SQRT2 * w + w * w);
  const b0 = k, b1 = -2 * k, b2 = k;
  const a1 = 2 * (w * w - 1) * k, a2 = (1 - Math.SQRT2 * w + w * w) * k;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, eh = 0, e = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    const y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = y;
    eh += y * y;
    e += v * v;
  }
  return 10 * Math.log10(Math.max(1e-12, eh) / Math.max(1e-12, e));
}

export function measure(x: Float32Array, sr: number, loop: boolean): Levels {
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]!);
    if (a > peak) peak = a;
    sum += x[i]! * x[i]!;
  }
  let loud: number;
  if (loop) loud = Math.sqrt(sum / Math.max(1, x.length));
  else {
    // loudest 100 ms window, sliding in 5 ms steps (shorter files: zero-padded to 100 ms)
    const W = Math.round(sr * 0.1);
    const step = Math.max(1, Math.round(sr * 0.005));
    let best = 0;
    for (let s = 0; s === 0 || s + W <= x.length; s += step) {
      let e = 0;
      const end = Math.min(x.length, s + W);
      for (let i = s; i < end; i++) e += x[i]! * x[i]!;
      best = Math.max(best, e);
    }
    loud = Math.sqrt(best / W);
  }
  return { peakDb: db(peak), loudDb: db(loud), hfDb: hfShare(x, sr), seconds: x.length / sr };
}

/** Problems with a built file's levels for its category; empty = fine. */
export function checkLevels(category: string, m: Levels): string[] {
  const c = CATEGORIES[category];
  if (!c) return [`unknown category "${category}"`];
  const out: string[] = [];
  const f = (v: number): string => v.toFixed(1);
  if (m.loudDb > c.target + TOLERANCE_DB) out.push(`too loud: ${f(m.loudDb)} dB, target ${c.target} ± ${TOLERANCE_DB}`);
  if (m.loudDb < c.target - TOLERANCE_DB) out.push(`too quiet: ${f(m.loudDb)} dB, target ${c.target} ± ${TOLERANCE_DB}`);
  if (m.peakDb > c.ceiling) out.push(`peak ${f(m.peakDb)} dBFS above the ${c.ceiling} dBFS ceiling`);
  if (m.hfDb > c.hfMax) out.push(`harsh: ${f(m.hfDb)} dB of its energy above 6 kHz (max ${c.hfMax})`);
  if (m.seconds > c.maxSeconds) out.push(`too long: ${m.seconds.toFixed(2)} s (max ${c.maxSeconds})`);
  return out;
}
