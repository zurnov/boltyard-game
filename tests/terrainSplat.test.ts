// Issue #90: the terrain's splat (src/client/render/world/terrain/splat.ts): how much of each of
// the four ground layers (0 turf, 1 dirt, 2 scree, 3 dark soil) covers a point, from the shape of
// the ground there, and the texture of those weights laid over a terrain at 0.5 m per texel.
// (Rock on steep faces is not in the splat: the shader puts it on by the slope of each pixel.)

import { describe, expect, it } from 'vitest';
import { buildSplat, splatWeights, type SplatSample } from '../src/client/render/world/terrain/splat';
import { bakeTerrain, type BakedTerrain } from '../src/shared/maps/terrain';

const base: SplatSample = { height: 0.5, grade: 0, curvature: 0, noise: 0.5, zone: 0 };
const largest = (w: readonly number[]): number => w.indexOf(Math.max(...w));

describe('splat weights', () => {
  it('give level open ground turf', () => {
    const w = splatWeights(base);
    expect(largest(w)).toBe(0);
    expect(w[0]).toBeGreaterThan(0.6);
  });

  it('give a 24° slope dirt', () => {
    expect(largest(splatWeights({ ...base, grade: 0.45 }))).toBe(1);
  });

  it('give the hollow at the foot of a slope scree', () => {
    expect(largest(splatWeights({ ...base, grade: 0.5, curvature: 0.3 }))).toBe(2);
  });

  it('give low hollows and zones (mud draped over the ground) dark soil', () => {
    expect(largest(splatWeights({ ...base, height: 0.05, grade: 0.1, curvature: 0.2 }))).toBe(3);
    expect(largest(splatWeights({ ...base, zone: 1 }))).toBe(3);
  });

  it('sum to one, never negative, and change smoothly with the ground (no hard switches)', () => {
    let prev: readonly number[] | null = null;
    for (let g = 0; g <= 1.2; g += 0.01) {
      const w = splatWeights({ ...base, grade: g, curvature: 0.1 });
      expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
      for (const v of w) expect(v).toBeGreaterThanOrEqual(0);
      if (prev) for (let i = 0; i < 4; i++) expect(Math.abs(w[i]! - prev[i]!)).toBeLessThan(0.1);
      prev = w;
    }
  });
});

/** A terrain of cols × rows cells of 1 m from (0, 0), heights from f(x, z). */
function terrain(cols: number, rows: number, f: (x: number, z: number) => number): BakedTerrain {
  const h = new Float32Array((cols + 1) * (rows + 1));
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) h[r * (cols + 1) + c] = f(c, r);
  return bakeTerrain({ origin: [0, 0], cell: 1, cols, rows, heights: h });
}

describe('splat texture', () => {
  it('has a texel every 0.5 m over the grid, edges included, whose four weights fill a byte', () => {
    const s = buildSplat(terrain(8, 4, () => 0), []);
    expect([s.width, s.height]).toEqual([17, 9]);
    expect(s.texel).toBe(0.5);
    expect(s.origin).toEqual([0, 0]);
    expect(s.data.length).toBe(17 * 9 * 4);
    for (let i = 0; i < s.data.length; i += 4) expect(Math.abs(s.data[i]! + s.data[i + 1]! + s.data[i + 2]! + s.data[i + 3]! - 255)).toBeLessThanOrEqual(2);
  });

  it('reads the ground: dirt on an even 24° slope, dark soil inside a zone', () => {
    const slope = buildSplat(terrain(16, 16, (x) => 0.45 * x), []);
    const mid = (8 * slope.width + 16) * 4;
    expect(largest([...slope.data.slice(mid, mid + 4)])).toBe(1);
    const flat = buildSplat(terrain(16, 16, () => 0), [{ cx: 4, cz: 4, hx: 2, hz: 2, yaw: 0 }]);
    const inZone = (8 * flat.width + 8) * 4;
    const outside = (24 * flat.width + 24) * 4;
    expect(largest([...flat.data.slice(inZone, inZone + 4)])).toBe(3);
    expect(largest([...flat.data.slice(outside, outside + 4)])).toBe(0);
  });
});
