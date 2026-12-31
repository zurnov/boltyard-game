// Auto quality, step 1 (Stage 10): a first guess of the quality level from what the browser
// reports, before anything is measured. Pure (unit-tested in tests/perf.test.ts).
// The guess gives a start level and a ceiling: the start-up benchmark (autoQuality.ts) may
// confirm, lower or raise the start, but never above the ceiling. Integrated Intel and older
// GPUs, phones and software renderers never start on High; Intel integrated never goes above
// Medium (the owner's Iris Xe laptop stuttered on High).

import type { QualityLevel } from '../world/qualityLevels';

export interface DeviceInfo {
  /** WebGL renderer string (unmasked via WEBGL_debug_renderer_info when available). */
  renderer: string | null;
  /** navigator.hardwareConcurrency */
  cores: number | null;
  /** navigator.deviceMemory (GB, Chrome only, capped at 8 by the browser). */
  memoryGB: number | null;
  /** Window size in CSS pixels (w × h). */
  cssPixels: number;
  /** devicePixelRatio */
  dpr: number;
  /** Touch-first / phone-class device. */
  mobile: boolean;
}

export type GpuClass = 'software' | 'mobile' | 'intel-old' | 'intel' | 'amd-igpu' | 'apple' | 'discrete' | 'discrete-old' | 'unknown';

export interface TierGuess {
  start: QualityLevel;
  ceiling: QualityLevel;
  gpuClass: GpuClass;
  /** Short human-readable reason (shown in the perf overlay / settings tooltip). */
  reason: string;
}

const RANK: Record<QualityLevel, number> = { low: 0, medium: 1, high: 2 };
const BY_RANK: QualityLevel[] = ['low', 'medium', 'high'];
const minLevel = (a: QualityLevel, b: QualityLevel): QualityLevel => (RANK[a] <= RANK[b] ? a : b);

/** Classify a WebGL renderer string. */
export function classifyGpu(renderer: string | null): GpuClass {
  if (!renderer) return 'unknown';
  const r = renderer.toLowerCase();
  if (/swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic|mesa offscreen|lavapipe/.test(r)) return 'software';
  if (/mali|adreno|powervr|videocore|tegra|immortalis|xclipse/.test(r)) return 'mobile';
  if (/intel/.test(r)) {
    // discrete Arc A-series cards (A380, A750, A770…) vs the integrated parts
    if (/arc\(tm\) a\d{3}|arc a\d{3}/.test(r)) return 'discrete';
    if (/iris|arc|xe graphics|uhd graphics 7\d\d/.test(r)) return 'intel';
    return 'intel-old'; // HD Graphics 4000/520/620, UHD 620/630…
  }
  if (/apple m\d|apple, angle metal renderer: apple m/.test(r) || /\bapple\b/.test(r)) return 'apple';
  if (/nvidia|geforce|quadro|rtx|gtx/.test(r)) {
    if (/rtx|gtx 1[0-9]{3}|gtx 16\d\d|quadro rtx|rtx a\d/.test(r)) return 'discrete';
    return 'discrete-old';
  }
  if (/amd|radeon|ati /.test(r)) {
    if (/rx \d{3,4}|radeon pro|vega 56|vega 64|radeon vii/.test(r)) return 'discrete';
    // "AMD Radeon(TM) Graphics", "Radeon Vega 8", "Radeon 780M": the APU's integrated GPU
    return 'amd-igpu';
  }
  return 'unknown';
}

export function guessTier(info: DeviceInfo): TierGuess {
  // Safari reports every Apple GPU as "Apple GPU" (Mac and iPhone alike): the pointer decides.
  const raw = classifyGpu(info.renderer);
  const cls: GpuClass = info.mobile && (raw === 'unknown' || raw === 'apple') ? 'mobile' : raw;
  let start: QualityLevel;
  let ceiling: QualityLevel;
  let reason: string;
  switch (cls) {
    case 'software':
      [start, ceiling, reason] = ['low', 'low', 'software renderer (no GPU acceleration)'];
      break;
    case 'mobile':
      [start, ceiling, reason] = ['low', 'medium', 'phone / tablet GPU'];
      break;
    case 'intel-old':
      [start, ceiling, reason] = ['low', 'medium', 'older Intel integrated GPU'];
      break;
    case 'intel':
      [start, ceiling, reason] = ['medium', 'medium', 'Intel integrated GPU'];
      break;
    case 'amd-igpu':
      [start, ceiling, reason] = ['medium', 'high', 'AMD integrated GPU'];
      break;
    case 'apple':
      [start, ceiling, reason] = ['medium', 'high', 'Apple GPU'];
      break;
    case 'discrete':
      [start, ceiling, reason] = ['high', 'high', 'dedicated GPU'];
      break;
    case 'discrete-old':
      [start, ceiling, reason] = ['medium', 'high', 'older dedicated GPU'];
      break;
    default: {
      const weak = (info.cores !== null && info.cores <= 4) || (info.memoryGB !== null && info.memoryGB <= 4);
      [start, ceiling, reason] = weak ? ['low', 'high', 'unknown GPU, few cores / little memory'] : ['medium', 'high', 'unknown GPU'];
    }
  }
  // Few CPU cores or little memory: the sim, bots and draw calls run on the CPU too.
  if (start !== 'low' && ((info.cores !== null && info.cores <= 2) || (info.memoryGB !== null && info.memoryGB <= 2))) {
    start = BY_RANK[RANK[start] - 1]!;
    reason += ', low-end CPU / memory';
  }
  // A very large window (more pixels than 2560×1440 plus a margin): start one lower.
  if (start !== 'low' && info.cssPixels > 2560 * 1440 * 1.15) {
    start = BY_RANK[RANK[start] - 1]!;
    reason += ', very large window';
  }
  return { start: minLevel(start, ceiling), ceiling, gpuClass: cls, reason };
}
