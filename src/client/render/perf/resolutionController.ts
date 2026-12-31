// Dynamic resolution (Stage 10): watches the frame time and lowers the 3D render scale when
// frames stay over budget, raises it again when there is headroom, and asks for a quality
// step-down when the scale is at its floor and frames are still slow. Pure state machine with
// an injected clock (every call takes `now` in ms) — unit-tested with a fake clock in
// tests/perf.test.ts. PerfManager feeds it one sample per displayed frame.
//
// Rules (numbers in DEFAULT_CONTROLLER):
//  - Samples are rAF frame intervals. A single frame longer than `hitchMs` is a hitch (GC,
//    shader compile, a loading stall): it is dropped and the next `hitchHoldMs` are ignored.
//    If long frames keep coming (`hitchStreak` hitches, each within 1.5 s of the last), they
//    are not hitches but a very slow machine: they count again (capped at 2 × `hitchMs`).
//    A frame longer than `stallMs` is never the machine being slow: it is the browser holding
//    frames back (a covered or background window runs at about 1 frame a second while the page
//    still reads as visible) or a stall; it is always dropped.
//  - The "smoothed frame time" is the mean over the last `windowMs`, without the worst
//    `trimFraction` of frames (isolated spikes never decide anything). Decisions need a full
//    window collected since the last change / hold.
//  - Slow: smoothed > `slowMs` → scale × `stepFactor` (two steps when > `severeFactor` × budget),
//    down to `floor`. When the GPU time is known and both GPU and CPU work are tiny, slow
//    frames come from the display or the browser (30 Hz power saving), not from us: ignored.
//  - Fast: smoothed ≤ `fastMs` (and, if the GPU time is known, the GPU time at the next scale
//    up predicted ≤ `upGpuFraction` × budget) for `upHoldMs` → one step up, to 1 (a step that
//    would end within 5% of 1 goes straight to 1). The prediction takes `gpuFixedShare` of the
//    full-scale GPU time as fixed (the final pass always fills the native canvas; the shadow
//    map and AO do not follow the scale either) and only the rest as growing with the area.
//  - No oscillation: a step up that is followed by a step down within `probeFailMs` doubles
//    the wait before the next step up (up to `upHoldMaxMs`); a step up that holds for
//    `probeFailMs` halves it again (not below `upHoldMs`).
//  - At the floor and still slow for `tierDownMs` → a 'tierDown' action (the caller decides
//    whether Auto may act on it; manual levels are never changed). Because the caller remembers
//    that step, it needs proof when the GPU time is known: the frame's own work (GPU or CPU)
//    must be at least `ownShare` of the frame interval. Frames capped by the display or by a
//    power-saving mode (30 fps) with modest work of ours never cause it.
//  - hold(now, ms): pauses, tab switches, match start, quality changes — nothing counts until
//    `now + ms`, and the window starts over.
//  - Issue #75: setTarget(fps) sets the budget to the player's target frame rate (60 by default;
//    30, or the display's rate up to 144); `slowMs` / `fastMs` follow it (18 and 17.3 ms at
//    60 fps on a 60 Hz display; see the #155 rule below for their size).
//  - Issue #155: setTarget(fps, now, displayMs): frame intervals come in whole display intervals
//    and a missed vsync adds one, so the margins over the budget are SLOW_RATIO − 1 and
//    FAST_RATIO − 1 of the display interval (at most the budget): 60 fps on a 120 Hz display is
//    slow above 17.3 ms and fast up to 17.0 ms. The same share of late frames counts as slow on
//    a 60 Hz and a 120 Hz display (before, a 120 Hz display at 60 let twice as many through).
//    60 fps on a 60 Hz display is unchanged; a 30 fps target or limit there tightens the same way
//    (slow above 34.7 ms, was 36).

export interface ControllerOptions {
  /** Frame budget, ms (60 fps unless setTarget changes it). */
  budgetMs: number;
  slowMs: number;
  fastMs: number;
  windowMs: number;
  trimFraction: number;
  hitchMs: number;
  hitchHoldMs: number;
  hitchStreak: number;
  /** Frames longer than this are browser throttling or stalls, never a slow machine. */
  stallMs: number;
  /** Share of the frame interval our own work must reach before a level step-down is asked for. */
  ownShare: number;
  /** Fewest frames in a window before it decides anything. */
  minSamples: number;
  stepFactor: number;
  severeFactor: number;
  /** Ignore time after each scale change (the resize itself stalls a frame). */
  changeHoldMs: number;
  upHoldMs: number;
  upHoldMaxMs: number;
  probeFailMs: number;
  upGpuFraction: number;
  /** Share of the full-scale GPU time that does not change with the render scale. */
  gpuFixedShare: number;
  tierDownMs: number;
  /** Lowest scale (fraction of the ceiling pixel ratio). */
  floor: number;
}

