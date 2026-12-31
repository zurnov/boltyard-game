// Frame pacing on high-refresh displays: the pure FramePacer state machine, driven by a fake
// display with a fake clock (the same seam as the dynamic resolution controller in perf.test.ts).
import { describe, expect, it } from 'vitest';
import { FramePacer } from '../src/client/render/perf/framePacer';

interface Cost {
  /** GPU time of a rendered frame, ms. */
  gpu: number;
  /** Main-thread time of a rendered frame, ms. */
  cpu: number;
  /** The browser holds the next callback back this long (hitch, throttled window). */
  stall?: number;
}

/**
 * A fake vsync display. rAF callbacks land on vsync ticks; a rendered frame keeps the main thread
 * busy for `cpu` and the GPU for `gpu` after that, and the browser lets at most one frame queue
 * behind the GPU, so a GPU that takes 11 ms on a 120 Hz display gives 8 / 16 ms intervals (mean 11).
 * A skipped callback costs nothing.
 */
class FakeDisplay {
  readonly vsync: number;
  t = 0;
  private gpuFree = 0;
  callbacks = 0;

  constructor(hz: number) {
    this.vsync = 1000 / hz;
  }

  /** Run until `to` ms; returns the times of the rendered callbacks. */
  run(p: FramePacer, to: number, cost: (t: number) => Cost): number[] {
    const renders: number[] = [];
    while (this.t < to) {
      const t = this.t;
      this.callbacks++;
      let earliest = t + 0.01;
      if (p.callback(t)) {
        const c = cost(t);
        p.cpu(c.cpu);
        renders.push(t);
        this.gpuFree = Math.max(this.gpuFree, t + c.cpu) + c.gpu;
        earliest = Math.max(t + c.cpu, this.gpuFree - this.vsync, t + (c.stall ?? 0));
      }
      let next = t + this.vsync;
      while (next < earliest) next += this.vsync;
      this.t = next;
    }
    return renders;
  }
}

const gaps = (ts: number[]): number[] => ts.slice(1).map((t, i) => t - ts[i]!);

