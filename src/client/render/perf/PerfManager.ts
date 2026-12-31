// Performance safety net (Stage 10). Owns, for the one Renderer:
//  - Auto quality: a device guess (deviceGuess.ts) gives the start level; a short GPU-synced
//    benchmark on the garage scene (autoQuality.ts) confirms or corrects it once per device;
//    the result is remembered in localStorage (`boltyard.perf.v1`, per device, never synced to
//    the account) with the renderer string and BENCH_VERSION, so it re-runs when either changes;
//  - dynamic resolution: one ResolutionController sample per displayed frame (garage, results
//    and battle) drives renderer.setRenderScale();
//  - the Auto step-down: at the scale floor and still slow → one level lower (Auto only),
//    a short notice, remembered; never a step up during play;
//  - the perf overlay (?perf=1 or the settings toggle).
// Manual Low / Medium / High always win: the benchmark and the step-down only touch Auto.
// Issue #70: the player's per-setting overrides (settings.graphics) are folded into whatever
// level runs (world/graphicsSettings.ts resolveQuality). Under Auto they keep winning while Auto
// picks and steps the level for the rest (the benchmark measures the plain levels); a fixed
// preset with overrides ("Custom") is never stepped down.
// `?quality=` pins the level and turns dynamic resolution off (perf runs / screenshots) unless
// `?dynres=1`; `?dynres=0` turns it off; `?bench=1` re-runs the benchmark.
// Frame pacing (framePacer.ts): on a display faster than ~90 Hz whose frames cannot hold its
// interval, only every second rAF callback renders (a steady 60 instead of 8 / 16 ms judder).
// Game asks shouldRender() at every callback; a skipped callback draws nothing and gives the
// controller no sample. By default the controller's budget is 16.7 ms (60 fps) on every
// display: a sharp 60 is preferred over a soft 120, so missing 8.3 ms paces to 60 rather than
// lowering the scale; the scale drops only when 60 cannot be held. `?pace=off|half` overrides.
// Issue #75: the player's settings. Render scale is a QualityConfig field the renderer applies;
// dynamic resolution on / off (`?dynres=` and `?quality=` still win) and the target frame rate
// (30, 60, or the display's rate up to 144) set the controller's budget and how far the pacer
// may slow down; the frame-rate limit (Display settings) makes the pacer render every Nth
// callback, and the controller then judges against the limited rate.
// Issue #155: the pacer goes to half rate on late frames (missed vsyncs), not on the mean
// interval; the controller judges against the target or the lower rate rendered at
// (FramePacer.budgetFps: 50 paced on a 100 Hz display, which before chased the scale to its
// floor), with margins sized by the display interval; the overlay shows the frame spread, p95,
// late frames and the pacer's rate switches.

import type { Settings } from '../../profile/model';
import { capFps } from '../../profile/displayPrefs';
import type { Renderer } from '../Renderer';
import { AUTO_QUALITY_KEY, isQualityLevel, lowerLevel, QUALITY, type QualityConfig, type QualityLevel, type QualitySetting } from '../world/quality';
import { isCustom, overridesText, resolveQuality, sameQuality, stepDownAllowed, type GraphicsEnv, type GraphicsOverrides } from '../world/graphicsSettings';
import { benchStep, BENCH_VERSION, predictBattleMs, recordValid, TARGET_MS, type AutoRecord, type BenchState } from './autoQuality';
import { guessTier, type DeviceInfo, type TierGuess } from './deviceGuess';
import { PerfOverlay, type PerfReport } from './PerfOverlay';
import { FramePacer, type PaceMode } from './framePacer';
import { ResolutionController, type ControllerAction } from './resolutionController';

export interface PerfHost {
  state(): string;
  paused(): boolean;
  settings(): Settings;
  /** Short unobtrusive message (the Auto step-down). */
  notice(msg: string): void;
}

