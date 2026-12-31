// Mix rules (src/client/audio/mix.ts): what keeps the sound from being annoying, as pure
// functions — movement silent at rest and capped, distance falloff, no immediate repeat of a
// variant, rate limits for rapid fire, and who gets a voice when the cap is reached.

import { describe, expect, it } from 'vitest';
import { OPEN_CUTOFF, PRIORITY, RateLimiter, chooseVictim, distanceGain, movementGain, panLevels, pickVariant, placeSound, priorityOf } from '../src/client/audio/mix';

describe('movementGain', () => {
  const kinds = ['wheeler', 'tracker', 'hover'] as const;

  it('is silent at rest and when barely creeping', () => {
    for (const k of kinds) {
      expect(movementGain(0, 10, k, true)).toBe(0);
      expect(movementGain(0.2, 10, k, true)).toBe(0);
    }
  });

  it('rises with speed and never falls as speed rises', () => {
    for (const k of kinds) {
      let last = 0;
      for (let v = 0; v <= 14; v += 0.25) {
        const g = movementGain(v, 10, k, true);
        expect(g).toBeGreaterThanOrEqual(last);
        last = g;
      }
      expect(movementGain(5, 10, k, true)).toBeGreaterThan(0);
    }
  });

  it('has a low ceiling, well under a weapon shot (gain 1), even sprinting past top speed', () => {
    for (const k of kinds) expect(movementGain(30, 10, k, true)).toBeLessThanOrEqual(0.35);
  });

  it('legs make no movement loop (their sound is footfalls), and an airborne robot is quieter', () => {
    expect(movementGain(8, 10, 'walker', true)).toBe(0);
    expect(movementGain(8, 10, 'wheeler', false)).toBeLessThan(movementGain(8, 10, 'wheeler', true));
  });
});

describe('distanceGain', () => {
  it('full within 4 m, half at 20 m, falling with distance, nothing past 80 m', () => {
    expect(distanceGain(0)).toBe(1);
    expect(distanceGain(4)).toBe(1);
    expect(distanceGain(20)).toBeCloseTo(0.5, 5); // 1 / (1 + ((20 − 4) / 16)²)
    expect(distanceGain(40)).toBeLessThan(distanceGain(30));
    expect(distanceGain(81)).toBe(0);
  });
});

describe('pickVariant', () => {
  it('never plays the same variant twice in a row', () => {
    for (let last = 0; last < 4; last++) for (const r of [0, 0.2, 0.5, 0.74, 0.99]) expect(pickVariant(4, last, () => r)).not.toBe(last);
  });

  it('reaches every other variant, and a single variant is always 0', () => {
    const seen = new Set([0, 0.3, 0.6, 0.9].map((r) => pickVariant(4, 1, () => r)));
    expect([...seen].sort()).toEqual([0, 2, 3]);
    expect(pickVariant(1, 0, () => 0.7)).toBe(0);
    expect(pickVariant(3, -1, () => 0.99)).toBe(2);
  });
});

describe('RateLimiter', () => {
  it('lets one play per interval per key; other keys are independent', () => {
    const r = new RateLimiter();
    expect(r.allow('a', 1.0, 0.07)).toBe(true);
    expect(r.allow('a', 1.05, 0.07)).toBe(false);
    expect(r.allow('b', 1.05, 0.07)).toBe(true);
    expect(r.allow('a', 1.08, 0.07)).toBe(true);
  });

  it('a refused play does not push the next allowed time back', () => {
    const r = new RateLimiter();
    r.allow('a', 0, 0.1);
    r.allow('a', 0.06, 0.1);
    expect(r.allow('a', 0.1, 0.1)).toBe(true);
  });
});

describe('priority', () => {
  it('own weapons and hits on you first, then near enemies, then far ones, then movement and ambience', () => {
    const own = priorityOf({ local: true, dist: 0, kind: 'combat' });
    const near = priorityOf({ local: false, dist: 10, kind: 'combat' });
    const far = priorityOf({ local: false, dist: 50, kind: 'combat' });
    const move = priorityOf({ local: true, dist: 0, kind: 'ambient' });
    expect(own).toBeGreaterThan(near);
    expect(near).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(move);
    expect(priorityOf({ local: false, dist: 0, kind: 'ui' })).toBe(PRIORITY.ui);
  });

  it('at the voice cap a new sound steals the oldest of the lowest-priority voices, if it outranks them', () => {
    const voices = [
      { priority: 3, started: 1 },
      { priority: 1, started: 5 },
      { priority: 1, started: 2 },
      { priority: 4, started: 0 },
    ];
    expect(chooseVictim(voices, 4)).toBe(2);
    expect(chooseVictim(voices, 1)).toBe(-1); // equal rank never steals
    expect(chooseVictim([{ priority: 4, started: 0 }], 3)).toBe(-1);
  });
});

