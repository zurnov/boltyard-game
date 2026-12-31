// Nav grid faults reported by the Gulch builder, proved on small hand-made maps:
//  1. a drop edge must never fall THROUGH a tall solid standing on an upper floor (a boxcar on a
//     bridge deck, a 3 m screen on a roof) to the floor under it;
//  2. a diagonal slot narrower than a robot (two masses corner to corner, or a ~1 m diagonal gap)
//     is not a passage, while a 3 m straight passage still is.

import { describe, expect, it } from 'vitest';
import { arenaShell, arenaWalls, ramp, span, sunkenGround, type Pit } from '../src/shared/maps/kit';
import type { MapDef, MapPrimitive } from '../src/shared/maps/types';
import type { Vec3 } from '../src/shared/types';
import { findNodePath, findRoute } from '../src/sim/nav/astar';
import { NAV_MAX_STEP, type NavGrid } from '../src/sim/nav/grid';
import { World } from '../src/sim/World';
import { TEST_ARENA } from './arena';
import { spec } from './helpers';

let serial = 0;
/** W x D arena (walls 6 m) with its own id (nav grids are cached by map id); spawns at x = ±(W/2 - 3). */
function mapOf(W: number, D: number, ground: MapPrimitive[], extra: MapPrimitive[]): MapDef {
  const sx = W / 2 - 3;
  const side = (x: number): Vec3[] => [-8, -4, 0, 4, 8].map((z) => [x, 0, z] as Vec3);
  return {
    ...TEST_ARENA,
    id: `navfaults${++serial}`,
    name: 'Nav Faults',
    bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
    primitives: [...ground, ...extra],
    spawns: { red: side(-sx), blue: side(sx) },
    bases: { red: [-sx, 0, 0], blue: [sx, 0, 0] },
    batteries: { red: [-sx - 1, 0, 0], blue: [sx + 1, 0, 0] },
    bombSpawns: { red: [-sx, 0, -10], blue: [sx, 0, 10] },
    bombTargets: { red: [-sx, 0, 10], blue: [sx, 0, -10] },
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

/** Walkable node of the column under (x, z) at about height y. */
function nodeAt(g: NavGrid, x: number, y: number, z: number): number {
  const [i, j] = g.cellOf(x, z);
  const k = g.nodeNear(i, j, y, 0.3);
  expect(k, `walkable floor at ${x}, ${y}, ${z}`).toBeGreaterThanOrEqual(0);
  return k;
}

/** Columns covered by the footprint x0..x1, z0..z1 (cell centres inside it). */
function inside(g: NavGrid, k: number, x0: number, x1: number, z0: number, z1: number): boolean {
  const c = g.centerOf(k);
  return c[0] > x0 && c[0] < x1 && c[2] > z0 && c[2] < z1;
}

/** Every drop edge (one-way, more than a step down) along a raw A* node path. */
function dropsOf(g: NavGrid, path: number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let n = 1; n < path.length; n++) if (g.height[path[n - 1]!]! - g.height[path[n]!]! > NAV_MAX_STEP) out.push([path[n - 1]!, path[n]!]);
  return out;
}

function routeLength(from: Vec3, steps: { pos: Vec3 }[]): number {
  let len = 0;
  let p = from;
  for (const s of steps) {
    len += Math.hypot(s.pos[0] - p[0], s.pos[2] - p[2]);
    p = s.pos;
  }
  return len;
}

describe('nav fault 1: no drop through a tall solid standing on an upper floor', () => {
  // 60 x 50 m flat ground at 0; a deck x -6..6, z -14..-6, top +7 (1 m thick), reached by a
  // 1:3 ramp from the north (x -6..-2); a 3 x 4 x 3 m solid on the deck at x 0..3, z -12..-8.
  const SOLID: [number, number, number, number] = [0, 3, -12, -8];
  const deckMap = (): MapDef =>
    mapOf(60, 50, arenaShell(60, 50, 6), [
      span(-6, 6, -14, -6, 1, 'platform', 6),
      ramp(-4, 4.5, 4, 21, 7, '-z', 'ramp', 0),
      span(SOLID[0], SOLID[1], SOLID[2], SOLID[3], 3, 'crate', 7),
    ]);

  it('deck beside the solid: no step / drop into the solid\'s column, but the open deck edge still drops to the ground', async () => {
    const g = await navOf(deckMap());
    const deck = nodeAt(g, -0.5, 7, -10);
    const under = nodeAt(g, 1.5, 0, -10); // the ground under the deck, under the solid
    expect(g.stepTo(deck, 1, 0, true)).toBe(-1);
    expect(g.stepTo(deck, 1, 0, false)).toBe(-1);
    // The deck's open east and south edges are real 7 m drops onto the ground.
    expect(g.stepTo(nodeAt(g, 5.5, 7, -10), 1, 0, true)).toBe(nodeAt(g, 6.5, 0, -10));
    expect(g.stepTo(nodeAt(g, 1.5, 7, -13.5), 0, -1, true)).toBe(nodeAt(g, 1.5, 0, -14.5));
    // A route from the deck to the ground under the solid goes off an open edge, never through it.
    const path = findNodePath(g, g.centerOf(deck), g.centerOf(under), { links: false })!;
    expect(path).not.toBeNull();
    expect(path[path.length - 1]).toBe(under);
    const drops = dropsOf(g, path);
    expect(drops.length).toBeGreaterThan(0);
    for (const [, b] of drops) expect(inside(g, b, SOLID[0] - 1, SOLID[1] + 1, SOLID[2] - 1, SOLID[3] + 1), `drop lands at ${g.centerOf(b)}`).toBe(false);
    const route = findRoute(g, g.centerOf(deck), g.centerOf(under), { links: false })!;
    expect(routeLength(g.centerOf(deck), route)).toBeGreaterThan(5);
  });

  it('no deck node anywhere has a drop edge into a column under the solid', async () => {
    const g = await navOf(deckMap());
    for (let k = 0; k < g.size; k++) {
      if (!g.walkable[k] || Math.abs(g.height[k]! - 7) > 0.3) continue;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
        const nk = g.stepTo(k, di, dj, true);
        if (nk < 0) continue;
        expect(inside(g, nk, ...SOLID), `${g.centerOf(k)} -> ${g.centerOf(nk)}`).toBe(false);
      }
    }
  });

  it('a 3 m solid on a bridge over a pit at -6: no drop through it to the pit floor, the bridge edge still drops', async () => {
    // Pit x -12..12, z -6..6 at -6 with a ramp out (x -6..12, z -6..-2); a bridge x -12..-6
    // across it (top 0, 1 m thick) carrying a 3 x 4 x 3 m solid at x -10..-7, z -2..2.
    const pit: Pit = { x0: -12, x1: 12, z0: -6, z1: 6, floor: -6 };
    const g = await navOf(
      mapOf(60, 40, [...sunkenGround(60, 40, [pit]), ...arenaWalls(60, 40, 6)], [
        ramp(3, -4, 4, 18, 6, '+x', 'ramp', -6),
        span(-12, -6, -6, 6, 1, 'platform', -1),
        span(-10, -7, -2, 2, 3, 'crate', 0),
      ]),
    );
    const bridge = nodeAt(g, -10.5, 0, 0);
    const pitUnder = nodeAt(g, -9.5, -6, 0);
    expect(g.stepTo(bridge, 1, 0, true)).toBe(-1);
    // From the bridge's other side too (east of the solid, x -6.5).
    expect(g.stepTo(nodeAt(g, -6.5, 0, 0), -1, 0, true)).toBe(-1);
    // The bridge's open east edge (beyond the solid) is a real 6 m drop into the pit.
    expect(g.stepTo(nodeAt(g, -6.5, 0, 4), 1, 0, true)).toBe(nodeAt(g, -5.5, -6, 4));
    const path = findNodePath(g, g.centerOf(bridge), g.centerOf(pitUnder), { links: false })!;
    expect(path[path.length - 1]).toBe(pitUnder);
    for (const [, b] of dropsOf(g, path)) expect(inside(g, b, -11, -6, -3, 3), `drop lands at ${g.centerOf(b)}`).toBe(false);
  });

  it('still drops off a ledge into a column whose upper floor is an overhead deck with room under it', async () => {
    // A 3 m ledge x -20..-10 (ramped from the west) facing open ground; a deck at +7.5 top
    // (underside 6.5) over x -10..-4: stepping off the ledge under the deck is a real 3 m drop.
    const g = await navOf(
      mapOf(60, 40, arenaShell(60, 40, 6), [
        span(-20, -10, -4, 4, 3, 'platform', 0),
        ramp(-15, 8, 4, 9, 3, '-z', 'ramp', 0),
        span(-10, -4, -4, 4, 1, 'platform', 6.5),
      ]),
    );
    const ledge = nodeAt(g, -10.5, 3, 0);
    expect(g.stepTo(ledge, 1, 0, true)).toBe(nodeAt(g, -9.5, 0, 0));
  });
});

