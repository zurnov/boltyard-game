// The sound mix model (issue #62, src/client/audio/volumes.ts): the player's volumes, mono and
// "Sound when the game is in the background" turned into the gains of the master, effects,
// music and menu-sound buses. Expected values are worked by hand from the settings.

import { describe, expect, it } from 'vitest';
import { busGains, DEFAULT_MIX, MixControl, type BusGains, type FocusSource, type MixPrefs } from '../src/client/audio/volumes';

const prefs = (p: Partial<MixPrefs> = {}): MixPrefs => ({ ...DEFAULT_MIX, ...p });
const front = { background: false, paused: false };

describe('busGains', () => {
  it('with the default settings gives the mix the game had before issue #62', () => {
    // master 0.8, effects 0.8, music 0.6 × 0.4 (music sits under the effects), menu sounds 0.8 (they were on the effects bus)
    const g = busGains(prefs({ master: 0.8, sfx: 0.8, music: 0.6, ui: 0.8 }), front);
    expect(g.master).toBeCloseTo(0.8, 6);
    expect(g.sfx).toBeCloseTo(0.8, 6);
    expect(g.music).toBeCloseTo(0.24, 6);
    expect(g.ui).toBeCloseTo(0.8, 6);
  });

  it('ducks the music to 12% while a single-player battle is paused', () => {
    expect(busGains(prefs({ music: 0.5 }), { background: false, paused: true }).music).toBeCloseTo(0.024, 6);
  });

  it('in the background: Mute silences the master, Quieter plays it at a quarter, Keep leaves it', () => {
    const bg = { background: true, paused: false };
    expect(busGains(prefs({ master: 0.8, background: 'mute' }), bg).master).toBe(0);
    expect(busGains(prefs({ master: 0.8, background: 'quieter' }), bg).master).toBeCloseTo(0.2, 6);
    expect(busGains(prefs({ master: 0.8, background: 'keep' }), bg).master).toBeCloseTo(0.8, 6);
  });

  it('the menu-sound volume moves only the menu bus', () => {
    const a = busGains(prefs({ ui: 1 }), front);
    const b = busGains(prefs({ ui: 0.25 }), front);
    expect(b.ui).toBeCloseTo(0.25, 6);
    expect([b.master, b.sfx, b.music]).toEqual([a.master, a.sfx, a.music]);
  });
});

/** A page whose tab can be hidden and shown by the test. */
function fakePage(background = false) {
  const fns = new Set<() => void>();
  const source: FocusSource = {
    isBackground: () => background,
    onChange(fn) {
      fns.add(fn);
      return () => fns.delete(fn);
    },
  };
  const set = (on: boolean): void => {
    background = on;
    for (const fn of fns) fn();
  };
  return { source, set, listeners: () => fns.size };
}

/** Records what the controller asks of the audio graph. */
function recorder() {
  const gains: { g: BusGains; seconds: number }[] = [];
  const music: { held: boolean; lookAhead: number }[] = [];
  const out = {
    setGains: (g: BusGains, seconds: number) => gains.push({ g, seconds }),
    setMusic: (held: boolean, lookAhead: number) => music.push({ held, lookAhead }),
  };
  return { gains, music, out };
}

describe('MixControl (the game in the background)', () => {
  it('on connect, sets the buses at once and runs the music with the normal look-ahead', () => {
    const mix = new MixControl(fakePage().source);
    const r = recorder();
    mix.connect(r.out);
    expect(r.gains.length).toBe(1);
    expect(r.gains[0]!.g.master).toBeCloseTo(0.8, 6);
    expect(r.gains[0]!.g.music).toBeCloseTo(0.24, 6);
    expect(r.gains[0]!.seconds).toBe(0);
    expect(r.music).toEqual([{ held: false, lookAhead: 0.25 }]);
    expect(mix.silent).toBe(false);
  });

  it('hiding the tab fades the master out over 0.2 s and holds the music; showing it brings both back', () => {
    const page = fakePage();
    const mix = new MixControl(page.source);
    const r = recorder();
    mix.connect(r.out);
    page.set(true);
    expect(r.gains.at(-1)!.g.master).toBe(0);
    expect(r.gains.at(-1)!.seconds).toBe(0.2);
    expect(r.music.at(-1)).toEqual({ held: true, lookAhead: 1.5 });
    expect(mix.silent).toBe(true);
    page.set(false);
    expect(r.gains.at(-1)!.g.master).toBeCloseTo(0.8, 6);
    expect(r.gains.at(-1)!.seconds).toBe(0.2);
    expect(r.music.at(-1)).toEqual({ held: false, lookAhead: 0.25 });
    expect(mix.silent).toBe(false);
  });

  it('with Keep, the background changes no level and the music plays on with the long look-ahead', () => {
    const page = fakePage();
    const mix = new MixControl(page.source);
    mix.set({ background: 'keep' });
    const r = recorder();
    mix.connect(r.out);
    page.set(true);
    expect(r.gains.at(-1)!.g.master).toBeCloseTo(0.8, 6);
    expect(r.music.at(-1)).toEqual({ held: false, lookAhead: 1.5 });
    expect(mix.silent).toBe(false);
  });

  it('with Quieter, the background plays at a quarter of the master, music included', () => {
    const mix = new MixControl(fakePage(true).source);
    mix.set({ background: 'quieter', master: 1 });
    const r = recorder();
    mix.connect(r.out);
    expect(r.gains.at(-1)!.g.master).toBeCloseTo(0.25, 6);
    expect(r.music.at(-1)!.held).toBe(false);
  });

  it('a page that starts in the background starts silent', () => {
    const mix = new MixControl(fakePage(true).source);
    const r = recorder();
    mix.connect(r.out);
    expect(r.gains[0]!.g.master).toBe(0);
    expect(r.music[0]!.held).toBe(true);
  });

  it('volume changes glide over 0.05 s; a repeated focus event changes nothing', () => {
    const page = fakePage();
    const mix = new MixControl(page.source);
    const r = recorder();
    mix.connect(r.out);
    mix.set({ music: 1 });
    expect(r.gains.at(-1)!.g.music).toBeCloseTo(0.4, 6);
    expect(r.gains.at(-1)!.seconds).toBe(0.05);
    const n = r.gains.length;
    const m = r.music.length;
    page.set(false);
    expect(r.gains.length).toBe(n);
    expect(r.music.length).toBe(m);
  });

  it('keeps volumes in 0–1 and ignores values that are not numbers', () => {
    const mix = new MixControl(fakePage().source);
    mix.set({ master: 3, sfx: Number.NaN, ui: -1 });
    expect(mix.prefs.master).toBe(1);
    expect(mix.prefs.sfx).toBe(0.8);
    expect(mix.prefs.ui).toBe(0);
  });

  it('dispose stops listening to the page', () => {
    const page = fakePage();
    const mix = new MixControl(page.source);
    expect(page.listeners()).toBe(1);
    mix.dispose();
    expect(page.listeners()).toBe(0);
  });
});
