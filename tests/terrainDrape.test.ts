// Issue #90: decals draped over terrain (src/client/render/world/terrain/drape.ts): a rectangle
// (a slow or hazard zone, MapPrimitive.drape) cut out of the terrain's own triangles and lifted a
// little, so it lies on the ground everywhere instead of floating or sinking like a flat slab.

import { describe, expect, it } from 'vitest';
import { drapeOnTerrain } from '../src/client/render/world/terrain/drape';
import { bakeTerrain, terrainHeightAt, type BakedTerrain } from '../src/shared/maps/terrain';

function terrain(cols: number, rows: number, f: (x: number, z: number) => number): BakedTerrain {
  const h = new Float32Array((cols + 1) * (rows + 1));
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) h[r * (cols + 1) + c] = f(c, r);
  return bakeTerrain({ origin: [0, 0], cell: 1, cols, rows, heights: h });
}

const bumpy = (x: number, z: number): number => ((x * 3 + z * 5) % 4) * 0.3;

/** Area seen from above, and whether every triangle faces up. */
function footprintArea(g: { positions: Float32Array; index: Uint32Array }): { area: number; up: boolean } {
  let area = 0;
  let up = true;
  const p = g.positions;
  for (let i = 0; i < g.index.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((j) => g.index[i + j]! * 3) as [number, number, number];
    const cross = (p[b]! - p[a]!) * (p[c + 2]! - p[a + 2]!) - (p[b + 2]! - p[a + 2]!) * (p[c]! - p[a]!);
    if (cross > 1e-9) up = false;
    area += Math.abs(cross) / 2;
  }
  return { area, up };
}

describe('drape on terrain', () => {
  it('covers the rectangle, turned, lying on the ground at the lift', () => {
    const t = terrain(12, 12, bumpy);
    const zone = { cx: 6, cz: 6, hx: 2, hz: 1, yaw: Math.PI / 6 };
    const g = drapeOnTerrain(t, zone, 0.03);
    const { area, up } = footprintArea(g);
    expect(area).toBeCloseTo(8, 4);
    expect(up).toBe(true);
    const c = Math.cos(zone.yaw);
    const s = Math.sin(zone.yaw);
    for (let i = 0; i < g.positions.length; i += 3) {
      const [x, y, z] = [g.positions[i]!, g.positions[i + 1]!, g.positions[i + 2]!];
      expect(y).toBeCloseTo(terrainHeightAt(t, x, z) + 0.03, 4);
      // inside the turned rectangle (MapPrimitive rotY convention)
      const dx = x - zone.cx;
      const dz = z - zone.cz;
      expect(Math.abs(dx * c - dz * s)).toBeLessThanOrEqual(2 + 1e-4);
      expect(Math.abs(dx * s + dz * c)).toBeLessThanOrEqual(1 + 1e-4);
    }
    expect(g.normals.length).toBe(g.positions.length);
  });

  it('leaves out the part of the rectangle off the grid', () => {
    const t = terrain(4, 4, bumpy);
    const g = drapeOnTerrain(t, { cx: 4, cz: 2, hx: 1, hz: 1, yaw: 0 }, 0.02);
    expect(footprintArea(g).area).toBeCloseTo(2, 4);
  });
});
