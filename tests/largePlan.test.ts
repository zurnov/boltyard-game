// Large-map dressing plan (src/client/render/world/dressing/large/plan.ts): which edges of the
// floors robots drive on are drops (a deck edge, a roof edge, a pit rim, a lift shaft), worked
// out from the map's primitives alone so the markings follow the layout when it changes.
// Hand-made primitive lists with answers worked by hand.

import { describe, expect, it } from 'vitest';
import { arenaWalls, block, decal, pillar, ramp, slab, span, sunkenGround } from '../src/shared/maps/kit';
import { NAV_MAX_FLOOR } from '../src/sim/nav/grid';
import { boxFaces, boxPoint, classify, dropEdges, floorLevels, footRuns, outOfBoundsFaces, pitWalls, polygonArea, TOP_FLOOR_LEVEL, type LayoutInfo } from '../src/client/render/world/dressing/large/plan';

type Run = { a: [number, number]; b: [number, number] };
const len = (e: Run): number => Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]);
const total = (es: Run[]): number => es.reduce((s, e) => s + len(e), 0);
/** The ground: a 40 x 40 m slab with its top at y = 0. */
const ground = span(-20, 20, -20, 20, 1, 'floor', -1);

describe('drop edges', () => {
  it('a deck standing on the ground drops all round, 7 m down to the ground beside it', () => {
    const es = dropEdges([ground, span(-5, 5, -3, 3, 7, 'deck')], { levels: [7] });
    expect(es).toHaveLength(4);
    expect(total(es)).toBeCloseTo(32, 5);
    for (const e of es) {
      expect(e.top).toBe(7);
      expect(e.below).toBe(0);
    }
    // outward normals: the east edge (x = 5) faces +x
    const east = es.find((e) => e.a[0] === 5 && e.b[0] === 5)!;
    expect(east.n).toEqual([1, 0]);
  });

  it('where two decks meet at the same height there is no drop', () => {
    const es = dropEdges([ground, span(-5, 0, -3, 3, 7, 'deck'), span(0, 5, -3, 3, 7, 'deck')], { levels: [7] });
    expect(total(es)).toBeCloseTo(32, 5);
    expect(es.some((e) => e.a[0] === 0 && e.b[0] === 0)).toBe(false);
  });

  it('a parapet standing on the edge closes that stretch; the rest of the edge is still a drop', () => {
    // parapet on the east 4 m of the north edge (z = 3), on the deck's top
    const es = dropEdges([ground, span(-5, 5, -3, 3, 7, 'deck'), span(1, 5, 3, 4, 1.2, 'trim', 7)], { levels: [7] });
    const north = es.filter((e) => e.n[1] === 1);
    expect(north).toHaveLength(1);
    expect(len(north[0]!)).toBeCloseTo(6, 5);
    expect(Math.max(north[0]!.a[0], north[0]!.b[0])).toBe(1);
  });

  it('a pit rim drops to the pit floor; between two pits of the same depth there is no rim', () => {
    // two pits side by side at -6 (x -10..0 and 0..10, z -5..5) inside a walled 40 x 30 m ground
    const prims = [...sunkenGround(40, 30, [{ x0: -10, x1: 0, z0: -5, z1: 5, floor: -6 }, { x0: 0, x1: 10, z0: -5, z1: 5, floor: -6 }]), ...arenaWalls(40, 30, 6)];
    const rims = dropEdges(prims, { levels: [0, -6] });
    // the rim runs round the joint 20 x 10 m hole and nowhere else (the walls close the map's edge)
    expect(total(rims)).toBeCloseTo(60, 5);
    for (const e of rims) {
      expect(e.top).toBe(0);
      expect(e.below).toBe(-6);
    }
    expect(rims.some((e) => e.a[0] === 0 && e.b[0] === 0)).toBe(false);
  });

  it('where a ramp comes up to the deck there is no drop', () => {
    // 6 m wide ramp rising +x up to the deck's west edge (x = -5), centred on z = 0
    const es = dropEdges([ground, span(-5, 5, -3, 3, 7, 'deck'), ramp(-15.5, 0, 6, 21, 7, '+x')], { levels: [7] });
    expect(es.some((e) => e.n[0] === -1)).toBe(false);
    expect(total(es)).toBeCloseTo(26, 5);
  });

  it('a lift shaft through a deck is ringed by drop edges facing into the shaft', () => {
    const es = dropEdges([ground, ...slab(-10, 10, -10, 10, 1, 'deck', 6, [-3, 3, -3, 3])], { levels: [7] });
    const shaft = es.filter((e) => Math.max(Math.abs(e.a[0]), Math.abs(e.a[1]), Math.abs(e.b[0]), Math.abs(e.b[1])) <= 3);
    expect(total(shaft)).toBeCloseTo(24, 5);
    for (const e of shaft) {
      const mx = (e.a[0] + e.b[0]) / 2;
      const mz = (e.a[1] + e.b[1]) / 2;
      expect(mx * e.n[0] + mz * e.n[1]).toBeLessThan(0); // the normal points toward the shaft's centre
    }
  });
});

