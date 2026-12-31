// Right-stick feel (owner report 2026-11-15: "a tiny movement is not received", "stutters").
// Measured with scripts/pad-feel.mjs: under #60/#67's defaults (inner deadzone 0.12, x² curve) a
// 0.2 push turned 1.9°/s and a 0.15 push 0.3°/s. The new defaults: a smaller inner deadzone, a
// curve with a linear share so its slope past the deadzone is never zero, and a yaw-only turn
// acceleration at full tilt (TurnRamp) so the gentle low end does not make turning around slow.

import { describe, expect, it } from 'vitest';
import { DEFAULT_PAD_LAYOUT, DEFAULT_PAD_TUNING, lookCurve, lookDelta, readPad, TurnRamp, type PadTuning } from '../src/client/padMapping';
import { defaultPadPrefs, normalizePadPrefs, padTuneOverride, padTuning, PAD_RANGES, type PadPrefs } from '../src/client/profile/padPrefs';
import { normalizeSettings, SETTINGS_VERSION } from '../src/client/profile/model';
import { fakePad } from './fakePad';

const T = DEFAULT_PAD_TUNING;
const DEG = Math.PI / 180;
/** Yaw rate (°/s, + = right) of a raw right-stick push `x` through the full read path. */
const rateAt = (x: number, t: PadTuning = T): number => {
  const s = readPad(fakePad({ axes: [0, 0, x, 0] }), new Set(), DEFAULT_PAD_LAYOUT, t);
  return -lookDelta(s.look, t, 1)[0] / DEG;
};
const prefs = (o: Partial<PadPrefs> = {}): PadPrefs => ({ ...defaultPadPrefs(), ...o });

describe('fine aim: a tiny push turns the view', () => {
  it('a 0.15 push turns at least 4°/s and a 0.2 push at least 8°/s (they were 0.3 and 1.9)', () => {
    expect(rateAt(0.15)).toBeGreaterThan(4);
    expect(rateAt(0.2)).toBeGreaterThan(8);
    // and still fine: well under a tenth of the full rate
    expect(rateAt(0.2)).toBeLessThan(0.1 * T.yawRateDeg);
  });

  it('the turn rate grows steadily with the push: no dead step, no jump', () => {
    let last = 0;
    for (let x = T.lookInner + 0.01; x <= T.lookOuter; x += 0.01) {
      const r = rateAt(x);
      expect(r).toBeGreaterThan(last);
      // never more than 6°/s more per 1 % of stick anywhere (x² at 200°/s reached ~4.6; this curve ~4)
      expect(r - last).toBeLessThan(6);
      last = r;
    }
  });

  it('a new pad resting off centre (measured up to 0.065) does not turn', () => {
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
      expect(readPad(fakePad({ axes: [0, 0, 0.065 * Math.cos(a), 0.065 * Math.sin(a)] }), new Set(), DEFAULT_PAD_LAYOUT, T).look).toEqual([0, 0]);
    }
  });
});

describe('look response curve', () => {
  it('has a linear share: out = s·m + (1 − s)·m^e, 0 at 0 and 1 at 1', () => {
    expect(lookCurve(0, T)).toBe(0);
    expect(lookCurve(1, T)).toBeCloseTo(1, 12);
    const t = { ...T, lookLinear: 0.25, lookExponent: 2 };
    expect(lookCurve(0.5, t)).toBeCloseTo(0.25 * 0.5 + 0.75 * 0.25, 12);
    // its slope at the deadzone edge is the linear share, never 0
    expect(lookCurve(0.001, t) / 0.001).toBeCloseTo(0.25, 2);
  });

  it('the curve setting: precision (default), linear, exponential (the old x²), custom', () => {
    const half = (o: Partial<PadPrefs>): number => lookCurve(0.5, padTuning(prefs(o)));
    expect(defaultPadPrefs().curve).toBe('precision');
    expect(half({ curve: 'precision' })).toBeCloseTo(0.3125, 9);
    expect(half({ curve: 'linear' })).toBeCloseTo(0.5, 9);
    expect(half({ curve: 'exponential' })).toBeCloseTo(0.25, 9);
    expect(half({ curve: 'custom', exponent: 3, linearShare: 0 })).toBeCloseTo(0.125, 9);
    expect(half({ curve: 'custom', exponent: 3, linearShare: 0.5 })).toBeCloseTo(0.5 * 0.5 + 0.5 * 0.125, 9);
    // the custom numbers only count with the custom curve
    expect(half({ curve: 'linear', exponent: 3, linearShare: 0 })).toBeCloseTo(0.5, 9);
  });
});

