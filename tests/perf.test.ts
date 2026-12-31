// Stage 10 performance safety net: the pure parts — the device guess, the start-up benchmark
// rule, the dynamic-resolution state machine (fake clock) and the settings migration.
import { describe, expect, it } from 'vitest';
import * as M from '../src/client/profile/model';
import { benchStep, GARAGE_TO_BATTLE, predictBattleMs, recordValid, TARGET_MS, BENCH_VERSION, type BenchState } from '../src/client/render/perf/autoQuality';
import { classifyGpu, guessTier, type DeviceInfo } from '../src/client/render/perf/deviceGuess';
import { ResolutionController, type ControllerAction } from '../src/client/render/perf/resolutionController';

const dev = (renderer: string | null, more: Partial<DeviceInfo> = {}): DeviceInfo => ({ renderer, cores: 12, memoryGB: 8, cssPixels: 1920 * 1080, dpr: 1, mobile: false, ...more });

describe('device guess', () => {
  it('classifies real renderer strings', () => {
    expect(classifyGpu('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x000046A6) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('intel');
    expect(classifyGpu('ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('intel-old');
    expect(classifyGpu('ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics (0x000056A0) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('discrete');
    expect(classifyGpu('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)')).toBe('software');
    expect(classifyGpu('llvmpipe (LLVM 15.0.7, 256 bits)')).toBe('software');
    expect(classifyGpu('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU (0x00002560) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('discrete');
    expect(classifyGpu('ANGLE (NVIDIA, NVIDIA GeForce GT 730 Direct3D11 vs_5_0 ps_5_0)')).toBe('discrete-old');
    expect(classifyGpu('ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('amd-igpu');
    expect(classifyGpu('ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)')).toBe('discrete');
    expect(classifyGpu('ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)')).toBe('apple');
    expect(classifyGpu('Adreno (TM) 650')).toBe('mobile');
    expect(classifyGpu(null)).toBe('unknown');
  });

  it('integrated Intel, older GPUs and software renderers never start on High', () => {
    const iris = guessTier(dev('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x000046A6) Direct3D11 vs_5_0 ps_5_0, D3D11)'));
    expect(iris.start).toBe('medium');
    expect(iris.ceiling).toBe('medium'); // the benchmark may not raise it either
    expect(guessTier(dev('ANGLE (Intel, Intel(R) HD Graphics 520 Direct3D11 vs_5_0 ps_5_0)')).start).toBe('low');
    const sw = guessTier(dev('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)'));
    expect([sw.start, sw.ceiling]).toEqual(['low', 'low']);
    expect(guessTier(dev('ANGLE (NVIDIA, NVIDIA GeForce GT 730 Direct3D11 vs_5_0 ps_5_0)')).start).toBe('medium');
    expect(guessTier(dev('Mali-G78', { mobile: true })).start).toBe('low');
    // Safari's masked "Apple GPU" on a phone is a phone
    expect(guessTier(dev('Apple GPU', { mobile: true })).gpuClass).toBe('mobile');
    expect(guessTier(dev('Apple GPU')).gpuClass).toBe('apple');
  });

  it('dedicated GPUs start on High; big windows and weak CPUs start lower', () => {
    const rtx = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11)';
    expect(guessTier(dev(rtx)).start).toBe('high');
    expect(guessTier(dev(rtx, { cssPixels: 3840 * 2160 })).start).toBe('medium');
    expect(guessTier(dev(rtx, { cores: 2 })).start).toBe('medium');
    expect(guessTier(dev(null, { cores: 4 })).start).toBe('low');
    expect(guessTier(dev(null)).start).toBe('medium');
    expect(guessTier(dev('ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)')).start).toBe('medium');
  });
});

describe('start-up benchmark rule', () => {
  const garageFor = (battleMs: number): number => battleMs / GARAGE_TO_BATTLE;
  const run = (start: BenchState['tier'], ceiling: BenchState['ceiling'], battleMs: Record<string, number>): { tier: string; tried: string[] } => {
    const st: BenchState = { tier: start, ceiling, tried: {} };
    for (let i = 0; i < 5; i++) {
      const step = benchStep(st, garageFor(battleMs[st.tier]!));
      if (step.done) return { tier: step.tier, tried: Object.keys(st.tried) };
      st.tier = step.next;
    }
    throw new Error('benchmark did not finish');
  };

  it('confirms a level that fits and does not try up when it would not fit', () => {
    // Medium fits with little to spare: the level above costs at least ~1.2×, so it is not tried
    expect(run('medium', 'high', { low: 9, medium: 13, high: 22 })).toEqual({ tier: 'medium', tried: ['medium'] });
  });

  it('steps down when the guess is too slow, and stops at Low', () => {
    expect(run('high', 'high', { low: 8, medium: 12, high: 25 }).tier).toBe('medium');
    expect(run('medium', 'medium', { low: 20, medium: 35, high: 70 }).tier).toBe('low');
  });

  it('tries one up only with headroom, never above the ceiling, and comes back if it fails', () => {
    expect(run('medium', 'high', { low: 3, medium: 4, high: 9 })).toEqual({ tier: 'high', tried: ['medium', 'high'] });
    expect(run('medium', 'high', { low: 3, medium: 5, high: TARGET_MS + 3 })).toEqual({ tier: 'medium', tried: ['medium', 'high'] });
    expect(run('medium', 'medium', { low: 3, medium: 4, high: 9 })).toEqual({ tier: 'medium', tried: ['medium'] });
  });

  it('on the M1 Pro at native Retina (two-pass pipeline) Auto ends on High: Medium tries High, and High fits', () => {
    // measured there inside the frame loop, lower quartile, 1512×834 @2: garage Medium 8.6–9.7 ms
    // and High 9.5–10.5 ms; a 5v5 battle Medium 9.0–10.9 ms and High 10.2–11.7 ms
    const st: BenchState = { tier: 'medium', ceiling: 'high', tried: {} };
    expect(benchStep(st, 9)).toEqual({ done: false, next: 'high' });
    st.tier = 'high';
    expect(benchStep(st, 10)).toEqual({ done: true, tier: 'high' });
    // the garage → battle prediction lands inside what a battle measures
    expect(predictBattleMs(9)).toBeGreaterThanOrEqual(9.0);
    expect(predictBattleMs(9)).toBeLessThanOrEqual(10.9);
    expect(predictBattleMs(10)).toBeGreaterThanOrEqual(10.2);
    expect(predictBattleMs(10)).toBeLessThanOrEqual(11.7);
  });

  it('a stored result is reused only for the same GPU and benchmark version', () => {
    const rec = { v: BENCH_VERSION, renderer: 'GPU A', tier: 'medium' };
    expect(recordValid(rec, 'GPU A')).toBe(true);
    expect(recordValid(rec, 'GPU B')).toBe(false);
    expect(recordValid({ ...rec, v: BENCH_VERSION - 1 }, 'GPU A')).toBe(false);
    expect(recordValid({ ...rec, tier: 'ultra' }, 'GPU A')).toBe(false);
  });
});

/** Fake-clock driver: frames of `ms(scale, t)` length, returns every action. */
function drive(c: ResolutionController, from: number, to: number, ms: (scale: number, t: number) => number, gpu?: (scale: number) => number | null): { t: number; a: ControllerAction }[] {
  const out: { t: number; a: ControllerAction }[] = [];
  let t = from;
  while (t < to) {
    const f = ms(c.scale, t);
    t += f;
    const a = c.sample(t, f, gpu ? gpu(c.scale) : null, null);
    if (a) out.push({ t, a });
  }
  return out;
}

describe('dynamic resolution controller', () => {
  it('leaves a steady 60 fps alone', () => {
    const c = new ResolutionController();
    expect(drive(c, 0, 30000, () => 16.67)).toEqual([]);
    expect(c.scale).toBe(1);
  });

  it('drops in steps under load, never faster than the window allows, down to the floor', () => {
    const c = new ResolutionController({ floor: 0.6 });
    const acts = drive(c, 0, 6000, () => 25);
    const scales = acts.filter((x) => x.a.kind === 'scale');
    expect(scales.length).toBeGreaterThanOrEqual(2);
    expect(c.scale).toBeCloseTo(0.6, 5);
    for (let i = 1; i < scales.length; i++) expect(scales[i]!.t - scales[i - 1]!.t).toBeGreaterThanOrEqual(1400); // ≤ 1 change per 1.4 s
    // very slow frames take two steps at once
    const c2 = new ResolutionController();
    const first = drive(c2, 0, 1200, () => 40)[0]!.a;
    expect(first.kind === 'scale' && first.scale).toBeCloseTo(0.85 * 0.85, 5);
  });

  it('asks for a level step-down only after several seconds slow at the floor', () => {
    const c = new ResolutionController({ floor: 0.6 });
    const acts = drive(c, 0, 20000, () => 25);
    const atFloor = acts.find((x) => x.a.kind === 'scale' && Math.abs(x.a.scale - 0.6) < 1e-6)!.t;
    const down = acts.find((x) => x.a.kind === 'tierDown')!;
    expect(down.t - atFloor).toBeGreaterThanOrEqual(5000);
    expect(down.t - atFloor).toBeLessThan(7500);
  });

  it('recovers to full scale when the load goes away', () => {
    const c = new ResolutionController({ floor: 0.6 });
    drive(c, 0, 8000, () => 25);
    expect(c.scale).toBeCloseTo(0.6, 5);
    const ups = drive(c, 8000, 30000, () => 16.67);
    expect(c.scale).toBe(1);
    expect(ups.every((x) => x.a.kind === 'scale' && x.a.reason === 'headroom')).toBe(true);
    for (let i = 1; i < ups.length; i++) expect(ups[i]!.t - ups[i - 1]!.t).toBeGreaterThanOrEqual(3000);
  });

  it('does not oscillate at a borderline load: failed step-ups back off', () => {
    // fine at ≤ 0.8 of the ceiling, too slow above it
    const c = new ResolutionController({ floor: 0.6 });
    const acts = drive(c, 0, 180000, (s) => (s > 0.8 ? 21 : 16.67));
    const changes = acts.filter((x) => x.a.kind === 'scale');
    // first drop + a few failed probes with growing waits; never a steady flip-flop
    expect(changes.length).toBeLessThanOrEqual(12);
    const ups = changes.filter((x) => x.a.kind === 'scale' && x.a.reason === 'headroom').map((x) => x.t);
    for (let i = 2; i < ups.length; i++) expect(ups[i]! - ups[i - 1]!).toBeGreaterThanOrEqual(ups[i - 1]! - ups[i - 2]! - 50);
    expect(c.upWaitMs).toBeGreaterThan(c.opts.upHoldMs);
    // with a GPU timer, the prediction keeps it from even trying (2 ms at native size + 20 ms ×
    // scale²: 12.4 ms at 0.72, 16.5 ms at the next step 0.85, over 0.85 × 16.7 = 14.2 ms)
    const g = new ResolutionController({ floor: 0.6 });
    const gActs = drive(g, 0, 60000, (s) => (s > 0.8 ? 21 : 16.67), (s) => 2 + 20 * s * s);
    expect(gActs.filter((x) => x.a.kind === 'scale' && x.a.reason === 'headroom')).toEqual([]);
  });

  it('the step-up prediction counts GPU work that does not shrink with the scale (native final pass)', () => {
    // GPU = 3 ms at native size (final pass, shadows) + 10 ms × scale²: 9.72 ms at 0.82, 13 ms at
    // full scale, under 0.85 × 16.7 = 14.2 ms, so it steps up. A pure area prediction
    // (9.72 / 0.82² = 14.5 ms) would refuse.
    const c = new ResolutionController({ floor: 0.6 });
    c.setScale(0.82, 0);
    const ups = drive(c, 0, 10000, () => 16.67, (s) => 3 + 10 * s * s);
    expect(ups.map((x) => x.a.kind === 'scale' && x.a.scale)).toEqual([1]);
    // with 16 ms at full scale (3 + 13 × s², 11.7 ms at 0.82) it still refuses
    const h = new ResolutionController({ floor: 0.6 });
    h.setScale(0.82, 0);
    expect(drive(h, 0, 30000, () => 16.67, (s) => 3 + 13 * s * s)).toEqual([]);
  });

  it('a machine that only manages ~7 fps is slow, not a string of hitches', () => {
    const c = new ResolutionController({ floor: 0.6 });
    const acts = drive(c, 0, 8000, () => 150);
    expect(acts.length).toBeGreaterThan(0);
    expect(c.scale).toBeLessThan(1);
  });

  it('ignores hitches: single long frames, a few spikes, and holds', () => {
    const c = new ResolutionController();
    // a 400 ms loading stall every 3 s, and a 60 ms GC spike every 0.5 s
    const acts = drive(c, 0, 30000, (_s, t) => (Math.floor(t) % 3000 < 17 ? 400 : Math.floor(t) % 500 < 17 ? 60 : 16.67));
    expect(acts).toEqual([]);
    // slow frames inside a hold (pause, tab switch, match start) never count
    const h = new ResolutionController();
    h.hold(0, 5000);
    expect(drive(h, 0, 4900, () => 30)).toEqual([]);
    // and the first window after the hold must fill again before anything happens
    const after = drive(h, 4900, 5800, () => 30);
    expect(after).toEqual([]);
  });

  it('slow frames that are not ours (display / power-saving cap) are ignored when the GPU time is known', () => {
    const c = new ResolutionController();
    expect(drive(c, 0, 20000, () => 33.3, () => 4)).toEqual([]);
    // a slow GPU behind a 33 ms frame does count
    const g = new ResolutionController();
    expect(drive(g, 0, 3000, () => 33.3, () => 30).length).toBeGreaterThan(0);
  });

  it('a window the browser throttles to about 1 frame a second changes nothing', () => {
    const c = new ResolutionController({ floor: 0.6 });
    expect(drive(c, 0, 120000, () => 1000)).toEqual([]);
    expect(drive(c, 120000, 180000, () => 1000, () => 4)).toEqual([]);
    expect(c.scale).toBe(1);
  });

  it('a remembered level step-down needs our own work to fill the frame when the GPU time is known', () => {
    // 30 fps cap (power saving) with 10 ms of GPU work that does not shrink with resolution
    const capped = new ResolutionController({ floor: 0.6 });
    const a = drive(capped, 0, 60000, () => 33.3, () => 10);
    expect(capped.scale).toBeCloseTo(0.6, 5);
    expect(a.some((x) => x.a.kind === 'tierDown')).toBe(false);
    // the same frames with 30 ms of GPU work: ours, the step-down is asked for
    const slow = new ResolutionController({ floor: 0.6 });
    expect(drive(slow, 0, 60000, () => 33.3, () => 30).some((x) => x.a.kind === 'tierDown')).toBe(true);
  });

  // Issue #75: the target frame rate sets the budget (120 → 8.3 ms, 60 → 16.7 ms, 30 → 33.3 ms)
  it('the budget follows the target frame rate: 120, 60 and 30 fps', () => {
    for (const [fps, budget] of [[120, 8.33], [60, 16.67], [30, 33.33]] as const) {
      const c = new ResolutionController();
      c.setTarget(fps, 0);
      expect(c.opts.budgetMs, `${fps}`).toBeCloseTo(budget, 2);
      // its own steady rate is left alone
      expect(drive(c, 0, 20000, () => 1000 / fps), `${fps} steady`).toEqual([]);
      expect(c.scale).toBe(1);
      // 25 % over it drops the scale
      const s = new ResolutionController();
      s.setTarget(fps, 0);
      expect(drive(s, 0, 3000, () => 1.25 * (1000 / fps)).some((x) => x.a.kind === 'scale'), `${fps} slow`).toBe(true);
    }
    // a steady 60 is slow for a 120 target, and plenty for a 30 one
    const t120 = new ResolutionController({ floor: 0.6 });
    t120.setTarget(120, 0);
    drive(t120, 0, 8000, () => 16.67);
    expect(t120.scale).toBeCloseTo(0.6, 5);
    const t30 = new ResolutionController({ floor: 0.6 });
    t30.setTarget(30, 0);
    t30.setScale(0.6, 0);
    drive(t30, 0, 30000, () => 16.67);
    expect(t30.scale).toBe(1);
  });

  it('a target change holds the controller and starts a fresh window', () => {
    const c = new ResolutionController();
    drive(c, 0, 900, () => 16.67);
    c.setTarget(120, 900);
    // 60 fps is slow for 120, but nothing counts during the hold and the fresh window after it
    expect(drive(c, 900, 1700, () => 16.67)).toEqual([]);
    expect(drive(c, 1700, 4000, () => 16.67).length).toBeGreaterThan(0);
    // a display rate read a hair differently every frame is the same target: no hold
    const j = new ResolutionController();
    j.setTarget(120, 0);
    let t = 0;
    const acts: ControllerAction[] = [];
    while (t < 4000) {
      t += 16.67;
      j.setTarget(t % 33 < 16 ? 120 : 119.6, t);
      const a = j.sample(t, 16.67);
      if (a) acts.push(a);
    }
    expect(acts.length).toBeGreaterThan(0);
  });

  // Issue #155: frame intervals come in whole display intervals, so a missed vsync adds one
  // display interval. At 60 fps on a 120 Hz display that is 8.3 ms, half of what it adds on a
  // 60 Hz display: the slow / fast thresholds sit that much closer to the budget, so the same
  // share of late frames counts as slow on both.
  it('on a high-refresh display the same share of late frames is slow as on a 60 Hz one', () => {
    // 1 frame in 7 a vsync late: 60 Hz → 33.3 ms, 120 Hz paced to 60 → 25 ms (17.9 ± 2.9 ms,
    // measured on a 120 Hz display)
    const lateEvery = (late: number) => (_s: number, t: number) => (Math.round(t / 16.67) % 7 === 0 ? late : 16.67);
    const c60 = new ResolutionController();
    expect(drive(c60, 0, 3000, lateEvery(33.33)).some((x) => x.a.kind === 'scale'), '60 Hz').toBe(true);
    const c120 = new ResolutionController();
    c120.setTarget(60, 0, 1000 / 120);
    expect(drive(c120, 0, 3000, lateEvery(25)).some((x) => x.a.kind === 'scale'), '120 Hz').toBe(true);
    // and a steady 60 on the 120 Hz display is left alone
    const steady = new ResolutionController();
    steady.setTarget(60, 0, 1000 / 120);
    expect(drive(steady, 0, 20000, () => 16.67)).toEqual([]);
  });

  it('does not oscillate at a borderline load under a 120 target either', () => {
    const c = new ResolutionController({ floor: 0.6 });
    c.setTarget(120, 0);
    const acts = drive(c, 0, 180000, (s) => (s > 0.8 ? 10.5 : 8.33));
    expect(acts.filter((x) => x.a.kind === 'scale').length).toBeLessThanOrEqual(12);
    expect(c.upWaitMs).toBeGreaterThan(c.opts.upHoldMs);
  });

  it('inactive (benchmark, paused) means no samples', () => {
    const c = new ResolutionController();
    c.setActive(false, 0);
    expect(drive(c, 0, 10000, () => 30)).toEqual([]);
    c.setActive(true, 10000, 1000);
    expect(drive(c, 10000, 10900, () => 30)).toEqual([]);
  });
});

describe('settings migration (Stage 10)', () => {
  it('fresh profiles default to Auto with the overlay off', () => {
    const s = M.defaultProfile().settings;
    expect(s.quality).toBe('auto');
    expect(s.perfOverlay).toBe(false);
    expect(s.settingsVersion).toBe(M.SETTINGS_VERSION);
  });

  it('an old save holding the old default Medium becomes Auto; Low / High are kept', () => {
    const old = (quality?: string) => M.normalizeProfile({ ...M.defaultProfile(), settings: { sensitivity: 1.2, quality } }).settings;
    expect(old('medium').quality).toBe('auto');
    expect(old(undefined).quality).toBe('auto');
    expect(old('low').quality).toBe('low');
    expect(old('high').quality).toBe('high');
    expect(old('medium').sensitivity).toBe(1.2);
    expect(old('ultra').quality).toBe('auto');
  });

  it('after migration an explicit Medium stays Medium', () => {
    const p = M.normalizeProfile(JSON.parse(JSON.stringify({ ...M.defaultProfile(), settings: { quality: 'medium' } })));
    expect(p.settings.quality).toBe('auto');
    p.settings.quality = 'medium'; // the player picks Medium in the menu
    const again = M.normalizeProfile(JSON.parse(JSON.stringify(p)));
    expect(again.settings.quality).toBe('medium');
    expect(again.settings.settingsVersion).toBe(M.SETTINGS_VERSION);
  });

  it('the network readout is off by default and in saves from before it existed; a chosen "on" is kept', () => {
    expect(M.defaultProfile().settings.netOverlay).toBe(false);
    const saved = (settings: Record<string, unknown>) => M.normalizeProfile(JSON.parse(JSON.stringify({ ...M.defaultProfile(), settings }))).settings;
    expect(saved({ quality: 'low', settingsVersion: 2 }).netOverlay).toBe(false);
    expect(saved({ netOverlay: true, settingsVersion: 2 }).netOverlay).toBe(true);
    expect(saved({ netOverlay: 'yes', settingsVersion: 2 }).netOverlay).toBe(false);
  });

  it('settings stay per device: the synced copy carries none', () => {
    const p = M.defaultProfile();
    p.settings.perfOverlay = true;
    expect('settings' in M.syncedProfile(p)).toBe(false);
  });
});