describe('pit walls', () => {
  it('the ground faces round a sunk floor are walls from the pit floor to the street, also under a slab that roofs part of the pit', () => {
    // pit x -10..10, z -5..5 at -6; a 1 m slab roofs its east half (x 0..10) at street level
    const prims = [...sunkenGround(40, 30, [{ x0: -10, x1: 10, z0: -5, z1: 5, floor: -6 }]), ...arenaWalls(40, 30, 6), span(0, 10, -5, 5, 1, 'dockSlab', -1)];
    const walls = pitWalls(prims, { levels: [0, -6] });
    expect(total(walls)).toBeCloseTo(60, 5);
    for (const w of walls) {
      expect(w.top).toBe(-6); // the floor the wall rises from
      expect(w.wallTop).toBe(0);
      // the normal points from the pit floor into the wall
      const mx = (w.a[0] + w.b[0]) / 2;
      const mz = (w.a[1] + w.b[1]) / 2;
      expect(mx * w.n[0] + mz * w.n[1]).toBeGreaterThan(0);
    }
  });

  it('a building standing on the street is no pit wall, and where a ramp leaves the pit there is none', () => {
    const prims = [...sunkenGround(40, 30, [{ x0: -10, x1: 10, z0: -5, z1: 5, floor: -6 }]), ...arenaWalls(40, 30, 6), span(12, 16, -4, 4, 9, 'wallMid'), ramp(1, 0, 6, 18, 6, '+x', 'ramp', -6)];
    const walls = pitWalls(prims, { levels: [0, -6] });
    // the ramp (x -8..10, z -3..3) rises to the east rim: the east wall keeps only z -5..-3 and 3..5
    expect(total(walls)).toBeCloseTo(60 - 6, 5);
    expect(walls.every((w) => w.top === -6)).toBe(true);
  });
});

describe('pit walls held to sunk floors', () => {
  it('a roof deck against a taller wall is no pit when only floors at or below maxTop count', () => {
    // a deck at +7 (x -5..5, z -3..3) against a 12 m wall along its north edge, on the street
    const prims = [ground, span(-5, 5, -3, 3, 1, 'deck', 6), span(-8, 8, 3, 4, 12, 'wallMid')];
    expect(total(pitWalls(prims, { levels: [0, 7] }))).toBeCloseTo(10, 5);
    expect(pitWalls(prims, { levels: [0, 7], maxTop: -2 })).toHaveLength(0);
  });
});

