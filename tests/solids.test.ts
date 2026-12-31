// Non-box map pieces (issue #93): `prism` (an xz outline extruded from base to top) and `convex`
// (explicit hull points). The pure geometry every layer shares lives in shared/maps/solids.ts;
// the kit builds the pieces from world points.

import { describe, expect, it } from 'vitest';
import { chamfered, convexPiece, prism } from '../src/shared/maps/kit';
import { containsPoint, containsXZ, footprintArea, footprintOf, heightRangeAt, minWidthOf, polygonProblems, primitiveProblems } from '../src/shared/maps/solids';
import type { MapPrimitive } from '../src/shared/maps/types';
import { getMap, listMaps } from '../src/shared/maps';

describe('polygon validity (prism outlines)', () => {
  it('accepts a convex outline of 3 to 12 points, counter-clockwise seen from above', () => {
    expect(polygonProblems([[0, 0], [0, 4], [4, 0]])).toEqual([]);
    const twelve = Array.from({ length: 12 }, (_, i) => [Math.sin((i / 12) * Math.PI * 2) * 5, Math.cos((i / 12) * Math.PI * 2) * 5] as [number, number]);
    expect(polygonProblems(twelve)).toEqual([]);
  });

  it('rejects too few or too many points', () => {
    expect(polygonProblems([[0, 0], [0, 4]])).toEqual([expect.stringMatching(/3.*12/)]);
    const thirteen = Array.from({ length: 13 }, (_, i) => [Math.sin((i / 13) * Math.PI * 2) * 5, Math.cos((i / 13) * Math.PI * 2) * 5] as [number, number]);
    expect(polygonProblems(thirteen)).toEqual([expect.stringMatching(/3.*12/)]);
  });

  it('rejects the other winding, a concave outline, a self-crossing one and a flat one', () => {
    expect(polygonProblems([[0, 0], [4, 0], [0, 4]])).toEqual([expect.stringMatching(/wound/)]);
    // an L: concave at (2, 2)
    expect(polygonProblems([[0, 0], [0, 4], [2, 4], [2, 2], [4, 2], [4, 0]]).join()).toMatch(/convex/);
    // a bow tie
    expect(polygonProblems([[0, 0], [0, 4], [4, 0], [4, 4]]).length).toBeGreaterThan(0);
    expect(polygonProblems([[0, 0], [1, 1], [2, 2]]).join()).toMatch(/area|convex/);
    expect(polygonProblems([[0, 0], [0, 4], [0, 4], [4, 0]]).join()).toMatch(/repeat/);
  });
});

describe('the kit builds valid pieces from world points', () => {
  it('prism: centred on its outline, size = its bounding box, outline local and counter-clockwise', () => {
    // a triangle given in the other winding: the kit turns it round
    const p = prism([[10, 20], [14, 20], [10, 26]], 9, 'rock', -1);
    expect(p.kind).toBe('prism');
    expect(p.pos).toEqual([12, 3.5, 23]);
    expect(p.size).toEqual([4, 9, 6]);
    expect(p.outline).toHaveLength(3);
    expect(polygonProblems(p.outline!)).toEqual([]);
    expect(primitiveProblems(p)).toEqual([]);
    expect(p.outline).toContainEqual([-2, -3]);
    expect(p.outline).toContainEqual([2, -3]);
    expect(p.outline).toContainEqual([-2, 3]);
  });

  it('convex: centred on its hull points, size = their bounding box', () => {
    const p = convexPiece([[0, 0, 0], [6, 0, 0], [0, 0, 4], [6, 0, 4], [1, 5, 1], [3, 5, 1]], 'rock');
    expect(p.kind).toBe('convex');
    expect(p.pos).toEqual([3, 2.5, 2]);
    expect(p.size).toEqual([6, 5, 4]);
    expect(p.hull).toContainEqual([-3, -2.5, -2]);
    expect(primitiveProblems(p)).toEqual([]);
  });

  it('a hand-made piece whose size or centre does not match its points is reported', () => {
    const bad: MapPrimitive = { kind: 'prism', pos: [0, 1, 0], size: [5, 2, 4], outline: [[-2, -2], [0, 2], [2, -2]], material: 'rock' };
    expect(primitiveProblems(bad).join()).toMatch(/size/);
    const off: MapPrimitive = { kind: 'prism', pos: [0, 1, 0], size: [4, 2, 4], outline: [[-1, -2], [1, 2], [3, -2]], material: 'rock' };
    expect(primitiveProblems(off).join()).toMatch(/centre/);
    expect(primitiveProblems({ kind: 'prism', pos: [0, 1, 0], size: [4, 2, 4], material: 'rock' }).join()).toMatch(/outline/);
  });

  it('a convex piece needs 4 to 24 points that enclose a volume', () => {
    const flat = convexPiece([[0, 0, 0], [6, 1, 0], [0, 0, 4], [6, 1, 4]], 'rock');
    expect(primitiveProblems(flat).join()).toMatch(/volume/);
    expect(primitiveProblems({ kind: 'convex', pos: [0, 0, 0], size: [1, 1, 1], hull: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], material: 'rock' }).join()).toMatch(/4.*24/);
  });
});

