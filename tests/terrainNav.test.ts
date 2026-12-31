// Issue #89: the nav grid on terrain (Terrain Lab, src/shared/maps/terrainlab.ts). Terrain is
// floor up to a slope limit (NAV_TERRAIN_SLOPE_DEG, below the controller's MAX_SLOPE_DEG) instead
// of the 0.45 m step per cell, at any height (NAV_MAX_FLOOR does not apply to it), and built
// floor on terrain counts its 7 m from the ground under it.

import { beforeAll, describe, expect, it } from 'vitest';
import { bakeTerrain, terrainGradientAt } from '../src/shared/maps/terrain';
import { TERRAINLAB } from '../src/shared/maps/terrainlab';
import { MAX_CLIMB_GRADE, MAX_SLOPE_DEG } from '../src/shared/constants';
import { findNodePath, findPath } from '../src/sim/nav/astar';
import { NAV_MAX_FLOOR, NAV_MAX_STEP, NAV_TERRAIN_GRADE, NAV_TERRAIN_SLOPE_DEG, type NavGrid } from '../src/sim/nav/grid';
import { travelTime } from '../src/sim/nav/measure';
import { terrainAt } from '../src/sim/terrain';
import { World } from '../src/sim/World';
import { TERRAIN_SLOPE } from './fixtures/terrainSlope';
import { makeWorld, spec } from './helpers';

