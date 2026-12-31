// Frame pacing on high-refresh displays, and the frame-rate limit. Pure state machine with an
// injected clock (every call takes `now` in ms) — unit-tested with a fake display in
// tests/framePacer.test.ts. PerfManager asks it at every requestAnimationFrame callback whether
// to render.
//
// Why: on a 120 Hz display a frame that takes a little more than 8.3 ms shows as 8 / 16 ms
// intervals, which looks worse than a steady 60. There is no GPU timer in Chrome on the Mac, so
// everything is judged from the callback timestamps and the main-thread (CPU) time.
// A browser only ever draws on the display's refresh (there is no "VSync off"), so every rate
// here is the display rate over a whole number, the divisor: render every Nth callback.
// Rules:
//  - The display interval is learned from the callback times of the last 2 s (at least 30): the
//    slowest standard refresh rate whose vsync grid they fit (jitter-proof); failing that, the
//    3rd shortest interval. Skipped callbacks cost nothing, so when paced the display interval
//    stays visible. Until it is known, every callback renders.
//  - Divisor N: render when ≥ N − 0.5 display intervals have passed since the last render (every
//    Nth callback, or at once after a late one).
//  - Issue #75, frame-rate limit (setCap): the divisor never goes below the smallest one whose
//    rate is at most the limit (5 % slack for a jittery reading): a 30 fps limit is every 2nd
//    callback at 60 Hz and every 4th at 120 Hz; on a 144 Hz display 120 gives 72 and 60 gives 48.
//    No probe ever goes above it.
//  - Automatic pacing (as before #75): from the limit's divisor N to 2N, a steady half rate, when
//    that half rate's interval is within 1.2 × the target's (setTarget, 60 by default). At 60 fps
//    that is every display from 100 Hz up, 120 and 144 Hz included, as before; at 120 fps on a
//    120 Hz display never (frames that miss 8.3 ms lower the render scale instead); at 30 fps a
//    60 Hz display too.
//  - Half rate (issue #155): when more than LATE_SHARE (2 %) of a second's frames at N missed
//    their vsync (a rendered interval ≥ N + 0.5 display intervals) within the last second → 2N.
//    At 120 Hz that is a 3rd late frame within a second (a GPU just over 8.3 ms misses every
//    ~30th frame, ~4 a second; a 5 % share kept that as "120"). Before #155 it took a mean
//    interval over 1.2 × N display intervals, which left a 120 Hz display at full rate with up
//    to ~1 frame in 5 late (uneven 8 / 16 ms), and made a failed probe last a full 1 s window.
//  - Back: at 2N, once the mean CPU time of recent frames is well under N display intervals
//    (≤ 0.6 × N) for `probeWait`, a probe renders at N again; the rule above takes it back if it
//    fails (from ~0.3 s when most frames miss to ~1.2 s when few do). Back-off like the
//    resolution controller's step-up: a probe that falls back within `probeFailMs` doubles the
//    wait (3 s → up to `upHoldMaxMs`), one that holds that long halves it.
//  - budgetFps(): the rate dynamic resolution judges against: the target, or the rate rendered
//    at (limited or paced) when lower (50 paced on a 100 Hz display). A paced rate above the
//    target keeps the target's budget (#75): on a 144 Hz display paced to 72, frames between
//    13.9 and 16.7 ms still fall between 72 and 48 (issue #155, an open owner decision).
//  - Hitches decide nothing (same notions as the controller): a rendered interval longer than
//    `hitchMs` (GC, loading stall, tab switch, a throttled ~1 fps window) holds for
//    `hitchHoldMs`; hold(now, ms) for pauses / scene changes. Holds never change the rate.
//  - mode 'off' renders every callback, 'half' every second one on any display (?pace=); both
//    ignore the limit and the target.

import { DEFAULT_CONTROLLER } from './resolutionController';

/** 'auto' decides; 'off' renders every callback; 'half' renders every second one (?pace=). */
export type PaceMode = 'auto' | 'off' | 'half';

/** Half rate is allowed while its interval is at most this much over the target's (60 fps: 20 ms, displays from 100 Hz). */
const TARGET_SLACK = 1.2;
/**
 * Issue #155: half rate once more than this share of a second's frames at the rate in use missed
 * their vsync (at 120 Hz, a 3rd late frame within one second).
 */
