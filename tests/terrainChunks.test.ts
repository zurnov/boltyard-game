// Issue #90: the terrain's render mesh in chunks (src/client/render/world/terrain/chunks.ts), built
// from the baked heights alone: the same surface as the collider (shared/maps/terrain.ts
// terrainTriangles), 2 × 2 cells drawn as one quad where they are flat, watertight across chunk
// borders, a skirt hanging from the grid's outer rim, normals that agree across chunks.

import { describe, expect, it } from 'vitest';
import { buildTerrainChunks, chunkCellsFor, type TerrainChunk } from '../src/client/render/world/terrain/chunks';
import { bakeTerrain, terrainTriangles, terrainVertices, type BakedTerrain } from '../src/shared/maps/terrain';

/** A baked terrain of cols × rows cells of `cell` m from (0, 0), heights from f(x, z). */
function terrain(cols: number, rows: number, cell: number, f: (x: number, z: number) => number): BakedTerrain {
  const h = new Float32Array((cols + 1) * (rows + 1));
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) h[r * (cols + 1) + c] = f(c * cell, r * cell);
  return bakeTerrain({ origin: [0, 0], cell, cols, rows, heights: h });
}

/** Rough ground: no two neighbouring cells in one plane. */
const rough = (x: number, z: number): number => ((x * 7 + z * 13) % 5) * 0.37 + x * x * 0.01;