describe('frame pacing', () => {
  it('on a 120 Hz display, frames that take 11 ms settle at every second callback within ~1.5 s', () => {
    const p = new FramePacer();
    const d = new FakeDisplay(120);
    d.run(p, 1500, () => ({ gpu: 11, cpu: 2 }));
    // (until the first probe of full rate, a few seconds later)
    const later = gaps(d.run(p, 3500, () => ({ gpu: 11, cpu: 2 })));
    for (const g of later) expect(g).toBeCloseTo(1000 / 60, 3);
  });

  it('frames that take 6 ms keep every callback', () => {
    const p = new FramePacer();
    const d = new FakeDisplay(120);
    const renders = d.run(p, 30000, () => ({ gpu: 6, cpu: 3 }));
    expect(renders.length).toBe(d.callbacks);
  });

  it('a 60 Hz display never skips, even when frames miss it', () => {
    const p = new FramePacer();
    const d = new FakeDisplay(60);
    const renders = d.run(p, 30000, (t) => ({ gpu: t < 10000 ? 8 : 22, cpu: 4 }));
    expect(renders.length).toBe(d.callbacks);
  });

  it('a single 200 ms hitch, or a window throttled to ~1 fps, changes nothing', () => {
    const p = new FramePacer();
    const d = new FakeDisplay(120);
    let hitched = false;
    const light = (t: number): Cost => {
      if (t > 3000 && !hitched) {
        hitched = true;
        return { gpu: 7, cpu: 3, stall: 200 };
      }
      return { gpu: 7, cpu: 3 };
    };
    d.run(p, 6000, light);
    d.run(p, 36000, () => ({ gpu: 7, cpu: 3, stall: 1000 })); // covered window
    d.callbacks = 0;
    const renders = d.run(p, 40000, light);
    expect(renders.length).toBe(d.callbacks);
    expect(p.half).toBe(false);
  });

  it('when frames get light again it goes back to every callback within a few seconds', () => {
    const p = new FramePacer();
    const d = new FakeDisplay(120);
    d.run(p, 3000, () => ({ gpu: 11, cpu: 2 }));
    expect(p.half).toBe(true);
    d.run(p, 9000, () => ({ gpu: 5, cpu: 2 }));
    d.callbacks = 0;
    const renders = d.run(p, 12000, () => ({ gpu: 5, cpu: 2 }));
    expect(renders.length).toBe(d.callbacks);
  });

  it('no probe of full rate while the CPU time leaves no room for it', () => {
    // GPU-bound frames with 5.5 ms of main-thread work: not well under half the 16.7 ms budget
    const p = new FramePacer();
    const d = new FakeDisplay(120);
    d.run(p, 2000, () => ({ gpu: 10.5, cpu: 5.5 }));
    expect(p.half).toBe(true);
    const later = gaps(d.run(p, 60000, () => ({ gpu: 10.5, cpu: 5.5 })));
    for (const g of later) expect(g).toBeCloseTo(1000 / 60, 3);
  });

  it('a failed probe doubles the wait before the next one', () => {
    // GPU-bound 11 ms frames with a light main thread: every probe of full rate fails
    const p = new FramePacer();
    const d = new FakeDisplay(120);
    const renders = d.run(p, 90000, () => ({ gpu: 11, cpu: 2 }));
    const g = gaps(renders);
    // a probe starts where a 16.7 ms rhythm breaks into a short interval
    const probes: number[] = [];
    for (let i = 3; i < g.length; i++) if (g[i]! < 12 && g[i - 1]! > 15 && g[i - 2]! > 15 && g[i - 3]! > 15) probes.push(renders[i + 1]!);
    expect(probes.length).toBeGreaterThanOrEqual(3);
    const waits = gaps(probes);
    // ~3 s, ~6 s, ~12 s, ~24 s of half rate between trials (plus the trial itself)
    for (let i = 1; i < waits.length; i++) expect(waits[i]! / waits[i - 1]!).toBeGreaterThan(1.6);
  });

  it('a probe that holds halves the wait again', () => {
    const p = new FramePacer();
    const d = new FakeDisplay(120);
    // half rate from ~1 s; probes at ~4 s, ~12 s, ~25 s fail: the wait went 3 → 6 → 12 → 24 s
    d.run(p, 30000, () => ({ gpu: 11, cpu: 2 }));
    expect(p.probeWaitMs).toBe(24000);
    // the load goes: the next probe (~50 s) succeeds and holds for 10 s
    d.run(p, 90000, () => ({ gpu: 5, cpu: 2 }));
    expect(p.half).toBe(false);
    expect(p.probeWaitMs).toBe(12000);
  });

  it('reads a 120 Hz display through jittery callback times (±1.25 ms) and keeps every callback when frames are light', () => {
    // seen in an embedded browser pane: callbacks arrive early and late in turn (5.8 / 10.8 ms
    // apart), which the shortest-interval rule read as a ~170 Hz display and then paced to 60
    const p = new FramePacer();
    let rendered = 0;
    for (let k = 0; k < 600; k++) {
      const t = (k * 1000) / 120 + (k % 2 ? 1.25 : -1.25);
      if (p.callback(t)) {
        p.cpu(2);
        rendered++;
      }
    }
    expect(p.displayMs).toBeGreaterThan(8.0);
    expect(p.displayMs).toBeLessThan(8.7);
    expect(p.half).toBe(false);
    expect(rendered).toBe(600);
  });

  // Issue #75: the frame-rate limit renders every Nth callback (the smallest N whose rate is at most
  // the limit), and the target frame rate decides whether the automatic pacing may go to half rate.
  const settled = (ts: number[], from: number): number[] => gaps(ts.filter((t) => t > from));
  const light = (): Cost => ({ gpu: 4, cpu: 2 });

  it('a 30 fps limit renders every 2nd callback on a 60 Hz display and every 4th on a 120 Hz one', () => {
    for (const hz of [60, 120]) {
      const p = new FramePacer();
      p.setCap(30);
      const d = new FakeDisplay(hz);
      const g = settled(d.run(p, 20000, light), 1000);
      for (const x of g) expect(x, `${hz} Hz`).toBeCloseTo(1000 / 30, 3);
      expect(p.divisor).toBe(hz / 30);
    }
  });

  it('a 30 fps limit halves the rendered frames of a 60 Hz display, and light frames never probe above it', () => {
    const p = new FramePacer();
    p.setCap(30);
    const d = new FakeDisplay(60);
    d.run(p, 1000, light);
    d.callbacks = 0;
    const renders = d.run(p, 61000, light);
    expect(renders.length / d.callbacks).toBeCloseTo(0.5, 2);
  });

  it('a 60 fps limit on a 120 Hz display holds 60 with light frames; "display" (null) lifts it again', () => {
    const p = new FramePacer();
    p.setCap(60);
    const d = new FakeDisplay(120);
    for (const x of settled(d.run(p, 30000, light), 1000)) expect(x).toBeCloseTo(1000 / 60, 3);
    p.setCap(null);
    d.run(p, 31000, light);
    d.callbacks = 0;
    expect(d.run(p, 40000, light).length).toBe(d.callbacks);
  });

  it('a limit at or above the display rate changes nothing (120 on a 60 Hz display)', () => {
    const p = new FramePacer();
    p.setCap(120);
    const d = new FakeDisplay(60);
    expect(d.run(p, 10000, light).length).toBe(d.callbacks);
  });

  it('target 120 on a 120 Hz display never paces down, even when frames miss it (dynamic resolution handles it)', () => {
    const p = new FramePacer();
    p.setTarget(120);
    const d = new FakeDisplay(120);
    expect(d.run(p, 30000, () => ({ gpu: 11, cpu: 2 })).length).toBe(d.callbacks);
    expect(p.half).toBe(false);
  });

  it('target 30 on a 60 Hz display paces to a steady 30 when 60 cannot hold, and back when frames get light', () => {
    const p = new FramePacer();
    p.setTarget(30);
    const d = new FakeDisplay(60);
    d.run(p, 2000, () => ({ gpu: 22, cpu: 3 }));
    // (until the first probe of 60, a few seconds later)
    for (const x of settled(d.run(p, 4000, () => ({ gpu: 22, cpu: 3 })), 2000)) expect(x).toBeCloseTo(1000 / 30, 3);
    d.run(p, 15000, light);
    d.callbacks = 0;
    expect(d.run(p, 20000, light).length).toBe(d.callbacks);
  });

  it('target 30 on a 60 Hz display settles at 30 without flip-flopping: failed probes of 60 back off', () => {
    const p = new FramePacer();
    p.setTarget(30);
    const d = new FakeDisplay(60);
    d.run(p, 3000, () => ({ gpu: 22, cpu: 2 }));
    const g = settled(d.run(p, 120000, () => ({ gpu: 22, cpu: 2 })), 3000);
    // probes at waits of 3 → 6 → 12 → 24 → 48 s, each failing within ~1 s
    expect(g.filter((x) => Math.abs(x - 1000 / 30) < 0.01).length / g.length).toBeGreaterThan(0.93);
    expect(p.probeWaitMs).toBeGreaterThanOrEqual(24000);
  });

  it('the automatic pacing goes no further than half rate (target 30 on a 120 Hz display: 60)', () => {
    const p = new FramePacer();
    p.setTarget(30);
    const d = new FakeDisplay(120);
    // (checked before the first probe of full rate, ~3 s after it paced)
    d.run(p, 3000, () => ({ gpu: 20, cpu: 2 }));
    expect(p.divisor).toBe(2);
  });

  it('a limit never gives more than it says: on a 144 Hz display 120 → every 2nd callback (72), 60 → 3rd (48), 30 → 5th (28.8)', () => {
    for (const [cap, n] of [[120, 2], [60, 3], [30, 5]] as const) {
      const p = new FramePacer();
      p.setCap(cap);
      const d = new FakeDisplay(144);
      const g = settled(d.run(p, 10000, light), 1000);
      expect(p.divisor, `${cap}`).toBe(n);
      for (const x of g) expect(x, `${cap}`).toBeCloseTo((n * 1000) / 144, 3);
    }
  });

  it('the default target paces as before #75: 100 Hz and 240 Hz displays go to half rate under load, 90 Hz never', () => {
    for (const [hz, n] of [[100, 2], [240, 2], [90, 1]] as const) {
      const p = new FramePacer();
      const d = new FakeDisplay(hz);
      d.run(p, 3000, () => ({ gpu: (1000 / hz) * 1.4, cpu: 2 }));
      expect(p.divisor, `${hz} Hz`).toBe(n);
    }
  });

  // Issue #155: judged by frames that missed their vsync, not by the mean interval. A mean only
  // 1.2 display intervals over left a 120 Hz display at full rate with up to ~1 in 5 frames late.
  it('frames just over 120 Hz\'s interval (9 ms: ~1 in 12 misses a vsync) settle at a steady 60', () => {
    const p = new FramePacer();
    const d = new FakeDisplay(120);
    d.run(p, 2000, () => ({ gpu: 9, cpu: 2 }));
    // (until the first probe of full rate, a few seconds later)
    for (const g of settled(d.run(p, 3500, () => ({ gpu: 9, cpu: 2 })), 2000)) expect(g).toBeCloseTo(1000 / 60, 3);
  });

  it('a failed probe of full rate is short: under half a second of uneven frames', () => {
    const p = new FramePacer();
    const d = new FakeDisplay(120);
    const g = settled(d.run(p, 30000, () => ({ gpu: 9.5, cpu: 2 })), 1000);
    const uneven = g.filter((x) => Math.abs(x - 1000 / 60) > 0.01);
    // probes at ~4, ~10 and ~22 s
    expect(p.probeWaitMs).toBe(24000);
    expect(uneven.reduce((a, b) => a + b, 0)).toBeLessThan(3 * 500);
    // to half rate, then three probes out and back (the perf overlay counts them)
    expect(p.switches).toBe(7);
  });

  // The rate dynamic resolution judges against: the target, or the rate rendered at when lower.
  // 50 paced on a 100 Hz display was "slow" for a 16.7 ms budget and drove the scale to its floor.
  it('the budget is the target, or the limited / paced rate when that is lower', () => {
    const at = (hz: number, gpu: number, cap: number | null = null, target = 60): FramePacer => {
      const p = new FramePacer();
      p.setCap(cap);
      p.setTarget(target);
      new FakeDisplay(hz).run(p, 2000, () => ({ gpu, cpu: 2 }));
      return p;
    };
    expect(at(120, 5).budgetFps()).toBe(60);
    expect(at(120, 11).budgetFps()).toBeCloseTo(60, 1);
    expect(at(100, 14).budgetFps()).toBeCloseTo(50, 1);
    // paced to 72 on a 144 Hz display: the 60 fps target's budget stays (#75)
    const p144 = at(144, 9);
    expect(p144.paced).toBe(true);
    expect(p144.budgetFps()).toBe(60);
    expect(at(60, 5, 30).budgetFps()).toBeCloseTo(30, 1);
    expect(at(144, 5, 60).budgetFps()).toBeCloseTo(48, 1);
    expect(at(120, 5, 60, 30).budgetFps()).toBe(30);
  });

  // Frame costs near the budget with per-frame noise (seeded): a steady half rate, with only the
  // backed-off probes of full rate in between (each under ~1.5 s), and no late frames there.
  const noisy = (base: number, spread: number, seed = 7): (() => Cost) => {
    let a = seed;
    const rnd = (): number => ((a = (a * 1103515245 + 12345) % 2147483648) / 2147483648);
    return () => ({ gpu: base * (1 + spread * (rnd() + rnd() + rnd() - 1.5)), cpu: 2 });
  };
  const steadyHalf = (hz: number, base: number): void => {
    const p = new FramePacer();
    const d = new FakeDisplay(hz);
    const vsync = 1000 / hz;
    const g = settled(d.run(p, 60000, noisy(base, 0.2)), 3000);
    const total = g.reduce((s, x) => s + x, 0);
    const atHalf = g.filter((x) => Math.abs(x - 2 * vsync) < 0.01).reduce((s, x) => s + x, 0);
    expect(atHalf / total, `${hz} Hz: share of the time at half rate`).toBeGreaterThan(0.9);
    expect(g.filter((x) => x > 2.5 * vsync).length, `${hz} Hz: late frames at half rate`).toBeLessThan(0.005 * g.length);
    // to half rate, then probes at ~3, 6, 12, 24 s waits (each out and back)
    expect(p.switches, `${hz} Hz`).toBeLessThanOrEqual(9);
  };

  it('noisy frames just over 120 Hz\'s interval (8.6 ms ± 10 %) settle at a steady 60, probes backing off', () => {
    steadyHalf(120, 8.6);
  });

  it('noisy frames just over 144 Hz\'s interval (7.5 ms ± 10 %) settle at a steady 72, probes backing off', () => {
    steadyHalf(144, 7.5);
  });

  it('noisy frames well under 120 Hz\'s interval (6.5 ms ± 10 %) keep every callback', () => {
    const p = new FramePacer();
    const d = new FakeDisplay(120);
    d.run(p, 60000, noisy(6.5, 0.2));
    expect(p.switches).toBe(0);
  });

  it('the frame just rendered is flagged late when it missed its vsync (the perf overlay)', () => {
    const p = new FramePacer({ mode: 'off' });
    for (let k = 0; k < 60; k++) p.callback((k * 1000) / 120);
    expect(p.lastLate).toBe(false);
    p.callback((61 * 1000) / 120); // one vsync skipped
    expect(p.lastLate).toBe(true);
  });

  it('pace=off renders every callback; pace=half renders every second one, even at 60 Hz', () => {
    const off = new FramePacer({ mode: 'off' });
    const d = new FakeDisplay(120);
    expect(d.run(off, 10000, () => ({ gpu: 11, cpu: 2 })).length).toBe(d.callbacks);
    const half = new FramePacer({ mode: 'half' });
    const d60 = new FakeDisplay(60);
    const later = gaps(d60.run(half, 10000, () => ({ gpu: 5, cpu: 2 })).filter((t) => t > 1000));
    for (const g of later) expect(g).toBeCloseTo(1000 / 30, 3);
  });
});