describe('floor levels', () => {
  it('are the heights the map puts robots and pick-ups at, rounded to whole metres, lowest first', () => {
    const map = {
      spawns: { red: [[-10, 0, 0]], blue: [[10, 0.2, 0]] },
      pickups: [[0, 7, 4], [0, -6, -4], [3, 7.1, 0]],
      perches: [[1, 7, 1]],
      jumpPads: [{ pos: [0, 0, 0], target: [0, 4, 9] }],
      elevators: [{ pos: [5, 0, 5], size: [6, 0.3, 6], rise: 7 }],
    } as unknown as Parameters<typeof floorLevels>[0];
    expect(floorLevels(map)).toEqual([-6, 0, 4, 7]);
  });
  it('a pad landing or a perch on a roof above the top floor (7 m) adds no level: roofs are dressed by their theme', () => {
    const map = {
      spawns: { red: [[-10, 0, 0]], blue: [[10, 0, 0]] },
      pickups: [[0, 7, 4], [0, 10, 9]],
      perches: [[1, 10, 1]],
      jumpPads: [{ pos: [0, 0, 0], target: [0, 10, 9] }],
      elevators: [{ pos: [5, 0, 5], size: [6, 0.3, 6], rise: 12 }],
    } as unknown as Parameters<typeof floorLevels>[0];
    expect(floorLevels(map)).toEqual([0, 7]);
    expect(TOP_FLOOR_LEVEL).toBe(NAV_MAX_FLOOR);
  });
});

describe('box faces (rotation-aware, for dressing that follows a piece turned with rotY)', () => {
  const near = (a: readonly number[], b: readonly number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 5));

  it('an unturned box has its four side faces along x and z', () => {
    // 8 x 4 m box centred on (10, -2)
    const fs = boxFaces(block(10, -2, 8, 4, 3, 'wallMid'));
    expect(fs).toHaveLength(4);
    const south = fs.find((f) => f.n[1] === -1)!;
    near(south.c, [10, -4]);
    expect(south.len).toBeCloseTo(8, 5);
    const east = fs.find((f) => f.n[0] === 1)!;
    near(east.c, [14, -2]);
    expect(east.len).toBeCloseTo(4, 5);
  });

  it('a box turned 45 degrees has its faces on the diagonals, at the right distance from its centre', () => {
    // 8 x 4 m box at the origin, rotY 45 (local +Z faces (+x, +z) / sqrt 2, local +X faces (+x, -z) / sqrt 2)
    const fs = boxFaces(block(0, 0, 8, 4, 3, 'wallMid', 0, { rotY: 45 }));
    const r = Math.SQRT1_2;
    // the long faces (8 m) face local +-Z, 2 m from the centre
    const plusZ = fs.find((f) => f.n[0] > 0 && f.n[1] > 0)!;
    near(plusZ.n, [r, r]);
    near(plusZ.c, [2 * r, 2 * r]);
    expect(plusZ.len).toBeCloseTo(8, 5);
    // the short faces (4 m) face local +-X, 4 m from the centre
    const plusX = fs.find((f) => f.n[0] > 0 && f.n[1] < 0)!;
    near(plusX.n, [r, -r]);
    near(plusX.c, [4 * r, -4 * r]);
    expect(plusX.len).toBeCloseTo(4, 5);
    // the yaw to place a face's dressing: the face's normal as a heading (0 = +z, 90 = +x)
    expect(plusZ.yaw).toBeCloseTo(45, 5);
    expect(plusX.yaw).toBeCloseTo(135, 5);
  });

  it('a point given in the box frame lands where the turned box puts it', () => {
    const p = block(5, 5, 8, 4, 3, 'wallMid', 0, { rotY: 90 });
    // rotY 90 turns local +Z to +x and local +X to -z
    near(boxPoint(p, 0, 2), [7, 5]);
    near(boxPoint(p, 4, 0), [5, 1]);
  });
});

