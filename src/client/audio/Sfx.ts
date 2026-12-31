// Sound engine (§2.12 "sound", sound rework): sampled effects (CC0 libraries, built by
// scripts/build-audio.mjs into public/audio/, loaded by SampleBank), generative music
// (audio/music.ts), positional sound heard from the player's robot (left/right and front/back
// from the camera's facing, darker with distance, muffled behind walls), movement that is
// silent at rest and follows speed, footfalls for legs, held loops for the flame, the
// beam and the spin-up gun, a priority voice cap, and a master limiter. The AudioContext is
// created only after the first user gesture, so automated runs stay silent. What plays for
// what is in soundTable.ts; the "not annoying" rules are the pure functions in mix.ts.
// Issue #62: the bus levels come from volumes.ts (MixControl): menu sounds have their own bus,
// "Mono audio" centres every sound, and in the background (hidden tab, other window focused) the
// game fades out over 0.2 s, holds the music and starts no sounds ("Mute", the default), plays
// quieter, or keeps playing, as the player chose.
//
// Public API (stable): shot(weaponId, distance), explosion(distance), volume (master),
// plus handleEvents(events, ctx), setListener(camera), setMix({master, sfx, music, ui, mono,
// background}) (setVolumes is the same), setMusic('garage' | 'battle' | null), setPaused(on),
// ui(name), play(name, opts) — an unknown
// sound name is a silent no-op. Sfx.instance gives the live instance to any screen
// (e.g. Sfx.instance?.ui('purchase')). Audition helpers for the bench page: playVariant(),
// bank, context. Issue #63: onPositional (PositionalSink) hears every positional sound played,
// for the HUD's sound cues.

import type * as THREE from 'three';
import type { FrameType } from '../../shared/catalog';
import type { RobotId, Vec3 } from '../../shared/types';
import type { SimEvent } from '../../sim/events';
import type { World } from '../../sim/World';
import { CAMERA_BOOM } from '../../shared/robotLayout';
import { MAX_DISTANCE, OPEN_CUTOFF, RateLimiter, chooseVictim, distanceGain, movementGain, movementRate, pickVariant, placeSound, priorityOf } from './mix';
import { Music, type MusicTrack } from './music';
import { SampleBank } from './samples';
import { MixControl, type BusGains, type FocusSource, type MixPrefs } from './volumes';
import { modeMessageSound } from '../ui/hud/holdView';
import { MOVEMENT, PICKUP_SOUND, SUSTAINED, UI_SOUND, deviceSound, weaponSound, type UiSound } from './soundTable';

export type { UiSound } from './soundTable';

/** The page in the background (issue #62): its tab hidden, or another window has the focus. */
function documentFocus(): FocusSource {
  const events: [EventTarget, string][] = [
    [document, 'visibilitychange'],
    [window, 'blur'],
    [window, 'focus'],
    [window, 'pageshow'],
  ];
  return {
    isBackground: () => document.visibilityState === 'hidden' || !document.hasFocus(),
    onChange(fn) {
      for (const [t, e] of events) t.addEventListener(e, fn);
      return () => {
        for (const [t, e] of events) t.removeEventListener(e, fn);
      };
    },
  };
}

/** The ui() sounds that are clicks and hovers on controls (the menu-sound bus); the stingers stay effects. */
const MENU_UI = new Set<UiSound>(['click', 'hover', 'confirm', 'error']);

export interface SfxContext {
  world: World;
  localId: RobotId;
  camera?: THREE.Camera;
}

export interface PlayOptions {
  /** World position; omitted = non-positional (UI, local feedback). */
  pos?: Vec3;
  gain?: number;
  /** The player's own sound (own weapons, hits on the player): top voice priority, no muffling. */
  priority?: boolean;
  /** Playback rate (pitch), 1 = as built. */
  rate?: number;
  /** Voice class for the cap; default from the sound's category. */
  kind?: 'combat' | 'ambient' | 'ui';
  /** Rate-limit key part (e.g. a robot id): one play per `minInterval` per sound and source. */
  source?: string;
  minInterval?: number;
  /** A menu sound (a click or hover on a control): the menu-sound bus. */
  menu?: boolean;
  /** Legacy synth parameters; ignored. */
  params?: unknown;
}

const MAX_VOICES = 32;
/** How often (s) a playing loop re-checks whether a wall stands between it and the listener. */
const OCCLUSION_RECHECK = 0.25;
/** At most this many copies of one sound at once (the player's own excepted); explosions fewer. */
const SAME_SOUND_MAX = 4;
const SAME_EXPLOSION_MAX = 3;
/** Weapon loops (beam, whirr, flame) and other robots' movement playing at once, nearest first. */
const MAX_LOOPS = 8;
/** Other robots' movement is heard only this close, and at this share of the local level. */
const OTHER_MOVE_RANGE = 25;
const OTHER_MOVE_GAIN = 0.5;
const OTHER_MOVERS = 3;
/** Categories whose frequent one-shots (shots, hits, footfalls, UI clicks) get a small random pitch and level change. */
const VARY = new Set(['weapon', 'impact', 'explosion', 'step', 'ui']);
const UI_CATS = new Set(['ui', 'alert']);
/** Stride length per chassis class (m between footfalls) and the footfall's pitch and level. */
const STRIDE: Record<string, { len: number; rate: number; gain: number }> = {
  L: { len: 1.6, rate: 1.2, gain: 0.22 },
  M: { len: 2.1, rate: 1, gain: 0.27 },
  H: { len: 2.7, rate: 0.82, gain: 0.32 },
};

interface Voice {
  name: string;
  priority: number;
  started: number;
  end: number;
  src: AudioBufferSourceNode;
  g: GainNode;
}

interface LoopSlot {
  id: string;
  src: AudioBufferSourceNode;
  g: GainNode;
  pan: StereoPannerNode;
  lp: BiquadFilterNode;
  /** The last targets set on the params (re-targeted only when they move). */
  gain: number;
  rate: number;
  pan_: number;
  cutoff: number;
  /** A wall between this loop and the listener (re-checked every OCCLUSION_RECHECK s). */
  occluded: boolean;
  occludedAt: number;
}

