// The sound mix model (issue #62): the player's volumes, mono and "Sound when the game is in the
// background" turned into the gains of the four buses (master, effects, music, menu sounds).
// busGains is pure; MixControl follows the page in and out of the background (through a
// FocusSource) and drives a MixOutput, which Sfx.ts implements on its GainNodes and the music.

import { BACKGROUND_SOUNDS, type BackgroundSound } from '../profile/audioPrefs';
import { BACKGROUND_LOOK_AHEAD, LOOK_AHEAD } from './sequencer';

export interface MixPrefs {
  master: number;
  /** Effects: battle sounds and alerts. */
  sfx: number;
  music: number;
  /** Menu sounds: clicks and hovers on controls (the purchase and upgrade stingers are effects). */
  ui: number;
  /** Every sound in the middle (no left/right), the front/back darkening kept. */
  mono: boolean;
  background: BackgroundSound;
}

/** What the mix depends on besides the settings. */
export interface MixState {
  /** The tab is hidden or the window has lost focus. */
  background: boolean;
  /** A single-player battle is paused. */
  paused: boolean;
}

export interface BusGains {
  master: number;
  sfx: number;
  music: number;
  ui: number;
}

/** Music sits clearly under the effects: its bus runs at this share of the music volume. */
export const MUSIC_SCALE = 0.4;
/** The music's share while a single-player battle is paused. */
export const PAUSE_DUCK = 0.12;
/** The master's share in the background with "Quieter" (about −12 dB). */
export const QUIETER = 0.25;

/** The settings' defaults (profile/model.ts defaultSettings holds the same numbers). */
export const DEFAULT_MIX: MixPrefs = { master: 0.8, sfx: 0.8, music: 0.6, ui: 0.8, mono: false, background: 'mute' };

/** The master's share in the background for each choice. */
export function backgroundShare(b: BackgroundSound): number {
  return b === 'mute' ? 0 : b === 'quieter' ? QUIETER : 1;
}

/** The four bus gains for these settings and this state. */
export function busGains(p: MixPrefs, s: MixState): BusGains {
  return {
    master: p.master * (s.background ? backgroundShare(p.background) : 1),
    sfx: p.sfx,
    music: p.music * MUSIC_SCALE * (s.paused ? PAUSE_DUCK : 1),
    ui: p.ui,
  };
}

// ------------------------------------------------------------------ the game in the background

/** Whether the game is in the background, and a way to hear when that changes. */
export interface FocusSource {
  isBackground(): boolean;
  onChange(fn: () => void): () => void;
}

/** What MixControl drives: the bus gains (ramped over `seconds`) and the music's step clock. */
export interface MixOutput {
  setGains(g: BusGains, seconds: number): void;
  /** Held: the music schedules nothing (sequencer.ts). */
  setMusic(held: boolean, lookAhead: number): void;
}

/** Ramp times (s): the background fade (the tab is silent within 0.3 s), a volume slider, the pause duck. */
export const BACKGROUND_FADE = 0.2;
const VOLUME_FADE = 0.05;
const PAUSE_FADE = 0.3;

const clamp01 = (x: unknown, d: number): number => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : d);

/**
 * The mix as it is now: the settings, the single-player pause and the background state (from a
 * FocusSource), pushed to a MixOutput whenever any of them changes. In the background with
 * "Mute", the master fades out, the music holds (a background tab's starved timers would play it
 * in fragments) and `silent` tells Sfx to start no new sounds; back in front, the master fades in
 * and the music restarts at a bar.
 */
export class MixControl {
  private p: MixPrefs = { ...DEFAULT_MIX };
  private paused = false;
  private background: boolean;
  private out: MixOutput | null = null;
  private readonly off: () => void;

  constructor(private readonly source: FocusSource) {
    this.background = source.isBackground();
    this.off = source.onChange(() => {
      const bg = this.source.isBackground();
      if (bg === this.background) return;
      this.background = bg;
      this.push(BACKGROUND_FADE);
    });
  }

  get prefs(): Readonly<MixPrefs> {
    return this.p;
  }

  /** In the background with nothing to hear: new sounds are not started. */
  get silent(): boolean {
    return this.background && backgroundShare(this.p.background) === 0;
  }

  get gains(): BusGains {
    return busGains(this.p, { background: this.background, paused: this.paused });
  }

  /** Starts driving the audio graph (made after the first user gesture): set at once. */
  connect(out: MixOutput): void {
    this.out = out;
    this.push(0);
  }

  set(v: Partial<MixPrefs>): void {
    const p = this.p;
    this.p = {
      master: clamp01(v.master, p.master),
      sfx: clamp01(v.sfx, p.sfx),
      music: clamp01(v.music, p.music),
      ui: clamp01(v.ui, p.ui),
      mono: typeof v.mono === 'boolean' ? v.mono : p.mono,
      background: v.background !== undefined && BACKGROUND_SOUNDS.includes(v.background) ? v.background : p.background,
    };
    this.push(VOLUME_FADE);
  }

  setPaused(on: boolean): void {
    if (on === this.paused) return;
    this.paused = on;
    this.push(PAUSE_FADE);
  }

  dispose(): void {
    this.off();
    this.out = null;
  }

  private push(seconds: number): void {
    if (!this.out) return;
    this.out.setGains(this.gains, seconds);
    this.out.setMusic(this.silent, this.background ? BACKGROUND_LOOK_AHEAD : LOOK_AHEAD);
  }
}
