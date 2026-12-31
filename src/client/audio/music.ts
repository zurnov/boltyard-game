// Simple generative music: a look-ahead step sequencer that writes notes into a bus.
//  garage — 88 bpm, warm electric-piano chords (I–vi–IV–V style loop), round bass, brushed
//           shaker, occasional pentatonic melody notes. Cosy workshop.
//  battle — 126 bpm, driving filtered-saw bass on eighths, kick/snare/hat, minor-pentatonic
//           riff stabs that vary every 4 bars. Punchy but sits under the effects.
// Patterns are chosen from a seeded random so loops vary but stay musical. The step clock is
// sequencer.ts (issue #62).

import { Sequencer, type Timers } from './sequencer';

const browserTimers: Timers = {
  every(fn, ms) {
    const id = window.setInterval(fn, ms);
    return () => window.clearInterval(id);
  },
};

export type MusicTrack = 'garage' | 'battle';

const midi = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);

interface TrackDef {
  bpm: number;
  chords: number[][]; // midi notes per bar
  bass: number[]; // root midi per bar
  scale: number[];
}

const TRACKS: Record<MusicTrack, TrackDef> = {
  garage: {
    bpm: 88,
    chords: [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65]],
    bass: [36, 33, 29, 31],
    scale: [72, 74, 76, 79, 81, 84],
  },
  battle: {
    bpm: 126,
    chords: [[57, 60, 64], [53, 57, 60], [55, 59, 62], [52, 55, 59]],
    bass: [33, 29, 31, 28],
    scale: [69, 72, 74, 76, 79, 81],
  },
};

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
/** Two seconds of deterministic white noise per context (hi-hats, snares). */
function noiseBuffer(ac: BaseAudioContext): AudioBuffer {
  let b = noiseCache.get(ac);
  if (b) return b;
  const len = Math.floor(ac.sampleRate * 2);
  b = ac.createBuffer(1, len, ac.sampleRate);
  const d = b.getChannelData(0);
  let s = 22222;
  for (let i = 0; i < len; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    d[i] = (s / 0x7fffffff) * 2 - 1;
  }
  noiseCache.set(ac, b);
  return b;
}

export class Music {
  private ac: AudioContext;
  private out: GainNode;
  private track: MusicTrack | null = null;
  private trackGain: GainNode | null = null;
  /** The step clock (issue #62: held in the background, restarted at a bar on return). */
  private seq: Sequencer;
  private seed = 1;

  constructor(ac: AudioContext, out: AudioNode, timers: Timers = browserTimers) {
    this.ac = ac;
    this.out = ac.createGain();
    this.out.gain.value = 1;
    this.out.connect(out);
    this.seq = new Sequencer(
      () => this.ac.currentTime,
      timers,
      (step, t, s16) => {
        if (this.track && this.trackGain) this.playStep(TRACKS[this.track], step, t, s16);
      },
    );
  }

  /**
   * Issue #62: held, the music schedules nothing (the game is muted in the background, where
   * starved timers would play it in fragments); released, it restarts at a bar. The look-ahead
   * is longer in a background tab whose sound is kept.
   */
  hold(held: boolean, lookAhead: number): void {
    this.seq.setLookAhead(lookAhead);
    this.seq.setHeld(held);
  }

  get current(): MusicTrack | null {
    return this.track;
  }

  play(track: MusicTrack | null): void {
    if (track === this.track) return;
    const now = this.ac.currentTime;
    if (this.trackGain) {
      const g = this.trackGain;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(g.gain.value, now);
      g.gain.linearRampToValueAtTime(0, now + 1.2);
      setTimeout(() => g.disconnect(), 1500);
    }
    this.track = track;
    this.trackGain = null;
    if (!track) return this.seq.stop();
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(1, now + 1.5);
    g.connect(this.out);
    this.trackGain = g;
    this.seed = (Date.now() & 0xffff) + 1;
    this.seq.start(TRACKS[track].bpm);
  }

  stop(): void {
    this.play(null);
  }

