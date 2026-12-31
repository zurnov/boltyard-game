// The terrain's render mesh (issue #90), cut into square chunks so the renderer can drop the ones
// out of view (TerrainView: one BatchedMesh, one draw call, per-chunk frustum culling). Pure: built
// from the baked heights alone (shared/maps/terrain.ts), no three.js.
//
// The surface is the collider's: every cell is split along the same diagonal as terrainTriangles
// (from its (+x, −z) corner to its (−x, +z) corner), so the drawn ground is the ground robots stand
// on. Where a block of 2 × 2 cells lies in one plane (levelled ground, plateau tops, even slopes) it
// is drawn as one quad: the same plane, a quarter of the triangles. A flat block beside one that is
// not keeps the midpoint of their shared edge (it fans round its centre vertex instead), so the
// mesh never has a T-junction: every inner edge belongs to exactly two triangles, across chunk
// borders too. Normals come from the whole grid (central differences), so lighting has no seam
// where two chunks meet. A skirt hangs from the grid's outer rim (under the arena walls), so no
// gap shows past the terrain's edge; a grid that reaches past the walls is pulled in to inside
// their thickness (ChunkOptions.clamp), so nothing of it shows outside them.

import type { BakedTerrain } from '../../../../shared/maps/terrain';

export interface TerrainChunk {
  /** World positions x, y, z. */
  positions: Float32Array;
  /** Unit normals, one per position. */
  normals: Float32Array;
  /** Triangles, counter-clockwise seen from above (facing up). */
  index: Uint32Array;
  /** Bounds of the positions. */
  min: [number, number, number];
  max: [number, number, number];
}

export interface ChunkOptions {
  /** Cells per chunk side (even; default chunkCellsFor(cell)). */
  chunkCells?: number;
  /** Largest height (m) off its block's plane at which a vertex still counts as flat (default 0.01). */
  flatTolerance?: number;
  /** Depth (m) of the skirt hanging from the grid's outer rim (default 4; 0 = none). */
  skirt?: number;
  /**
   * Positions pulled in to this rectangle (x, z): a grid that reaches under the arena walls and past
   * them is drawn only to inside the walls' thickness, its skirt hanging there out of sight from
   * both sides. Vertices inside it keep their place; heights never change.
   */
  clamp?: { minX: number; maxX: number; minZ: number; maxZ: number };
}

/** Cells per chunk side for a grid spacing: about `metres` (32 m by default), even, at least 2. */
export function chunkCellsFor(cell: number, metres = 32): number {
  return Math.max(2, 2 * Math.round(metres / cell / 2));
}

/** Grid normals by central differences (one-sided at the rim), x, y, z per vertex (c, r) at r * (cols + 1) + c. */
export function terrainNormals(t: BakedTerrain): Float32Array {
  const { cols, rows, cell, heights: h } = t;
  const stride = cols + 1;
  const out = new Float32Array(stride * (rows + 1) * 3);
  for (let r = 0; r <= rows; r++) {
    for (let c = 0; c <= cols; c++) {
      const c0 = Math.max(0, c - 1);
      const c1 = Math.min(cols, c + 1);
      const r0 = Math.max(0, r - 1);
      const r1 = Math.min(rows, r + 1);
      const gx = (h[r * stride + c1]! - h[r * stride + c0]!) / ((c1 - c0) * cell);
      const gz = (h[r1 * stride + c]! - h[r0 * stride + c]!) / ((r1 - r0) * cell);
      const l = Math.hypot(gx, 1, gz);
      const i = (r * stride + c) * 3;
      out[i] = -gx / l;
      out[i + 1] = 1 / l;
      out[i + 2] = -gz / l;
    }
  }
  return out;
}

