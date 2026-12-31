// sim/nav/measure.ts: travel times and fairness on the nav grid, checked on tiny hand-made
// maps whose answers can be worked out by hand. Every map has its own id (nav grids are
// cached per map id). Points sit on cell centres (x.5) so routes start and end exactly there.

import { describe, expect, it } from 'vitest';
import type { MapDef, MapPrimitive } from '../src/shared/maps/types';
import type { Vec3 } from '../src/shared/types';
import { fairnessReport, fastestFrom, routeLength, travelTime } from '../src/sim/nav/measure';
import { World } from '../src/sim/World';
import { spec } from './helpers';

/** A walled flat room x -30..30, z -20..20 with extra primitives; spawns at x = ±20.5 unless given. */
function room(id: string, extra: MapPrimitive[] = [], over: Partial<MapDef> = {}): MapDef {
  return {
    id: `measure-${id}`,
    name: id,
    theme: 'test',
    bounds: { minX: -30, maxX: 30, minZ: -20, maxZ: 20 },
    primitives: [
      { kind: 'box', pos: [0, -0.5, 0], size: [62, 1, 42], material: 'floor' },
      { kind: 'box', pos: [0, 3, 20.5], size: [62, 6, 1], material: 'wall' },
      { kind: 'box', pos: [0, 3, -20.5], size: [62, 6, 1], material: 'wall' },
      { kind: 'box', pos: [30.5, 3, 0], size: [1, 6, 42], material: 'wall' },
      { kind: 'box', pos: [-30.5, 3, 0], size: [1, 6, 42], material: 'wall' },
      ...extra,
    ],
    spawns: { red: [[-20.5, 0, 0.5]], blue: [[20.5, 0, 0.5]] },
    spawnYaw: { red: 90, blue: -90 },
    bases: { red: [-22.5, 0, 0.5], blue: [22.5, 0, 0.5] },
    batteries: { red: [-25.5, 0, 0.5], blue: [25.5, 0, 0.5] },
    bombSpawns: { red: [-15.5, 0, -10.5], blue: [15.5, 0, 10.5] },
    bombTargets: { red: [-25.5, 0, -10.5], blue: [25.5, 0, 10.5] },
    pickups: [[0.5, 0, 15.5]],
    palette: {
      sky: '#9fb2c4',
      fog: '#a9b4bd',
      fogNear: 60,
      fogFar: 160,
      ambient: '#6a7280',
      hemiGround: '#4a3b30',
      sun: '#ffe6c4',
      sunIntensity: 2,
      sunDir: [-0.45, 1, 0.35],
      materials: { floor: '#5f646b', wall: '#8a7b6c', platform: '#4f7282', ramp: '#5a7d8c', water: '#3a6a8a' },
    },
    ...over,
  };
}

/** Runs `fn` with the nav grid of `map` (a real World builds it), then disposes the world. */
async function withNav<T>(map: MapDef, fn: (w: World) => T): Promise<T> {
  const w = await World.create({ map, mode: 'tdm', players: [spec('A', 'red'), spec('B', 'blue')], seed: 1 });
  try {
    return fn(w);
  } finally {
    w.dispose();
  }
}

const near = (actual: number | null, expected: number, frac = 0.03): void => {
  expect(actual).not.toBeNull();
  expect(Math.abs(actual! - expected)).toBeLessThanOrEqual(expected * frac);
};