describe('turn acceleration at full tilt (yaw only)', () => {
  const t = { ...T, turnAccelDeg: 160, turnAccelDelay: 0.1, turnAccelRamp: 0.25 };
  /** Hold `m` for `secs` at 120 Hz; the extra yaw rate (°/s) of the last frame. */
  const hold = (r: TurnRamp, m: number, secs: number, tt: PadTuning = t, allowed = true): number => {
    let e = 0;
    for (let i = 0; i < Math.round(secs * 120); i++) e = r.step(m, 1 / 120, tt, allowed);
    return e;
  };

  it('nothing extra in the delay, then a linear ramp to the full extra rate', () => {
    const r = new TurnRamp();
    expect(hold(r, 1, 0.1)).toBeCloseTo(0, 6);
    expect(hold(r, 1, 0.125)).toBeCloseTo(80, 6); // halfway up the 0.25 s ramp
    expect(hold(r, 1, 0.5)).toBeCloseTo(160, 9);
  });

  it('only near full tilt: starts from 0.95 of the stick, holds down to 0.9, gone below it', () => {
    const r = new TurnRamp();
    expect(hold(r, 0.94, 1)).toBe(0);
    expect(hold(r, 0.96, 1)).toBeCloseTo(160, 9);
    expect(hold(r, 0.92, 0.1)).toBeCloseTo(160, 9); // a thumb wobbling under 0.95 keeps it
    expect(hold(r, 0.85, 1 / 120)).toBe(0);
    expect(hold(r, 0.96, 0.05)).toBe(0); // and it starts over from the delay
  });

  it('never while zoomed or switched off; never at rest', () => {
    expect(hold(new TurnRamp(), 1, 1, t, false)).toBe(0);
    expect(hold(new TurnRamp(), 1, 1, { ...t, turnAccelDeg: 0 })).toBe(0);
    const r = new TurnRamp();
    hold(r, 1, 1);
    expect(hold(r, 0, 1 / 120)).toBe(0);
  });

  it('adds to the yaw rate only, in the stick direction: pitch and a stick at rest are untouched', () => {
    const [dyaw, dpitch] = lookDelta([1, 0], t, 1, 160);
    expect(dyaw).toBeCloseTo(-(t.yawRateDeg + 160) * DEG, 9);
    expect(dpitch).toBe(0);
    expect(lookDelta([0, -1], t, 1, 160)[1]).toBeCloseTo(t.pitchRateDeg * DEG, 9);
    expect(lookDelta([0, -1], t, 1, 160)[0]).toBe(0);
    expect(lookDelta([0, 0], t, 1, 160)).toEqual([0, 0]);
  });

  it('is on by default: +160°/s after 0.1 s, full in 0.35 s; Settings can switch it off or change it', () => {
    expect(T.turnAccelDeg).toBe(160);
    expect(T.turnAccelDelay).toBeCloseTo(0.1, 9);
    expect(T.turnAccelRamp).toBeCloseTo(0.25, 9);
    expect(padTuning(prefs({ turnAccel: false })).turnAccelDeg).toBe(0);
    expect(padTuning(prefs({ turnAccelExtra: 240, turnAccelRamp: 0.5 }))).toMatchObject({ turnAccelDeg: 240, turnAccelRamp: 0.5 });
  });
});

describe('the new settings are stored and repaired', () => {
  it('defaults: tuning equals DEFAULT_PAD_TUNING', () => {
    expect(padTuning(defaultPadPrefs())).toEqual({ ...DEFAULT_PAD_TUNING });
  });

  it('a save from before has every new setting at its default; nonsense falls back; numbers clamp', () => {
    expect(normalizePadPrefs({ sprint: 'hold' })).toEqual({ ...defaultPadPrefs(), sprint: 'hold' });
    const p = normalizePadPrefs({ turnAccel: 'yes', turnAccelExtra: 9999, turnAccelRamp: -1, linearShare: 'x', curve: 'precision' });
    expect(p.turnAccel).toBe(true);
    expect(p.turnAccelExtra).toBe(PAD_RANGES.turnAccelExtra.max);
    expect(p.turnAccelRamp).toBe(PAD_RANGES.turnAccelRamp.min);
    expect(p.linearShare).toBe(defaultPadPrefs().linearShare);
    expect(p.curve).toBe('precision');
  });
});

describe('saves from before the new look defaults (settings version < 5)', () => {
  const OLD = { curve: 'exponential', lookInner: 0.12, lookOuter: 0.95, pitchRate: 140 };

  it('a stored old default becomes the new default, value by value; chosen values stay', () => {
    const s = normalizeSettings({ settingsVersion: 4, pad: { ...OLD, yawRate: 260, sprint: 'hold' } });
    expect(s.pad).toMatchObject({ curve: 'precision', lookInner: 0.08, lookOuter: 0.92, pitchRate: 150, yawRate: 260, sprint: 'hold' });
    const chosen = normalizeSettings({ settingsVersion: 4, pad: { curve: 'linear', lookInner: 0.2, lookOuter: 0.9, pitchRate: 100 } });
    expect(chosen.pad).toMatchObject({ curve: 'linear', lookInner: 0.2, lookOuter: 0.9, pitchRate: 100 });
  });

  it('from version 5 on, the old numbers are the player choosing them', () => {
    expect(SETTINGS_VERSION).toBeGreaterThanOrEqual(5);
    expect(normalizeSettings({ settingsVersion: 5, pad: OLD }).pad).toMatchObject(OLD);
  });
});

describe('?padtune= quick experiments', () => {
  it('overrides the named settings for this page, clamped like stored ones', () => {
    const p = padTuneOverride(defaultPadPrefs(), '?quick=1&padtune=inner:0.05,outer:0.9,curve:custom,exp:1.6,lin:0.3,yaw:260,pitch:170,accel:0,extra:220,ramp:0.4');
    expect(p).toMatchObject({ lookInner: 0.05, lookOuter: 0.9, curve: 'custom', exponent: 1.6, linearShare: 0.3, yawRate: 260, pitchRate: 170, turnAccel: false, turnAccelExtra: 220, turnAccelRamp: 0.4 });
    expect(padTuneOverride(defaultPadPrefs(), '?padtune=yaw:99999').yawRate).toBe(PAD_RANGES.yawRate.max);
  });

  it('without the parameter, or with junk in it, the settings are unchanged', () => {
    const d = defaultPadPrefs();
    expect(padTuneOverride(d, '?quick=1')).toEqual(d);
    expect(padTuneOverride(d, '?padtune=bogus:1,yaw:abc,,:')).toEqual(d);
  });
});
