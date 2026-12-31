// Issue #67: controller stick tuning. The stored controller settings (profile/padPrefs.ts) become
// the stick maths' tuning (padTuning), and a pad snapshot read through it (padMapping.ts readPad,
// lookDelta) honours deadzones, the response curve, per-axis rates, inversion and swapped sticks.

import { describe, expect, it } from 'vitest';
import { DEFAULT_PAD_LAYOUT, DEFAULT_PAD_TUNING, lookDelta, readPad } from '../src/client/padMapping';
import { defaultPadPrefs, normalizePadPrefs, PAD_RANGES, padTuning, type PadPrefs } from '../src/client/profile/padPrefs';
import { fakePad } from './fakePad';

const prefs = (o: Partial<PadPrefs> = {}): PadPrefs => ({ ...defaultPadPrefs(), ...o });
const read = (axes: number[], o: Partial<PadPrefs> = {}) => readPad(fakePad({ axes }), new Set(), DEFAULT_PAD_LAYOUT, padTuning(prefs(o)));
const deg = Math.PI / 180;

describe('controller tuning from the settings (#67)', () => {
  it('the default settings are exactly the default tuning (DEFAULT_PAD_TUNING)', () => {
    expect(padTuning(defaultPadPrefs())).toEqual({ ...DEFAULT_PAD_TUNING });
  });

  it('look rates are per axis: yaw and pitch at full deflection', () => {
    const t = padTuning(prefs({ yawRate: 300, pitchRate: 90 }));
    expect(lookDelta([1, 0], t, 1)[0]).toBeCloseTo(-300 * deg, 9);
    expect(lookDelta([0, -1], t, 1)[1]).toBeCloseTo(90 * deg, 9);
  });

  it('the response curve: linear, exponential, or a custom exponent (lookFeel.test.ts: precision and the linear share)', () => {
    const half = (o: Partial<PadPrefs>): number => lookDelta([0.5, 0], padTuning(prefs(o)), 1)[0] / lookDelta([1, 0], padTuning(prefs(o)), 1)[0];
    expect(half({ curve: 'linear' })).toBeCloseTo(0.5, 9);
    expect(half({ curve: 'exponential' })).toBeCloseTo(0.25, 9);
    expect(half({ curve: 'custom', exponent: 3, linearShare: 0 })).toBeCloseTo(0.125, 9);
    // the custom exponent only counts with the custom curve
    expect(half({ curve: 'linear', exponent: 3 })).toBeCloseTo(0.5, 9);
  });

  it('a wider inner deadzone swallows more drift; a smaller outer one reaches full deflection sooner', () => {
    expect(read([0, 0, 0.2, 0]).look).not.toEqual([0, 0]);
    expect(read([0, 0, 0.2, 0], { lookInner: 0.25 }).look).toEqual([0, 0]);
    expect(read([0, 0, 0.7, 0]).look[0]).toBeLessThan(0.99);
    expect(read([0, 0, 0.7, 0], { lookOuter: 0.7 }).look[0]).toBeCloseTo(1, 9);
    expect(read([0.25, 0, 0, 0], { moveInner: 0.3 }).move).toEqual([0, 0]);
    expect(read([0.7, 0, 0, 0]).move[0]).toBeLessThan(0.99);
    expect(read([0.7, 0, 0, 0], { moveOuter: 0.7 }).move[0]).toBeCloseTo(1, 9);
  });

  it('inverts each axis of each stick on its own', () => {
    expect(read([0, 0, 0.8, 0], { invertLookX: true }).look[0]).toBeLessThan(0);
    expect(read([0, 0, 0, 0.8], { invertLookY: true }).look[1]).toBeLessThan(0);
    expect(read([0, 0, 0, 0.8], { invertLookX: true }).look[1]).toBeGreaterThan(0);
    expect(read([0.8, 0, 0, 0], { invertMoveX: true }).move[0]).toBeLessThan(0);
    expect(read([0, -0.8, 0, 0], { invertMoveY: true }).move[1]).toBeLessThan(0);
    expect(read([0, -0.8, 0, 0]).move[1]).toBeGreaterThan(0);
  });

  it('swapped sticks (left-handed): the right stick moves and the left one looks', () => {
    const s = read([0.8, 0, 0, -0.8], { swapSticks: true });
    expect(s.look[0]).toBeGreaterThan(0.5);
    expect(s.look[1]).toBe(0);
    expect(s.move[0]).toBe(0);
    expect(s.move[1]).toBeGreaterThan(0.5);
  });
});

describe('stored controller settings (#67)', () => {
  it('a save from before #67 gets every new setting at its default', () => {
    expect(normalizePadPrefs({ sprint: 'hold', rumble: false })).toEqual({ ...defaultPadPrefs(), sprint: 'hold', rumble: false });
  });

  it('numbers are clamped into their ranges and nonsense falls back to the default', () => {
    const p = normalizePadPrefs({ yawRate: 9999, pitchRate: -5, lookInner: 'x', exponent: 99, curve: 'wobbly', rumbleStrength: 0 });
    expect(p.yawRate).toBe(PAD_RANGES.yawRate.max);
    expect(p.pitchRate).toBe(PAD_RANGES.pitchRate.min);
    expect(p.lookInner).toBe(defaultPadPrefs().lookInner);
    expect(p.exponent).toBe(PAD_RANGES.exponent.max);
    expect(p.curve).toBe(defaultPadPrefs().curve);
    expect(p.rumbleStrength).toBe(PAD_RANGES.rumbleStrength.min);
  });

  it('the outer deadzone always stays clear of the inner one', () => {
    const p = normalizePadPrefs({ lookInner: 0.4, lookOuter: 0.5 });
    expect(p.lookOuter - p.lookInner).toBeGreaterThanOrEqual(0.1 - 1e-9);
  });

  it('every range reaches at least half below and half above its default where the scale allows (XAG 107)', () => {
    const d = defaultPadPrefs();
    for (const k of ['yawRate', 'pitchRate', 'lookInner', 'moveInner', 'exponent', 'rumbleStrength'] as const) {
      expect(PAD_RANGES[k].min).toBeLessThanOrEqual(d[k] * 0.5);
      expect(PAD_RANGES[k].max).toBeGreaterThanOrEqual(d[k] * 1.5);
    }
  });

  it('aim slowdown is off until the player turns it on (#68)', () => {
    expect(defaultPadPrefs().slowdown).toBe(false);
    expect(normalizePadPrefs({ slowdown: 'yes' }).slowdown).toBe(false);
    expect(normalizePadPrefs({ slowdown: true }).slowdown).toBe(true);
  });
});