interface LoopWant {
  key: string;
  id: string;
  gain: number;
  rate: number;
  hasPos: boolean;
  x: number;
  y: number;
  z: number;
  d: number;
  local: boolean;
}

/**
 * Issue #63: told of each positional sound that is actually heard: a one-shot voice when it
 * starts, a world loop on every frame it plays audibly — never one culled for range, level, rate
 * or the voice cap (the player's own non-positional sounds never come here). `gain` is what it
 * plays at: its own level times distance falloff, behind and through a wall.
 */
export type PositionalSink = (name: string, category: string, x: number, y: number, z: number, gain: number) => void;

export class Sfx {
  static instance: Sfx | null = null;
  /** Issue #63: the HUD's sound cues while "Show sound cues" is on; null = off (no cost). */
  onPositional: PositionalSink | null = null;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private uiBus: GainNode | null = null;
  private music: Music | null = null;
  /** Decoded samples; null until the first user gesture. */
  bank: SampleBank | null = null;
  /** The settings and the background state, turned into bus levels (volumes.ts). */
  private readonly mix = new MixControl(documentFocus());
  /**
   * Where sounds are heard from: the player's robot (the point the camera looks at when there is
   * none, e.g. spectating), with the camera's right and horizontal forward for left/right and
   * front/back.
   */
  private listener = { x: 0, y: 0, z: 0, rx: 1, ry: 0, rz: 0, fx: 0, fz: -1, ok: false };
  /** The match's map collision, for walls between a sound and the listener (null on the bench). */
  private occluder: { lineOfSight(a: Vec3, b: Vec3): boolean } | null = null;
  private rayA: Vec3 = [0, 0, 0];
  private rayB: Vec3 = [0, 0, 0];
  private voices: Voice[] = [];
  private limiter = new RateLimiter();
  private lastVariant = new Map<string, number>();
  private lastEvents = 0;
  private lastFrame = 0;
  private lastCount = -1;
  private wantMusic: MusicTrack | null = 'garage';
  private matchActive = false;
  private hoverEl: Element | null = null;
  private engineWatch: number | null = null;
  /** Live loops: movement, beam hum, spin whirr, flame. */
  private loops = new Map<string, LoopSlot>();
  /** Flames burning now: last coneShot time (ms) and where, by `${robot}:${weapon}`. */
  private flames = new Map<string, { at: number; pos: Vec3; local: boolean; key: string }>();
  /** Last shot time per `${robotId}:${weapon}` (Twin's second barrel plays softer). */
  private lastShot = new Map<string, number>();
  /** Distance walked since the last footfall, per robot. */
  private strides = new Map<RobotId, number>();
  private bomblets = new Set<number>();
  private splitsNow: Vec3[] = [];
  private beamTickAt = 0;
  private paused = false;
  private keyCache = new Map<RobotId, string[]>();
  private wants: LoopWant[] = [];
  private wantN = 0;
  private movers: { r: World['robots'][number]; d: number }[] = [];
  private keep = new Set<string>();
  /** Scratch result of spatialAt (reused: no garbage per call). */
  private sp = { gain: 1, pan: 0, cutoff: OPEN_CUTOFF, dist: 0 };

