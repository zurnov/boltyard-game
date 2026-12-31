// Issue #68: aim slowdown for controller players (src/client/aimSlowdown.ts). Pure: the reticle
// ray and the enemies the player can see go in, a multiplier on the stick's own turn comes out.
// Slowdown only (owner's decision, 2026-11-14): it never adds a turn, so with the stick at rest
// the camera never moves, targets or not.

import { describe, expect, it } from 'vitest';
import { applySlowdown, easeSlowdown, SLOWDOWN_FACTOR, slowdownFactor, type SlowdownInput } from '../src/client/aimSlowdown';
import type { Vec3 } from '../src/shared/types';

/** Looking down +z from the origin; one enemy 20 m ahead unless given. */
const input = (o: Partial<SlowdownInput> = {}): SlowdownInput => ({
  on: true,
  origin: [0, 0, 0],
  dir: [0, 0, 1],
  targets: [[0, 0, 20]],
  range: 60,
  wallDist: Infinity,
  inSight: () => true,
  ...o,
});

describe('aim slowdown factor (#68)', () => {
  it('the reticle on an enemy slows the stick to the full slowdown', () => {
    expect(SLOWDOWN_FACTOR).toBe(0.55);
    expect(slowdownFactor(input())).toBeCloseTo(0.55, 9);
  });

  it('is 1 when off: the setting off, not on a pad, or the room turned it off (the caller says so in `on`)', () => {
    expect(slowdownFactor(input({ on: false }))).toBe(1);
  });

  it('is 1 with no enemy near the reticle, and eases out between the inner and outer edge', () => {
    expect(slowdownFactor(input({ targets: [] }))).toBe(1);
    expect(slowdownFactor(input({ targets: [[5, 0, 20]] }))).toBe(1); // 5 m off at 20 m
    const near = slowdownFactor(input({ targets: [[1.2, 0, 20]] }));
    const nearer = slowdownFactor(input({ targets: [[1.0, 0, 20]] }));
    expect(near).toBeGreaterThan(0.55);
    expect(near).toBeLessThan(1);
    expect(nearer).toBeLessThan(near);
    expect(slowdownFactor(input({ targets: [[0.8, 0, 20]] }))).toBeCloseTo(0.55, 9); // inside the robot's own body
  });

  it('the zone is about the robot, so it covers less of the screen far away, within 1.5°–7°', () => {
    // 1.5 m off at 20 m (4.3°) is inside the zone's outer edge (5.4°)
    expect(slowdownFactor(input({ targets: [[1.5, 0, 20]] }))).toBeLessThan(1);
    // point blank, the zone is capped at 7°: 2 m off at 5 m is 21.8°, far outside
    expect(slowdownFactor(input({ targets: [[2, 0, 5]] }))).toBe(1);
    // far away the 1.5° floor keeps a target reachable: 2 m off at 100 m is 1.15°
    expect(slowdownFactor(input({ targets: [[2, 0, 100]], range: 200 }))).toBeLessThan(1);
  });

  it('none past the weapons’ range, and it fades over the last quarter of it', () => {
    expect(slowdownFactor(input({ targets: [[0, 0, 70]] }))).toBe(1);
    const fading = slowdownFactor(input({ targets: [[0, 0, 52.5]] })); // 7/8 of the range: half strength
    expect(fading).toBeCloseTo(1 - (1 - 0.55) / 2, 9);
    expect(slowdownFactor(input({ range: 0 }))).toBe(1);
  });

  it('never through a wall, never on a robot out of sight, never behind the player', () => {
    expect(slowdownFactor(input({ wallDist: 12 }))).toBe(1);
    expect(slowdownFactor(input({ inSight: () => false }))).toBe(1);
    expect(slowdownFactor(input({ targets: [[0, 0, -20]] }))).toBe(1);
  });

  it('asks about line of sight only for robots in the zone', () => {
    const asked: Vec3[] = [];
    slowdownFactor(input({ targets: [[30, 0, 20], [0, 0, 20]], inSight: (c) => (asked.push(c), true) }));
    expect(asked).toEqual([[0, 0, 20]]);
  });

  it('the strongest of several enemies counts, and a hidden one in front does not mask a visible one', () => {
    const f = slowdownFactor(input({ targets: [[1.3, 0, 20], [0, 0, 30]], inSight: (c) => c[2] === 30 }));
    expect(f).toBeCloseTo(0.55, 9);
  });
});

describe('slowdown only: it scales the stick, never turns on its own (#68)', () => {
  it('with no stick input the camera never moves, with or without targets', () => {
    for (const factor of [1, 0.55, 0.8, slowdownFactor(input()), slowdownFactor(input({ targets: [] }))]) {
      expect(applySlowdown([0, 0], factor)).toEqual([0, 0]);
    }
  });

  it('a turn keeps its direction and never grows', () => {
    const [y, p] = applySlowdown([0.02, -0.01], 0.55);
    expect(y).toBeCloseTo(0.011, 12);
    expect(p).toBeCloseTo(-0.0055, 12);
    expect(applySlowdown([0.02, -0.01], 1)).toEqual([0.02, -0.01]);
    // a factor outside 0..1 can never speed a turn up or reverse it
    expect(applySlowdown([0.02, 0], 3)).toEqual([0.02, 0]);
    expect(applySlowdown([0.02, 0], -1)).toEqual([0, 0]);
  });
});

describe('easing the slowdown in and out (#68)', () => {
  it('moves toward the target without overshooting, and lets go faster than it takes hold', () => {
    const engage = easeSlowdown(1, 0.55, 0.016);
    expect(engage).toBeLessThan(1);
    expect(engage).toBeGreaterThan(0.55);
    const release = easeSlowdown(0.55, 1, 0.016);
    expect(release - 0.55).toBeGreaterThan(1 - engage);
    expect(easeSlowdown(0.55, 1, 10)).toBe(1);
    expect(easeSlowdown(1, 0.55, 10)).toBe(0.55);
  });
});
