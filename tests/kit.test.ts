// Map kit (src/shared/maps/kit.ts): sunken ground (floors below y = 0) and the wall builders,
// proved through small hand-made MapDefs run in a real World (nav grid + physics).

import { describe, expect, it } from 'vitest';
import { arenaShell, arenaWalls, ramp, span, sunkenGround, wallX, wallZ, type Pit } from '../src/shared/maps/kit';
import type { MapDef, MapPrimitive } from '../src/shared/maps/types';
import { deg2rad } from '../src/shared/math';
import type { Vec3 } from '../src/shared/types';
import { findRoute } from '../src/sim/nav/astar';
import { G_MAP } from '../src/sim/physics';
import { World } from '../src/sim/World';
import { TEST_ARENA } from './arena';
import { run, spec } from './helpers';

const W = 40;
const D = 30;

let mapSerial = 0;
/**
 * A 40 x 30 m map: arenaWalls + sunkenGround(pits) + extra prims; spawns on the ground at
 * x = ±17. Each call gets its own id: nav grids are cached by map id (getNavGrid).
 */
function pitMap(pits: Pit[], extra: MapPrimitive[] = []): MapDef {
  const side = (x: number): Vec3[] => [-8, -4, 0, 4, 8].map((z) => [x, 0, z] as Vec3);
  return {
    ...TEST_ARENA,
    id: `kitpits${++mapSerial}`,
    name: 'Kit Pits',
    bounds: { minX: -W / 2, maxX: W / 2, minZ: -D / 2, maxZ: D / 2 },
    primitives: [...sunkenGround(W, D, pits), ...arenaWalls(W, D, 6), ...extra],
    spawns: { red: side(-17), blue: side(17) },
    bases: { red: [-17, 0, 0], blue: [17, 0, 0] },
    batteries: { red: [-18, 0, 0], blue: [18, 0, 0] },
    bombSpawns: { red: [-16, 0, -12], blue: [16, 0, 12] },
    bombTargets: { red: [-16, 0, 12], blue: [16, 0, -12] },
    pickups: [[-14, 0, 12], [14, 0, -12]],
    jumpPads: [],
    elevators: [],
    props: [],
  };
}