  constructor() {
    Sfx.instance = this;
    // Keeps listening until the context really runs (issue #44): a browser can leave the context
    // made in the first gesture suspended (Safari before sticky activation, a gesture it does not
    // count), and the next gesture's resume() is then what starts the sound.
    const unlock = (): void => {
      this.ensure();
      const ac = this.ctx;
      if (ac && ac.state !== 'running' && ac.state !== 'closed') {
        void ac.resume().catch(() => undefined);
        return;
      }
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    this.installUiSounds();
  }

  /** The live AudioContext (null before the first gesture). */
  get context(): AudioContext | null {
    return this.ctx;
  }

  /** Legacy: master volume 0..1. */
  get volume(): number {
    return this.mix.prefs.master;
  }
  set volume(v: number) {
    this.setMix({ master: v });
  }

  /** Volumes 0..1 (master, effects, music, menu sounds), "Mono audio" and the background choice; what is left out stays. */
  setMix(v: Partial<MixPrefs>): void {
    this.mix.set(v);
  }

  /** Same as setMix (the older name). */
  setVolumes(v: Partial<MixPrefs>): void {
    this.setMix(v);
  }

  /** Ramps each bus to its level over `seconds` (0 = at once). */
  private applyGains(g: BusGains, seconds: number): void {
    const ac = this.ctx;
    if (!ac || !this.master || !this.sfxBus || !this.musicBus || !this.uiBus) return;
    const t = ac.currentTime;
    for (const [bus, v] of [
      [this.master, g.master],
      [this.sfxBus, g.sfx],
      [this.musicBus, g.music],
      [this.uiBus, g.ui],
    ] as const) {
      const p = bus.gain;
      p.cancelScheduledValues(t);
      if (seconds <= 0) p.setValueAtTime(v, t);
      else {
        p.setValueAtTime(p.value, t);
        p.linearRampToValueAtTime(v, t + seconds);
      }
    }
  }

  /** @deprecated Kept as a no-op for old callers; use setVolumes({ master, sfx, music }). */
  setMusicVolume(_v: number): void {}

  /**
   * Single-player pause: battle sounds stop (loops silenced, new effect sounds dropped) and the
   * music ducks; UI sounds keep working for the pause menu.
   */
  setPaused(on: boolean): void {
    if (on === this.paused) return;
    this.paused = on;
    if (on) this.stopLoops();
    this.mix.setPaused(on);
  }

  /** Creates the AudioContext, buses and sample bank (after a user gesture). */
  ensure(): void {
    if (this.ctx) return;
    try {
      // 32 kHz, the rate every sound is built at: files decode without resampling, decoded memory
      // is a third smaller than at 48 kHz and the graph processes a third fewer samples
      let ac: AudioContext;
      try {
        ac = new AudioContext({ latencyHint: 'interactive', sampleRate: 32000 });
      } catch {
        ac = new AudioContext({ latencyHint: 'interactive' });
      }
      this.ctx = ac;
      // master → limiter → soft clip → out
      const limiter = ac.createDynamicsCompressor();
      limiter.threshold.value = -9;
      limiter.knee.value = 6;
      limiter.ratio.value = 14;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.18;
      const clip = ac.createWaveShaper();
      const curve = new Float32Array(1024);
      for (let i = 0; i < 1024; i++) {
        const x = (i / 1023) * 2 - 1;
        curve[i] = Math.tanh(x * 1.2) / Math.tanh(1.2);
      }
      clip.curve = curve;
      this.master = ac.createGain();
      this.master.connect(limiter).connect(clip).connect(ac.destination);
      this.sfxBus = ac.createGain();
      this.sfxBus.connect(this.master);
      this.musicBus = ac.createGain();
      this.musicBus.connect(this.master);
      this.uiBus = ac.createGain();
      this.uiBus.connect(this.master);
      this.bank = new SampleBank(ac);
      const music = new Music(ac, this.musicBus);
      this.music = music;
      // sets every bus level and holds the music if the page is already in the background
      this.mix.connect({ setGains: (g, s) => this.applyGains(g, s), setMusic: (held, lookAhead) => music.hold(held, lookAhead) });
      if (this.wantMusic) music.play(this.wantMusic);
      this.engineWatch = window.setInterval(() => {
        if (performance.now() - this.lastEvents > 600 && this.loops.size) this.stopLoops();
        // muted in the background, a battle's frames (and events) can be a minute apart: not a sign it ended
        if (this.matchActive && !this.paused && !this.mix.silent && performance.now() - this.lastEvents > 3000) {
          this.matchActive = false;
          this.setMusic('garage');
        }
      }, 300);
    } catch {
      void this.ctx?.close().catch(() => undefined);
      this.ctx = null;
    }
  }

  // ------------------------------------------------------------------ music

  setMusic(track: MusicTrack | null): void {
    this.wantMusic = track;
    this.music?.play(track);
  }

  // ------------------------------------------------------------------ listener / positional

  setListener(cam: THREE.Camera): void {
    const e = cam.matrixWorld.elements;
    const L = this.listener;
    L.rx = e[0]!;
    L.ry = e[1]!;
    L.rz = e[2]!;
    // the camera looks down its −z axis; listen from the point it looks at, one boom ahead
    const h = Math.hypot(e[8]!, e[10]!) || 1;
    L.fx = -e[8]! / h;
    L.fz = -e[10]! / h;
    L.x = e[12]! - e[8]! * CAMERA_BOOM;
    L.y = e[13]! - e[9]! * CAMERA_BOOM;
    L.z = e[14]! - e[10]! * CAMERA_BOOM;
    L.ok = true;
  }

  /** True when map geometry (or a deployed wall) stands between the listener and a point. */
  private blocked(x: number, y: number, z: number, d: number): boolean {
    const ph = this.occluder;
    if (!ph || d < 4) return false;
    const L = this.listener;
    // aim a little above the source and stop just short of it: sounds often sit on a surface
    const k = (d - 0.6) / d;
    const a = this.rayA;
    const b = this.rayB;
    a[0] = L.x;
    a[1] = L.y;
    a[2] = L.z;
    b[0] = L.x + (x - L.x) * k;
    b[1] = L.y + (y + 0.4 - L.y) * k;
    b[2] = L.z + (z - L.z) * k;
    try {
      return !ph.lineOfSight(a, b);
    } catch {
      return false;
    }
  }

  /** Gain, pan, muffling cutoff and distance of a world point, into a reused scratch object. */
  private spatialAt(x: number, y: number, z: number, occluded = false): { gain: number; pan: number; cutoff: number; dist: number } {
    const L = this.listener;
    const o = this.sp;
    if (!L.ok) {
      o.gain = 1;
      o.pan = 0;
      o.cutoff = OPEN_CUTOFF;
      o.dist = 0;
      return o;
    }
    return placeSound(o, x - L.x, y - L.y, z - L.z, L, occluded, this.mix.prefs.mono);
  }

  // ------------------------------------------------------------------ play

  private running(): AudioContext | null {
    const ac = this.ctx;
    if (!ac || !this.sfxBus || !this.bank) return null;
    if (ac.state !== 'running') {
      // 'suspended', or Safari's non-standard 'interrupted' (screen lock, another app took the audio).
      if (ac.state !== 'closed') void ac.resume().catch(() => undefined);
      return null;
    }
    return ac;
  }

  /** Plays a sound by id (see soundTable.ts / public/audio/manifest.json). Unknown ids: silent. */
  play(name: string, o: PlayOptions = {}): void {
    this.start(name, o, -1);
  }

  /** Audition: one specific variant of a sound, non-positional, through the normal mix. */
  playVariant(name: string, variant: number, o: PlayOptions = {}): void {
    this.ensure();
    this.start(name, { priority: true, ...o }, variant);
  }

  private start(name: string, o: PlayOptions, forceVariant: number): void {
    const ac = this.running();
    const e = ac ? this.bank!.get(name) : undefined;
    if (!ac || !e || this.mix.silent) return;
    const kind = o.kind ?? (UI_CATS.has(e.category) ? 'ui' : 'combat');
    if (this.paused && kind !== 'ui') return;
    const now = ac.currentTime;
    let gain = o.gain ?? 1;
    let pan = 0;
    let cutoff = OPEN_CUTOFF;
    let dist = 0;
    if (o.pos) {
      let s = this.spatialAt(o.pos[0], o.pos[1], o.pos[2]);
      if (s.dist <= MAX_DISTANCE && gain * s.gain >= 0.02 && this.blocked(o.pos[0], o.pos[1], o.pos[2], s.dist)) s = this.spatialAt(o.pos[0], o.pos[1], o.pos[2], true);
      gain *= s.gain;
      pan = s.pan;
      cutoff = s.cutoff;
      dist = s.dist;
      if (dist > MAX_DISTANCE) return;
    }
    if (gain < 0.02) return;
    if (!this.limiter.allow(`${name}:${o.source ?? (o.pos ? 'world' : 'local')}`, now, o.minInterval ?? (o.priority ? 0.025 : 0.04))) return;
    const prio = priorityOf({ local: !!o.priority, dist, kind });
    // voice bookkeeping: drop finished, cap copies of one sound, then the overall cap by priority
    this.voices = this.voices.filter((v) => v.end > now);
    if (!o.priority) {
      const same = this.voices.filter((v) => v.name === name);
      if (same.length >= (e.category === 'explosion' ? SAME_EXPLOSION_MAX : SAME_SOUND_MAX)) this.stopVoice(same[0]!, now);
    }
    // loops (movement, beam, whirr, flame) hold voices too
    if (this.voices.length + this.loops.size >= MAX_VOICES) {
      const i = chooseVictim(this.voices, prio);
      if (i < 0) return;
      this.stopVoice(this.voices[i]!, now);
    }
    const n = e.samples.length;
    const vi = forceVariant >= 0 ? Math.min(n - 1, forceVariant) : pickVariant(n, this.lastVariant.get(name) ?? -1);
    this.lastVariant.set(name, vi);
    const sample = e.samples[vi]!;
    const vary = VARY.has(e.category) && forceVariant < 0;
    const rate = (o.rate ?? 1) * (vary ? 1 + (Math.random() * 2 - 1) * 0.04 : 1);
    const src = ac.createBufferSource();
    src.buffer = sample.buffer;
    src.playbackRate.value = rate;
    const g = ac.createGain();
    g.gain.value = Math.min(1.5, gain * (vary ? 0.85 + 0.15 * Math.random() : 1));
    src.connect(g);
    let head: AudioNode = g;
    if (cutoff < OPEN_CUTOFF) {
      const lp = ac.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = cutoff;
      head.connect(lp);
      head = lp;
    }
    // every positional sound goes through the (equal-power) panner, even dead centre: a mono voice
    // without one reaches both ears at full level, 3 dB louder than the same sound a step aside
    if (o.pos || pan !== 0) {
      const p = ac.createStereoPanner();
      p.pan.value = pan;
      head.connect(p);
      head = p;
    }
    head.connect(o.menu && this.uiBus ? this.uiBus : this.sfxBus!);
    src.start(now + 0.003);
    const voice: Voice = { name, priority: prio, started: now, end: now + 0.01 + sample.buffer.duration / rate, src, g };
    this.voices.push(voice);
    src.onended = (): void => {
      g.disconnect();
      const i = this.voices.indexOf(voice);
      if (i >= 0) this.voices.splice(i, 1);
    };
    if (o.pos) this.onPositional?.(name, e.category, o.pos[0], o.pos[1], o.pos[2], gain);
  }

  private stopVoice(v: Voice, now: number): void {
    v.g.gain.setTargetAtTime(0, now, 0.012);
    try {
      v.src.stop(now + 0.06);
    } catch {
      /* already stopped */
    }
    v.end = now;
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
  }

  ui(name: UiSound): void {
    this.ensure();
    this.play(UI_SOUND[name] ?? '', { priority: true, kind: 'ui', menu: MENU_UI.has(name), gain: name === 'hover' ? 0.7 : 1 });
  }

  /** Legacy: one shot by weapon id at a camera distance. */
  shot(weaponId: string, distance: number): void {
    this.play(weaponSound(weaponId), { gain: distanceGain(distance) });
  }

  /** Legacy: explosion at a camera distance. */
  explosion(distance: number): void {
    this.play('explosion', { gain: distanceGain(distance) });
  }

  // ------------------------------------------------------------------ events

  handleEvents(events: SimEvent[], ctx: SfxContext): void {
    const nowMs = performance.now();
    const dt = Math.min(0.1, Math.max(0, (nowMs - (this.lastFrame || nowMs)) / 1000));
    this.lastFrame = nowMs;
    this.lastEvents = nowMs;
    this.matchActive = true;
    if (ctx.camera) this.setListener(ctx.camera);
    const w = ctx.world;
    const me = w.getRobot(ctx.localId);
    if (me?.alive && this.listener.ok) {
      this.listener.x = me.pos[0];
      this.listener.y = me.pos[1] + 1.2;
      this.listener.z = me.pos[2];
    }
    const ph = (w as { physics?: { lineOfSight?: unknown } }).physics;
    this.occluder = ph && typeof ph.lineOfSight === 'function' ? (ph as { lineOfSight(a: Vec3, b: Vec3): boolean }) : null;
    // countdown beeps
    if (w.mode.phase === 'countdown') {
      const n = Math.ceil(w.mode.timer);
      if (n !== this.lastCount && n <= 3 && n >= 1) this.play('countBeep', { priority: true, kind: 'ui' });
      this.lastCount = n;
      if (this.wantMusic !== 'battle' && this.wantMusic !== null) this.setMusic(null);
    }
    this.splitsNow.length = 0;
    for (const e of events) {
      if (e.type !== 'clusterSplit') continue;
      for (const id of e.bomblets) this.bomblets.add(id);
      this.splitsNow.push(e.pos);
    }
    if (this.bomblets.size > 256) this.bomblets.clear();
    for (const e of events) {
      try {
        this.onEvent(e, ctx, me?.team ?? null);
      } catch {
        /* unknown or malformed event: ignore */
      }
    }
    try {
      this.footfalls(ctx, dt);
      this.updateLoops(ctx);
    } catch {
      /* a sound problem must never stop the frame (the HUD runs after us) */
    }
  }

  private onEvent(e: SimEvent, ctx: SfxContext, myTeam: string | null): void {
    const local = ctx.localId;
    switch (e.type) {
      case 'shot': {
        const mine = e.robotId === local;
        // Twin: the second barrel of the same cycle is a softer, slightly lower echo of the first.
        const key = `${e.robotId}:${e.weapon}`;
        const now = performance.now();
        const twin = now - (this.lastShot.get(key) ?? -1e9) < 12;
        this.lastShot.set(key, now);
        const g = twin ? 0.55 : 1;
        const src = `${key}${twin ? ':twin' : ''}`;
        this.play(weaponSound(e.weaponId), mine ? { gain: 0.8 * g, priority: true, rate: twin ? 0.97 : 1, source: src } : { pos: e.from, gain: 0.75 * g, rate: twin ? 0.97 : 1, source: src, minInterval: 0.06 });
        if (!e.hit) this.play('hitWorld', { pos: e.to, gain: 0.5, minInterval: 0.07 });
        break;
      }
      case 'coneShot': {
        const sus = SUSTAINED[e.weaponId];
        const mine = e.robotId === local;
        if (sus) {
          // the flame is one held loop while the cone keeps firing; the start plays once
          const key = `${e.robotId}:${e.weapon ?? e.weaponId}`;
          const f = this.flames.get(key);
          if (!f) {
            this.play(weaponSound(e.weaponId), mine ? { gain: 0.7, priority: true } : { pos: e.from, gain: 0.65 });
            this.flames.set(key, { at: performance.now(), pos: e.from, local: mine, key: `flame:${key}` });
          } else {
            f.at = performance.now();
            f.pos = e.from;
          }
        } else this.play(weaponSound(e.weaponId), mine ? { gain: 0.75, priority: true, source: `${e.robotId}` } : { pos: e.from, gain: 0.65, source: `${e.robotId}` });
        break;
      }
      case 'projectileSpawned': {
        if (this.bomblets.has(e.projectileId)) break;
        const pr = ctx.world.projectiles.find((x) => x.id === e.projectileId);
        if (pr && pr.weaponId === 'scatterpack' && pr.fuse !== undefined) break;
        // Volley's four rockets per trigger: one launch sound, not four
        this.play(weaponSound(e.weaponId), e.robotId === local ? { priority: true, gain: 0.8, source: `${e.robotId}`, minInterval: 0.08 } : { pos: e.pos, gain: 0.75, source: `${e.robotId}`, minInterval: 0.1 });
        break;
      }
      case 'explosion': {
        if (e.weaponId === 'scatterpack') {
          // the shell's own blast is the split (clusterPop); later ones are bomblets
          if (this.splitsNow.some((q) => Math.hypot(q[0] - e.pos[0], q[1] - e.pos[1], q[2] - e.pos[2]) < 1)) break;
          this.play('bomblet', { pos: e.pos, gain: 0.8, minInterval: 0.05 });
          break;
        }
        if (e.weaponId === 'slugger' || e.weaponId === 'skipper') {
          this.play('slugHit', { pos: e.pos, gain: e.weaponId === 'slugger' ? 0.9 : 0.7 });
          break;
        }
        const own = e.sourceId === local;
        const id = e.radius < 2.8 ? 'explosionSmall' : e.radius >= 4 ? 'explosionBig' : 'explosion';
        this.play(id, { pos: e.pos, gain: 0.9, priority: own, source: 'blast', minInterval: 0.05 });
        break;
      }
      case 'beamStart':
        this.play('beamOn', e.robotId === local ? { priority: true, gain: 0.8 } : { pos: e.from, gain: 0.7 });
        break;
      case 'beamStop': {
        const r = ctx.world.getRobot(e.robotId);
        this.play('beamOff', e.robotId === local ? { priority: true, gain: 0.7 } : { pos: r ? r.pos : undefined, gain: 0.6 });
        this.stopLoop(`${e.robotId}:${e.weapon}`);
        break;
      }
      case 'chainJump':
        this.play('arcJump', { pos: e.to, priority: e.robotId === local, gain: 0.8 });
        break;
      case 'ricochet':
        this.play('ricochet', { pos: e.pos, gain: 0.7, minInterval: 0.08 });
        break;
      case 'clusterSplit':
        this.play('clusterPop', { pos: e.pos, gain: 0.9, priority: e.robotId === local });
        break;
      case 'damage': {
        if (e.amount <= 0.05) break;
        if (SUSTAINED[e.weaponId]) {
          // many damage ticks a second: the loop carries it; only a slow tick of confirmation
          const now = performance.now();
          if ((e.sourceId === local || e.targetId === local) && now - this.beamTickAt > 300) {
            this.beamTickAt = now;
            if (e.targetId === local) this.play('hitMe', { priority: true, gain: 0.35 });
            else this.play('hitTick', { priority: true, kind: 'ui', gain: 0.5 });
          }
          break;
        }
        const size = Math.min(1, e.amount / 40);
        if (e.targetId === local) this.play('hitMe', { priority: true, gain: 0.55 + 0.35 * size, minInterval: 0.06 });
        else if (e.sourceId === local) {
          this.play('hitTick', { priority: true, kind: 'ui', gain: 0.55 + 0.25 * size, minInterval: 0.05 });
          if (!e.splash) this.play('hitMetal', { pos: e.pos, gain: 0.6 + 0.3 * size, source: `${e.targetId}`, minInterval: 0.05 });
        } else if (!e.splash) this.play('hitMetal', { pos: e.pos, gain: 0.5 + 0.3 * size, source: `${e.targetId}`, minInterval: 0.07 });
        break;
      }
      case 'moduleDestroyed':
        this.play('moduleBreak', { pos: e.pos, priority: e.robotId === local, gain: e.robotId === local ? 0.9 : 0.8 });
        break;
      case 'robotDestroyed':
        this.play('explosionBig', { pos: e.pos, gain: 1, priority: e.robotId === local || e.killerId === local });
        if (e.killerId === local && e.robotId !== local) this.play('killConfirm', { priority: true, kind: 'ui', gain: 0.8 });
        break;
      case 'outOfAmmo':
        if (e.robotId === local) this.play('outOfAmmo', { priority: true, kind: 'ui', minInterval: 0.4 });
        break;
      case 'weaponToggled':
        if (e.robotId === local) this.play(e.enabled ? 'toggleOn' : 'toggleOff', { priority: true, kind: 'ui' });
        break;
      case 'controlsReversed':
        if (e.robotId === local) this.play('warnTone', { priority: true, kind: 'ui' });
        break;
      case 'juryRigged':
        if (e.robotId === local) this.play('uiConfirm', { priority: true, kind: 'ui' });
        break;
      case 'deviceUsed':
        this.play(deviceSound(e.deviceId), e.robotId === local ? { priority: true, gain: 0.8 } : { pos: e.pos, gain: 0.7 });
        break;
      case 'mineArmed':
        // only your own team hears its mines arm: enemy mines stay a surprise
        if (e.team === myTeam) this.play('mineArm', { pos: e.pos, gain: 0.5, kind: 'ambient' });
        break;
      case 'mineTriggered':
        if (e.deviceId === 'drainmine') this.play('drain', { pos: e.pos, gain: 0.8 });
        else if (e.deviceId === 'tarmine') this.play('tar', { pos: e.pos, gain: 0.8 });
        break;
      case 'turretActivated':
        this.play('turretOn', { pos: e.pos, gain: 0.6 });
        break;
      case 'deviceDamaged':
        this.play(e.deviceId === 'bulkhead' ? 'hitWorld' : 'hitMetal', { pos: e.pos, gain: 0.5, source: `${e.entityId}`, minInterval: 0.08 });
        break;
      case 'deviceExpired':
        if (e.destroyed) this.play('explosionSmall', { pos: e.pos, gain: 0.7 });
        break;
      case 'pickupTaken':
        this.play(PICKUP_SOUND[e.kind] ?? 'pickEnergy', e.robotId === local ? { priority: true, kind: 'ui', gain: 0.8 } : { pos: e.pos, gain: 0.5, kind: 'ambient' });
        break;
      case 'pickupSpawned':
        this.play('pickupSpawn', { pos: e.pos, gain: 0.4, kind: 'ambient' });
        break;
      case 'statusApplied':
        if (e.robotId === local && e.kind === 'drain') this.play('drain', { priority: true, gain: 0.7 });
        if (e.robotId === local && e.kind === 'tar') this.play('tar', { priority: true, gain: 0.6 });
        break;
      case 'veilEnded':
        this.play('veilEnd', { pos: e.pos, gain: 0.6 });
        break;
      case 'deviceDenied':
        if (e.robotId === local) this.play('uiError', { priority: true, kind: 'ui', gain: 0.6, minInterval: 0.3 });
        break;
      case 'robotRepaired':
        if (e.robotId === local) this.play('pickRepair', { priority: true, kind: 'ui', gain: 0.6 });
        break;
      case 'jumpPadLaunch':
        this.play('jumpPad', e.robotId === local ? { priority: true, gain: 0.7 } : { pos: e.from, gain: 0.6, kind: 'ambient' });
        break;
      case 'elevatorDeparted':
        this.play('elevator', { pos: e.pos, gain: 0.6, kind: 'ambient' });
        break;
      case 'propDestroyed':
        this.play(e.exploded ? 'explosion' : 'propBreak', { pos: e.pos, gain: 0.8 });
        break;
      case 'propDamaged':
        this.play('hitWorld', { pos: e.pos, gain: 0.45, source: `${e.index}`, minInterval: 0.08 });
        break;
      case 'matchStart':
        this.play('countGo', { priority: true, kind: 'ui' });
        this.setMusic('battle');
        break;
      case 'matchEnd': {
        const me = ctx.world.getRobot(local);
        const s = e.winner === 'draw' ? 'draw' : me && me.team === e.winner ? 'victory' : 'defeat';
        this.setMusic(null);
        this.stopLoops();
        this.play(s, { priority: true, kind: 'ui' });
        setTimeout(() => {
          if (this.wantMusic === null) this.setMusic('garage');
        }, 5000);
        break;
      }
      case 'modeMessage': {
        // team = who the news is good for, except King of the Yard's "Point lost" (holdView.ts)
        const t = myTeam === 'red' || myTeam === 'blue' ? myTeam : null;
        const id = modeMessageSound(ctx.world.mode.state.id, e.text, e.team, t);
        if (id) this.play(id, { priority: true, kind: 'ui' });
        break;
      }
      default:
        break;
    }
  }

  // ------------------------------------------------------------------ footfalls

  /** Legs: one footfall per stride (length by chassis class), local and near robots only. */
  private footfalls(ctx: SfxContext, dt: number): void {
    if (!this.running() || this.paused || dt <= 0) return;
    for (const r of ctx.world.robots) {
      if (!r.alive || r.frameDef.type !== 'walker') continue;
      const local = r.id === ctx.localId;
      const d = local ? 0 : this.spatialAt(r.pos[0], r.pos[1], r.pos[2]).dist;
      if (!local && d > OTHER_MOVE_RANGE) {
        this.strides.delete(r.id);
        continue;
      }
      const spd = Math.hypot(r.vel[0], r.vel[2]);
      if (!r.grounded || spd < 0.4) continue;
      const st = STRIDE[r.frameDef.cls] ?? STRIDE['M']!;
      const walked = (this.strides.get(r.id) ?? st.len * 0.5) + spd * dt;
      if (walked < st.len) {
        this.strides.set(r.id, walked);
        continue;
      }
      this.strides.set(r.id, walked - st.len);
      const x = Math.min(1, spd / Math.max(1, r.stats.topSpeed));
      const gain = st.gain * (0.7 + 0.3 * x) * (local ? 1 : OTHER_MOVE_GAIN);
      this.play(MOVEMENT.walker.step!, local ? { gain, rate: st.rate, priority: true, kind: 'ambient', source: `${r.id}`, minInterval: 0.15 } : { gain, rate: st.rate, pos: r.pos, kind: 'ambient', source: `${r.id}`, minInterval: 0.15 });
    }
  }

  // ------------------------------------------------------------------ loops

  /** Loop keys per robot (`move:`, `roll:`, one per weapon), built once instead of every frame. */
  private robotKeys(id: RobotId, weapons: number): string[] {
    let k = this.keyCache.get(id);
    if (!k || k.length < weapons + 2) {
      k = [`move:${id}`, `roll:${id}`];
      for (let i = 0; i < weapons; i++) k.push(`${id}:${i}`);
      this.keyCache.set(id, k);
    }
    return k;
  }

  /** The next pooled want record (the pool grows once, then is reused every frame). */
  private want(key: string, id: string, gain: number, rate: number, pos: Vec3 | null, yOff: number, d: number, local: boolean): void {
    let w = this.wants[this.wantN];
    if (!w) {
      w = { key, id, gain, rate, hasPos: false, x: 0, y: 0, z: 0, d, local };
      this.wants.push(w);
    }
    this.wantN++;
    w.key = key;
    w.id = id;
    w.gain = gain;
    w.rate = rate;
    w.hasPos = !!pos;
    if (pos) {
      w.x = pos[0];
      w.y = pos[1] + yOff;
      w.z = pos[2];
    }
    w.d = d;
    w.local = local;
  }

  private static byLocalThenDistance = (a: LoopWant, b: LoopWant): number => Number(b.local) - Number(a.local) || a.d - b.d;
  private static byDistance = (a: { d: number }, b: { d: number }): number => a.d - b.d;

  /**
   * Every frame: which loops should be playing and how loud — movement (local, plus the nearest
   * few others within range), beam hum, spin whirr, flame — then start, steer or fade them.
   * Allocation-free in the steady state: pooled records, cached keys, and an AudioParam is only
   * re-targeted when its value moves.
   */
  private updateLoops(ctx: SfxContext): void {
    const ac = this.running();
    if (!ac || this.paused) return;
    if (this.mix.silent) {
      // muted in the background: no loop holds a voice (they start again on return)
      if (this.loops.size) this.stopLoops();
      return;
    }
    this.wantN = 0;
    const nowMs = performance.now();
    let moversN = 0;
    for (const r of ctx.world.robots) {
      if (!r.alive) continue;
      const local = r.id === ctx.localId;
      const d = local ? 0 : this.spatialAt(r.pos[0], r.pos[1] + 1.2, r.pos[2]).dist;
      const keys = this.robotKeys(r.id, r.weapons.length);
      for (let i = 0; i < r.weapons.length; i++) {
        const w = r.weapons[i];
        if (!w || !w.mounted) continue;
        if (w.beamOn) this.want(keys[i + 2]!, SUSTAINED['sunbeam']!.loop, local ? 0.7 : 0.6, 1, local ? null : r.pos, 1.2, d, local);
        else if ((w.spin ?? 0) > 0.02) this.want(keys[i + 2]!, 'whirr', (local ? 0.55 : 0.45) * w.spin, 0.6 + 0.8 * w.spin, local ? null : r.pos, 1.2, d, local);
      }
      if (r.frameDef.type !== 'walker' && (local || d < OTHER_MOVE_RANGE)) {
        let m = this.movers[moversN];
        if (!m) this.movers.push((m = { r, d }));
        m.r = r;
        m.d = d;
        moversN++;
      }
    }
    for (const [key, f] of this.flames) {
      if (nowMs - f.at > 280) {
        this.flames.delete(key);
        continue;
      }
      this.want(f.key, 'flameLoop', f.local ? 0.65 : 0.55, 1, f.local ? null : f.pos, 0, f.local ? 0 : this.spatialAt(f.pos[0], f.pos[1], f.pos[2]).dist, f.local);
    }
    this.movers.length = moversN;
    this.movers.sort(Sfx.byDistance);
    let others = 0;
    for (const { r, d } of this.movers) {
      const local = r.id === ctx.localId;
      if (!local && others >= OTHER_MOVERS) continue;
      if (!local) others++;
      const type = r.frameDef.type as FrameType;
      const m = MOVEMENT[type];
      if (!m) continue;
      const spd = Math.hypot(r.vel[0], r.vel[2]);
      const broken = r.modules.chassis.destroyed ? 0.4 : 1;
      const g = movementGain(spd, r.stats.topSpeed, type, r.grounded) * broken * (local ? 1 : OTHER_MOVE_GAIN);
      const rate = movementRate(spd, r.stats.topSpeed) * (r.sprinting ? 1.06 : 1);
      if (g <= 0.002) continue;
      const keys = this.robotKeys(r.id, r.weapons.length);
      if (m.engine) this.want(keys[0]!, m.engine, g, rate, local ? null : r.pos, 0, d, local);
      if (m.texture && r.grounded) this.want(keys[1]!, m.texture, g * 0.7, 0.85 + 0.3 * (rate - 0.8), local ? null : r.pos, 0, d, local);
    }
    const list = this.wants;
    // insertion sort of the live part of the pool, [0, wantN): no allocation, a handful of items
    const live = this.wantN;
    for (let i = 1; i < live; i++) {
      const x = list[i]!;
      let j = i - 1;
      while (j >= 0 && Sfx.byLocalThenDistance(list[j]!, x) > 0) {
        list[j + 1] = list[j]!;
        j--;
      }
      list[j + 1] = x;
    }
    const keep = this.keep;
    keep.clear();
    const t = ac.currentTime;
    let remote = 0;
    for (let i = 0; i < live; i++) {
      const w = list[i]!;
      if (!w.local && remote++ >= MAX_LOOPS) break;
      let gain = 1;
      let pan = 0;
      let cutoff = OPEN_CUTOFF;
      let slot = this.loops.get(w.key);
      let occluded = false;
      if (w.hasPos) {
        let sp = this.spatialAt(w.x, w.y, w.z);
        if (slot && t < slot.occludedAt) occluded = slot.occluded;
        else {
          occluded = sp.gain > 0 && this.blocked(w.x, w.y, w.z, sp.dist);
          if (slot) {
            slot.occluded = occluded;
            slot.occludedAt = t + OCCLUSION_RECHECK;
          }
        }
        if (occluded) sp = this.spatialAt(w.x, w.y, w.z, true);
        gain = sp.gain;
        pan = sp.pan;
        cutoff = sp.cutoff;
      }
      const target = w.gain * gain;
      if (slot && slot.id !== w.id) {
        this.stopLoop(w.key);
        slot = undefined;
      }
      if (!slot) {
        if (target < 0.01) continue;
        const s = this.startLoop(w.id, ac);
        if (!s) continue;
        slot = s;
        slot.occluded = occluded;
        slot.occludedAt = t + OCCLUSION_RECHECK;
        this.loops.set(w.key, slot);
      }
      keep.add(w.key);
      if (this.onPositional && w.hasPos && target >= 0.02) this.onPositional(w.id, this.bank?.get(w.id)?.category ?? '', w.x, w.y, w.z, target);
      // quick to fall (a stopping robot goes quiet at once), a little slower to rise; a param is
      // re-targeted only when its value moves, so the automation timelines stay short
      if (Math.abs(target - slot.gain) > 0.002 + slot.gain * 0.02) {
        slot.g.gain.setTargetAtTime(target, t, target < slot.gain ? 0.06 : 0.12);
        slot.gain = target;
      }
      if (Math.abs(w.rate - slot.rate) > 0.005) {
        slot.src.playbackRate.setTargetAtTime(w.rate, t, 0.08);
        slot.rate = w.rate;
      }
      if (Math.abs(pan - slot.pan_) > 0.02) {
        slot.pan.pan.setTargetAtTime(pan, t, 0.05);
        slot.pan_ = pan;
      }
      if (Math.abs(cutoff - slot.cutoff) > slot.cutoff * 0.03) {
        slot.lp.frequency.setTargetAtTime(cutoff, t, 0.05);
        slot.cutoff = cutoff;
      }
    }
    for (const key of this.loops.keys()) if (!keep.has(key)) this.stopLoop(key);
  }

  private startLoop(id: string, ac: AudioContext): LoopSlot | null {
    const e = this.bank?.get(id);
    if (!e || !this.sfxBus) return null;
    const s = e.samples[0]!;
    const src = ac.createBufferSource();
    src.buffer = s.buffer;
    src.loop = true;
    src.loopStart = s.loopStart;
    src.loopEnd = s.loopEnd;
    const g = ac.createGain();
    g.gain.value = 0;
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = OPEN_CUTOFF;
    const pan = ac.createStereoPanner();
    src.connect(g).connect(lp).connect(pan).connect(this.sfxBus);
    // start somewhere inside the loop, so two robots on the same loop do not phase
    src.start(ac.currentTime + 0.003, s.loopStart + Math.random() * Math.max(0, s.loopEnd - s.loopStart - 0.05));
    return { id, src, g, pan, lp, gain: 0, rate: 1, pan_: 0, cutoff: OPEN_CUTOFF, occluded: false, occludedAt: 0 };
  }

  private stopLoop(key: string, fade = 0.12): void {
    const slot = this.loops.get(key);
    if (!slot || !this.ctx) return;
    this.loops.delete(key);
    const t = this.ctx.currentTime;
    slot.g.gain.cancelScheduledValues(t);
    slot.g.gain.setValueAtTime(slot.g.gain.value, t);
    slot.g.gain.linearRampToValueAtTime(0, t + fade);
    try {
      slot.src.stop(t + fade + 0.02);
    } catch {
      /* already stopped */
    }
    slot.src.onended = (): void => {
      slot.g.disconnect();
    };
  }

  private stopLoops(): void {
    for (const key of [...this.loops.keys()]) this.stopLoop(key);
    this.flames.clear();
  }

  // ------------------------------------------------------------------ UI

  /** Theme controls (.by-btn, .by-tab, .by-tile, .by-toggle) click and hover by themselves. */
  private uiListeners: [string, (ev: Event) => void][] = [];

  private installUiSounds(): void {
    const SEL = '.by-btn, .by-tab, .by-tile, .by-toggle';
    const on = (type: string, fn: (ev: Event) => void): void => {
      document.addEventListener(type, fn, true);
      this.uiListeners.push([type, fn]);
    };
    on(
      'pointerover',
      (ev) => {
        const el = (ev.target as Element | null)?.closest?.(SEL) ?? null;
        if (el === this.hoverEl) return;
        this.hoverEl = el;
        if (el && !(el as HTMLButtonElement).disabled && !el.classList.contains('is-locked')) this.play('uiHover', { kind: 'ui', menu: true, gain: 0.7, minInterval: 0.06 });
      },
    );
    on(
      'pointerdown',
      (ev) => {
        const el = (ev.target as Element | null)?.closest?.(SEL);
        if (!el) return;
        this.ensure();
        const menu = { priority: true, kind: 'ui', menu: true } as const;
        if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('is-locked')) this.play('uiError', menu);
        else if (el.classList.contains('by-btn--battle')) this.play('uiConfirm', menu);
        else this.play('uiClick', menu);
      },
    );
  }

  dispose(): void {
    for (const [type, fn] of this.uiListeners) document.removeEventListener(type, fn, true);
    this.uiListeners = [];
    this.mix.dispose();
    this.stopLoops();
    this.music?.dispose();
    if (this.engineWatch !== null) clearInterval(this.engineWatch);
    void this.ctx?.close();
    if (Sfx.instance === this) Sfx.instance = null;
  }
}
