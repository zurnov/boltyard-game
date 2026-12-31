// Issue #67: the mouse aim settings (src/client/profile/aimPrefs.ts): raw input, zoomed
// sensitivity, invert X and the DPI of the cm-per-360° readout, plus the wider sensitivity range.

import { describe, expect, it } from 'vitest';
import { AIM_RANGES, defaultAimPrefs, normalizeAimPrefs, normalizeSensitivity } from '../src/client/profile/aimPrefs';
import { defaultSettings, normalizeSettings } from '../src/client/profile/model';

describe('mouse aim settings (#67)', () => {
  it('defaults: raw input on, zoomed 0.6 (the old fixed zoom), no invert X; old saves get them', () => {
    expect(defaultAimPrefs()).toEqual({ rawInput: true, zoomSens: 0.6, invertX: false, dpi: 800 });
    expect(defaultSettings().aim).toEqual(defaultAimPrefs());
    expect(normalizeSettings({ sensitivity: 1 }).aim).toEqual(defaultAimPrefs());
  });

  it('sensitivity goes from 0.05 to 5; a stored value outside is clamped, nonsense gets the default', () => {
    expect(AIM_RANGES.sensitivity.min).toBe(0.05);
    expect(AIM_RANGES.sensitivity.max).toBe(5);
    expect(normalizeSensitivity(0.01)).toBe(0.05);
    expect(normalizeSensitivity(9)).toBe(5);
    expect(normalizeSensitivity('fast')).toBe(defaultSettings().sensitivity);
    expect(normalizeSettings({ sensitivity: 0.07 }).sensitivity).toBe(0.07);
    expect(normalizeSettings({ sensitivity: 12 }).sensitivity).toBe(5);
  });

  it('zoomed sensitivity 0.3–1.5×, repaired value by value', () => {
    expect(normalizeAimPrefs({ zoomSens: 2, rawInput: 'no', invertX: true, dpi: -3 })).toEqual({ rawInput: true, zoomSens: 1.5, invertX: true, dpi: AIM_RANGES.dpi.min });
    expect(normalizeAimPrefs({ zoomSens: 0.1 }).zoomSens).toBe(0.3);
  });

  it('each range reaches at least half below and half above its default (XAG 107)', () => {
    const d = { ...defaultAimPrefs(), sensitivity: defaultSettings().sensitivity };
    for (const k of ['sensitivity', 'zoomSens'] as const) {
      expect(AIM_RANGES[k].min).toBeLessThanOrEqual(d[k] * 0.5 + 1e-9);
      expect(AIM_RANGES[k].max).toBeGreaterThanOrEqual(d[k] * 1.5);
    }
  });
});