/** Lowest pixel ratio dynamic resolution goes to (CSS px → device px). */
const MIN_PIXEL_RATIO = 0.6;
/**
 * Above Low, dynamic resolution stops at this fraction of the native ratio and the Auto
 * step-down lowers the effects instead: a soft, upscaled image was the complaint (perf pass);
 * Low, with nothing left to drop, may still go down to MIN_PIXEL_RATIO.
 */
const MIN_SCALE_ABOVE_LOW = 0.7;
/** Issue #75: the "display rate" target stops here (a 240 Hz screen aims for 144). */
const MAX_TARGET_FPS = 144;
/** The player's own render scale in a config (above 1: supersampling). */
const playerScale = (q: QualityConfig): number => q.renderScale * q.supersample;
/** Benchmark: frames skipped after a level change (shader compile), frames measured per level. */
const BENCH_WARM = 8;
const BENCH_FRAMES = 20;
/** Benchmark starts this long after the garage first shows, and gives up after this long. */
const BENCH_DELAY_MS = 1500;
const BENCH_MAX_MS = 3000;
/** A level lowered during play is measured again in the garage after this long. */
const STEPDOWN_KEEP_MS = 14 * 24 * 3600 * 1000;

type BenchRun = { st: BenchState; phase: 'warm' | 'measure'; n: number; samples: number[]; t0: number };

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** What Chrome and Safari answer for RENDERER: the real name needs WEBGL_debug_renderer_info. */
const MASKED_RENDERER = 'WebKit WebGL';

/** Read the device info from the browser and a live WebGL context. */
function readDeviceInfo(gl: WebGLRenderingContext | WebGL2RenderingContext): DeviceInfo {
  let renderer: string | null = null;
  try {
    // Firefox gives the real name in RENDERER and warns that the debug extension is deprecated
    // (issue #44); Chrome and Safari answer "WebKit WebGL" there and need the extension.
    renderer = String(gl.getParameter(gl.RENDERER) ?? '') || null;
    if (!renderer || renderer === MASKED_RENDERER) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '') || renderer;
    }
  } catch {
    renderer = null;
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const mobile = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
  return {
    renderer,
    cores: Number.isFinite(nav.hardwareConcurrency) ? nav.hardwareConcurrency : null,
    memoryGB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
    cssPixels: window.innerWidth * window.innerHeight,
    dpr: window.devicePixelRatio || 1,
    mobile,
  };
}

