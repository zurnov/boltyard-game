// Issue #61: accessibility settings (src/client/profile/accessPrefs.ts): hold-or-toggle input
// modes, camera shake, recoil kick and reduced motion. Pure; stored per device in the profile's
// settings (`settings.access`).

import { describe, expect, it } from 'vitest';
import { defaultAccessPrefs, effectiveShake, normalizeAccessPrefs, reducedMotionOn } from '../src/client/profile/accessPrefs';
import { defaultSettings, normalizeSettings } from '../src/client/profile/model';

describe('accessibility prefs (#61)', () => {
  it('defaults keep today\'s controls: sprint, scoreboard and interact held, zoom toggled, full shake, recoil kick on, motion follows the OS', () => {
    expect(defaultAccessPrefs()).toEqual({ sprint: 'hold', zoom: 'toggle', scoreboard: 'hold', interact: 'hold', shake: 1, recoilKick: true, reducedMotion: 'auto' });
    expect(defaultSettings().access).toEqual(defaultAccessPrefs());
  });

  it('a save from before #61 gets the defaults; bad values are repaired one by one', () => {
    expect(normalizeSettings({ sensitivity: 1 }).access).toEqual(defaultAccessPrefs());
    const p = normalizeAccessPrefs({ sprint: 'toggle', zoom: 'sideways', scoreboard: 'toggle', interact: 'latch', shake: 7, recoilKick: 'yes', reducedMotion: 'on' });
    expect(p).toEqual({ sprint: 'toggle', zoom: 'toggle', scoreboard: 'toggle', interact: 'latch', shake: 1, recoilKick: true, reducedMotion: 'on' });
    expect(normalizeAccessPrefs({ shake: -1 }).shake).toBe(0);
    expect(normalizeAccessPrefs({ shake: Number.NaN }).shake).toBe(1);
    expect(normalizeAccessPrefs({ zoom: 'hold', recoilKick: false }).zoom).toBe('hold');
    expect(normalizeAccessPrefs({ recoilKick: false }).recoilKick).toBe(false);
    expect(normalizeAccessPrefs('junk')).toEqual(defaultAccessPrefs());
  });

  it('reduced motion: Auto follows the OS preference, On and Off override it', () => {
    const p = defaultAccessPrefs();
    expect(reducedMotionOn(p, true)).toBe(true);
    expect(reducedMotionOn(p, false)).toBe(false);
    expect(reducedMotionOn({ ...p, reducedMotion: 'on' }, false)).toBe(true);
    expect(reducedMotionOn({ ...p, reducedMotion: 'off' }, true)).toBe(false);
  });

  it('camera shake: the slider scales it, reduced motion halves it', () => {
    const p = defaultAccessPrefs();
    expect(effectiveShake(p, false)).toBe(1);
    expect(effectiveShake({ ...p, shake: 0.4 }, false)).toBeCloseTo(0.4);
    expect(effectiveShake({ ...p, shake: 0.4 }, true)).toBeCloseTo(0.2);
    expect(effectiveShake({ ...p, reducedMotion: 'on' }, false)).toBe(0.5);
    expect(effectiveShake({ ...p, shake: 0 }, true)).toBe(0);
  });
});
