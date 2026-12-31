// Issue #156: robots against terrain in our own code instead of the character controller.
// terrainSupport (shared/maps/terrain.ts): how high a ball of a given radius rests on the baked
// ground at a point, and the normal it touches there. planTerrainMove / settleTerrainMove
// (sim/terrainContact.ts): a robot's move shaped for the terrain before the controller and put on
// it after.

import RAPIER from '@dimforge/rapier3d-compat';
import { MAX_CLIMB_GRADE, MAX_SLOPE_DEG, MIN_SLIDE_GRADE } from '../src/shared/constants';
import { describe, expect, it } from 'vitest';
import { bakeTerrain, terrainSupport, type TerrainDef } from '../src/shared/maps/terrain';
import { TERRAINLAB } from '../src/shared/maps/terrainlab';
import { Rng } from '../src/shared/rng';
import { initPhysics, Physics } from '../src/sim/physics';
import { planTerrainMove, settleTerrainMove, terrainFoot } from '../src/sim/terrainContact';
import type { Vec3 } from '../src/shared/types';

/** A terrain from a height function of world xz, on `cols` × `rows` cells of `cell` m from `origin`. */
function grid(origin: [number, number], cell: number, cols: number, rows: number, h: (x: number, z: number) => number): TerrainDef {
  const out = new Float32Array((cols + 1) * (rows + 1));
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) out[r * (cols + 1) + c] = h(origin[0] + c * cell, origin[1] + r * cell);
  return { origin, cell, cols, rows, heights: out };
}

describe('terrainSupport: a ball resting on the ground', () => {
  it('rests on flat ground at the ground height, touching a normal straight up', () => {
    const t = bakeTerrain(grid([-10, -10], 2, 10, 10, () => 1.5));
    const s = terrainSupport(t, 0.3, -2.7, 0.95)!;
    expect(s.y).toBeCloseTo(1.5, 9);
    expect(s.n[0]).toBeCloseTo(0, 9);
    expect(s.n[1]).toBeCloseTo(1, 9);
    expect(s.n[2]).toBeCloseTo(0, 9);
  });

  it('rests on a 3-4-5 slope a quarter radius above the ground under its centre, touching the slope normal', () => {
    // rises 3 m per 4 m along +x: cos θ = 0.8, normal (−0.6, 0.8, 0)
    const t = bakeTerrain(grid([-8, -8], 2, 8, 8, (x) => 0.75 * x));
    const s = terrainSupport(t, 1.1, 0.4, 1.2)!;
    expect(s.y).toBeCloseTo(0.75 * 1.1 + 0.25 * 1.2, 6);
    expect(s.n[0]).toBeCloseTo(-0.6, 6);
    expect(s.n[1]).toBeCloseTo(0.8, 6);
    expect(s.n[2]).toBeCloseTo(0, 6);
  });

  it('hangs over the brink of a cliff resting on its edge', () => {
    // a 2 m plateau for x ≤ 0, a cliff down to 0 by x = 1.5
    const t = bakeTerrain(grid([-6, -6], 1.5, 8, 8, (x) => (x <= 0 ? 2 : 0)));
    const s = terrainSupport(t, 0.6, 0.2, 1)!;
    expect(s.y).toBeCloseTo(1.8, 6);
    expect(s.n[0]).toBeCloseTo(0.6, 6);
    expect(s.n[1]).toBeCloseTo(0.8, 6);
    expect(s.n[2]).toBeCloseTo(0, 6);
  });

  it('is null off the grid', () => {
    const t = bakeTerrain(grid([-6, -6], 2, 6, 6, () => 0));
    expect(terrainSupport(t, 8, 0, 1)).toBeNull();
    expect(terrainSupport(t, 0, -7.5, 1)).toBeNull();
  });

  it("agrees with Rapier's own ball cast onto the terrain collider all over Terrain Lab", async () => {
    await initPhysics();
    const physics = new Physics();
    physics.addMap(TERRAINLAB);
    physics.step();
    const lab = bakeTerrain(TERRAINLAB.terrain!);
    const radius = 0.95;
    const ball = new RAPIER.Ball(radius);
    const rng = new Rng(156);
    let worstY = 0;
    let worstN = 0;
    for (let i = 0; i < 400; i++) {
      const x = -58 + rng.next() * 116;
      const z = -38 + rng.next() * 76;
      const hit = physics.world.castShape({ x, y: 40, z }, { x: 0, y: 0, z: 0, w: 1 }, { x: 0, y: -1, z: 0 }, ball, 0, 80, true, undefined, undefined, undefined, undefined, (c) => !!(physics.tagOf(c) as { terrain?: true } | undefined)?.terrain)!;
      const s = terrainSupport(lab, x, z, radius)!;
      worstY = Math.max(worstY, Math.abs(40 - hit.time_of_impact - radius - s.y));
      const n = hit.normal1; // as Rapier reports it for a ball cast down: the ground normal, pointing up
      worstN = Math.max(worstN, Math.abs(n.x - s.n[0]), Math.abs(n.y - s.n[1]), Math.abs(n.z - s.n[2]));
    }
    // Heights to float32 rounding. Normals within 0.03: where the ball touches next to a seam the
    // collider's FIX_INTERNAL_EDGES reports a face normal in place of the true ball normal (its
    // touching point still agrees with ours).
    expect(worstY).toBeLessThan(1e-3);
    expect(worstN).toBeLessThan(3e-2);
    physics.free();
  });
});

