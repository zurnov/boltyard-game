// Issue #76 (and #75's frame-rate limit): the Display settings — field of view, brightness,
// vignette, frame-rate limit — and the FOV geometry behind them. Pure, no DOM. Expected values
// are worked by hand from tan(h/2) = tan(v/2) · aspect.
import { describe, expect, it } from 'vitest';
import { horizontalFov, verticalFov, zoomFovFor } from '../src/shared/cameraRig';
import { capFps, DISPLAY_DEFAULTS, exposureScale, FOV_MAX, FOV_MIN, fovLabel, normalizeDisplayPrefs, vignetteAmount } from '../src/client/profile/displayPrefs';
import { defaultSettings, normalizeSettings } from '../src/client/profile/model';

describe('field of view: vertical and horizontal', () => {
  it('62° vertical is 93.8° horizontal at 16:9, 75° is 107.5°; and back', () => {
    // tan 31° = 0.60086, × 16/9 = 1.06820, atan = 46.89° → 93.78°
    expect(horizontalFov(62, 16 / 9)).toBeCloseTo(93.78, 2);
    // tan 37.5° = 0.76733, × 16/9 = 1.36414, atan = 53.76° → 107.51°
    expect(horizontalFov(75, 16 / 9)).toBeCloseTo(107.51, 2);
    expect(verticalFov(93.78, 16 / 9)).toBeCloseTo(62, 2);
    expect(verticalFov(90, 1)).toBeCloseTo(90, 6);
  });

  it('the menu shows the horizontal angle at 16:9', () => {
    expect(fovLabel(62)).toBe('94°');
    expect(fovLabel(75)).toBe('108°');
  });

  it('the zoom keeps its magnification at any field of view', () => {
    expect(zoomFovFor(36, 62)).toBeCloseTo(36, 6);
    // tan 18° = 0.32492 × (tan 37.5° / tan 31° = 1.27705) = 0.41494, atan = 22.54° → 45.07°
    expect(zoomFovFor(36, 75)).toBeCloseTo(45.07, 2);
    const mag = (base: number, zoom: number): number => Math.tan((base * Math.PI) / 360) / Math.tan((zoom * Math.PI) / 360);
    expect(mag(75, zoomFovFor(36, 75))).toBeCloseTo(mag(62, 36), 6);
  });
});

describe('display preferences', () => {
  it('the defaults are today\'s picture: 62° FOV, no brightness change, vignette on, no frame-rate limit', () => {
    expect(DISPLAY_DEFAULTS).toEqual({ fov: 62, brightness: 0, vignette: true, frameCap: 'display' });
    expect(defaultSettings()).toMatchObject(DISPLAY_DEFAULTS);
    expect(exposureScale(0)).toBe(1);
    expect(vignetteAmount(true, 0.2)).toBe(0.2);
    expect(capFps('display')).toBeNull();
  });

  it('brightness is an exposure offset: −50 % halves it, +50 % is 1.5×; vignette off is none at all', () => {
    expect(exposureScale(-0.5)).toBe(0.5);
    expect(exposureScale(0.5)).toBe(1.5);
    expect(vignetteAmount(false, 0.3)).toBe(0);
  });

  it('the frame-rate limit offers the display rate, 120, 60 and 30', () => {
    expect((['display', '120', '60', '30'] as const).map((c) => capFps(c))).toEqual([null, 120, 60, 30]);
  });

  it('stored values are repaired: clamped to the ranges, unknown limits and non-numbers back to the defaults', () => {
    expect(normalizeDisplayPrefs({ fov: 90, brightness: -2, vignette: false, frameCap: '30' })).toEqual({ fov: FOV_MAX, brightness: -0.5, vignette: false, frameCap: '30' });
    expect(normalizeDisplayPrefs({ fov: 10, brightness: 2 })).toMatchObject({ fov: FOV_MIN, brightness: 0.5 });
    expect(normalizeDisplayPrefs({ fov: 'wide', brightness: Number.NaN, vignette: 'yes', frameCap: '240' })).toEqual(DISPLAY_DEFAULTS);
    // a save from before these settings gets the defaults
    const s = normalizeSettings({ quality: 'high', settingsVersion: 3 });
    expect(s).toMatchObject(DISPLAY_DEFAULTS);
    expect(normalizeSettings({ fov: 70.4, settingsVersion: 3 }).fov).toBe(70);
  });
});