const LATE_SHARE = 0.02;
/** A limit's divisor may give a rate this much over the limit (a display rate read a little high). */
const CAP_SLACK = 0.05;

export class FramePacer {
  readonly mode: PaceMode;
  /** Display refresh interval learned from the callbacks, ms (null until known). */
  displayMs: number | null = null;
  /** Changes of the automatic pacing so far, to half rate and back (the perf overlay). */
  switches = 0;
  /** The frame rendered in the last callback that rendered missed its vsync (the perf overlay). */
  lastLate = false;
  /** The automatic pacing chose half rate (twice the limit's divisor, when the target allows it). */
  private halfChosen = false;
  /** Frame-rate limit, fps (null = the display's rate). */
  private capFps: number | null = null;
  /** Target frame rate, fps: the slowest rate the automatic pacing falls to. */
  private targetFps = 60;
  private lastCallback = -1;
  private lastRender = -Infinity;
  private intervals: { t: number; ms: number }[] = [];
  /** Times of the rendered frames of the last second that missed their vsync. */
  private late: number[] = [];
  private probeSince = -1;
  private holdUntil = -Infinity;
  private probeWait = 3000;
  private probeAt = -Infinity;
  private probePending = false;
  private cpuTimes: number[] = [];

  constructor(opts: { mode?: PaceMode } = {}) {
    this.mode = opts.mode ?? 'auto';
  }

  /** Frame-rate limit in fps; null renders up to the display's rate. */
  setCap(fps: number | null): void {
    this.capFps = fps !== null && fps > 0 ? fps : null;
  }

  /** Target frame rate in fps (60 by default): how far the automatic pacing may slow down. */
  setTarget(fps: number): void {
    this.targetFps = fps > 0 ? fps : 60;
  }

  /** Callbacks per rendered frame right now (1 = every callback). */
  get divisor(): number {
    if (this.mode === 'off') return 1;
    if (this.mode === 'half') return 2;
    return this.halfChosen ? this.pacedDivisor : this.capDivisor;
  }

  /** Rendering below the display rate, limited or paced (any divisor above 1, not only 2). */
  get half(): boolean {
    return this.divisor > 1;
  }

  /** The divisor the frame-rate limit asks for (1 until the display rate is known). */
  get capDivisor(): number {
    const d = this.displayMs;
    if (this.mode !== 'auto' || d === null || this.capFps === null) return 1;
    return Math.max(1, Math.ceil(1000 / this.capFps / d - CAP_SLACK));
  }

  /** The divisor at half rate, or the limit's own when the target does not allow half rate. */
  private get pacedDivisor(): number {
    const d = this.displayMs;
    const n = this.capDivisor;
    return d !== null && 2 * n * d <= (1000 / this.targetFps) * TARGET_SLACK ? 2 * n : n;
  }

  /** The automatic pacing renders below the limit's rate (half rate), not only the limit. */
  get paced(): boolean {
    return this.mode === 'auto' && this.divisor > this.capDivisor;
  }

  /**
   * The frame rate dynamic resolution judges against, fps (0.1 fps steps): the target, or the
   * rate rendered at (limited or paced) when that is lower: 50 paced on a 100 Hz display, whose
   * 20 ms frames were "slow" for a 16.7 ms budget and drove the scale to its floor (issue #155).
   * A paced rate above the target (72 on a 144 Hz display) keeps the target's budget, as #75 set.
   */
  budgetFps(): number {
    const d = this.displayMs;
    const n = this.divisor;
    if (this.mode !== 'auto' || d === null || n === 1) return this.targetFps;
    return Math.min(this.targetFps, Math.round(10000 / (n * d)) / 10);
  }

  /** Current wait while paced down before the next probe of a faster rate (grows after failed probes). */
  get probeWaitMs(): number {
    return this.probeWait;
  }

  /** Nothing counts until now + ms (tab switch, pause, scene change); the window starts over. */
  hold(now: number, ms: number): void {
    this.holdUntil = Math.max(this.holdUntil, now + ms);
    this.late.length = 0;
    this.probeSince = -1;
  }