describe('placeSound (where a sound sits for the listener)', () => {
  // listener facing −z (ahead), right = +x; the listener point is the player's robot
  const ear = { rx: 1, ry: 0, rz: 0, fx: 0, fz: -1 };
  const at = (deg: number, d: number, occluded = false) => {
    const a = (deg * Math.PI) / 180;
    return placeSound({ gain: 0, pan: 0, cutoff: 0, dist: 0 }, Math.sin(a) * d, 0, -Math.cos(a) * d, ear, occluded);
  };
  /** How far the quieter ear sits under the louder one (dB) for an equal-power pan. */
  const farEarDown = (pan: number) => 20 * Math.log10(Math.tan(((Math.abs(pan) + 1) * Math.PI) / 4));

  it('right is right and left is left', () => {
    expect(at(90, 15).pan).toBeGreaterThan(0.3);
    expect(at(270, 15).pan).toBeLessThan(-0.3);
    expect(at(0, 15).pan).toBeCloseTo(0, 5);
  });

  it('a sound straight to the side leans clearly to that ear, but never into one ear only', () => {
    for (const d of [3, 8, 15, 40]) {
      const down = farEarDown(at(90, d).pan);
      expect(down, `${d} m`).toBeLessThanOrEqual(9);
      expect(down, `${d} m`).toBeGreaterThanOrEqual(d >= 8 ? 6 : 2);
    }
  });

  it('a sound at the robot itself is (nearly) centred, however small the offset', () => {
    expect(Math.abs(at(90, 0.6).pan)).toBeLessThan(0.15);
  });

  it('behind sounds a little darker and quieter than the same sound ahead', () => {
    const front = at(0, 20);
    const back = at(180, 20);
    const dB = 20 * Math.log10(back.gain / front.gain);
    expect(dB).toBeLessThan(-1);
    expect(dB).toBeGreaterThan(-3.5);
    expect(back.cutoff).toBeLessThan(front.cutoff * 0.75);
    // up close, the rear cue fades out (it is your own robot's surroundings)
    expect(at(180, 2).gain).toBeCloseTo(at(0, 2).gain, 2);
  });

  it('a wall in between muffles the sound: quieter and much darker', () => {
    const open = at(45, 25);
    const walled = at(45, 25, true);
    expect(walled.gain / open.gain).toBeLessThanOrEqual(0.6);
    expect(walled.gain / open.gain).toBeGreaterThan(0.3);
    expect(walled.cutoff).toBeLessThanOrEqual(2000);
  });

  it('falls with distance, opens fully up close, never above the open cutoff, silent past 80 m', () => {
    expect(at(0, 3).gain).toBeCloseTo(1, 5);
    expect(at(0, 3).cutoff).toBe(OPEN_CUTOFF);
    expect(at(0, 40).gain).toBeLessThan(at(0, 20).gain);
    expect(at(0, 40).cutoff).toBeLessThan(at(0, 20).cutoff);
    expect(at(0, 81).gain).toBe(0);
    expect(at(30, 50).dist).toBeCloseTo(50, 5);
  });

  it('mono (issue #62): a sound hard left reaches both ears at the same level, the front/back darkening kept', () => {
    const blank = () => ({ gain: 0, pan: 0, cutoff: 0, dist: 0 });
    // 20 m straight to the left and a little behind
    const stereo = placeSound(blank(), -20, 0, 5, ear, false);
    const mono = placeSound(blank(), -20, 0, 5, ear, false, true);
    // stereo: nearly the widest pan, about −0.53 → left 0.93, right 0.37 (8 dB apart)
    const [sl, sr] = panLevels(stereo.pan);
    expect(sl / sr).toBeGreaterThan(2.4);
    // mono: both ears at the equal-power centre, 0.7071
    const [l, r] = panLevels(mono.pan);
    expect(l).toBeCloseTo(0.7071, 4);
    expect(r).toBeCloseTo(0.7071, 4);
    expect(mono.gain).toBe(stereo.gain);
    expect(mono.cutoff).toBe(stereo.cutoff);
    expect(mono.cutoff).toBeLessThan(placeSound(blank(), -20, 0, -5, ear, false, true).cutoff); // behind stays darker
    expect(mono.dist).toBe(stereo.dist);
  });

  it('panLevels follows the equal-power law of a StereoPannerNode on a mono input', () => {
    // pan −0.55: x = 0.225, left cos(0.225·π/2) = 0.938, right sin(0.225·π/2) = 0.346
    const [l, r] = panLevels(-0.55);
    expect(l).toBeCloseTo(0.938, 3);
    expect(r).toBeCloseTo(0.346, 3);
    expect(panLevels(1)[0]).toBeCloseTo(0, 6);
  });

  it('writes into the object it is given and returns it (no garbage per frame)', () => {
    const o = { gain: 0, pan: 0, cutoff: 0, dist: 0 };
    expect(placeSound(o, 5, 0, -5, ear, false)).toBe(o);
  });
});
