// The nav grid samples prism and convex pieces like any other collider (issue #93): a tall
// triangle is no floor inside its outline and leaves the cut-off corner of its box open, a low
// prism's top is floor, and a convex bank's slope carries floor from the street up onto it.

import { describe, expect, it } from 'vitest';
import { arenaShell, convexPiece, prism } from '../src/shared/maps/kit';
import type { MapDef, MapPrimitive } from '../src/shared/maps/types';
import type { Vec3 } from '../src/shared/types';
import { findNodePath } from '../src/sim/nav/astar';
import type { NavGrid } from '../src/sim/nav/grid';
import { World } from '../src/sim/World';
import { TEST_ARENA } from './arena';
import { spec } from './helpers';

let serial = 0;
/** 60 x 50 m arena with its own id (nav grids are cached by map id). */
function mapOf(extra: MapPrimitive[]): MapDef {
  const side = (x: number): Vec3[] => [-8, -4, 0, 4, 8].map((z) => [x, 0, z] as Vec3);
  return {
    ...TEST_ARENA,
    id: `solidsnav${++serial}`,
    bounds: { minX: -30, maxX: 30, minZ: -25, maxZ: 25 },
    primitives: [...arenaShell(60, 50, 6), ...extra],
    spawns: { red: side(-27), blue: side(27) },
    bases: { red: [-27, 0, 0], blue: [27, 0, 0] },
    batteries: { red: [-28, 0, 0], blue: [28, 0, 0] },
    bombSpawns: { red: [-27, 0, -10], blue: [27, 0, 10] },
    bombTargets: { red: [-27, 0, 10], blue: [27, 0, -10] },
    pickups: [],
    jumpPads: [],
    elevators: [],
    props: [],
  };
}

async function navOf(map: MapDef): Promise<NavGrid> {
  const w = await World.create({ map, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
  return w.nav;
}

/** Walkable node of the column under (x, z) within 0.5 m of height y, or -1. */
function walkableAt(g: NavGrid, x: number, y: number, z: number): number {
  const [i, j] = g.cellOf(x, z);
  return g.nodeNear(i, j, y, 0.5);
}

describe('nav rasterises prisms and convex pieces', () => {
  it('a tall triangle is no floor inside its outline; the cut-off corner of its box stays floor', async () => {
    // right angle at (-10, -10), legs 16 m along +x and +z, 9 m tall
    const g = await navOf(mapOf([prism([[-10, -10], [6, -10], [-10, 6]], 9, 'rock')]));
    expect(walkableAt(g, -6.5, 0, -6.5)).toBe(-1);
    expect(walkableAt(g, -6.5, 9, -6.5)).toBe(-1);
    // inside the box, beyond the hypotenuse (x + z = -4) by 3.5 m: open floor
    expect(walkableAt(g, 1.5, 0, 1.5)).toBeGreaterThanOrEqual(0);
  });

  it('a low prism step is floor at its top height', async () => {
    const g = await navOf(mapOf([prism([[0, 0], [10, -4], [14, 6], [4, 10]], 0.4, 'platform')]));
    const k = walkableAt(g, 7.5, 0.4, 3.5);
    expect(k).toBeGreaterThanOrEqual(0);
    expect(g.height[k]!).toBeCloseTo(0.4, 1);
  });

  it('a convex bank carries floor up its slope onto its top, and routes reach it', async () => {
    // rising 1 : 3 along +x from x 0 to x 9 (3 m), a flat top to x 15
    const bank = convexPiece([[0, 0, -5], [0, 0, 5], [15, 0, -5], [15, 0, 5], [9, 3, -5], [9, 3, 5], [15, 3, -5], [15, 3, 5]], 'rock');
    const g = await navOf(mapOf([bank]));
    const mid = walkableAt(g, 4.5, 1.5, 0.5);
    expect(mid).toBeGreaterThanOrEqual(0);
    expect(g.height[mid]!).toBeCloseTo(1.5, 0);
    const top = walkableAt(g, 12.5, 3, 0.5);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(findNodePath(g, [-10.5, 0, 0.5], g.centerOf(top), { links: false })).not.toBeNull();
  });
});