// planTerrainMove / settleTerrainMove (sim/terrainContact.ts): a robot's move against the terrain,
// before and after the character controller (which no longer sees the terrain) moves it.
describe('a robot moving on terrain', () => {
  /** Rises 1 m per 2 m along +x (26.6°, cos² θ = 0.8): flat -5 for x < -10, flat 6 for x > 12. */
  const slope = bakeTerrain(grid([-20, -10], 2, 20, 10, (x) => Math.min(6, Math.max(-5, 0.5 * x))));
  const feet = (x: number, z: number): Vec3 => [x, terrainFoot(slope, x, z)!.y, z];

  it('driving straight up a climbable slope keeps cos² of its move across the ground, and rises with the slope', () => {
    const from = feet(0, 0);
    const d = planTerrainMove(slope, from, [0.2, 0, 0], true);
    expect(d[0]).toBeCloseTo(0.2 * 0.8, 9);
    expect(d[2]).toBeCloseTo(0, 9);
    expect(d[1]).toBeCloseTo(0.5 * 0.2 * 0.8, 9);
  });

  it('driving across or down a slope keeps all of its move (the drop is snapped after the controller)', () => {
    const from = feet(0, 0);
    expect(planTerrainMove(slope, from, [0, 0, 0.2], true)).toEqual([0, 0, 0.2]);
    expect(planTerrainMove(slope, from, [-0.2, 0, 0], true)).toEqual([-0.2, 0, 0]);
  });

  /** Flat 0 for x < 0, then a 3-4-5 slope (36.9°: steeper than the 35° limit) up to 6 m at x = 8. */
  const steep = bakeTerrain(grid([-10, -10], 2, 10, 10, (x) => Math.min(6, Math.max(0, 0.75 * x))));

  it('ground ahead steeper than the climb limit is a wall: the move slides along it, level', () => {
    const from: Vec3 = [-0.5, terrainFoot(steep, -0.5, 0)!.y, 0];
    expect(from[1]).toBeCloseTo(0.05, 9);
    const d = planTerrainMove(steep, from, [0.25, 0, 0.25], true);
    expect(d[0]).toBeCloseTo(0, 9);
    expect(d[1]).toBeCloseTo(0, 9);
    expect(d[2]).toBeCloseTo(0.25, 9);
  });

  /** A 45° slope up along +x from 0 at x = 0 (steeper than the 40° that holds a robot). */
  const cliff = bakeTerrain(grid([-10, -10], 2, 10, 10, (x) => Math.min(8, Math.max(0, x))));

  it('a fall onto ground steeper than 40° is laid along it: the robot slides off', () => {
    const from: Vec3 = [4, terrainFoot(cliff, 4, 0)!.y, 0];
    const d = planTerrainMove(cliff, from, [0, -0.1, 0], false);
    expect(d[0]).toBeCloseTo(-0.05, 9);
    expect(d[1]).toBeCloseTo(-0.05, 9);
    expect(d[2]).toBeCloseTo(0, 9);
  });

  it('a fall onto ground that holds a robot is left to land (settled after the controller)', () => {
    const from = feet(0, 0);
    expect(planTerrainMove(slope, from, [0.05, -0.1, 0], false)).toEqual([0.05, -0.1, 0]);
  });

  /** No built piece under the robot (SettleState.floorBelow). */
  const noFloor = (): boolean => false;
  const onGround = { wasGrounded: true, rising: false, controllerGrounded: false, floorBelow: noFloor };

  it('after the controller, a robot that was on the ground is snapped down onto it (driving downhill)', () => {
    const from = feet(0, 0);
    const s = settleTerrainMove(slope, from, [-0.2, 0, 0], [-0.2, 0, 0], onGround);
    expect(s.moved[0]).toBe(-0.2);
    expect(s.moved[1]).toBeCloseTo(-0.1, 9);
    expect(s.grounded).toBe(true);
  });

  const falling = { wasGrounded: false, rising: false, controllerGrounded: false, floorBelow: noFloor };

  it('a fall that ends in the ground lands on it, standing only where the ground holds a robot', () => {
    const from = feet(2, 0);
    const land = settleTerrainMove(slope, [from[0], from[1] + 0.1, 0], [0, -0.3, 0], [0, -0.3, 0], falling);
    expect(land.moved[1]).toBeCloseTo(-0.1, 9);
    expect(land.grounded).toBe(true);
    const top: Vec3 = [4, terrainFoot(cliff, 4, 0)!.y, 0];
    const slide = settleTerrainMove(cliff, [top[0], top[1] + 0.1, 0], [0, -0.3, 0], [0, -0.3, 0], falling);
    expect(slide.moved[1]).toBeCloseTo(-0.1, 9);
    expect(slide.grounded).toBe(false);
  });

  it('is not snapped down while rising, from more than 0.35 m up, or through a built piece under it', () => {
    const from = feet(0, 0);
    const up: Vec3 = [from[0], from[1] + 0.3, 0];
    expect(settleTerrainMove(slope, up, [0, 0, 0], [0, 0, 0], { ...onGround, rising: true }).moved[1]).toBe(0);
    expect(settleTerrainMove(slope, [from[0], from[1] + 0.4, 0], [0, 0, 0], [0, 0, 0], onGround)).toEqual({ moved: [0, 0, 0], grounded: false });
    // a pad 0.3 m over the ground: stands on it when the controller says so, and is not pushed
    // through it when the controller misses it for a tick
    const deck = { ...onGround, floorBelow: () => true };
    expect(settleTerrainMove(slope, up, [0.1, 0, 0], [0.1, 0, 0], { ...deck, controllerGrounded: true })).toEqual({ moved: [0.1, 0, 0], grounded: true });
    expect(settleTerrainMove(slope, up, [0, 0, 0], [0, 0, 0], deck)).toEqual({ moved: [0, 0, 0], grounded: false });
  });

  it('is snapped down while the controller only touches something beside it (another robot)', () => {
    const from = feet(0, 0);
    const s = settleTerrainMove(slope, from, [-0.2, 0, 0], [-0.2, 0, 0], { ...onGround, controllerGrounded: true });
    expect(s.moved[1]).toBeCloseTo(-0.1, 9);
    expect(s.grounded).toBe(true);
  });

  it('a climb cut short overhead (a deck over a bank) makes no headway instead of rising into the deck', () => {
    const from = feet(0, 0);
    const planned = planTerrainMove(slope, from, [0.2, 0, 0], true);
    // the controller kept the move across the ground but stopped the rise under the deck
    const s = settleTerrainMove(slope, from, planned, [planned[0], 0, planned[2]], onGround);
    expect(s.moved).toEqual([0, 0, 0]);
    expect(s.grounded).toBe(true);
  });

  it('a climb the controller let rise only half way makes half the headway', () => {
    const from = feet(0, 0);
    const planned = planTerrainMove(slope, from, [0.2, 0, 0], true);
    const s = settleTerrainMove(slope, from, planned, [planned[0], planned[1] / 2, planned[2]], onGround);
    expect(s.moved[0]).toBeCloseTo(planned[0] / 2, 9);
    expect(s.moved[1]).toBeCloseTo(planned[1] / 2, 9);
    expect(s.grounded).toBe(true);
  });
});

describe('the slope limits match the character controller', () => {
  it('MAX_CLIMB_GRADE and MIN_SLIDE_GRADE are tan of its climb and slide angles', () => {
    // physics.ts: setMaxSlopeClimbAngle(MAX_SLOPE_DEG), setMinSlopeSlideAngle(MAX_SLOPE_DEG + 5)
    expect(MAX_CLIMB_GRADE).toBeCloseTo(Math.tan((MAX_SLOPE_DEG * Math.PI) / 180), 12);
    expect(MIN_SLIDE_GRADE).toBeCloseTo(Math.tan(((MAX_SLOPE_DEG + 5) * Math.PI) / 180), 12);
  });
});
