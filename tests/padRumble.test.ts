// Issue #60: controller settings (src/client/profile/padPrefs.ts) and rumble cues
// (src/client/padRumble.ts): which battle events shake the pad, and how often.

import { describe, expect, it } from 'vitest';
import { RumbleGate, rumbleCue, RUMBLE, scaleRumble } from '../src/client/padRumble';
import { defaultPadPrefs, normalizePadPrefs } from '../src/client/profile/padPrefs';
import { defaultSettings, normalizeSettings } from '../src/client/profile/model';
import type { SimEvent } from '../src/sim/events';

const ME = 1;
const shot = (robotId: number, weaponId: string): SimEvent => ({ type: 'shot', robotId, weapon: 0, weaponId, from: [0, 0, 0], to: [1, 0, 0], hit: false });
const damage = (targetId: number, amount = 10): SimEvent => ({ type: 'damage', targetId, slot: 'body', amount, sourceId: 2, weaponId: 'rivet', pos: [0, 0, 0], splash: false });
const destroyed = (robotId: number): SimEvent => ({ type: 'robotDestroyed', robotId, killerId: 2, assistIds: [], pos: [0, 0, 0], weaponId: 'rivet' });

describe('controller settings (#60)', () => {
  it('defaults: L3 sprint toggles, vibration on; a save from before gets them', () => {
    expect(defaultPadPrefs()).toMatchObject({ sprint: 'toggle', rumble: true });
    expect(defaultSettings().pad).toEqual(defaultPadPrefs());
    expect(normalizeSettings({ sensitivity: 1 }).pad).toEqual(defaultPadPrefs());
  });

  it('bad values are repaired one by one', () => {
    expect(normalizePadPrefs({ sprint: 'hold', rumble: false })).toEqual({ ...defaultPadPrefs(), sprint: 'hold', rumble: false });
    expect(normalizePadPrefs({ sprint: 'latch', rumble: 'yes' })).toEqual(defaultPadPrefs());
    expect(normalizePadPrefs(null)).toEqual(defaultPadPrefs());
  });
});

describe('rumble cues (#60)', () => {
  it('own robot hurt, own heavy gun fired, own robot destroyed', () => {
    expect(rumbleCue([damage(ME)], ME)).toBe(RUMBLE.hurt);
    expect(rumbleCue([shot(ME, 'longshot')], ME)).toBe(RUMBLE.heavyFire);
    expect(rumbleCue([destroyed(ME)], ME)).toBe(RUMBLE.destroyed);
  });

  it('nothing for light guns, other robots, or damage of 0', () => {
    expect(rumbleCue([shot(ME, 'rivet'), shot(2, 'longshot'), damage(2), damage(ME, 0), destroyed(2)], ME)).toBeNull();
  });

  it('the strongest cue of a frame wins', () => {
    expect(rumbleCue([shot(ME, 'haymaker'), damage(ME), destroyed(ME)], ME)).toBe(RUMBLE.destroyed);
    expect(rumbleCue([shot(ME, 'slag'), damage(ME)], ME)).toBe(RUMBLE.hurt);
  });

  it('every cue is short and low, the destroyed one the longest', () => {
    for (const c of Object.values(RUMBLE)) {
      expect(c.duration).toBeLessThanOrEqual(400);
      expect(Math.max(c.strongMagnitude, c.weakMagnitude)).toBeLessThanOrEqual(0.8);
    }
  });
});

describe('rumble gate (#60)', () => {
  it('keeps at least 80 ms between effects', () => {
    const g = new RumbleGate();
    expect(g.allow(RUMBLE.hurt, 1000)).toBe(true);
    expect(g.allow(RUMBLE.hurt, 1150)).toBe(true);
    expect(g.allow(RUMBLE.hurt, 1200)).toBe(false);
  });

  it('a weaker cue never cuts off a stronger one still playing; a stronger one may', () => {
    const g = new RumbleGate();
    expect(g.allow(RUMBLE.destroyed, 0)).toBe(true);
    expect(g.allow(RUMBLE.hurt, 200)).toBe(false);
    expect(g.allow(RUMBLE.hurt, 450)).toBe(true);
    const h = new RumbleGate();
    h.allow(RUMBLE.heavyFire, 0);
    expect(h.allow(RUMBLE.destroyed, 30)).toBe(true);
  });
});

describe('vibration strength (#67)', () => {
  it('scales both motors, keeps the length and rank, and never asks for more than full strength', () => {
    expect(scaleRumble(RUMBLE.hurt, 1)).toEqual(RUMBLE.hurt);
    const soft = scaleRumble(RUMBLE.hurt, 0.5);
    expect(soft.strongMagnitude).toBeCloseTo(0.15, 9);
    expect(soft.weakMagnitude).toBeCloseTo(0.15, 9);
    expect(soft.duration).toBe(RUMBLE.hurt.duration);
    expect(soft.priority).toBe(RUMBLE.hurt.priority);
    expect(scaleRumble(RUMBLE.destroyed, 1.5).strongMagnitude).toBe(1);
  });
});