describe('piece classes (what each piece is, for its surface and its trims)', () => {
  // three floor levels; the ground pieces share one bottom 1 m under the lowest floor
  const info: LayoutInfo = { levels: [-6, 0, 7], groundBottom: -7, topLevel: 7 };
  const role = (p: Parameters<typeof classify>[0], i: LayoutInfo = info): string => classify(p, i).role;

  it('ground pieces are floors, by the level of their top', () => {
    expect(classify(span(-20, 20, -20, 20, 7, 'floor', -7), info)).toEqual({ role: 'floor', team: null, level: 'street' });
    expect(classify(span(-10, 10, -5, 5, 1, 'pitFloor', -7), info)).toEqual({ role: 'floor', team: null, level: 'sunk' });
  });

  it('thin slabs on a level are decks; a tall block whose top is the upper level is a roof, with its team', () => {
    expect(classify(span(-5, 5, -3, 3, 1, 'deck', 6), info)).toEqual({ role: 'deck', team: null, level: 'upper' });
    expect(classify(span(0, 10, -5, 5, 1, 'dockSlab', -1), info)).toEqual({ role: 'deck', team: null, level: 'street' });
    expect(classify(span(0, 20, 0, 10, 7, 'wallRed'), info)).toEqual({ role: 'roof', team: 'red', level: 'upper' });
  });

  it('thin pieces: 1.2 m parapets and kerbs, 3 m screens on a floor above the street, low cover, tall walls', () => {
    expect(role(span(0, 10, 0, 1, 1.2, 'trim', 7))).toBe('parapet');
    expect(role(span(0, 10, 0, 1, 1.2, 'trim', 0))).toBe('parapet'); // a kerb along a pit rim
    expect(role(span(0, 6, 0, 1, 3, 'trim', 7))).toBe('screen');
    expect(role(span(0, 4, 0, 1, 2.2, 'cover'))).toBe('cover');
    expect(classify(span(0, 10, 0, 1, 6, 'wallRed'), info)).toEqual({ role: 'wall', team: 'red', level: 'upper' }); // (the level of its top)
  });

  it('masses rise above the top level; blocks stand between the levels; plinths rise from a pit to a floor', () => {
    expect(classify(span(0, 20, 0, 10, 12, 'wallBlue'), info)).toEqual({ role: 'mass', team: 'blue', level: 'upper' });
    expect(role(span(0, 20, 0, 10, 12, 'wallMid'))).toBe('mass');
    expect(role(span(0, 4, 0, 4, 4, 'stack'))).toBe('block');
    expect(role(span(0, 4, 0, 4, 2, 'crate'))).toBe('cover');
    expect(role(span(0, 10, 0, 10, 6, 'island', -6))).toBe('plinth');
  });

  it('the arena wall is the perimeter; a thick wall-tagged mass is out of bounds; other tags can be named out of bounds', () => {
    const [north] = arenaWalls(40, 30, 10);
    expect(role(north!)).toBe('perimeter');
    expect(role(span(38, 100, 56, 72, 12, 'wall'))).toBe('outOfBounds');
    expect(role(block(-91.24, -63.24, 36.8, 12, 12, 'wall', 0, { rotY: 45 }))).toBe('outOfBounds');
    expect(role(span(-100, -46, 36, 72, 14, 'hill'))).toBe('mass');
    expect(role(span(-100, -46, 36, 72, 14, 'hill'), { ...info, outOfBoundsTags: /^(wall|hill)$/ })).toBe('outOfBounds');
    expect(role(pillar(-10, 44, 60, 18, 'hill'), { ...info, outOfBoundsTags: /^(wall|hill)$/ })).toBe('outOfBounds');
  });

  it('cylinders, ramps and pieces that do not collide have their own classes', () => {
    expect(role(pillar(0, 0, 8, 10, 'tank'))).toBe('cylinder');
    expect(role(ramp(0, 0, 6, 18, 6, '+x'))).toBe('ramp');
    expect(role(decal(0, 4, 0, 4, 'hazardStripe'))).toBe('decal');
  });
});