describe('nav fault 2: diagonal slots narrower than a robot are not passages', () => {
  // 40 x 30 m flat arena. Two 9 m, 4 m tall masses: A's north-east corner at (ax, az), B's
  // south-west corner at (bx, bz). A route from the north-west of the meeting point to its
  // south-east must go round a mass (about 20 m), not through the slot (about 8.5 m).
  const masses = (ax: number, az: number, bx: number, bz: number): MapDef =>
    mapOf(40, 30, arenaShell(40, 30, 6), [span(ax - 9, ax, az - 9, az, 4, 'wall'), span(bx, bx + 9, bz, bz + 9, 4, 'wall')]);

  const cases: [string, number, number, number, number][] = [
    ['corner to corner on cell edges', 0, 0, 0, 0],
    ['corner to corner off the cell grid', 0.3, 0.6, 0.3, 0.6],
    ['a 1 m diagonal gap', 0, 0, 0.7, 0.7],
    ['a 1 m diagonal gap off the cell grid', 0.35, 0.2, 1.05, 0.9],
  ];
  for (const [name, ax, az, bx, bz] of cases) {
    it(`${name}: the route goes round`, async () => {
      const g = await navOf(masses(ax, az, bx, bz));
      const mx = (ax + bx) / 2;
      const mz = (az + bz) / 2;
      const from: Vec3 = [mx - 3, 0, mz + 3];
      const to: Vec3 = [mx + 3, 0, mz - 3];
      for (const [a, b] of [[from, to], [to, from]] as const) {
        const route = findRoute(g, a, b, { links: false });
        expect(route).not.toBeNull();
        const end = route![route!.length - 1]!.pos;
        expect(Math.hypot(end[0] - b[0], end[2] - b[2])).toBeLessThan(1.2);
        expect(routeLength(a, route!), `${a} -> ${b}`).toBeGreaterThan(15);
      }
    });
  }

  it('a 2.5 m diagonal gap that looks like a slot on the 1 m cells (corners at -0.4 and 1.4) is still a passage', async () => {
    const g = await navOf(masses(-0.4, -0.4, 1.4, 1.4));
    // The node between the corners has both diagonal neighbours solid, but a robot fits.
    expect(g.isWalkable(...g.cellOf(0.5, 0.5))).toBe(true);
    expect(g.isWalkable(...g.cellOf(-0.5, -0.5))).toBe(false);
    expect(g.isWalkable(...g.cellOf(1.5, 1.5))).toBe(false);
    const from: Vec3 = [-2.5, 0, 3.5];
    const to: Vec3 = [3.5, 0, -2.5];
    for (const [a, b] of [[from, to], [to, from]] as const) {
      const route = findRoute(g, a, b, { links: false })!;
      expect(route).not.toBeNull();
      expect(routeLength(a, route), `${a} -> ${b}`).toBeLessThan(10);
    }
  });

  // Two 9 m deep masses filling the arena's width but for a 3 m straight passage at x = c ± 1.5
  // (on and off the cell grid): the only way from south to north, and it is taken.
  for (const c of [0, 0.3]) {
    it(`a 3 m wide straight passage between two masses is still used (centre x ${c})`, async () => {
      const g = await navOf(mapOf(40, 30, arenaShell(40, 30, 6), [span(-20, c - 1.5, -4.5, 4.5, 4, 'wall'), span(c + 1.5, 20, -4.5, 4.5, 4, 'wall')]));
      const from: Vec3 = [c, 0, -10];
      const to: Vec3 = [c, 0, 10];
      for (const [a, b] of [[from, to], [to, from]] as const) {
        const route = findRoute(g, a, b, { links: false })!;
        expect(route).not.toBeNull();
        const end = route[route.length - 1]!.pos;
        expect(Math.hypot(end[0] - b[0], end[2] - b[2])).toBeLessThan(1.2);
        expect(routeLength(a, route)).toBeLessThan(21);
      }
    });
  }
});