  /** One requestAnimationFrame callback at `now`: render in it? */
  callback(now: number): boolean {
    if (this.lastCallback >= 0) this.learn(now, now - this.lastCallback);
    this.lastCallback = now;
    const d = this.displayMs;
    const n = this.divisor;
    const render = n === 1 || d === null || now - this.lastRender >= (n - 0.5) * d;
    if (render) {
      const ms = now - this.lastRender;
      // a frame that missed its vsync: at least half a display interval past its slot
      this.lastLate = d !== null && Number.isFinite(ms) && ms >= (n + 0.5) * d;
      if (this.mode === 'auto' && Number.isFinite(ms)) this.judge(now, ms, this.lastLate);
      this.lastRender = now;
    }
    return render;
  }

  /** Main-thread time of the frame just rendered, ms. */
  cpu(ms: number): void {
    this.cpuTimes.push(ms);
    if (this.cpuTimes.length > 60) this.cpuTimes.shift();
  }

  private judge(now: number, ms: number, late: boolean): void {
    const d = this.displayMs;
    if (d === null) return;
    // a hitch (GC, loading stall) or a throttled window decides nothing, as in the controller
    if (ms > DEFAULT_CONTROLLER.hitchMs) return this.hold(now, DEFAULT_CONTROLLER.hitchHoldMs);
    if (now < this.holdUntil) return;
    const n = this.capDivisor;
    if (this.probePending && now - this.probeAt >= DEFAULT_CONTROLLER.probeFailMs) {
      this.probePending = false; // the probe held: halve the wait again
      this.probeWait = Math.max(3000, this.probeWait / 2);
    }
    if (this.divisor > n) {
      // probe: the limit's rate again for a trial; the rule below takes it back if it fails. Only
      // when the main thread leaves room (well under that rate's interval).
      if (this.probeSince < 0) this.probeSince = now;
      const cpu = this.cpuTimes.length ? this.cpuTimes.reduce((a, b) => a + b, 0) / this.cpuTimes.length : Infinity;
      if (cpu > 0.6 * n * d) this.probeSince = now;
      else if (now - this.probeSince >= this.probeWait) {
        this.halfChosen = false;
        this.switches++;
        this.probeAt = now;
        this.probePending = true;
        this.hold(now, 250);
      }
      return;
    }
    if (this.pacedDivisor === n) return; // the target allows no half rate here
    if (late) this.late.push(now);
    while (this.late.length && this.late[0]! <= now - 1000) this.late.shift();
    if (this.late.length > LATE_SHARE * (1000 / (n * d))) {
      // slower again soon after a probe: the probe failed, wait twice as long next time
      if (this.probePending && now - this.probeAt < DEFAULT_CONTROLLER.probeFailMs) this.probeWait = Math.min(DEFAULT_CONTROLLER.upHoldMaxMs, this.probeWait * 2);
      this.probePending = false;
      this.halfChosen = true;
      this.switches++;
      this.hold(now, 250);
    }
  }

  private learn(now: number, ms: number): void {
    this.intervals.push({ t: now, ms });
    while (this.intervals.length && this.intervals[0]!.t < now - 2000) this.intervals.shift();
    if (this.intervals.length < 30) return;
    // Callback times can arrive early and late in turn (seen in an embedded browser pane), so
    // the gaps between them say little; the times themselves still sit near the display's
    // vsync grid. Take the slowest standard refresh rate whose grid the times fit.
    this.displayMs = fitRefresh(this.intervals) ?? this.intervals.map((x) => x.ms).sort((a, b) => a - b)[2]!;
  }
}

/** Refresh rates displays actually have, slowest first. */
const REFRESH_HZ = [30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 240];

/**
 * The interval of the standard refresh rate whose vsync grid the callback times sit on best
 * (mean resultant length of their phases, at least 0.5), or null when none fits. A faster
 * rate's grid also holds a slower display's ticks, so among equally good fits the slowest wins.
 */
function fitRefresh(samples: readonly { t: number }[]): number | null {
  const fit = REFRESH_HZ.map((hz) => {
    const period = 1000 / hz;
    let c = 0;
    let s = 0;
    for (const x of samples) {
      const a = ((x.t % period) / period) * 2 * Math.PI;
      c += Math.cos(a);
      s += Math.sin(a);
    }
    return { period, r: Math.hypot(c, s) / samples.length };
  });
  const best = Math.max(...fit.map((f) => f.r));
  if (best < 0.5) return null;
  return fit.find((f) => f.r >= best - 0.05)!.period;
}