async function worldOn(map: MapDef): Promise<World> {
  return World.create({ map, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
}

/** Pit x -10..10, z -6..6 at -6; a 1:3 ramp (x -8..10, z -6..-2) rises east out of it. */
const PIT: Pit = { x0: -10, x1: 10, z0: -6, z1: 6, floor: -6 };
const PIT_RAMP = ramp(1, -4, 4, 18, 6, '+x', 'ramp', -6);
const GROUND_PT: Vec3 = [-15, 0, 0];
const PIT_PT: Vec3 = [-5, -6, 3];

describe('sunkenGround', () => {
  it('with no pits is the same single slab as arenaShell\'s floor', () => {
    expect(sunkenGround(W, D, [])).toEqual([arenaShell(W, D, 6)[0]]);
  });

  it('one pit at -6: walkable floor at -6 inside and 0 around it, no gaps between tiles', async () => {
    const w = await worldOn(pitMap([PIT], [PIT_RAMP]));
    const g = w.nav;
    const floorAt = (x: number, z: number): number => {
      const [i, j] = g.cellOf(x, z);
      const ks = g.nodesAt(i, j);
      expect(ks.length).toBe(1);
      return g.height[ks[0]!]!;
    };
    expect(floorAt(-5, 3)).toBeCloseTo(-6, 1);
    expect(floorAt(9.5, 5.5)).toBeCloseTo(-6, 1);
    expect(floorAt(-10.5, 0)).toBeCloseTo(0, 1);
    expect(floorAt(0, 6.5)).toBeCloseTo(0, 1);
    expect(floorAt(15, -12)).toBeCloseTo(0, 1);
    for (let j = 0; j < g.d; j++) for (let i = 0; i < g.w; i++) expect(g.isWalkable(i, j), `column ${i},${j}`).toBe(true);
    // Ground ring around the pit + the pit floor, merged: 5 pieces.
    expect(sunkenGround(W, D, [PIT])).toHaveLength(5);
  });

  it('a ramp from the pit floor to the ground connects them both ways', async () => {
    const g = (await worldOn(pitMap([PIT], [PIT_RAMP]))).nav;
    const down = findRoute(g, GROUND_PT, PIT_PT, { links: false });
    const up = findRoute(g, PIT_PT, GROUND_PT, { links: false });
    expect(down).not.toBeNull();
    expect(up).not.toBeNull();
    const end = down![down!.length - 1]!.pos;
    expect(end[1]).toBeCloseTo(-6, 1);
    expect(Math.hypot(end[0] - PIT_PT[0], end[2] - PIT_PT[2])).toBeLessThan(1.5);
    // The way up leaves the pit by the ramp's top end (x > 8, z -6..-2).
    expect(up!.some((s) => s.pos[0] > 8 && s.pos[2] < -1.5 && s.pos[1] > -3)).toBe(true);
  });

  // A pit needs a ramp out to be floor: the nav grid keeps only floor that is reachable from
  // the spawns in both directions (by design: no pits a robot can fall into but not leave).
  it('without the ramp the pit floor is sampled at -6 but is not walkable nav floor', async () => {
    const g = (await worldOn(pitMap([PIT]))).nav;
    const [i, j] = g.cellOf(PIT_PT[0], PIT_PT[2]);
    const k = g.node(i, j, 0);
    expect(g.exists[k]).toBe(1);
    expect(g.height[k]).toBeCloseTo(-6, 1);
    expect(g.isWalkable(i, j)).toBe(false);
    const down = findRoute(g, GROUND_PT, PIT_PT, { links: false })!;
    expect(down[down.length - 1]!.pos[1]).toBeCloseTo(0, 1);
  });

  it('a deck over the pit (top 0, underside -1) gives two floors in a column: 0 and -6', async () => {
    // Bridge across the pit along z at x -10..-8 (clear of the ramp at x -8..10).
    const deck = span(-10, -8, -6, 6, 1, 'deck', -1);
    const g = (await worldOn(pitMap([PIT], [PIT_RAMP, deck]))).nav;
    const [i, j] = g.cellOf(-9, 2);
    const floors: number[] = [];
    for (let l = 0; l < g.layers; l++) {
      const k = g.node(i, j, l);
      if (g.exists[k]) floors.push(g.height[k]!);
    }
    expect(floors).toHaveLength(2);
    expect(floors[0]).toBeCloseTo(0, 1);
    expect(floors[1]).toBeCloseTo(-6, 1);
    expect(g.nodesAt(i, j)).toHaveLength(2);
  });

  it('A* routes over a bridge and through the space under it without mixing the levels', async () => {
    // (Moved here from the old Gulch map's bridge-over-the-underpass test when that map left.)
    // A 4 m bridge across the pit along x (z 2..6, top 0, underside -1), clear of the ramp.
    const UNDER = (p: Vec3): boolean => Math.abs(p[0]) < 9.5 && p[2] > 2.5 && p[2] < 5.5;
    const bridge = span(-10, 10, 2, 6, 1, 'deck', -1);
    const g = (await worldOn(pitMap([PIT], [PIT_RAMP, bridge]))).nav;
    /** The (smoothed) route's legs, sampled every 0.5 m. */
    const along = (from: Vec3, r: { pos: Vec3 }[]): Vec3[] => {
      const pts = [from, ...r.map((s) => s.pos)];
      const out: Vec3[] = [];
      for (let k = 1; k < pts.length; k++) {
        const [a, b] = [pts[k - 1]!, pts[k]!];
        const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / 0.5));
        for (let t = 0; t <= n; t++) out.push([a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n, a[2] + ((b[2] - a[2]) * t) / n]);
      }
      return out;
    };
    // Across on top: the route crosses the pit on the deck, never going down into it.
    const top = findRoute(g, [-14, 0, 4], [14, 0, 4], { links: false })!;
    expect(top).not.toBeNull();
    expect(along([-14, 0, 4], top).some(UNDER)).toBe(true);
    for (const s of top) expect(s.pos[1], `deck waypoint ${s.pos}`).toBeGreaterThan(-0.5);
    // Along the pit floor into the space under the bridge: every waypoint stays on the pit floor.
    const low = findRoute(g, [-5, -6, -1], [5, -6, 4], { links: false })!;
    expect(low).not.toBeNull();
    expect(low.some((s) => UNDER(s.pos))).toBe(true);
    for (const s of low) expect(s.pos[1], `pit waypoint ${s.pos}`).toBeLessThan(-5.5);
    // Deck → the pit floor straight below: drops off the deck and ends on the pit floor.
    const drop = findRoute(g, [0, 0, 4], [0, -6, 4], { links: false })!;
    expect(drop[drop.length - 1]!.pos[1]).toBeLessThan(-5.5);
    // Pit floor under the bridge → onto the bridge: up the ramp, ends on the deck.
    const up = findRoute(g, [0, -6, 4], [0, 0, 4], { links: true })!;
    expect(up[up.length - 1]!.pos[1]).toBeGreaterThan(-0.5);
  });

  it('touching / overlapping pits at -6 and -3 keep their own floors (the lower wins in an overlap)', async () => {
    const deep: Pit = { x0: -10, x1: 0, z0: -6, z1: 6, floor: -6 };
    const floorOf = (g: World['nav'], x: number, z: number): number => {
      const [i, j] = g.cellOf(x, z);
      const k = g.node(i, j, 0);
      expect(g.exists[k]).toBe(1);
      return g.height[k]!;
    };
    for (const shallow of [
      { x0: 0, x1: 10, z0: -6, z1: 6, floor: -3, material: 'shelf' },
      { x0: -2, x1: 10, z0: -4, z1: 8, floor: -3, material: 'shelf' },
    ] as Pit[]) {
      const prims = sunkenGround(W, D, [deep, shallow]);
      // One shared bottom, 1 m under the lowest floor.
      for (const p of prims) expect(p.pos[1] - p.size[1] / 2).toBeCloseTo(-7, 6);
      expect(prims.filter((p) => p.material === 'shelf').length).toBeGreaterThan(0);
      const g = (await worldOn(pitMap([deep, shallow]))).nav;
      expect(floorOf(g, -5, 0)).toBeCloseTo(-6, 1);
      expect(floorOf(g, -0.5, 0)).toBeCloseTo(-6, 1);
      expect(floorOf(g, 0.5, 0)).toBeCloseTo(-3, 1);
      expect(floorOf(g, 5, 0)).toBeCloseTo(-3, 1);
      expect(floorOf(g, -15, 0)).toBeCloseTo(0, 1);
    }
  });

  it('a robot placed on the pit floor stays on it, also when driven into the pit side', async () => {
    const w = await worldOn(pitMap([PIT]));
    w.mode.state.phase = 'active';
    w.mode.state.timer = 300;
    const r = w.getRobot(1)!;
    w.spawnRobotAt(r, [-5, -6, 3], 0);
    run(w, 60);
    expect(Math.abs(r.pos[1] + 6)).toBeLessThan(0.3);
    expect(Math.hypot(r.pos[0] + 5, r.pos[2] - 3)).toBeLessThan(0.5);
    // Drive west into the pit wall (x = -10) for 3 s: blocked by the solid side, still at -6.
    run(w, 180, { 1: { moveY: 1, aimYaw: deg2rad(-90) } });
    expect(Math.abs(r.pos[1] + 6)).toBeLessThan(0.3);
    expect(r.pos[0]).toBeLessThan(-8);
    expect(r.pos[0]).toBeGreaterThan(-10);
  });
});