export const DEFAULT_CONTROLLER: ControllerOptions = {
  budgetMs: 1000 / 60,
  slowMs: 18,
  fastMs: 17.3,
  windowMs: 1000,
  trimFraction: 0.05,
  hitchMs: 100,
  hitchHoldMs: 500,
  hitchStreak: 3,
  stallMs: 400,
  ownShare: 0.5,
  minSamples: 5,
  stepFactor: 0.85,
  severeFactor: 1.6,
  changeHoldMs: 500,
  upHoldMs: 3000,
  upHoldMaxMs: 120000,
  probeFailMs: 10000,
  upGpuFraction: 0.85,
  gpuFixedShare: 0.15,
  tierDownMs: 5000,
  floor: 0.6,
};

/** slowMs and fastMs: the budget plus (ratio − 1) × the display interval, at most the budget (18 and 17.3 ms at 60 fps on 60 Hz). */
export const SLOW_RATIO = 1.08;
export const FAST_RATIO = 1.038;

export type ControllerAction =
  | { kind: 'scale'; scale: number; from: number; reason: 'slow' | 'headroom' }
  | { kind: 'tierDown' };

interface Sample {
  t: number;
  ms: number;
  gpu: number | null;
  cpu: number | null;
}

export class ResolutionController {
  readonly opts: ControllerOptions;
  scale = 1;
  /** Last smoothed frame time (ms), for the overlay. */
  smoothedMs = 0;
  private samples: Sample[] = [];
  private windowStart = -1;
  private holdUntil = -Infinity;
  private fastSince = -1;
  private slowAtFloorSince = -1;
  private lastUpAt = -Infinity;
  private probePending = false;
  private hitches = 0;
  private lastHitchAt = -Infinity;
  private upHold: number;
  private active = true;

  constructor(opts: Partial<ControllerOptions> = {}) {
    this.opts = { ...DEFAULT_CONTROLLER, ...opts };
    this.upHold = this.opts.upHoldMs;
  }

  /** Current wait before a step up (grows after failed probes). */
  get upWaitMs(): number {
    return this.upHold;
  }

  /** Ignore everything until now + ms and start a fresh window. */
  hold(now: number, ms: number): void {
    this.holdUntil = Math.max(this.holdUntil, now + ms);
    this.reset();
  }

  /** Inactive (paused, hidden, benchmark running): samples are ignored. Re-activating holds. */
  setActive(on: boolean, now: number, holdMs = 1000): void {
    if (on === this.active) return;
    this.active = on;
    if (on) this.hold(now, holdMs);
    else this.reset();
  }

  get isActive(): boolean {
    return this.active;
  }

  /** Set the scale from outside (tier change keeps the effective resolution). */
  setScale(scale: number, now: number): void {
    this.scale = Math.max(this.opts.floor, Math.min(1, scale));
    this.hold(now, this.opts.changeHoldMs);
  }

  /**
   * Issue #75: aim for `fps` frames a second. The budget and the slow / fast thresholds follow;
   * a change holds the controller like a scale change (the old window measured the old target).
   * `displayMs`: the display's refresh interval when known (issue #155, the margins' size).
   */
  setTarget(fps: number, now: number, displayMs: number | null = null): void {
    const budget = 1000 / Math.max(1, fps);
    // Issue #155: a missed vsync adds one display interval (at most the budget), so the slow /
    // fast margins are that interval's share, the same share of late frames at any refresh rate
    const step = displayMs !== null && displayMs > 0 ? Math.min(budget, displayMs) : budget;
    const slow = budget + (SLOW_RATIO - 1) * step;
    // the same target read a hair differently (a display rate) is no change
    const o = this.opts;
    if (Math.abs(budget - o.budgetMs) < 0.005 * o.budgetMs && Math.abs(slow - o.slowMs) < 0.005 * o.budgetMs) return;
    o.budgetMs = budget;
    o.slowMs = slow;
    o.fastMs = budget + (FAST_RATIO - 1) * step;
    this.hold(now, o.changeHoldMs);
  }

  setFloor(floor: number): void {
    this.opts.floor = Math.max(0.1, Math.min(1, floor));
    if (this.scale < this.opts.floor) this.scale = this.opts.floor;
  }

  private reset(): void {
    this.samples.length = 0;
    this.windowStart = -1;
    this.fastSince = -1;
    this.slowAtFloorSince = -1;
  }