/** The terrain's render mesh in chunks, row by row of chunks (see the file header). */
export function buildTerrainChunks(t: BakedTerrain, opts: ChunkOptions = {}): TerrainChunk[] {
  const { cols, rows, cell, heights: h } = t;
  const stride = cols + 1;
  const size = opts.chunkCells ?? chunkCellsFor(cell);
  if (size < 2 || size % 2) throw new Error(`terrain chunks: ${size} cells per chunk (must be even)`);
  const tol = opts.flatTolerance ?? 0.01;
  const skirt = opts.skirt ?? 4;
  const normals = terrainNormals(t);
  // blocks of 2 × 2 cells from the grid's corner (a last odd column / row stays in single cells)
  const bw = Math.floor(cols / 2);
  const bh = Math.floor(rows / 2);
  const flat = new Uint8Array(bw * bh);
  for (let br = 0; br < bh; br++) {
    for (let bc = 0; bc < bw; bc++) {
      const c = bc * 2;
      const r = br * 2;
      const h00 = h[r * stride + c]!;
      const sx = (h[r * stride + c + 2]! - h00) / 2;
      const sz = (h[(r + 2) * stride + c]! - h00) / 2;
      let ok = true;
      for (let j = 0; j <= 2 && ok; j++) for (let i = 0; i <= 2 && ok; i++) ok = Math.abs(h[(r + j) * stride + c + i]! - (h00 + sx * i + sz * j)) <= tol;
      flat[br * bw + bc] = ok ? 1 : 0;
    }
  }
  /** Whether block (bc, br) is drawn as a quad; true past the grid's edge (no neighbour there to meet). */
  const coarse = (bc: number, br: number): boolean => {
    if (bc < 0 || br < 0 || (bc >= bw && bc * 2 >= cols) || (br >= bh && br * 2 >= rows)) return true;
    return bc < bw && br < bh && flat[br * bw + bc] === 1;
  };
  const chunks: TerrainChunk[] = [];
  for (let cr = 0; cr < rows; cr += size) {
    for (let cc = 0; cc < cols; cc += size) {
      const c1 = Math.min(cols, cc + size);
      const r1 = Math.min(rows, cr + size);
      // grid vertex index → chunk vertex index (only the vertices the triangles use)
      const local = new Map<number, number>();
      const pos: number[] = [];
      const nor: number[] = [];
      const idx: number[] = [];
      const vert = (c: number, r: number): number => {
        const g = r * stride + c;
        let v = local.get(g);
        if (v === undefined) {
          v = pos.length / 3;
          local.set(g, v);
          const k = opts.clamp;
          const x = t.origin[0] + c * cell;
          const z = t.origin[1] + r * cell;
          pos.push(k ? Math.min(k.maxX, Math.max(k.minX, x)) : x, h[g]!, k ? Math.min(k.maxZ, Math.max(k.minZ, z)) : z);
          nor.push(normals[g * 3]!, normals[g * 3 + 1]!, normals[g * 3 + 2]!);
        }
        return v;
      };
      const cellTris = (c: number, r: number): void => {
        const a = vert(c, r);
        const b = vert(c, r + 1);
        const d = vert(c + 1, r);
        const e = vert(c + 1, r + 1);
        idx.push(a, b, d, d, b, e);
      };
      for (let r = cr; r < r1; r += 2) {
        for (let c = cc; c < c1; c += 2) {
          const bc = c / 2;
          const br = r / 2;
          if (bc < bw && br < bh && flat[br * bw + bc]) {
            // a flat block: one quad, or a fan round its centre keeping the midpoints of edges
            // shared with blocks that are not drawn as quads (no T-junctions)
            const split = [coarse(bc - 1, br), coarse(bc, br + 1), coarse(bc + 1, br), coarse(bc, br - 1)].map((q) => !q);
            if (!split.some(Boolean)) {
              const a = vert(c, r);
              const b = vert(c, r + 2);
              const d = vert(c + 2, r);
              const e = vert(c + 2, r + 2);
              idx.push(a, b, d, d, b, e);
            } else {
              // boundary loop in the collider's winding: down the −x side, along +z, up +x, back along −z
              const loop: number[] = [vert(c, r)];
              if (split[0]) loop.push(vert(c, r + 1));
              loop.push(vert(c, r + 2));
              if (split[1]) loop.push(vert(c + 1, r + 2));
              loop.push(vert(c + 2, r + 2));
              if (split[2]) loop.push(vert(c + 2, r + 1));
              loop.push(vert(c + 2, r));
              if (split[3]) loop.push(vert(c + 1, r));
              const mid = vert(c + 1, r + 1);
              for (let i = 0; i < loop.length; i++) idx.push(mid, loop[i]!, loop[(i + 1) % loop.length]!);
            }
            continue;
          }
          for (let j = r; j < Math.min(r + 2, r1); j++) for (let i = c; i < Math.min(c + 2, c1); i++) cellTris(i, j);
        }
      }
      if (skirt > 0) {
        // a quad below every triangle edge along the rim, wound against that edge (faces outward)
        const grid = [...local.entries()].reduce<number[]>((a, [g, v]) => ((a[v] = g), a), []);
        const onRim = (g0: number, g1: number): boolean => {
          const [ca, ra] = [g0 % stride, Math.floor(g0 / stride)];
          const [cb, rb] = [g1 % stride, Math.floor(g1 / stride)];
          return (ca === cb && (ca === 0 || ca === cols)) || (ra === rb && (ra === 0 || ra === rows));
        };
        const below = new Map<number, number>();
        const drop = (v: number): number => {
          let d = below.get(v);
          if (d === undefined) {
            d = pos.length / 3;
            below.set(v, d);
            pos.push(pos[v * 3]!, pos[v * 3 + 1]! - skirt, pos[v * 3 + 2]!);
            nor.push(nor[v * 3]!, nor[v * 3 + 1]!, nor[v * 3 + 2]!);
          }
          return d;
        };
        const n = idx.length;
        for (let i = 0; i < n; i += 3) {
          for (let j = 0; j < 3; j++) {
            const u = idx[i + j]!;
            const v = idx[i + ((j + 1) % 3)]!;
            if (!onRim(grid[u]!, grid[v]!)) continue;
            idx.push(v, u, drop(u), v, drop(u), drop(v));
          }
        }
      }
      chunks.push(pack(pos, nor, idx));
    }
  }
  return chunks;
}

function pack(pos: number[], nor: number[], idx: number[]): TerrainChunk {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k]!, pos[i + k]!);
      max[k] = Math.max(max[k]!, pos[i + k]!);
    }
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nor), index: new Uint32Array(idx), min, max };
}