describe('wallX gaps', () => {
  it('a door gap is walkable; a window gap (sill / lintel) blocks walking but not sight', async () => {
    // 1 m wall along x at z 0..1, x -6..6: door x -1..1, window x 3..5 (sill 1.2, lintel 3.6).
    const wall = wallX(0, -6, 6, 6, 'wall', 0, [[-1, 1], { from: 3, to: 5, sill: 1.2, lintel: 3.6 }]);
    const w = await worldOn(pitMap([], wall));
    const g = w.nav;
    expect(g.isWalkable(...g.cellOf(0, 0.5))).toBe(true);
    expect(g.isWalkable(...g.cellOf(-3, 0.5))).toBe(false);
    expect(g.isWalkable(...g.cellOf(4, 0.5))).toBe(false);
    expect(w.physics.lineOfSight([4, 2.5, -3], [4, 2.5, 4], G_MAP)).toBe(true);
    expect(w.physics.lineOfSight([4, 0.6, -3], [4, 0.6, 4], G_MAP)).toBe(false); // sill
    expect(w.physics.lineOfSight([4, 4.5, -3], [4, 4.5, 4], G_MAP)).toBe(false); // lintel
    expect(w.physics.lineOfSight([-3, 2.5, -3], [-3, 2.5, 4], G_MAP)).toBe(false); // solid wall
  });

  it('a roofed room with a door at each end: walkable inside, and the route between the doors goes through it', async () => {
    // (Moved here from the old Wrenfield map's enterable-house test when that map left.)
    // Room x -8..8, z -6..6 inside 1 m walls, 6 m ceiling (a 1 m roof slab on top); a 4 m door
    // in the west wall (z -2..2) and one in the east wall (z 1..5).
    const room = [
      ...wallX(-7, -9, 9, 6, 'house'),
      ...wallX(6, -9, 9, 6, 'house'),
      ...wallZ(-9, -6, 6, 6, 'house', 0, [[-2, 2]]),
      ...wallZ(8, -6, 6, 6, 'house', 0, [[1, 5]]),
      span(-9, 9, -7, 7, 1, 'roof', 6),
    ];
    const g = (await worldOn(pitMap([], room))).nav;
    let cells = 0;
    let open = 0;
    for (let x = -7.5; x <= 7.5; x++)
      for (let z = -5.5; z <= 5.5; z++) {
        cells++;
        const [i, j] = g.cellOf(x, z);
        const k = g.nodeNear(i, j, 0, 0.3);
        if (k >= 0 && g.walkable[k]) open++;
      }
    expect(open / cells, 'walkable share inside').toBeGreaterThan(0.6);
    const from: Vec3 = [-11.5, 0, 0];
    const route = findRoute(g, from, [11.5, 0, 3], { links: false });
    expect(route).not.toBeNull();
    // (smoothed: sample along the legs)
    const pts: Vec3[] = [from, ...route!.map((n) => n.pos)];
    let through = false;
    for (let k = 1; k < pts.length; k++)
      for (let t = 0; t <= 1; t += 0.05) {
        const x = pts[k - 1]![0] + (pts[k]![0] - pts[k - 1]![0]) * t;
        const z = pts[k - 1]![2] + (pts[k]![2] - pts[k - 1]![2]) * t;
        if (x > -7 && x < 7 && z > -5 && z < 5) through = true;
      }
    expect(through, 'the route goes through the room').toBe(true);
  });
});