describe('nav measure: travel times', () => {
  it('flat open floor: 30 m at 10 m/s takes 3 s; the default speed is 9 m/s', async () => {
    const a: Vec3 = [-14.5, 0, 0.5];
    const b: Vec3 = [15.5, 0, 0.5];
    await withNav(room('flat'), (w) => {
      near(routeLength(w.nav, a, b), 30);
      near(travelTime(w.nav, a, b, { speed: 10 }), 3);
      near(travelTime(w.nav, a, b), 30 / 9);
    });
  });

  it('a wall with one door forces the detour through it', async () => {
    // Wall along x = 0 (1 m thick) from z -20 to 11 and 14 to 20: a 3 m door at z 11..14.
    // From 12.5 m west of the wall to 12.5 m east of it, 23 m south of the door's middle:
    // two legs of hypot(12.5, 23) instead of 25 m straight through. (The smoothed route on
    // 1 m cells crosses the door a little diagonally, so allow 5 %.)
    const wall: MapPrimitive[] = [
      { kind: 'box', pos: [0, 3, -4.5], size: [1, 6, 31], material: 'wall' },
      { kind: 'box', pos: [0, 3, 17], size: [1, 6, 6], material: 'wall' },
    ];
    await withNav(room('door', wall), (w) => {
      near(routeLength(w.nav, [-12.5, 0, -10.5], [12.5, 0, -10.5]), 2 * Math.hypot(12.5, 23), 0.05);
    });
  });

  it('a slow strip stretches the time by its share of the route; terrain 1 cancels it', async () => {
    // Wade-through water x -5..5 across the whole room, 30 % slow. 30 m route at 10 m/s:
    // 20 m dry (2 s) + 10 m at 7 m/s.
    const water: MapPrimitive[] = [{ kind: 'box', pos: [0, 0.05, 0], size: [10, 0.1, 40], material: 'water', solid: false, slow: 0.3 }];
    const a: Vec3 = [-14.5, 0, 0.5];
    const b: Vec3 = [15.5, 0, 0.5];
    await withNav(room('slow', water), (w) => {
      near(routeLength(w.nav, a, b), 30);
      near(travelTime(w.nav, a, b, { speed: 10 }), 2 + 10 / 7, 0.01);
      near(travelTime(w.nav, a, b, { speed: 10, terrain: 1 }), 3, 0.01);
    });
  });

  it('a walled-off pocket has no route: null both ways', async () => {
    // A closed box room x 20..28, z 10..18; blue's spawn inside keeps its floor on the grid.
    const pocket: MapPrimitive[] = [
      { kind: 'box', pos: [24, 3, 10.5], size: [8, 6, 1], material: 'wall' },
      { kind: 'box', pos: [24, 3, 17.5], size: [8, 6, 1], material: 'wall' },
      { kind: 'box', pos: [20.5, 3, 14], size: [1, 6, 6], material: 'wall' },
      { kind: 'box', pos: [27.5, 3, 14], size: [1, 6, 6], material: 'wall' },
    ];
    const inside: Vec3 = [24.5, 0, 14.5];
    const outside: Vec3 = [-14.5, 0, 0.5];
    await withNav(room('pocket', pocket, { spawns: { red: [outside], blue: [inside] } }), (w) => {
      expect(routeLength(w.nav, outside, inside)).toBeNull();
      expect(travelTime(w.nav, inside, outside)).toBeNull();
      near(routeLength(w.nav, inside, [23.5, 0, 12.5]), Math.hypot(1, 2), 0.01);
    });
  });

  it('a ramp up to a 3 m platform: the 3D length is longer than the flat distance', async () => {
    // Ramp x 0..10 rising 0 -> 3 m eastwards onto a platform x 10..20 (z -5..5). From x -9.5
    // on the floor to x 15.5 on the deck: 25 m flat, but the 10 m ramp is sqrt(10² + 3²) long.
    const deck: MapPrimitive[] = [
      { kind: 'box', pos: [15, 1.5, 0], size: [10, 3, 10], material: 'platform' },
      { kind: 'ramp', pos: [5, 1.5, 0], size: [6, 3, 10], rotY: 90, material: 'ramp' },
    ];
    const a: Vec3 = [-9.5, 0, 0.5];
    const b: Vec3 = [15.5, 3, 0.5];
    const expected = 15 + Math.hypot(10, 3); // 25.44; the straight chord would be 25.18
    await withNav(room('ramp', deck), (w) => {
      near(routeLength(w.nav, a, b), expected, 0.004);
      near(travelTime(w.nav, a, b, { speed: 10 }), expected / 10, 0.004);
    });
  });

  it('fastestFrom takes the nearest of several spawns', async () => {
    const spawns: Vec3[] = [
      [-20.5, 0, 0.5],
      [-5.5, 0, -10.5],
      [-20.5, 0, 10.5],
    ];
    await withNav(room('fastest'), (w) => {
      // The second spawn is hypot(20, 11) from the goal; the others are 35 and hypot(35, 10).
      near(fastestFrom(w.nav, spawns, [14.5, 0, 0.5], { speed: 10 }), Math.hypot(20, 11) / 10, 0.01);
      expect(fastestFrom(w.nav, [], [14.5, 0, 0.5])).toBeNull();
    });
  });

  it('links: a jump pad counts its A* cost in metres, and only with links: true', async () => {
    // A 3 m deck x 10..20 with no ramp; a pad at x 0.5 lands on it at x 14.5 (14 m away, so
    // the nav link costs 3 + 14 / 2 = 10). Floor x -9.5 -> pad 10 m, pad 10, deck 1 m.
    const deck: MapPrimitive[] = [{ kind: 'box', pos: [15, 1.5, 0], size: [10, 3, 10], material: 'platform' }];
    const a: Vec3 = [-9.5, 0, 0.5];
    const b: Vec3 = [15.5, 3, 0.5];
    await withNav(room('pad', deck, { jumpPads: [{ pos: [0.5, 0, 0.5], target: [14.5, 3, 0.5] }] }), (w) => {
      expect(routeLength(w.nav, a, b)).toBeNull();
      near(routeLength(w.nav, a, b, { links: true }), 21, 0.01);
      near(travelTime(w.nav, a, b, { links: true, speed: 10 }), 2.1, 0.01);
    });
  });
});

