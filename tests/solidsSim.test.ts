// Prism and convex map pieces in the sim (issue #93): both are Rapier convex hulls, so robots
// collide with them and drive up a sloped convex top, and shots and sight lines stop at them.

import { describe, expect, it } from 'vitest';
import { convexPiece, prism } from '../src/shared/maps/kit';
import type { MapDef } from '../src/shared/maps/types';
import { MASK_WORLD } from '../src/sim/physics';
import { terrainAt } from '../src/sim/terrain';
import { TEST_ARENA } from './arena';
import { makeArena, place, run, spec } from './helpers';

// A 1 m thick diagonal wall, 4 m tall, along the line z = x - 50 from (22, -28) to (42, -8).
const WALL = prism([[22, -28], [42, -8], [42.7, -8.7], [22.7, -28.7]], 4, 'wall');
// A bank on the open floor east of the platform: rising 1 : 3 from x 24 (0 m) to x 33 (3 m), a
// flat top to x 38, an upright back; 8 m wide (z -4..4).
const BANK = convexPiece(
  [
    [24, 0, -4],
    [24, 0, 4],
    [38, 0, -4],
    [38, 0, 4],
    [33, 3, -4],
    [33, 3, 4],
    [38, 3, -4],
    [38, 3, 4],
  ],
  'rock',
);
const MAP: MapDef = { ...TEST_ARENA, id: 'solids-sim', primitives: [...TEST_ARENA.primitives, WALL, BANK] };

/** How far (x, z) lies on the robot's side (+z) of the wall's face line. */
const sideOfWall = (x: number, z: number): number => (z - (x - 50)) / Math.SQRT2;

describe('prism and convex pieces collide', () => {
  it('a robot driven into a slanted prism wall at 45° is stopped by it and slides along it', async () => {
    const w = await makeArena([spec('A', 'red'), spec('B', 'blue')], 7, { map: MAP });
    const r = w.robots[0]!;
    place(w, r.id, [34, 0, -10], 180); // 6.4 m off the face, heading -z
    let closest = Infinity;
    // (until it nears the wall's west end at x 22)
    for (let t = 0; t < 240 && r.pos[0] > 25; t++) {
      run(w, 1, { [r.id]: { moveY: 1 } });
      closest = Math.min(closest, sideOfWall(r.pos[0], r.pos[2]));
    }
    // never through the face (the capsule is 0.9 m round), and well along the wall toward -x
    expect(closest).toBeGreaterThan(0.6);
    expect(r.pos[0]).toBeLessThan(29);
    expect(r.pos[1]).toBeCloseTo(0.05, 1);
  });

  it('a robot drives up a convex bank and stands on its top', async () => {
    const w = await makeArena([spec('A', 'red'), spec('B', 'blue')], 7, { map: MAP });
    const r = w.robots[0]!;
    place(w, r.id, [19, 0, 0], 90);
    for (let t = 0; t < 240 && r.pos[0] < 35.5; t++) run(w, 1, { [r.id]: { moveY: 1, aimYaw: Math.PI / 2 } });
    expect(r.pos[0]).toBeGreaterThan(34);
    expect(r.pos[1]).toBeGreaterThan(2.8);
  });
});

describe('terrain zones follow the outline', () => {
  it('a triangular slush patch slows inside the triangle, not in the rest of its box', () => {
    const slush = prism([[0, 0], [10, 0], [0, 10]], 0.04, 'slush', 0, { solid: false, slow: 0.3 });
    const map: MapDef = { ...TEST_ARENA, id: 'solids-zone', primitives: [slush] };
    expect(terrainAt(map, [2, 0, 2]).slow).toBeCloseTo(0.3);
    expect(terrainAt(map, [8, 0, 8]).slow).toBe(0);
  });
});

describe('prism and convex pieces block shots and sight', () => {
  it('a ray through the wall or into the bank hits it; one past them does not', async () => {
    const w = await makeArena([spec('A', 'red'), spec('B', 'blue')], 7, { map: MAP });
    // across the wall at 1.5 m
    expect(w.physics.lineOfSight([30, 1.5, -15], [36, 1.5, -21], MASK_WORLD)).toBe(false);
    const hit = w.physics.raycast([30, 1.5, -15], [Math.SQRT1_2, 0, -Math.SQRT1_2], 20, MASK_WORLD)!;
    expect(hit.tag).toMatchObject({ kind: 'map', primIndex: MAP.primitives.indexOf(WALL) });
    expect(hit.distance).toBeCloseTo(Math.SQRT2 * 2.5, 1); // from 2.5√2 off the face line
    // over the wall's top
    expect(w.physics.lineOfSight([30, 4.5, -15], [36, 4.5, -21], MASK_WORLD)).toBe(true);
    // into the bank's slope at 1 m (the slope is 1 m up at x 27), and just over it at 2 m there
    expect(w.physics.lineOfSight([20, 1, 0], [30, 1, 0], MASK_WORLD)).toBe(false);
    expect(w.physics.raycast([20, 1, 0], [1, 0, 0], 20, MASK_WORLD)!.distance).toBeCloseTo(7, 1);
    expect(w.physics.lineOfSight([20, 2.2, 2], [27, 2.2, 2], MASK_WORLD)).toBe(true);
  });
});