describe('foot runs (where a wall meets a floor, and at what height)', () => {
  // 40 x 30 m walled ground; a pit at -6 runs up to the south wall (x -10..10, z -15..-5)
  const prims = [...sunkenGround(40, 30, [{ x0: -10, x1: 10, z0: -15, z1: -5, floor: -6 }]), ...arenaWalls(40, 30, 10)];
  const south = { a: [-20, -15] as [number, number], b: [20, -15] as [number, number], n: [0, 1] as [number, number] };
  const levels = [-6, 0, 7];

  it('along the south wall the foot is the street, then the pit floor, then the street again', () => {
    const runs = footRuns(prims, south, { levels });
    expect(runs.map((r) => [r.a[0], r.b[0], r.y])).toEqual([
      [-20, -10, 0],
      [-10, 10, -6],
      [10, 20, 0],
    ]);
  });

  it('where a mass stands against the wall there is no foot; on a roof that is a floor the foot is the roof', () => {
    const more = [...prims, span(12, 16, -15, -11, 12, 'wallMid'), span(-18, -14, -15, -11, 7, 'wallRed')];
    const runs = footRuns(more, south, { levels });
    expect(runs.map((r) => [r.a[0], r.b[0], r.y])).toEqual([
      [-20, -18, 0],
      [-18, -14, 7],
      [-14, -10, 0],
      [-10, 10, -6],
      [10, 12, 0],
      [16, 20, 0],
    ]);
    // each run names the floor piece it stands on
    expect(more[runs[1]!.index]!.material).toBe('wallRed');
  });

  it('held to the floors at the foot of the wall: under a deck the foot is the floor below it, a roof is no foot', () => {
    // a deck at +7 over the street against the wall (x -18..-14), a mass and a roof block beside it
    const more = [...prims, span(-18, -14, -15, -11, 1, 'deck', 6), span(12, 16, -15, -11, 12, 'wallMid'), span(4, 8, -15, -11, 7, 'wallRed', -6)];
    const runs = footRuns(more, south, { levels, maxTop: 0.3 });
    expect(runs.map((r) => [r.a[0], r.b[0], r.y])).toEqual([
      [-20, -10, 0],
      [-10, 4, -6],
      [8, 10, -6],
      [10, 12, 0],
      [16, 20, 0],
    ]);
  });

  it('outside the bounds there is no foot', () => {
    const runs = footRuns(prims, { a: [10, -15], b: [30, -15], n: [0, 1] }, { levels, bounds: { minX: -20, maxX: 15, minZ: -15, maxZ: 15 } });
    expect(runs.map((r) => [r.a[0], r.b[0]])).toEqual([[10, 15]]);
  });
});

describe('out-of-bounds masses: footprint cut at the arena wall, faces that face the arena', () => {
  const rect = { minX: -101, maxX: 101, minZ: -73, maxZ: 73 };

  it('a mass inside the arena wall keeps its footprint, and all four faces', () => {
    const { poly, faces } = outOfBoundsFaces(span(38, 100, 56, 72, 12, 'wall'), rect);
    expect(polygonArea(poly)).toBeCloseTo(62 * 16, 5);
    expect(faces).toHaveLength(4);
  });

  it('a diamond poking out past the wall is cut there; the cut face is no face', () => {
    // 10 x 10 m turned 45 degrees at x = 100: its east tip reaches x = 107.07
    const { poly, faces } = outOfBoundsFaces(block(100, 0, 10, 10, 12, 'wall', 0, { rotY: 45 }), rect);
    expect(Math.max(...poly.map((p) => p[0]))).toBeCloseTo(101, 5);
    const tip = 5 * Math.SQRT2 - 1;
    expect(polygonArea(poly)).toBeCloseTo(100 - tip * tip, 4);
    expect(faces).toHaveLength(4);
    expect(faces.some((f) => f.a[0] === 101 && f.b[0] === 101)).toBe(false);
    // outward normals point away from the piece's centre
    for (const f of faces) expect(((f.a[0] + f.b[0]) / 2 - 100) * f.n[0] + ((f.a[1] + f.b[1]) / 2) * f.n[1]).toBeGreaterThan(0);
  });
});