describe('nav measure: lifts (issue 148)', () => {
  // A wall at x 0..1 across the room with two 8 m doors: A at z 2..10 and B at z -18..-12. A
  // 6 x 6 m lift stands just inside door A (x -7..-1, z 3..9): with the platform down a robot
  // drives round it through A; with it up, its column and a robot's 0.9 m radius close A (the
  // gaps beside it are 1 m, a robot is 1.8 m wide), as on Drydock's Customs house (issue 147).
  const wall: MapPrimitive[] = [
    { kind: 'box', pos: [0.5, 3, -19], size: [1, 6, 2], material: 'wall' },
    { kind: 'box', pos: [0.5, 3, -5], size: [1, 6, 14], material: 'wall' },
    { kind: 'box', pos: [0.5, 3, 15], size: [1, 6, 10], material: 'wall' },
  ];
  const lift = { pos: [-4, 0, 6] as Vec3, size: [6, 0.3, 6] as Vec3, rise: 4 };
  const a: Vec3 = [-12.5, 0, 6.5];
  const b: Vec3 = [12.5, 0, 6.5];
  /** Through door B: no shorter than round its north jamb (cell z -12.5), no longer than through its middle (z -15). */
  const viaB = [Math.hypot(13, 19) + Math.hypot(12, 19), Math.hypot(13, 21.5) + Math.hypot(12, 21.5)] as const;
  const throughB = (len: number | null, speed = 1): void => {
    expect(len).not.toBeNull();
    expect(len!).toBeGreaterThanOrEqual(viaB[0] / speed);
    expect(len!).toBeLessThanOrEqual(viaB[1] / speed);
  };

  it('by default a lift shaft is shut (the worst case): the route takes the far door; lifts "down" gives the old answer', async () => {
    await withNav(room('lift-door', wall, { elevators: [lift] }), (w) => {
      // Through door A round the platform: about the straight 25 m.
      const down = routeLength(w.nav, a, b, { lifts: 'down' });
      expect(down).not.toBeNull();
      expect(down!).toBeLessThan(27);
      throughB(routeLength(w.nav, a, b));
      throughB(travelTime(w.nav, a, b, { speed: 10 }), 10);
      throughB(routeLength(w.nav, a, b, { lifts: 'worst' }));
    });
  });

  it('the fairness report lists the times that depend on the lifts, and measures the worst case', async () => {
    const map = room('lift-fair', wall, {
      elevators: [lift],
      spawns: { red: [a], blue: [[20.5, 0, 6.5]] },
      fairness: { contested: [{ name: 'east', pos: b }], entrances: { red: [], blue: [] } },
    });
    await withNav(map, (w) => {
      const r = fairnessReport(map, w.nav, { speed: 10 });
      throughB(r.contested[0]!.red, 10);
      near(r.contested[0]!.blue, 0.8, 0.01);
      const east = r.liftDependent.filter((d) => d.name === 'east');
      expect(east.map((d) => d.team)).toEqual(['red']);
      expect(east[0]!.down).toBeLessThan(2.7);
      expect(east[0]!.worst).toBe(r.contested[0]!.red);
      // Measured with the lifts down there is nothing to compare with.
      expect(fairnessReport(map, w.nav, { lifts: 'down' }).liftDependent).toEqual([]);
    });
  });

  it('a route may still ride a lift (links: true), with the same cost as with the lifts down', async () => {
    // A 3 m deck x 10..20 with no ramp; a lift x 4..10 against its west edge rises onto it.
    const deck: MapPrimitive[] = [{ kind: 'box', pos: [15, 1.5, 0], size: [10, 3, 10], material: 'platform' }];
    const up = { pos: [7, 0, 0.5] as Vec3, size: [6, 0.3, 6] as Vec3, rise: 3 };
    const from: Vec3 = [-9.5, 0, 0.5];
    const to: Vec3 = [15.5, 3, 0.5];
    await withNav(room('lift-ride', deck, { elevators: [up] }), (w) => {
      expect(routeLength(w.nav, from, to)).toBeNull();
      const down = routeLength(w.nav, from, to, { links: true, lifts: 'down' });
      expect(down).not.toBeNull();
      near(routeLength(w.nav, from, to, { links: true }), down!, 0.001);
    });
  });
});

