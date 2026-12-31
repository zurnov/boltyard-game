// Issue #60: the pad's mapping table and stick maths (src/client/padMapping.ts). Pure: a
// Gamepad-shaped snapshot in, the move vector, the look vector and the held actions out.

import { describe, expect, it } from 'vitest';
import { DEFAULT_PAD_LAYOUT, DEFAULT_PAD_TUNING, lookDelta, radialDeadzone, readPad, STD, type PadAction } from '../src/client/padMapping';
import { fakePad } from './fakePad';

const T = DEFAULT_PAD_TUNING;
const len = (v: readonly [number, number]): number => Math.hypot(v[0], v[1]);

describe('radial deadzone (#60)', () => {
  it('rest noise of a new pad (up to 0.065 off centre) in any direction gives no input at all', () => {
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
      const v = radialDeadzone(0.065 * Math.cos(a), 0.065 * Math.sin(a), T.lookInner, T.lookOuter);
      expect(v).toEqual([0, 0]);
    }
  });

  it('full deflection reaches 1, also past the outer deadzone, and never more', () => {
    expect(len(radialDeadzone(0, -0.95, T.lookInner, T.lookOuter))).toBeCloseTo(1, 6);
    expect(len(radialDeadzone(0.9, 0.9, T.lookInner, T.lookOuter))).toBeCloseTo(1, 6);
  });

  it('is rescaled: output starts at 0 at the inner edge and keeps the direction', () => {
    const [x, y] = radialDeadzone(0.6, 0.8 * 0.2, 0.12, 0.95);
    expect(Math.atan2(y, x)).toBeCloseTo(Math.atan2(0.16, 0.6), 6);
    const just = radialDeadzone(0.13, 0, 0.12, 0.95);
    expect(just[0]).toBeGreaterThan(0);
    expect(just[0]).toBeLessThan(0.02);
  });
});

describe('look rate (#60)', () => {
  it('full right-stick deflection turns at the full yaw and pitch rates', () => {
    const [dyaw, dpitch] = lookDelta([1, 0], T, 0.5);
    expect(dyaw).toBeCloseTo(-((T.yawRateDeg * Math.PI) / 180) * 0.5, 6); // right turns to −yaw like the mouse
    expect(dpitch).toBe(0);
    const [, up] = lookDelta([0, -1], T, 1); // stick up (negative axis) looks up
    expect(up).toBeCloseTo((T.pitchRateDeg * Math.PI) / 180, 6);
  });

  it('the default (precision) curve makes half deflection 0.25·½ + 0.75·¼ of the rate', () => {
    const [half] = lookDelta([0.5, 0], T, 1);
    const [full] = lookDelta([1, 0], T, 1);
    expect(half / full).toBeCloseTo(0.3125, 6);
  });

  it('a resting stick does not turn', () => {
    expect(lookDelta([0, 0], T, 1)).toEqual([0, 0]);
  });
});

describe('readPad: a standard pad snapshot (#60)', () => {
  it('half left-stick tilt is about half a move vector, forward is +moveY', () => {
    const s = readPad(fakePad({ axes: [0, -0.5, 0, 0] }), new Set(), DEFAULT_PAD_LAYOUT, T);
    expect(s.move[0]).toBe(0);
    expect(s.move[1]).toBeGreaterThan(0.4);
    expect(s.move[1]).toBeLessThan(0.5);
    const full = readPad(fakePad({ axes: [1, 0, 0, 0] }), new Set(), DEFAULT_PAD_LAYOUT, T);
    expect(full.move).toEqual([1, 0]); // stick right = strafe right (moveX +1)
  });

  it('the right stick is the look vector; resting sticks read 0 (move: worn, up to 0.13; look: up to 0.065)', () => {
    expect(readPad(fakePad({ axes: [0.08, -0.1, 0.05, 0.04] }), new Set(), DEFAULT_PAD_LAYOUT, T)).toMatchObject({ move: [0, 0], look: [0, 0] });
    expect(readPad(fakePad({ axes: [0, 0, 1, 0] }), new Set(), DEFAULT_PAD_LAYOUT, T).look).toEqual([1, 0]);
  });

  it('maps the default layout: triggers fire their side, bumpers are Q / E, D-pad up is weapon 1', () => {
    const s = readPad(fakePad({ buttons: { [STD.RT]: 1, [STD.LB]: 1, [STD.UP]: 1, [STD.MENU]: 1 } }), new Set(), DEFAULT_PAD_LAYOUT, T);
    expect([...s.held].sort()).toEqual(['device1', 'fireR', 'pause', 'toggle1']);
  });

  it('a trigger fires from 0.3 and, once firing, holds down to 0.2 (no flicker at the edge)', () => {
    const at = (v: number, prev: Set<PadAction>) => readPad(fakePad({ buttons: { [STD.LT]: v } }), prev, DEFAULT_PAD_LAYOUT, T).held.has('fireL');
    expect(at(0.25, new Set())).toBe(false);
    expect(at(0.35, new Set())).toBe(true);
    expect(at(0.25, new Set(['fireL']))).toBe(true);
    expect(at(0.15, new Set(['fireL']))).toBe(false);
  });

  it('a pad with missing buttons or axes reads them as at rest', () => {
    const bare = { ...fakePad(), buttons: [], axes: [] };
    const s = readPad(bare, new Set(), DEFAULT_PAD_LAYOUT, T);
    expect(s).toMatchObject({ move: [0, 0], look: [0, 0] });
    expect(s.held.size).toBe(0);
  });
});