describe('the maps', () => {
  it('every piece of every registered map has valid shape data', () => {
    const bad = listMaps().flatMap((m) => m.primitives.flatMap((p, i) => primitiveProblems(p).map((e) => `${m.id} #${i} (${p.kind} ${p.material}): ${e}`)));
    expect(bad).toEqual([]);
  });

  it('Frostworks is built with prisms: its corners and turned faces, and four faceted rocks', () => {
    const prisms = getMap('frostworks2').primitives.filter((p) => p.kind === 'prism');
    expect(prisms.length).toBeGreaterThanOrEqual(10);
    expect(prisms.filter((p) => p.outline!.length === 3)).toHaveLength(4);
  });
});

describe('shape queries every layer shares', () => {
  // a right triangle with legs 8 (x) and 6 (z), 2 m high on the street
  const tri = prism([[0, 0], [8, 0], [0, 6]], 2, 'rock');
  // a bank: 10 m along x, 6 m deep, rising from 0 at z = 0 to 3 m at z = 4 (a sloped top), a flat 2 m shelf behind
  const bank = convexPiece([[0, 0, 0], [10, 0, 0], [0, 0, 6], [10, 0, 6], [0, 3, 4], [10, 3, 4], [0, 3, 6], [10, 3, 6]], 'rock');

  it('footprint: the outline in world x/z; turned with rotY', () => {
    expect(footprintOf(tri)).toHaveLength(3);
    for (const q of [[0, 0], [8, 0], [0, 6]]) expect(footprintOf(tri).some((p) => Math.hypot(p[0] - q[0]!, p[1] - q[1]!) < 1e-9)).toBe(true);
    const turned = { ...tri, rotY: 90 };
    // rotY 90 turns local +z to +x and local +x to -z: the corner at local (-4, +3) goes to centre (4, 3) + (3, 4)
    expect(footprintOf(turned).some((p) => Math.hypot(p[0] - 7, p[1] - 7) < 1e-9)).toBe(true);
    expect(footprintOf(bank)).toHaveLength(4);
  });

  it('containsXZ: inside the triangle, not in the cut corner of its box; with a margin', () => {
    expect(containsXZ(tri, 1, 1)).toBe(true);
    expect(containsXZ(tri, 7, 5)).toBe(false); // inside the box, past the hypotenuse
    expect(containsXZ(tri, 4, 3.1)).toBe(false); // just past the hypotenuse (it passes (4, 3))
    expect(containsXZ(tri, 4, 3.1, 0.2)).toBe(true);
    expect(containsXZ(tri, 1, 1, -1.5)).toBe(false);
  });

  it('heightRangeAt: flat for a prism; a convex piece follows its sloped top', () => {
    expect(heightRangeAt(tri, 1, 1)).toEqual([0, 2]);
    expect(heightRangeAt(tri, 7, 5)).toBeNull();
    const at2 = heightRangeAt(bank, 5, 2)!;
    expect(at2[0]).toBeCloseTo(0, 6);
    expect(at2[1]).toBeCloseTo(1.5, 6); // halfway up the 4 m slope
    expect(heightRangeAt(bank, 5, 5)![1]).toBeCloseTo(3, 6);
    expect(heightRangeAt(bank, 5, 7)).toBeNull();
    expect(containsPoint(bank, [5, 1, 2])).toBe(true);
    expect(containsPoint(bank, [5, 2, 2])).toBe(false);
  });

  it('minWidthOf: the narrowest way across (the triangle is 4.8 m from the right angle to the hypotenuse)', () => {
    expect(minWidthOf(tri)).toBeCloseTo(4.8, 6);
    expect(minWidthOf(bank)).toBeCloseTo(6, 6);
    // a thin diagonal wall: 0.6 m thick whatever its box
    const wall = prism([[0, 0], [20, 20], [20.42, 19.58], [0.42, -0.42]], 3, 'wall');
    expect(minWidthOf(wall)).toBeCloseTo(0.594, 2);
  });

  it('a chamfered box keeps its pos, size and turn, and loses its corners', () => {
    const box: MapPrimitive = { kind: 'box', pos: [10, 4.5, 0], size: [18, 9, 8], rotY: 30, material: 'rock' };
    const c = chamfered(box, 2);
    expect(primitiveProblems(c)).toEqual([]);
    expect([c.pos, c.size, c.rotY]).toEqual([box.pos, box.size, box.rotY]);
    const corner = footprintOf(box)[0]!;
    expect(containsXZ(box, corner[0], corner[1])).toBe(true);
    expect(containsXZ(c, corner[0], corner[1])).toBe(false);
    expect(footprintArea(c)).toBeCloseTo(18 * 8 - 4 * 2, 6);
  });
});