function loadRecord(storage: Storage | null): unknown {
  try {
    const raw = storage?.getItem(AUTO_QUALITY_KEY);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function saveRecord(storage: Storage | null, r: AutoRecord): void {
  try {
    storage?.setItem(AUTO_QUALITY_KEY, JSON.stringify(r));
  } catch {
    // storage full / blocked: Auto measures again next time
  }
}

const cap = (l: string): string => l[0]!.toUpperCase() + l.slice(1);

export class PerfManager {
  readonly controller = new ResolutionController();
  readonly pacer: FramePacer;
  /** rAF callbacks seen / rendered (for the check scripts). */
  callbacks = 0;
  renders = 0;
  readonly device: DeviceInfo;
  readonly guess: TierGuess;
  /** ?dynres=1 / ?dynres=0 on the URL (null: the setting decides). */
  private readonly dynParam: boolean | null;
  /** The stored Auto pick for this device, if current. */
  record: AutoRecord | null;
  private setting: QualitySetting = 'auto';
  /** The player's per-setting overrides (settings.graphics). */
  private overrides: GraphicsOverrides = {};
  private bench: BenchRun | null = null;
  private benchWanted: boolean;
  private garageSince = -1;
  private lastState = '';
  private lastFrameAt = 0;
  private frameT0 = 0;
  private cpuMs = 0;
  private wasHidden = false;
  private wasPaused = false;
  private readonly listeners = new Set<() => void>();
  private overlay: PerfOverlay | null = null;
  private readonly overlayParam: boolean;
  /** Frame log for the overlay: [time, frame ms, missed its vsync (issue #155)]. */
  private readonly frames: [number, number, boolean][] = [];
  /** Scale / tier changes (for the check script and the overlay). */
  readonly log: { t: number; what: string }[] = [];

  constructor(
    private readonly renderer: Renderer,
    private readonly host: PerfHost,
  ) {
    const params = new URLSearchParams(window.location.search);
    this.device = readDeviceInfo(renderer.renderer.getContext());
    this.guess = guessTier(this.device);
    const dynParam = params.get('dynres');
    this.dynParam = dynParam === '1' ? true : dynParam === '0' ? false : null;
    this.overlayParam = params.get('perf') === '1';
    const pace = params.get('pace');
    this.pacer = new FramePacer({ mode: pace === 'off' || pace === 'half' ? (pace as PaceMode) : 'auto' });
    const rec = loadRecord(storage());
    this.record = recordValid(rec, this.device.renderer ?? '') ? rec : null;
    this.benchWanted = params.get('bench') === '1';
    this.updateFloor();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.wasHidden = true;
    });
    // a window resize reallocates every target: the next second does not count
    window.addEventListener('resize', () => {
      this.updateFloor();
      this.controller.hold(performance.now(), 1000);
      this.pacer.hold(performance.now(), 1000);
    });
  }

  // ------------------------------------------------------------------ settings

  /** The level a setting means on this device right now. */
  tierFor(setting: QualitySetting): QualityLevel {
    if (isQualityLevel(setting)) return setting;
    return this.record?.tier ?? this.guess.start;
  }

  /**
   * Dynamic resolution on: `?dynres=` first, then off under `?quality=` (perf runs, screenshots),
   * then the player's setting (issue #75, on in every preset).
   */
  get dynresEnabled(): boolean {
    if (this.dynParam !== null) return this.dynParam;
    return !this.renderer.forcedQuality && this.renderer.quality.dynres;
  }

  /**
   * Issue #75: the frame rate dynamic resolution and the pacing aim for, fps: the setting, or for
   * 'display' the display's rate (whole fps, so a jittery reading does not move it) up to 144,
   * and 60 until that rate is known. A fixed 30 or 60 stays as set, as 60 always was.
   */
  get targetFps(): number {
    const want = this.renderer.quality.targetFps;
    if (want > 0) return want;
    const d = this.pacer.displayMs;
    return d ? Math.min(MAX_TARGET_FPS, Math.round(1000 / d)) : 60;
  }

  get isAuto(): boolean {
    return this.setting === 'auto' && !this.renderer.forcedQuality;
  }

  /** The screen and GPU for the graphics menu (issue #74: which anti-aliasing modes it offers). */
  get graphicsEnv(): GraphicsEnv {
    return this.renderer.graphicsEnv;
  }

  /** Apply the quality setting and the overlay toggle (Game.applySettings). */
  apply(s: Settings): void {
    const changed = this.setting !== s.quality || JSON.stringify(this.overrides) !== JSON.stringify(s.graphics);
    this.setting = s.quality;
    this.overrides = { ...s.graphics };
    if (changed && this.bench) this.finishBench(null);
    // a running benchmark owns the level while other settings change (a volume, the UI size)
    if (!this.bench) this.setLevel(this.tierFor(s.quality));
    // issue #75: the frame-rate limit (Display settings)
    this.pacer.setCap(capFps(s.frameCap));
    const show = this.overlayParam || s.perfOverlay;
    if (show && !this.overlay) this.overlay = new PerfOverlay(document.body, () => this.report());
    if (!show && this.overlay) {
      this.overlay.dispose();
      this.overlay = null;
    }
    this.emit();
  }

  /** "Auto (Medium)", "Auto (testing…)" for the settings menu. */
  autoLabel(): string {
    if (this.bench) return 'Auto (testing…)';
    return `Auto (${cap(this.tierFor('auto'))})`;
  }

  /** One line for the settings tooltip: how Auto decided. */
  autoDetail(): string {
    const r = this.record;
    if (r) {
      const how = r.source === 'stepdown' ? 'lowered during play' : 'measured';
      return `Auto picks ${cap(r.tier)} on this device (${how}; ${this.guess.reason}).`;
    }
    return `Auto starts on ${cap(this.guess.start)} (${this.guess.reason}) and measures in the garage.`;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  /** Run a level as the player has it: with their overrides folded in. */
  private setLevel(level: QualityLevel): void {
    if (this.renderer.forcedQuality) return;
    const cfg = resolveQuality(level, this.overrides);
    if (sameQuality(this.renderer.quality, cfg)) return;
    // keep the effective resolution across a level change; the controller re-probes from there.
    // The player changing the render scale itself (same level) starts at that scale.
    const prev = this.renderer.quality;
    const chosen = prev.level === cfg.level && playerScale(prev) !== playerScale(cfg);
    const pr = this.renderer.pixelRatioCeiling * this.renderer.renderScale;
    this.renderer.setQualityConfig(cfg);
    this.updateFloor();
    const now = performance.now();
    const scale = this.dynresEnabled && !chosen ? Math.min(1, pr / this.renderer.pixelRatioCeiling) : 1;
    this.controller.setScale(scale, now);
    this.controller.hold(now, 1500);
    this.renderer.setRenderScale(this.controller.scale);
  }

  private updateFloor(): void {
    // the ceiling may be above native (High supersamples on 1× screens): the floor is relative
    // to the level's native ratio, so supersampling is given up first
    const ceiling = this.renderer.pixelRatioCeiling;
    const native = Math.min(ceiling, this.renderer.nativePixelRatio, this.renderer.quality.maxPixelRatio);
    const floor = this.renderer.quality.level === 'low' ? MIN_PIXEL_RATIO / ceiling : Math.max(MIN_SCALE_ABOVE_LOW * native, MIN_PIXEL_RATIO) / ceiling;
    this.controller.setFloor(Math.min(1, floor));
    if (this.dynresEnabled && Math.abs(this.renderer.renderScale - this.controller.scale) > 1e-4) this.renderer.setRenderScale(this.controller.scale);
  }

  // ------------------------------------------------------------------ per frame

  /** Every requestAnimationFrame callback asks first: render in this one? */
  shouldRender(now: number): boolean {
    this.callbacks++;
    const render = this.pacer.callback(now);
    if (render) this.renders++;
    return render;
  }

  /** Called at the start of each rendered requestAnimationFrame callback. */
  frameStart(now: number): void {
    this.frameT0 = now;
  }

  /** Called after the frame's work (sim, render) is done. */
  frameEnd(now: number): void {
    this.cpuMs = performance.now() - this.frameT0;
    this.pacer.cpu(this.cpuMs);
    const dt = this.lastFrameAt ? now - this.lastFrameAt : 0;
    this.lastFrameAt = now;
    // Only frames the player saw count (as in the online telemetry). The loading screen renders no
    // 3D frame: behind it the battle is built, compiled and drawn once hidden (issue #71), and the
    // interval that ends on a screen change belongs to the change. A stall inside the first battle
    // frame still shows in the next interval.
    const state = this.host.state();
    const changed = state !== this.lastState;
    if (dt > 0 && !changed && state !== 'loading') {
      // issue #155: and whether it missed its vsync, as the pacer judged it
      this.frames.push([now, dt, this.pacer.lastLate]);
      while (this.frames.length && this.frames[0]![0] < now - 5000) this.frames.shift();
    }
    if (changed) {
      // screen changes (garage → loading → match, results…): the first second never counts
      this.lastState = state;
      this.controller.hold(now, 1200);
      this.pacer.hold(now, 1200);
      if (state === 'garage' && this.garageSince < 0) this.garageSince = now;
      if (state !== 'garage') this.garageSince = -1;
      if (this.bench && state !== 'garage') this.finishBench(null);
    }
    if (state === 'garage' && this.garageSince < 0) this.garageSince = now;

    if (this.bench) {
      this.stepBench(now);
    } else if (this.wantsBench() && state === 'garage' && now - this.garageSince > BENCH_DELAY_MS) {
      this.startBench(now);
    }

    const paused = this.host.paused();
    const hidden = document.hidden || this.wasHidden;
    if (hidden) this.wasHidden = false;
    const active = this.dynresEnabled && !this.bench && !paused && !document.hidden && state !== 'loading';
    this.controller.setActive(active, now, 1200);
    if (hidden || (this.wasPaused && !paused)) {
      this.controller.hold(now, 1200);
      this.pacer.hold(now, 1200);
    }
    this.wasPaused = paused;
    // issue #75: the target follows the setting and the display rate once it is known (a change
    // holds the controller)
    this.pacer.setTarget(this.targetFps);
    this.controller.setTarget(this.pacer.budgetFps(), now, this.pacer.displayMs);
    if (active && dt > 0) {
      // A frame takes at least as long as its GPU work. Most browsers stretch the rAF interval
      // when the GPU falls behind, but not all (headless Chrome keeps a steady 60 Hz and drops
      // frames instead), so the GPU time, when known, is part of the frame time.
      const gpu = this.renderer.gpuTimer.lastMs;
      const act = this.controller.sample(now, gpu !== null && dt <= 100 ? Math.max(dt, gpu) : dt, gpu, this.cpuMs);
      if (act) this.onAction(act, now);
    }
    this.overlay?.tick(now);
  }

  private onAction(a: ControllerAction, now: number): void {
    if (a.kind === 'scale') {
      this.renderer.setRenderScale(a.scale);
      this.log.push({ t: now, what: `scale ${a.from.toFixed(2)} → ${a.scale.toFixed(2)} (${a.reason}, ${this.controller.smoothedMs.toFixed(1)} ms)` });
      return;
    }
    // at the floor and still slow: Auto may drop one level (its overrides stay), manual levels stay
    const lower = lowerLevel(this.renderer.quality.level);
    const may = !this.renderer.forcedQuality && stepDownAllowed(this.setting);
    if (!may || !lower) {
      this.log.push({ t: now, what: `still slow at the floor (${this.controller.smoothedMs.toFixed(1)} ms); level kept (${may ? 'already Low' : isCustom(this.overrides) ? 'custom' : 'manual'})` });
      return;
    }
    const from = this.renderer.quality.level;
    this.setLevel(lower);
    this.record = {
      v: BENCH_VERSION,
      renderer: this.device.renderer ?? '',
      tier: lower,
      source: 'stepdown',
      guess: this.guess.start,
      ceiling: this.guess.ceiling,
      measured: this.record?.measured ?? {},
      pixels: this.pixels(),
      at: new Date().toISOString(),
    };
    saveRecord(storage(), this.record);
    this.log.push({ t: now, what: `tier ${from} → ${lower} (Auto step-down)` });
    this.host.notice(`Graphics lowered to ${cap(lower)} to keep the game smooth`);
    this.emit();
  }

  private pixels(): number {
    return Math.round(window.innerWidth * window.innerHeight * (window.devicePixelRatio || 1) ** 2);
  }

  // ------------------------------------------------------------------ benchmark

  private wantsBench(): boolean {
    // measured in a much smaller window than now (e.g. a small window, later full screen): again
    const grown = !!this.record && this.record.source === 'benchmark' && this.record.pixels > 0 && this.pixels() > this.record.pixels * 1.5;
    // a step-down during play is not kept for ever: measured again after two weeks (starting
    // from the lowered level, which goes back up only with clear headroom)
    const stale = !!this.record && this.record.source === 'stepdown' && Date.now() - Date.parse(this.record.at) > STEPDOWN_KEEP_MS;
    return this.isAuto && (!this.record || this.benchWanted || grown || stale);
  }

  private startBench(now: number): void {
    this.benchWanted = false;
    const start = this.renderer.quality.level;
    this.bench = { st: { tier: start, ceiling: this.guess.ceiling, tried: {} }, phase: 'warm', n: 0, samples: [], t0: now };
    // the plain levels are measured, without the player's overrides: the pick is remembered
    // for the device and outlives them (finishBench puts the overrides back)
    this.renderer.setQualityConfig(QUALITY[start]);
    // measure at the full scale of the level
    this.renderer.setRenderScale(1);
    this.controller.setScale(1, now);
    this.log.push({ t: now, what: `benchmark start at ${start} (guess ${this.guess.start}, ceiling ${this.guess.ceiling})` });
    this.emit();
  }

  private stepBench(now: number): void {
    const b = this.bench!;
    if (b.phase === 'warm') {
      if (++b.n >= BENCH_WARM) {
        b.phase = 'measure';
        b.n = 0;
        b.samples = [];
        this.renderer.syncTiming = true;
      }
      return;
    }
    // the synced time of the frame just rendered
    b.samples.push(this.renderer.lastSyncedMs);
    if (b.samples.length < BENCH_FRAMES && now - b.t0 < BENCH_MAX_MS) return;
    this.renderer.syncTiming = false;
    // lower quartile: other load on the machine only ever adds time
    const sorted = [...b.samples].sort((x, y) => x - y);
    const ms = sorted[Math.floor(sorted.length / 4)]!;
    this.log.push({ t: now, what: `benchmark ${b.st.tier}: garage ${ms.toFixed(2)} ms (p25 of ${sorted.length}) → battle ≈ ${predictBattleMs(ms).toFixed(1)} ms` });
    const step = benchStep(b.st, ms);
    if (step.done) return this.finishBench(step.tier);
    if (now - b.t0 >= BENCH_MAX_MS) {
      // out of time: the best level known to fit, else one below the last measured
      const fits = (['high', 'medium', 'low'] as QualityLevel[]).find((l) => b.st.tried[l] !== undefined && predictBattleMs(b.st.tried[l]!) <= TARGET_MS);
      return this.finishBench(fits ?? step.next);
    }
    b.st.tier = step.next;
    b.phase = 'warm';
    b.n = 0;
    this.renderer.setQualityConfig(QUALITY[step.next]);
    this.updateFloor();
  }

  /** End the benchmark; `tier` null = aborted (left the garage, setting changed). */
  private finishBench(tier: QualityLevel | null): void {
    const b = this.bench;
    if (!b) return;
    this.bench = null;
    this.renderer.syncTiming = false;
    const now = performance.now();
    if (tier) {
      this.record = {
        v: BENCH_VERSION,
        renderer: this.device.renderer ?? '',
        tier,
        source: 'benchmark',
        guess: this.guess.start,
        ceiling: this.guess.ceiling,
        measured: { ...b.st.tried },
        pixels: this.pixels(),
        at: new Date().toISOString(),
      };
      saveRecord(storage(), this.record);
      this.log.push({ t: now, what: `benchmark done: ${tier} (${Math.round(now - b.t0)} ms)` });
    } else {
      this.log.push({ t: now, what: 'benchmark aborted' });
    }
    this.setLevel(this.tierFor(this.setting));
    this.controller.hold(now, 1200);
    this.emit();
  }

  // ------------------------------------------------------------------ report

  report(): PerfReport {
    const now = performance.now();
    const window5 = this.frames.filter(([t]) => t >= now - 5000);
    const recent = window5.map(([, ms]) => ms);
    const lastSec = this.frames.filter(([t]) => t >= now - 1000).length;
    const avg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
    const worst = recent.length ? Math.max(...recent) : 0;
    // issue #155: an average hides an uneven rate (60 fps can be 8 / 25 ms); the spread, p95 and
    // late frames show it
    const sd = recent.length ? Math.sqrt(recent.reduce((a, b) => a + (b - avg) ** 2, 0) / recent.length) : 0;
    const p95 = recent.length ? [...recent].sort((a, b) => a - b)[Math.floor(0.95 * (recent.length - 1))]! : 0;
    const r = this.renderer;
    const scene = r.sceneSize;
    const pinned = !!r.forcedQuality;
    return {
      fps: lastSec,
      frameAvgMs: avg,
      frameWorstMs: worst,
      frameSdMs: sd,
      frameP95Ms: p95,
      lateFrames: window5.filter(([, , late]) => late).length,
      gpuMs: r.gpuTimer.lastMs,
      cpuMs: this.cpuMs,
      tier: r.quality.level,
      mode: pinned ? 'pinned by ?quality=' : this.modeLabel(),
      scale: r.renderScale,
      dynres: this.dynresEnabled,
      // the internal 3D image (the canvas itself is always native: window × ratio)
      pixelRatio: r.renderer.getPixelRatio(),
      buffer: [scene.width, scene.height],
      window: [window.innerWidth, window.innerHeight, window.devicePixelRatio || 1],
      calls: r.renderer.info.render.calls,
      triangles: r.renderer.info.render.triangles,
      renderer: this.device.renderer ?? 'unknown',
      guess: `${this.guess.start} (max ${this.guess.ceiling}): ${this.guess.reason}`,
      bench: this.record ? Object.entries(this.record.measured).map(([l, ms]) => `${l} ${ms!.toFixed(1)}`).join(', ') || '—' : 'not run',
      state: this.host.state(),
      pace: this.paceLabel(lastSec),
      target: this.targetLabel(),
      fixedScale: r.quality.renderScale * r.activePipeline.supersample,
    };
  }

  /** "Auto, stepped down", "manual; custom: Shadows High, Bloom Off", … */
  private modeLabel(): string {
    const how = this.isAuto ? (this.bench ? 'Auto, testing' : `Auto${this.record?.source === 'stepdown' ? ', stepped down' : ''}`) : 'manual';
    return isCustom(this.overrides) ? `${how}; custom: ${overridesText(this.overrides)}` : how;
  }

  /** "60 fps (paced, 120 Hz display)", "every frame, 120 Hz display", … */
  private paceLabel(fps: number): string {
    const p = this.pacer;
    const hz = p.displayMs ? `${Math.round(1000 / p.displayMs)} Hz display` : 'display rate not known yet';
    if (p.mode === 'off') return `every frame (?pace=off), ${hz}`;
    if (p.mode === 'half') return `${fps} fps (every 2nd frame, ?pace=half), ${hz}`;
    const n = p.divisor;
    // how often the automatic pacing changed rate (to half rate and back) since the page loaded
    const switches = p.switches ? `, ${p.switches} switch${p.switches === 1 ? '' : 'es'}` : '';
    if (n === 1) return `every frame, ${hz}${switches}`;
    const nth = n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`;
    return `${fps} fps (every ${nth} frame, ${p.paced ? 'paced' : 'frame-rate limit'}, ${hz})${switches}`;
  }

  /** "60 fps (16.7 ms), setting", "30 fps (33.3 ms), frame-rate limit", … */
  private targetLabel(): string {
    const fps = this.pacer.budgetFps();
    const p = this.pacer;
    const why =
      fps < this.targetFps - 1e-6 ? (p.paced ? 'paced rate' : 'frame-rate limit') : this.renderer.quality.targetFps === 0 ? 'display rate' : 'setting';
    return `${Math.round(fps)} fps (${(1000 / fps).toFixed(1)} ms), ${why}${this.dynresEnabled ? '' : '; dynamic resolution off'}`;
  }

  /** Snapshot for automated checks (scripts/perf-check.mjs). */
  debug(): Record<string, unknown> {
    return {
      ...this.report(),
      smoothedMs: this.controller.smoothedMs,
      floor: this.controller.opts.floor,
      upWaitMs: this.controller.upWaitMs,
      budgetMs: this.controller.opts.budgetMs,
      targetFps: this.targetFps,
      pacer: { mode: this.pacer.mode, half: this.pacer.half, divisor: this.pacer.divisor, capDivisor: this.pacer.capDivisor, displayMs: this.pacer.displayMs, probeWaitMs: this.pacer.probeWaitMs, switches: this.pacer.switches, callbacks: this.callbacks, renders: this.renders },
      benchRunning: !!this.bench,
      record: this.record,
      setting: this.setting,
      overrides: this.overrides,
      log: this.log.slice(-40),
    };
  }
}