  private rand(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  private playStep(def: TrackDef, step: number, t: number, s16: number): void {
    const out = this.trackGain!;
    const bar = Math.floor(step / 16) % def.chords.length;
    const pos = step % 16;
    const chord = def.chords[bar]!;
    if (this.track === 'garage') {
      if (pos === 0 || (pos === 10 && this.rand() < 0.6)) for (const n of chord) this.epiano(out, midi(n), t, s16 * (pos === 0 ? 10 : 6), 0.05);
      if (pos === 0 || pos === 8 || (pos === 14 && this.rand() < 0.4)) this.bass(out, midi(def.bass[bar]! + (pos === 14 ? 7 : 0)), t, s16 * 3, 0.16, 500);
      if (pos % 2 === 0) this.shaker(out, t, pos % 4 === 2 ? 0.05 : 0.025);
      if (pos % 4 === 0 && this.rand() < 0.3) this.epiano(out, midi(def.scale[Math.floor(this.rand() * def.scale.length)]!), t, s16 * 4, 0.045);
    } else {
      if (pos % 2 === 0) this.bass(out, midi(def.bass[bar]! + (pos === 6 || pos === 14 ? 12 : 0)), t, s16 * 1.6, 0.13, 900);
      if (pos === 0 || pos === 8 || (pos === 11 && this.rand() < 0.5)) this.kick(out, t);
      if (pos === 4 || pos === 12) this.snare(out, t);
      if (pos % 2 === 1) this.shaker(out, t, 0.03);
      const phrase = Math.floor(step / 64);
      if ((pos === 0 || pos === 3 || pos === 6 || (pos === 10 && phrase % 2 === 1)) && bar % 2 === 0) {
        for (const n of chord) this.stab(out, midi(n + 12), t, s16 * 1.5, 0.035);
      }
      if (phrase % 2 === 1 && pos % 4 === 2 && this.rand() < 0.5) this.stab(out, midi(def.scale[Math.floor(this.rand() * def.scale.length)]!), t, s16 * 2, 0.04);
    }
  }

  private envGain(t: number, a: number, peak: number, d: number): GainNode {
    const g = this.ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    g.gain.linearRampToValueAtTime(0, t + a + d + 0.02);
    return g;
  }

  private epiano(out: AudioNode, f: number, t: number, d: number, peak: number): void {
    const g = this.envGain(t, 0.01, peak, d);
    const a = this.ac.createOscillator();
    a.type = 'sine';
    a.frequency.value = f;
    const b = this.ac.createOscillator();
    b.type = 'triangle';
    b.frequency.value = f * 2.001;
    const bg = this.ac.createGain();
    bg.gain.value = 0.25;
    a.connect(g);
    b.connect(bg).connect(g);
    g.connect(out);
    for (const o of [a, b]) {
      o.start(t);
      o.stop(t + d + 0.1);
    }
  }

  private bass(out: AudioNode, f: number, t: number, d: number, peak: number, cutoff: number): void {
    const g = this.envGain(t, 0.008, peak, d);
    const o = this.ac.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = f;
    const lp = this.ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(cutoff * 1.8, t);
    lp.frequency.exponentialRampToValueAtTime(cutoff * 0.5, t + d);
    lp.Q.value = 2;
    o.connect(lp).connect(g).connect(out);
    o.start(t);
    o.stop(t + d + 0.1);
  }

  private stab(out: AudioNode, f: number, t: number, d: number, peak: number): void {
    const g = this.envGain(t, 0.005, peak, d);
    const o = this.ac.createOscillator();
    o.type = 'square';
    o.frequency.value = f;
    const lp = this.ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2200;
    o.connect(lp).connect(g).connect(out);
    o.start(t);
    o.stop(t + d + 0.1);
  }

  private kick(out: AudioNode, t: number): void {
    const g = this.envGain(t, 0.003, 0.32, 0.22);
    const o = this.ac.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.18);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.3);
  }

  private snare(out: AudioNode, t: number): void {
    const n = this.ac.createBufferSource();
    n.buffer = noiseBuffer(this.ac);
    const bp = this.ac.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    bp.Q.value = 0.7;
    const g = this.envGain(t, 0.002, 0.14, 0.16);
    n.connect(bp).connect(g).connect(out);
    n.start(t, Math.random());
    n.stop(t + 0.25);
    const o = this.ac.createOscillator();
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.08);
    const og = this.envGain(t, 0.002, 0.08, 0.08);
    o.connect(og).connect(out);
    o.start(t);
    o.stop(t + 0.15);
  }

  private shaker(out: AudioNode, t: number, peak: number): void {
    const n = this.ac.createBufferSource();
    n.buffer = noiseBuffer(this.ac);
    const hp = this.ac.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7000;
    const g = this.envGain(t, 0.004, peak, 0.05);
    n.connect(hp).connect(g).connect(out);
    n.start(t, Math.random());
    n.stop(t + 0.1);
  }

  dispose(): void {
    this.play(null);
    this.out.disconnect();
  }
}
