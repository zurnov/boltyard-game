// Prism and convex pieces on the client's pure seams (issue #93): the look engine's rules (what a
// piece is, its footprint, the faces an out-of-bounds mass shows the arena), the flush-face pass
// that keeps coplanar faces from flickering, and the map analysis dressing reads (ground height,
// inside a piece).

import { describe, expect, it } from 'vitest';
import { convexPiece, prism, span } from '../src/shared/maps/kit';
import type { MapPrimitive } from '../src/shared/maps/types';
import { classify, footprint, inFootprint, outOfBoundsFaces, type LayoutInfo } from '../src/client/render/world/dressing/large/plan';
import { flushFaces, renderPrimitives } from '../src/client/render/world/flushFaces';
import { containsXZ, footprintOf, hullFaces, primitiveProblems, solidPoints, toLocalXZ } from '../src/shared/maps/solids';
import type { Vec3 } from '../src/shared/types';
import { TEST_ARENA } from './arena';
import type { MapDef } from '../src/shared/maps/types';
import type * as THREE_NS from 'three';

// The map analysis and MapView reach DOM-only client code: loaded through runtime paths so the
// node tsconfig does not typecheck them (as in zfighting.test.ts).
const client = '../src/client/render/world/';
type Piece = { prim: MapPrimitive };
type Edge = { a: [number, number]; b: [number, number]; y: number; n: [number, number] };
type Analysis = { solids: Piece[] };
const { analyzeMap, edgesOf, groundAt, insidePiece } = (await import(/* @vite-ignore */ client + 'analysis')) as {
  analyzeMap(m: MapDef): Analysis;
  edgesOf(pc: Piece): Edge[];
  groundAt(a: Analysis, x: number, z: number): number;
  insidePiece(pc: Piece, x: number, z: number): boolean;
};
const { primitiveGeometry } = (await import(/* @vite-ignore */ client + 'MapView')) as { primitiveGeometry(p: MapPrimitive, bevel: number): THREE_NS.BufferGeometry };

const info: LayoutInfo = { levels: [-7, 0, 7], groundBottom: -8, topLevel: 7 };
const role = (p: MapPrimitive): string => classify(p, info).role;

describe('the look engine classifies prisms and convex pieces by their shape', () => {
  it('a thin diagonal prism wall is a wall (by its 0.6 m width, not its 20 m box)', () => {
    expect(role(prism([[0, 0], [20, 20], [20.42, 19.58], [0.42, -0.42]], 4, 'wallMid'))).toBe('wall');
    expect(role(prism([[0, 0], [20, 20], [20.42, 19.58], [0.42, -0.42]], 1.2, 'trim', 7))).toBe('parapet');
  });

  it('a big triangle tagged wall fills out of bounds; a 9 m faceted rock is a mass; a sloped bank is cover or block', () => {
    expect(role(prism([[-99, 29], [-53, 75], [-99, 75]], 10, 'wall'))).toBe('outOfBounds');
    expect(role(prism([[0, 0], [8, -2], [12, 4], [6, 9], [-1, 6]], 9, 'rock'))).toBe('mass');
    const bank = convexPiece([[0, 0, 0], [10, 0, 0], [0, 0, 6], [10, 0, 6], [0, 3, 4], [10, 3, 4], [0, 3, 6], [10, 3, 6]], 'rock');
    expect(role(bank)).toBe('block');
  });

  it('footprint and inFootprint follow the outline', () => {
    const tri = prism([[0, 0], [8, 0], [0, 6]], 9, 'rock');
    expect(footprint(tri)).toHaveLength(3);
    expect(inFootprint(tri, 1, 1)).toBe(true);
    expect(inFootprint(tri, 7, 5)).toBe(false);
  });

  it('an out-of-bounds triangle shows the arena only its long face (the sides on the arena wall are cut away)', () => {
    // fills the corner of a 196 x 148 map behind the face (-98, 30) – (-54, 74), out to the wall's outer face
    const cut = prism([[-99, 29], [-53, 75], [-99, 75]], 10, 'wall');
    const { faces } = outOfBoundsFaces(cut, { minX: -99, maxX: 99, minZ: -75, maxZ: 75 });
    expect(faces).toHaveLength(1);
    const f = faces[0]!;
    // the face runs along x - z = -128 and faces the arena (+x, -z)
    expect(f.a[0] - f.a[1]).toBeCloseTo(-128, 6);
    expect(f.n[0]).toBeCloseTo(Math.SQRT1_2, 6);
    expect(f.n[1]).toBeCloseTo(-Math.SQRT1_2, 6);
  });
});

describe('the map analysis dressing reads', () => {
  const tri = prism([[0, 0], [8, 0], [0, 6]], 2, 'platform');
  const bank = convexPiece([[20, 0, 0], [30, 0, 0], [20, 0, 6], [30, 0, 6], [20, 3, 4], [30, 3, 4], [20, 3, 6], [30, 3, 6]], 'rock');
  const a = analyzeMap({ ...TEST_ARENA, id: 'solids-analysis', theme: 'blockout', primitives: [TEST_ARENA.primitives[0]!, tri, bank] });

  it('ground height: a prism top only inside its outline; a convex top where its slope is', () => {
    expect(groundAt(a, 1, 1)).toBe(2);
    expect(groundAt(a, 7, 5)).toBe(0);
    expect(groundAt(a, 25, 2)).toBeCloseTo(1.5, 6);
    expect(groundAt(a, 25, 5)).toBeCloseTo(3, 6);
  });

  it('inside a piece and its top edges follow the outline', () => {
    const pc = a.solids.find((s) => s.prim === tri)!;
    expect(insidePiece(pc, 1, 1)).toBe(true);
    expect(insidePiece(pc, 7, 5)).toBe(false);
    const edges = edgesOf(pc);
    expect(edges).toHaveLength(3);
    const hyp = edges.find((e) => Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) > 9.9)!;
    // the hypotenuse (8, 0) – (0, 6) faces away from the right angle: +x, +z
    expect(hyp.n[0]).toBeCloseTo(0.6, 6);
    expect(hyp.n[1]).toBeCloseTo(0.8, 6);
    expect(hyp.y).toBe(2);
  });
});