const key = (x: number, y: number, z: number): string => `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;

/** Every triangle of the chunks as three position keys, rotated so the smallest key leads (winding kept). */
function triangles(chunks: TerrainChunk[]): string[] {
  const out: string[] = [];
  for (const ch of chunks) {
    const p = ch.positions;
    for (let i = 0; i < ch.index.length; i += 3) {
      const k = [0, 1, 2].map((j) => {
        const v = ch.index[i + j]! * 3;
        return key(p[v]!, p[v + 1]!, p[v + 2]!);
      });
      const m = k.indexOf([...k].sort()[0]!);
      out.push([k[m], k[(m + 1) % 3], k[(m + 2) % 3]].join(' '));
    }
  }
  return out.sort();
}

describe('terrain chunks', () => {
  it('cover exactly the collider triangles where nothing is flat, in chunks of the asked size', () => {
    const t = terrain(4, 4, 2, rough);
    const chunks = buildTerrainChunks(t, { chunkCells: 2, skirt: 0 });
    expect(chunks).toHaveLength(4);
    for (const ch of chunks) {
      expect(ch.index.length).toBe(2 * 2 * 2 * 3);
      expect(ch.positions.length).toBe(9 * 3);
    }
    const v = terrainVertices(t);
    const idx = terrainTriangles(t);
    const collider = triangles([{ positions: v, normals: v, index: idx, min: [0, 0, 0], max: [0, 0, 0] }]);
    expect(triangles(chunks)).toEqual(collider);
  });

  it('draw a block of 2 × 2 cells in one plane as one quad, on the same plane', () => {
    // an even slope: every block is flat, 4 blocks → 8 triangles, 9 vertices used
    const t = terrain(4, 4, 1, (x, z) => 0.2 * x + 0.1 * z);
    const [ch] = buildTerrainChunks(t, { chunkCells: 4, skirt: 0 });
    expect(ch!.index.length).toBe(8 * 3);
    expect(ch!.positions.length).toBe(9 * 3);
    for (let i = 0; i < ch!.positions.length; i += 3) expect(ch!.positions[i + 1]).toBeCloseTo(0.2 * ch!.positions[i]! + 0.1 * ch!.positions[i + 2]!, 5);
    // facing up, covering the 4 × 4 m once
    let area = 0;
    for (let i = 0; i < ch!.index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((j) => ch!.index[i + j]! * 3) as [number, number, number];
      const p = ch!.positions;
      // signed area seen from above, + for counter-clockwise looking down -y (x right, z toward the viewer)
      const cross = (p[b]! - p[a]!) * (p[c + 2]! - p[a + 2]!) - (p[b + 2]! - p[a + 2]!) * (p[c]! - p[a]!);
      expect(cross).toBeLessThan(0);
      area -= cross / 2;
    }
    expect(area).toBeCloseTo(16, 5);
  });

  it.each([
    [12, 8],
    [13, 9],
  ])('stay watertight where flat ground meets rough ground, across chunk borders (%i × %i cells)', (W, D) => {
    // flat west half, rough east half (x > 6), chunks of 4 cells: every inner edge shared by two triangles
    const t = terrain(W, D, 1, (x, z) => (x <= 6 ? 1 : rough(x, z)));
    const chunks = buildTerrainChunks(t, { chunkCells: 4, skirt: 0 });
    const edges = new Map<string, number>();
    for (const tri of triangles(chunks)) {
      const k = tri.split(' ');
      for (let j = 0; j < 3; j++) {
        const e = [k[j]!, k[(j + 1) % 3]!].sort().join('|');
        edges.set(e, (edges.get(e) ?? 0) + 1);
      }
    }
    // an edge along the grid's outer rim: both ends on the same side
    const onRim = (e: string): boolean => {
      const [p, q] = e.split('|').map((s) => s.split(',').map(Number)) as [number[], number[]];
      return (p[0] === q[0] && (p[0] === 0 || p[0] === W)) || (p[2] === q[2] && (p[2] === 0 || p[2] === D));
    };
    for (const [e, n] of edges) expect(n, e).toBe(onRim(e) ? 1 : 2);
    // and fewer triangles than one per half cell: the flat half is merged
    expect(triangles(chunks).length).toBeLessThan(W * D * 2);
  });

  it('hang a skirt from the outer rim: watertight down to its bottom edge, the given depth below the rim', () => {
    const ground = (x: number, z: number): number => (x < 6 ? 2 : rough(x, z));
    const t = terrain(6, 4, 2, ground);
    const bare = triangles(buildTerrainChunks(t, { chunkCells: 4, skirt: 0 }));
    const all = triangles(buildTerrainChunks(t, { chunkCells: 4, skirt: 3 }));
    const edges = new Map<string, number>();
    for (const tri of all) {
      const k = tri.split(' ');
      for (let j = 0; j < 3; j++) {
        const e = [k[j]!, k[(j + 1) % 3]!].sort().join('|');
        edges.set(e, (edges.get(e) ?? 0) + 1);
      }
    }
    /** A point on the skirt's bottom edge: on the rim, 3 m under the ground there. */
    const bottom = (p: number[]): boolean => (p[0] === 0 || p[0] === 12 || p[2] === 0 || p[2] === 8) && Math.abs(p[1]! - (Math.fround(ground(p[0]!, p[2]!)) - 3)) < 1e-3;
    let rimEdges = 0;
    for (const [e, n] of edges) {
      const [p, q] = e.split('|').map((s) => s.split(',').map(Number)) as [number[], number[]];
      if (bottom(p) && bottom(q)) {
        expect(n, e).toBe(1);
        rimEdges++;
      } else expect(n, e).toBe(2);
    }
    // each rim edge of the ground carries a quad (2 triangles) of skirt
    expect(all.length - bare.length).toBe(rimEdges * 2);
    expect(rimEdges).toBeGreaterThanOrEqual(10);
  });

  it('give every vertex the grid normal, the same in every chunk that holds it', () => {
    const t = terrain(8, 8, 1, (x, z) => 0.2 * x + 0.1 * z);
    const seen = new Map<string, string>();
    const l = Math.hypot(0.2, 1, 0.1);
    for (const ch of buildTerrainChunks(t, { chunkCells: 4, skirt: 0 })) {
      for (let i = 0; i < ch.positions.length; i += 3) {
        const k = key(ch.positions[i]!, ch.positions[i + 1]!, ch.positions[i + 2]!);
        const v = key(ch.normals[i]!, ch.normals[i + 1]!, ch.normals[i + 2]!);
        expect(v).toBe(key(-0.2 / l, 1 / l, -0.1 / l));
        if (seen.has(k)) expect(v).toBe(seen.get(k));
        seen.set(k, v);
      }
      // and the chunk's bounds hold its positions
      for (let i = 0; i < ch.positions.length; i++) {
        expect(ch.positions[i]!).toBeGreaterThanOrEqual(ch.min[i % 3]! - 1e-6);
        expect(ch.positions[i]!).toBeLessThanOrEqual(ch.max[i % 3]! + 1e-6);
      }
    }
  });

  it('pull a grid that reaches past the arena walls in to a rectangle (inside the walls), skirt and all', () => {
    // 8 × 8 cells of 1 m from (0, 0); the rectangle stops 1.5 m short of the grid on every side
    const t = terrain(8, 8, 1, rough);
    const clamp = { minX: 1.5, maxX: 6.5, minZ: 1.5, maxZ: 6.5 };
    const chunks = buildTerrainChunks(t, { chunkCells: 4, skirt: 2, clamp });
    for (const ch of chunks) {
      for (let i = 0; i < ch.positions.length; i += 3) {
        const [x, y, z] = [ch.positions[i]!, ch.positions[i + 1]!, ch.positions[i + 2]!];
        expect(x).toBeGreaterThanOrEqual(1.5);
        expect(x).toBeLessThanOrEqual(6.5);
        expect(z).toBeGreaterThanOrEqual(1.5);
        expect(z).toBeLessThanOrEqual(6.5);
        // inside the rectangle the vertices are the grid's own (heights at their own place)
        if (x > 1.5 && x < 6.5 && z > 1.5 && z < 6.5) expect(y).toBeCloseTo(Math.fround(rough(x, z)), 5);
      }
    }
  });

  it('are about 32 m across', () => {
    expect(chunkCellsFor(1)).toBe(32);
    expect(chunkCellsFor(2)).toBe(16);
    expect(chunkCellsFor(3)).toBe(10);
  });
});