  /**
   * One displayed frame. `frameMs`: interval since the previous frame; `gpuMs`: GPU time of the
   * frame if a timer query measured it; `cpuMs`: main-thread work of the frame.
   */
  sample(now: number, frameMs: number, gpuMs: number | null = null, cpuMs: number | null = null): ControllerAction | null {
    const o = this.opts;
    if (!this.active || now < this.holdUntil) return null;
    if (!(frameMs > 0)) return null;
    if (frameMs > o.stallMs) {
      this.hitches = 0;
      this.hold(now, o.hitchHoldMs);
      return null;
    }
    if (frameMs > o.hitchMs) {
      this.hitches = now - this.lastHitchAt < 1500 ? this.hitches + 1 : 1;
      this.lastHitchAt = now;
      if (this.hitches < o.hitchStreak) {
        this.hold(now, o.hitchHoldMs);
        return null;
      }
      frameMs = Math.min(frameMs, 2 * o.hitchMs); // a sustained crawl, not a hitch
    } else if (now - this.lastHitchAt > 1500) this.hitches = 0;
    if (this.probePending && now - this.lastUpAt >= o.probeFailMs) {
      this.probePending = false;
      this.upHold = Math.max(o.upHoldMs, this.upHold / 2);
    }
    if (this.windowStart < 0) this.windowStart = now;
    this.samples.push({ t: now, ms: frameMs, gpu: gpuMs, cpu: cpuMs });
    while (this.samples.length && this.samples[0]!.t < now - o.windowMs) this.samples.shift();
    if (now - this.windowStart < o.windowMs * 0.9 || this.samples.length < o.minSamples) return null;

    const sorted = this.samples.map((s) => s.ms).sort((a, b) => a - b);
    const keep = Math.max(1, sorted.length - Math.max(1, Math.round(sorted.length * o.trimFraction)));
    let sum = 0;
    for (let i = 0; i < keep; i++) sum += sorted[i]!;
    const avg = sum / keep;
    this.smoothedMs = avg;
    const gpu = mean(this.samples.map((s) => s.gpu));
    const cpu = mean(this.samples.map((s) => s.cpu));

    const notOurs = gpu !== null && Math.max(gpu, cpu ?? 0) < 0.5 * o.budgetMs;
    const slow = avg > o.slowMs && !notOurs;
    if (slow) {
      this.fastSince = -1;
      if (this.scale > o.floor + 1e-6) {
        const steps = avg > o.severeFactor * o.budgetMs ? 2 : 1;
        const from = this.scale;
        this.scale = Math.max(o.floor, this.scale * Math.pow(o.stepFactor, steps));
        if (this.probePending && now - this.lastUpAt < o.probeFailMs) this.upHold = Math.min(o.upHoldMaxMs, this.upHold * 2);
        this.probePending = false;
        this.hold(now, o.changeHoldMs);
        return { kind: 'scale', scale: this.scale, from, reason: 'slow' };
      }
      if (gpu !== null && Math.max(gpu, cpu ?? 0) < o.ownShare * avg) {
        this.slowAtFloorSince = -1; // slow, but not from our work: no remembered step
        return null;
      }
      if (this.slowAtFloorSince < 0) this.slowAtFloorSince = this.windowStart;
      if (now - this.slowAtFloorSince >= o.tierDownMs) {
        this.reset();
        return { kind: 'tierDown' };
      }
      return null;
    }
    this.slowAtFloorSince = -1;

    if (this.scale >= 1 - 1e-6) {
      this.fastSince = -1;
      return null;
    }
    const raw = this.scale / o.stepFactor;
    const next = raw > 0.95 ? 1 : raw; // a last step under 5% is not worth a resize
    const cost = (s: number): number => o.gpuFixedShare + (1 - o.gpuFixedShare) * s * s; // GPU time at scale s / at 1
    const gpuOk = gpu === null || (gpu * cost(next)) / cost(this.scale) <= o.upGpuFraction * o.budgetMs;
    const fast = avg <= o.fastMs && gpuOk;
    if (!fast) {
      this.fastSince = -1;
      return null;
    }
    if (this.fastSince < 0) this.fastSince = now;
    if (now - this.fastSince < this.upHold) return null;
    const from = this.scale;
    this.scale = next;
    this.lastUpAt = now;
    this.probePending = true;
    this.hold(now, o.changeHoldMs);
    return { kind: 'scale', scale: this.scale, from, reason: 'headroom' };
  }
}

function mean(xs: (number | null)[]): number | null {
  let s = 0;
  let n = 0;
  for (const x of xs)
    if (x !== null) {
      s += x;
      n++;
    }
  return n ? s / n : null;
}
