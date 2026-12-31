// Roofs robots can drive on (owner, 2026-11-13: "a way to get on the roof, even if that roof is
// not flat"). The nav grid treats nothing above NAV_MAX_FLOOR (7 m) as floor, so that wall and
// building tops are never floor. A piece marked `roofFloor` is the exception: its top is floor at
// any height, so a sloped roof built from ramp pieces joins the walkable grid. Proved on a small
// hand-made map: ground, a +7 m deck reached by a ramp, and a roof sloping from the deck's edge
// (7 m) up to 10 m.

import { describe, expect, it } from 'vitest';
import { arenaShell, ramp, span } from '../src/shared/maps/kit';
import type { MapDef, MapPrimitive } from '../src/shared/maps/types';
import type { Vec3 } from '../src/shared/types';
import { findNodePath } from '../src/sim/nav/astar';
import { NAV_MAX_FLOOR, type NavGrid } from '../src/sim/nav/grid';
import { World } from '../src/sim/World';
import { TEST_ARENA } from './arena';
import { spec } from './helpers';

let serial = 0;
/** 60 x 50 m arena with its own id (nav grids are cached by map id). */
function mapOf(extra: MapPrimitive[]): MapDef {
  const side = (x: number): Vec3[] => [-8, -4, 0, 4, 8].map((z) => [x, 0, z] as Vec3);
  return {
    ...TEST_ARENA,
    id: `rooffloor${++serial}`,
    name: 'Roof Floor',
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

// Deck x -6..6, z -14..-6, top +7, reached by a 1:3 ramp from the north. South of it a house
// x -6..6, z -23..-14 with a roof sloping 1:3 from the deck's edge (7 m at z -14) up to 10 m at
// z -23, and a 9 m mass beside the house (x 8..14) that nobody should ever stand on.
const pieces = (roof: Partial<MapPrimitive>): MapPrimitive[] => [
  span(-6, 6, -14, -6, 1, 'platform', 6),
  ramp(-4, 4.5, 4, 21, 7, '-z', 'ramp', 0),
  span(-6, 6, -23, -14, 7, 'tall', 0),
  { ...ramp(0, -18.5, 12, 9, 3, '-z', 'roof', 7), ...roof },
  span(8, 14, -23, -14, 9, 'tall', 0),
];
const ROOF: Vec3 = [0.5, 9, -19.5]; // two thirds up the slope
const GROUND: Vec3 = [20.5, 0, 10.5];

describe('roof floor: a marked piece is floor above the 7 m limit', () => {
  it('the test roof really is above the limit', () => {
    expect(ROOF[1]).toBeGreaterThan(NAV_MAX_FLOOR);
  });

  it('unmarked, a slope above 7 m is not floor and nothing routes onto it', async () => {
    const g = await navOf(mapOf(pieces({})));
    expect(walkableAt(g, ROOF[0], ROOF[1], ROOF[2])).toBe(-1);
    // the deck at +7 is floor as always
    expect(walkableAt(g, 0.5, 7, -10.5)).toBeGreaterThanOrEqual(0);
  });

  it('marked roofFloor, the slope is floor and a robot can drive from the ground up onto it', async () => {
    const g = await navOf(mapOf(pieces({ roofFloor: true })));
    const roof = walkableAt(g, ROOF[0], ROOF[1], ROOF[2]);
    expect(roof, 'walkable node on the roof slope').toBeGreaterThanOrEqual(0);
    expect(g.height[roof]!).toBeGreaterThan(NAV_MAX_FLOOR);
    const top = walkableAt(g, 0.5, 9.83, -22.5); // the ridge end, almost 10 m
    expect(top, 'walkable node at the top of the slope').toBeGreaterThanOrEqual(0);
    const path = findNodePath(g, GROUND, g.centerOf(top), { links: false });
    expect(path, 'a path from the ground to the top of the roof').not.toBeNull();
    expect(path![path!.length - 1]).toBe(top);
    // and back down again (it is not a pit)
    const back = findNodePath(g, g.centerOf(top), GROUND, { links: false });
    expect(back, 'a path from the roof back to the ground').not.toBeNull();
  });

  it('marking one roof does not make other tops above 7 m floor', async () => {
    const g = await navOf(mapOf(pieces({ roofFloor: true })));
    expect(walkableAt(g, 11.5, 9, -18.5)).toBe(-1);
  });
});