describe('the mesh MapView draws', () => {
  /** Every vertex of a piece's drawn geometry, in world space. */
  const verts = (p: MapPrimitive, bevel: number): Vec3[] => {
    const pos = primitiveGeometry(p, bevel).getAttribute('position');
    return Array.from({ length: pos.count }, (_, i) => [pos.getX(i), pos.getY(i), pos.getZ(i)] as Vec3);
  };
  /** Whether a world point lies in the collider's hull (within 1 mm). */
  const inHull = (p: MapPrimitive, q: Vec3): boolean => {
    const [lx, lz] = toLocalXZ(p, q[0], q[2]);
    const l: Vec3 = [lx, q[1] - p.pos[1], lz];
    return hullFaces(solidPoints(p)).every((f) => f.n[0] * l[0] + f.n[1] * l[1] + f.n[2] * l[2] - f.d <= 1e-3);
  };
  const turned = { ...prism([[0, 0], [8, -2], [12, 4], [6, 9], [-1, 6]], 9, 'rock'), rotY: 30 };
  const bank = convexPiece([[20, 0, 0], [30, 0, 0], [20, 0, 6], [30, 0, 6], [20, 3, 4], [30, 3, 4], [20, 3, 6], [30, 3, 6]], 'rock');

  it('a prism is drawn inside its collider (bevel included), filling it to its top, with few triangles', () => {
    const v = verts(turned, 0.1);
    expect(v.filter((q) => !inHull(turned, q))).toEqual([]);
    expect(Math.max(...v.map((q) => q[1]))).toBeCloseTo(9, 6);
    // 5 sides: two caps, five side faces, two chamfer bands
    expect(v.length / 3).toBeLessThanOrEqual(8 * 5 - 4);
    // and every outline corner is reached halfway up
    for (const c of footprintOf(turned)) expect(v.some((q) => Math.hypot(q[0] - c[0], q[2] - c[1]) < 1e-3)).toBe(true);
  });

  it('a convex piece is drawn as its hull: its sloped top where the collider has it', () => {
    const v = verts(bank, 0);
    expect(v.filter((q) => !inHull(bank, q))).toEqual([]);
    // the ridge where the slope meets the flat top (y 3, z 4) is drawn
    expect(v.filter((q) => Math.abs(q[1] - 3) < 1e-6 && Math.abs(q[2] - 4) < 1e-6).length).toBeGreaterThan(0);
    expect(v.length / 3).toBeLessThanOrEqual(12);
  });
});

describe('render copies separate a prism side from a flush face', () => {
  it('a wall flush with a triangle side: the smaller face is drawn in, nothing stays flush, the prism stays valid and inside its collider', () => {
    // triangle with a 20 m side on x = 10 (facing +x); a 1 m wall x 9..10 inside it along part of that side, as tall
    const tri = prism([[-10, -10], [10, -10], [10, 10]], 6, 'wall');
    const wall = span(9, 10, -4, 4, 6, 'wall');
    // a second triangle overlapping it, its 10 m side on the same x = 10 plane, facing the same way
    const small = prism([[2, 4], [10, 4], [10, 14]], 6, 'wall');
    const prims = [tri, wall, small];
    expect(flushFaces(prims).length).toBeGreaterThan(0);
    const drawn = renderPrimitives(prims);
    expect(flushFaces(drawn)).toEqual([]);
    for (const [i, d] of drawn.entries()) {
      expect(primitiveProblems(d)).toEqual([]);
      // every drawn corner within the collider's outline (6 cm), none moved more than 6 cm
      for (const c of footprintOf(d)) expect(containsXZ(prims[i]!, c[0], c[1], 1e-6)).toBe(true);
      for (const c of footprintOf(prims[i]!)) expect(containsXZ(d, c[0], c[1], 0.06)).toBe(true);
    }
  });
});

describe('flush faces of prisms and convex pieces', () => {
  it('a slab lying flush on a prism top is a flush pair; a convex piece sharing a sloped face with another is too', () => {
    const base = prism([[0, 0], [8, 0], [0, 6]], 2, 'rock');
    // its top flush with the prism's top (2), its west and south sides with the prism's (x = 0, z = 0)
    const slab = span(0, 2, 0, 2, 0.5, 'deck', 1.5);
    const areas = flushFaces([base, slab]).map(({ a, b, area }) => [a, b, Math.round(area * 100) / 100]);
    expect(areas).toHaveLength(3);
    expect(areas).toEqual(expect.arrayContaining([[0, 1, 4], [0, 1, 1], [0, 1, 1]]));
    const wedge = (z0: number, z1: number): MapPrimitive => convexPiece([[0, 0, z0], [10, 0, z0], [0, 0, z1], [10, 0, z1], [0, 3, z1], [10, 3, z1]], 'rock');
    // two wedges side by side along x share nothing; the second one's slope lies in the first one's plane
    const pairs = flushFaces([wedge(0, 9), { ...wedge(0, 9), pos: [15, 1.5, 4.5] }, convexPiece([[2, 0, 0], [4, 0, 0], [2, 1, 3], [4, 1, 3], [2, 0, 3], [4, 0, 3]], 'trim')]);
    expect(pairs.map(({ a, b }) => [a, b])).toEqual([[0, 2]]);
  });
});