let g: NavGrid;
const t = bakeTerrain(TERRAINLAB.terrain!);
const slopeDeg = (x: number, z: number): number => {
  const [gx, gz] = terrainGradientAt(t, x, z);
  return (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
};
const nodeAt = (x: number, z: number): number => g.idx(...g.cellOf(x, z));

beforeAll(async () => {
  const w = await World.create({ map: TERRAINLAB, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
  g = w.nav;
});

describe('nav on terrain', () => {
  it('keeps its slope limit under the controller', () => {
    expect(NAV_TERRAIN_SLOPE_DEG).toBe(30);
    expect(NAV_TERRAIN_SLOPE_DEG).toBeLessThan(MAX_SLOPE_DEG);
    // the grades written out for every engine are the tangents of those angles
    expect(NAV_TERRAIN_GRADE).toBeCloseTo(Math.tan((NAV_TERRAIN_SLOPE_DEG * Math.PI) / 180), 14);
    expect(MAX_CLIMB_GRADE).toBeCloseTo(Math.tan((MAX_SLOPE_DEG * Math.PI) / 180), 14);
  });

  it('is floor on the 20° hill and the 27° rise, not on the 32° bank or the 40° cliffs', () => {
    for (const x of [-22, -18, -14]) {
      expect(slopeDeg(x + 0.5, -27.5)).toBeCloseTo(20, 0);
      expect(g.walkable[nodeAt(x, -28)], `hill at x ${x}`).toBe(1);
    }
    for (const x of [24, 28, 32]) {
      expect(slopeDeg(x + 0.5, 34.5)).toBeCloseTo(27, 0);
      expect(g.walkable[nodeAt(x, 34)], `rise at x ${x}`).toBe(1);
    }
    for (const [x, z] of [[-10, 18], [0, 20], [10, 22]] as const) {
      expect(slopeDeg(x + 0.5, z + 0.5)).toBeCloseTo(32, 0);
      expect(g.exists[nodeAt(x, z)]).toBe(1);
      expect(g.walkable[nodeAt(x, z)], `bank at ${x}, ${z}`).toBe(0);
    }
    for (const [x, z] of [[7, 0], [0, -7], [-8, 2]] as const) {
      expect(slopeDeg(x + 0.5, z + 0.5)).toBeCloseTo(40.4, 0);
      expect(g.walkable[nodeAt(x, z)], `cliff at ${x}, ${z}`).toBe(0);
    }
    // the mesa's top is flat but only reached up its cliffs: not floor
    expect(g.walkable[nodeAt(0, 0)]).toBe(0);
  });

  it('climbs natural slopes in steps the 0.45 m rule refused, and keeps off the bank', () => {
    const nodes = findNodePath(g, [10, 0.5, 10], [-10, 9, 33])!;
    expect(nodes).not.toBeNull();
    let biggest = 0;
    for (let n = 1; n < nodes.length; n++) biggest = Math.max(biggest, g.height[nodes[n]!]! - g.height[nodes[n - 1]!]!);
    expect(biggest).toBeGreaterThan(NAV_MAX_STEP);
    for (const k of nodes) {
      const c = g.centerOf(k);
      expect(slopeDeg(c[0], c[2]), `${c[0]}, ${c[2]}`).toBeLessThanOrEqual(NAV_TERRAIN_SLOPE_DEG + 0.01);
    }
    // up the rise at the east end, not the bank in front
    expect(Math.max(...nodes.map((k) => g.centerOf(k)[0]))).toBeGreaterThan(20);
  });

  it('counts terrain as floor at any height, and a deck on terrain from the ground under it', () => {
    const shelf = nodeAt(-20, 33);
    expect(g.height[shelf]).toBeCloseTo(9, 3);
    expect(g.height[shelf]).toBeGreaterThan(NAV_MAX_FLOOR);
    expect(g.walkable[shelf]).toBe(1);
    const deck = nodeAt(-35, 34);
    expect(g.height[deck]).toBeCloseTo(10, 3);
    expect(g.walkable[deck]).toBe(1);
    // the wall tops are still not floor
    expect(g.walkable[nodeAt(-59.5, 0)]).toBe(1);
    expect(g.isWalkable(...g.cellOf(-60.5, 0))).toBe(false);
  });

  it('measures drive times with the slope policy: cos² of the speed across the ground going up, all of it going down', async () => {
    const w = await World.create({ map: TERRAIN_SLOPE, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
    const s = w.nav;
    const low: [number, number, number] = [-10.5, 0, 0.5];
    const high: [number, number, number] = [25.5, 6, 0.5];
    // 20 m flat at 9 m/s; 16 m across the slope (grade 3/8) at 9 × 1 / (1 + 9/64) m/s: 2.0278 s
    expect(travelTime(s, low, high)!).toBeCloseTo(4.25, 1);
    expect(Math.abs(travelTime(s, low, high)! - 4.25)).toBeLessThan(0.02);
    // down: 36 m across at 9 m/s
    expect(Math.abs(travelTime(s, high, low)! - 4)).toBeLessThan(0.02);
    // A* prices the same policy: a move up the slope costs 1 + 9/64 of a level one, down 1
    const { climb, step } = s.routeTables();
    const k = s.idx(...s.cellOf(8.5, 0.5));
    const east = 0; // ROUTE_DIRS[0] = +x
    const west = 1;
    expect(step[k * 8 + east]).toBeGreaterThanOrEqual(0);
    expect(climb![k * 8 + east]).toBeCloseTo(1.140625, 5);
    expect(climb![k * 8 + west]).toBe(1);
    const flatNode = s.idx(...s.cellOf(-10.5, 0.5));
    expect(climb![flatNode * 8 + east]).toBe(1);
    // a map without terrain has no such table (its routes are priced exactly as before)
    expect((await makeWorld()).nav.routeTables().climb).toBeNull();
    w.dispose();
  });

  it('reads a slow zone draped over the terrain at the ground under it', () => {
    // the mud in the hollow: one flat decal over a bowl 3 m deep
    for (const [x, z] of [[-36, -2], [-39, 1], [-33, -5]] as const) {
      const k = nodeAt(x, z);
      expect(g.terrain[k]).toBe(1);
      expect(g.slow[k], `${x}, ${z}`).toBeCloseTo(0.3, 5);
      expect(terrainAt(TERRAINLAB, [x, g.height[k]!, z]).slow).toBeCloseTo(0.3, 5);
    }
    expect(g.slow[nodeAt(-36, 8)]).toBe(0);
  });

  it('routes from base to base over the terrain, and into the hollow and onto the hill', () => {
    expect(findPath(g, TERRAINLAB.spawns.red[0]!, TERRAINLAB.spawns.blue[0]!)).not.toBeNull();
    for (const p of TERRAINLAB.pickups) expect(findPath(g, TERRAINLAB.spawns.red[0]!, p), `pick-up ${p}`).not.toBeNull();
  });
});