const close = (x: number): unknown => expect.closeTo(x, 2);

describe('nav measure: fairness report', () => {
  it('measures a deliberately lopsided map: names, order, signs and values', async () => {
    // Open floor, so every leg is a straight line; at 10 m/s seconds = metres / 10.
    // Red spawn x -20.5, blue spawn x 19.5 (both z 0.5).
    const map = room('lopsided', [], {
      spawns: { red: [[-20.5, 0, 0.5]], blue: [[19.5, 0, 0.5]] },
      bases: { red: [-22.5, 0, 0.5], blue: [22.5, 0, 0.5] },
      batteries: { red: [-25.5, 0, 0.5], blue: [24.5, 0, -11.5] },
      bombSpawns: { red: [-15.5, 0, -10.5], blue: [14.5, 0, 10.5] },
      // Inside each team's base; the ENEMY plants there.
      bombTargets: { red: [-25.5, 0, -10.5], blue: [24.5, 0, 10.5] },
      fairness: {
        // 15 m from red, 25 m from blue.
        contested: [{ name: 'mid', pos: [-5.5, 0, 0.5] }],
        entrances: {
          // 6 m from red's spawn; blue comes hypot(40, 6) = 40.45 m.
          red: [{ name: 'red gate', pos: [-20.5, 0, 6.5] }],
          // 6 m from blue's spawn; red comes 34 m.
          blue: [{ name: 'blue gate', pos: [13.5, 0, 0.5] }],
        },
      },
    });
    await withNav(map, (w) => {
      const r = fairnessReport(map, w.nav, { speed: 10 });
      expect(r.contested).toEqual([{ name: 'mid', red: close(1.5), blue: close(2.5), diff: close(-1) }]);
      const redEnemy = Math.hypot(40, 6) / 10;
      expect(r.entrances).toEqual([
        { team: 'red', name: 'red gate', home: close(0.6), enemy: close(redEnemy), lead: close(redEnemy - 0.6) },
        { team: 'blue', name: 'blue gate', home: close(0.6), enemy: close(3.4), lead: close(2.8) },
      ]);
      // Battery run: steal the enemy battery, carry it home.
      const batRed = (Math.hypot(45, 12) + Math.hypot(50, 12)) / 10;
      const batBlue = (45 + Math.hypot(50, 12)) / 10;
      // Bomb run: own bomb spawn, then the target in the ENEMY base (reading the own base's
      // target instead would make the second leg 10 m for both).
      const bombRed = (Math.hypot(5, 11) + Math.hypot(40, 21)) / 10;
      const bombBlue = (Math.hypot(5, 10) + Math.hypot(40, 21)) / 10;
      expect(r.objectives).toEqual([
        { name: 'battery run', red: close(batRed), blue: close(batBlue), diff: close(batRed - batBlue) },
        { name: 'bomb run', red: close(bombRed), blue: close(bombBlue), diff: close(bombRed - bombBlue) },
        { name: 'base to base', red: close(4.3), blue: close(4.2), diff: close(0.1) },
      ]);
    });
  });

  it('a perfectly mirrored map gives diffs of about 0 and equal leads', async () => {
    // Bounds x -30.5..30.5 put cell centres on whole x, mirror-symmetric about x = 0 with a
    // column on x = 0 itself; a pillar breaks the straight line between the spawns.
    const m = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];
    const pair = (p: Vec3): Record<'red' | 'blue', Vec3> => ({ red: p, blue: m(p) });
    const base = room('mirror');
    const map = room('mirror', [], {
      bounds: { minX: -30.5, maxX: 30.5, minZ: -20, maxZ: 20 },
      primitives: [
        { kind: 'box', pos: [0, -0.5, 0], size: [64, 1, 42], material: 'floor' },
        ...base.primitives.slice(1, 3),
        { kind: 'box', pos: [31, 3, 0], size: [1, 6, 42], material: 'wall' },
        { kind: 'box', pos: [-31, 3, 0], size: [1, 6, 42], material: 'wall' },
        { kind: 'box', pos: [0, 3, 0.5], size: [3, 6, 3], material: 'wall' },
      ],
      spawns: { red: [[-20, 0, 0.5], [-20, 0, -5.5]], blue: [[20, 0, 0.5], [20, 0, -5.5]] },
      bases: pair([-22, 0, 0.5]),
      batteries: pair([-25, 0, 0.5]),
      bombSpawns: pair([-15, 0, -10.5]),
      bombTargets: pair([-25, 0, 10.5]),
      fairness: {
        contested: [
          { name: 'north', pos: [0, 0, 12.5] },
          { name: 'south', pos: [0, 0, -12.5] },
        ],
        entrances: {
          red: [{ name: 'front', pos: [-17, 0, 0.5] }, { name: 'side', pos: [-20, 0, 8.5] }],
          blue: [{ name: 'front', pos: [17, 0, 0.5] }, { name: 'side', pos: [20, 0, 8.5] }],
        },
      },
    });
    await withNav(map, (w) => {
      const r = fairnessReport(map, w.nav);
      expect(r.contested.map((c) => c.name)).toEqual(['north', 'south']);
      expect(r.entrances.map((e) => `${e.team} ${e.name}`)).toEqual(['red front', 'blue front', 'red side', 'blue side']);
      expect(r.objectives.map((o) => o.name)).toEqual(['battery run', 'bomb run', 'base to base']);
      for (const row of [...r.contested, ...r.objectives]) {
        expect(row.red, row.name).toBeGreaterThan(0);
        expect(Math.abs(row.diff), row.name).toBeLessThan(0.02);
      }
      for (let i = 0; i < r.entrances.length; i += 2) {
        expect(r.entrances[i]!.lead).toBeGreaterThan(0);
        expect(Math.abs(r.entrances[i]!.lead - r.entrances[i + 1]!.lead)).toBeLessThan(0.02);
      }
    });
  });

  it('throws when the map declares no fairness or a declared point has no route', async () => {
    const pocket: MapPrimitive[] = [
      { kind: 'box', pos: [24, 3, 10.5], size: [8, 6, 1], material: 'wall' },
      { kind: 'box', pos: [24, 3, 17.5], size: [8, 6, 1], material: 'wall' },
      { kind: 'box', pos: [20.5, 3, 14], size: [1, 6, 6], material: 'wall' },
      { kind: 'box', pos: [27.5, 3, 14], size: [1, 6, 6], material: 'wall' },
    ];
    // Red's second spawn keeps the closed room's floor on the grid; nobody can drive in.
    const spawns = { red: [[-20.5, 0, 0.5], [24.5, 0, 14.5]] as Vec3[], blue: [[20.5, 0, 0.5]] as Vec3[] };
    const map = room('fair-throws', pocket, { spawns, fairness: { contested: [{ name: 'locked room', pos: [23.5, 0, 13.5] }], entrances: { red: [], blue: [] } } });
    await withNav(map, (w) => {
      expect(() => fairnessReport({ ...map, fairness: undefined }, w.nav)).toThrow(/fairness/);
      expect(() => fairnessReport(map, w.nav)).toThrow(/locked room/);
    });
  });
});
