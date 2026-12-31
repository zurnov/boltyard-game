// Issue #92: the terrain feature kit (src/shared/maps/terrainKit.ts). Features are pure height
// fields read at known points; a terrain is baked from them in order (identical bytes
// on every run and thread), and its sides come out at the grades they were written with.

import { describe, expect, it } from 'vitest';
import { bakeTerrain, terrainGradientAt, terrainHash, terrainHeightAt } from '../src/shared/maps/terrain';
import { decodeTerrain, encodeTerrain } from '../src/shared/maps/terrainBin';
import { terrainContours } from '../src/shared/maps/terrainContours';
import { bank, bench, custom, defineTerrain, flatten, hill, hollow, intersect, noise, plateau, ridge, wash } from '../src/shared/maps/terrainKit';

describe('feature fields', () => {
  it('bank: level at `top` behind its crest line, falling at its grade toward `toward` until it meets the ground', () => {
    // the crest z = 26 (run on past its ends), 9 m falling southward at grade 0.625
    const b = bank({ line: [[-10, 26], [10, 26]], top: 9, grade: 0.625, toward: [0, 0] });
    expect(b.mode).toBe('raise');
    expect(b.height(0, 30)).toBe(9);
    expect(b.height(0, 26)).toBe(9);
    expect(b.height(0, 22)).toBe(6.5);
    expect(b.height(500, 22)).toBe(6.5); // past the end of the line: the line runs on
    expect(b.height(0, 11.6)).toBeCloseTo(0, 12);
    expect(b.apply(0.4, 0, -40)).toBe(0.4); // far out it has met the ground: no effect
    expect(b.apply(-3, 0, 12)).toBeCloseTo(0.25, 12); // and it stands in lower ground at its grade
    // across a bent crest: distance to the nearer leg
    const bent = bank({ line: [[0, 0], [10, 0], [10, 10]], top: 4, grade: 0.5, toward: [20, -20] });
    expect(bent.height(5, 4)).toBe(4); // inside the bend: behind the line
    expect(bent.height(5, -2)).toBe(3); // 2 m out from the first leg
    expect(bent.height(14, 5)).toBe(2); // 4 m out from the second leg
    expect(bent.height(13, -4)).toBe(1.5); // 5 m out from the corner (a 3-4-5 triangle)
    // a smooth bank eases into its base and stops there
    const soft = bank({ line: [[0, -10], [0, 10]], top: 2, grade: 0.1, toward: [-10, 0], edge: 'smooth', base: 0.5 });
    expect(soft.height(-11.25, 0)).toBe(1.25); // half way down a side 22.5 m wide (1.5 × 1.5 / 0.1)
    expect(soft.apply(0.2, -30, 0)).toBe(0.2);
  });

  it('plateau: flat on top of any outline, its sides at the grade by distance out of it', () => {
    const p = plateau({ shape: { min: [-10, -36], max: [10, -20] }, height: 6, grade: 0.364 });
    expect(p.height(0, -28)).toBe(6);
    expect(p.height(10, -20)).toBe(6);
    expect(p.height(-14, -28)).toBeCloseTo(4.544, 12);
    expect(p.height(13, -16)).toBeCloseTo(6 - 0.364 * 5, 12); // round the corner: 5 m out of it
    expect(p.apply(0, 40, -28)).toBe(0);
    // a triangle, sides at 1:2
    const tri = plateau({ shape: [[0, 0], [12, 0], [0, 12]], height: 5, grade: 0.5 });
    expect(tri.height(2, 2)).toBe(5);
    expect(tri.height(4, -4)).toBe(3); // 4 m south of the south edge
    expect(tri.height(-2, 6)).toBe(4);
    expect(tri.height(10, 10)).toBeCloseTo(5 - 0.5 * (8 / Math.SQRT2), 12); // out from the long edge
  });

  it('hill: round, a flat top of the radius given, a smooth side whose steepest grade is the one given', () => {
    const h = hill({ at: [10, 20], height: 4, grade: 0.5, top: 2 });
    expect(h.height(10, 20)).toBe(4);
    expect(h.height(12, 20)).toBe(4);
    expect(h.height(10, 28)).toBe(2); // half way down a side 12 m wide (1.5 × 4 / 0.5)
    expect(h.apply(-1, 10 + 14, 20)).toBe(-1); // at its foot (base 0) it stops
    // the steepest point is half way, at the grade
    expect((h.height(10, 28.001) - h.height(10, 27.999)) / 0.002).toBeCloseTo(-0.5, 6);
    expect(() => hill({ at: [0, 0], height: 1, grade: 0.5, base: 2 })).toThrow(/above its base/);
  });

  it('ridge: a crest along a path, its top as wide as given, sides at the grade, round ends', () => {
    const r = ridge({ path: [[0, 0], [20, 0]], height: 3, grade: 0.5, top: 2, edge: 'linear' });
    expect(r.height(10, 0)).toBe(3);
    expect(r.height(10, 1)).toBe(3);
    expect(r.height(10, -3)).toBe(2);
    expect(r.height(25, 0)).toBe(1);
    expect(r.height(-10, 0)).toBe(-1.5);
    expect(r.mode).toBe('raise');
  });

  it('a raise stands in an earlier cut without filling it: its sides run on down until they meet the ground', () => {
    const t = bakeTerrain(
      defineTerrain({
        bounds: { minX: -20, maxX: 20, minZ: -10, maxZ: 10 },
        features: [hollow({ at: [-10, 0], bed: -3, grade: 0.5, radius: 2 }), plateau({ shape: { min: [6, -4], max: [14, 4] }, height: 4, grade: 0.5 })],
      }),
    );
    expect(terrainHeightAt(t, -10, 0)).toBe(-3);
    expect(terrainHeightAt(t, 10, 0)).toBe(4);
    expect(terrainHeightAt(t, 0, 0)).toBe(1); // the plateau's side, 6 m out, over the hollow's rim
    expect(terrainHeightAt(t, -2, 6)).toBe(0); // clear of both
    expect(t.min).toBe(-3);
  });

  it('wash: a channel cut along a path, its bed sloping from end to end, sides at the grade', () => {
    const w = wash({ path: [[0, 0], [20, 0]], bed: [-1, -3], width: 4, grade: 0.5 });
    expect(w.mode).toBe('carve');
    expect(w.height(0, 0)).toBe(-1);
    expect(w.height(10, 0)).toBe(-2);
    expect(w.height(10, -2)).toBe(-2);
    expect(w.height(10, 4)).toBe(-1);
    expect(w.height(25, 0)).toBe(-1.5); // round end, 3 m out of the bed at −3
    expect(w.height(-4, 0)).toBe(0);
    expect(w.apply(0.5, 10, 0)).toBe(-2); // cuts into the ground
    expect(w.apply(0.5, 10, 10)).toBe(0.5); // and leaves it alone where the cut is higher
    // a hollow is a wash round one point
    const h = hollow({ at: [-36, -2], bed: -3, grade: 0.25, radius: 2 });
    expect(h.height(-36, -2)).toBe(-3);
    expect(h.height(-30, -10)).toBe(-1); // 10 m out, 8 m of side
  });

  it('bench: levels a shape and pulls the ground round it toward that level at the grade (cut and fill)', () => {
    const b = bench({ shape: { min: [0, 0], max: [10, 10] }, y: 2, grade: 0.5 });
    expect(b.mode).toBe('level');
    expect(b.apply(5, 5, 5)).toBe(2);
    expect(b.apply(5, 14, 5)).toBe(4); // 4 m out: no more than 2 m above the level
    expect(b.apply(0, 14, 5)).toBe(0); // nor more than 2 m below
    expect(b.apply(3, 12, 5)).toBe(3);
    expect(b.apply(10, 30, 5)).toBe(10); // far enough out, the ground is its own
    const f = flatten({ shape: [[0, 0], [10, 0], [0, 10]], y: 1 });
    expect(f.apply(7, 2, 2)).toBe(1);
    expect(f.apply(7, 8, 8)).toBe(7);
  });

  it('noise: smooth, within its amplitude, the same for the same seed and different for another', () => {
    const n = noise({ seed: 7, amplitude: 0.5, scale: 10, octaves: 3 });
    expect(n.mode).toBe('add');
    let lo = Infinity;
    let hi = -Infinity;
    let jump = 0;
    for (let x = -50; x < 50; x += 0.37) {
      for (let z = -50; z < 50; z += 1.13) {
        const h = n.height(x, z);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
        jump = Math.max(jump, Math.abs(n.height(x + 0.01, z) - h));
      }
    }
    expect(lo).toBeGreaterThanOrEqual(-0.5);
    expect(hi).toBeLessThanOrEqual(0.5);
    expect(hi - lo).toBeGreaterThan(0.4);
    expect(jump).toBeLessThan(0.005);
    const again = noise({ seed: 7, amplitude: 0.5, scale: 10, octaves: 3 });
    const other = noise({ seed: 8, amplitude: 0.5, scale: 10, octaves: 3 });
    expect(again.height(3.3, -7.1)).toBe(n.height(3.3, -7.1));
    expect(other.height(3.3, -7.1)).not.toBe(n.height(3.3, -7.1));
  });

  it('intersect: a shelf with a different grade on two sides, from raises only; custom fields', () => {
    const shelf = intersect(
      bank({ line: [[-60, 26], [20, 26]], top: 9, grade: 0.625, toward: [0, 0] }),
      bank({ line: [[20, 26], [20, 40]], top: 9, grade: 0.5, toward: [40, 30] }),
    );
    expect(shelf.height(0, 30)).toBe(9);
    expect(shelf.height(0, 22)).toBe(6.5);
    expect(shelf.height(24, 30)).toBe(7);
    expect(shelf.height(30, 20)).toBe(4); // the steeper of the two
    // two smooth hills: where neither stands the result has no effect, as each would have
    const both = intersect(hill({ at: [0, 0], height: 3, grade: 0.5 }), hill({ at: [4, 0], height: 3, grade: 0.5 }));
    expect(both.apply(1, 2, 0)).toBeGreaterThan(2);
    expect(both.apply(1, 40, 0)).toBe(1);
    expect(() => intersect(hill({ at: [0, 0], height: 3, grade: 0.5 }), wash({ path: [[0, 0]], bed: -1, width: 2, grade: 0.5 }))).toThrow(/raise/);
    const tilt = custom('add', (x) => x / 100);
    expect(tilt.apply(1, 50, 0)).toBe(1.5);
  });
});

describe('baking a terrain from features', () => {
  const bounds = { minX: -40, maxX: 40, minZ: -30, maxZ: 30 };
  const features = [
    noise({ seed: 3, amplitude: 0.4, scale: 9, octaves: 2 }),
    plateau({ shape: [[-30, -20], [-6, -24], [-10, 0]], height: 5, grade: 0.364 }),
    bank({ line: [[-40, 27.6], [40, 31.6]], top: 6, grade: 0.625, toward: [0, 0] }),
    wash({ path: [[10, -30], [16, 0], [30, 8]], bed: [-1, -2], width: 3, grade: 0.4 }),
    bench({ shape: { min: [20, -24], max: [32, -14] }, y: 1, grade: 0.3 }),
  ];
  const def = defineTerrain({ bounds, features });

  it('covers the bounds and 2 m past them on a 2 m grid', () => {
    expect(def.origin).toEqual([-42, -32]);
    expect(def.cell).toBe(2);
    expect([def.cols, def.rows]).toEqual([42, 32]);
    expect(def.material).toBe('terrain');
    expect(() => defineTerrain({ bounds, cell: 3, features })).toThrow(/whole number of cells/);
  });

  it('bakes the same bytes on every run, and on a fresh definition of the same features', () => {
    const bake = def.heights as () => Float32Array;
    const a = bake();
    const b = bake();
    const c = (defineTerrain({ bounds, features }).heights as () => Float32Array)();
    expect(a.length).toBe(43 * 33);
    expect(Buffer.from(a.buffer).equals(Buffer.from(b.buffer))).toBe(true);
    expect(Buffer.from(a.buffer).equals(Buffer.from(c.buffer))).toBe(true);
  });

  it('applies features in order: a plateau and a bench are flat on noisy ground, the wash cuts its bed', () => {
    const t = bakeTerrain(def);
    expect(terrainHeightAt(t, -16, -14)).toBe(5);
    expect(terrainHeightAt(t, 26, -20)).toBe(1);
    expect(terrainHeightAt(t, 16, 0)).toBeCloseTo(-1 - (Math.sqrt(36 + 900) / (Math.sqrt(36 + 900) + Math.sqrt(196 + 64))), 2);
    expect(terrainHeightAt(t, 0, 30)).toBe(6);
  });

  it('gives the sides the grades they were written with', () => {
    const t = bakeTerrain(def);
    const grade = (x: number, z: number): number => {
      const [gx, gz] = terrainGradientAt(t, x, z);
      return Math.sqrt(gx * gx + gz * gz);
    };
    // the bank's face, between its toe (~z 20) and its top (~z 29.6)
    for (const x of [-30.5, -10.5, 9.5]) expect(Math.abs(grade(x, 24.5) - 0.625), `bank at ${x}`).toBeLessThan(1e-4);
    // the plateau's north-west side, about 4 m out
    expect(Math.abs(grade(-23.5, -7.5) - 0.364)).toBeLessThan(1e-4);
    // the bench: every vertex round the pad within its grade × the distance out of the pad
    for (let r = 0; r <= t.rows; r++) {
      for (let c = 0; c <= t.cols; c++) {
        const x = t.origin[0] + c * t.cell;
        const z = t.origin[1] + r * t.cell;
        const out = Math.sqrt(Math.max(20 - x, 0, x - 32) ** 2 + Math.max(-24 - z, 0, z + 14) ** 2);
        expect(Math.abs(t.heights[r * (t.cols + 1) + c]! - 1), `${x}, ${z}`).toBeLessThanOrEqual(0.3 * out + 1e-6);
      }
    }
  });

  it('round-trips through the terrain file: bake → write → load → the same heights and hash', () => {
    const t = bakeTerrain(def);
    const bytes = encodeTerrain(t);
    expect(bytes.byteLength).toBe(48 + 4 * 43 * 33);
    const loaded = bakeTerrain(decodeTerrain(bytes));
    expect(loaded.heights).toEqual(t.heights);
    expect([loaded.origin, loaded.cell, loaded.cols, loaded.rows]).toEqual([t.origin, t.cell, t.cols, t.rows]);
    expect(terrainHash(loaded)).toBe(terrainHash(t));
    // writing the same terrain twice gives the same bytes
    expect(Buffer.from(encodeTerrain(t)).equals(Buffer.from(bytes))).toBe(true);
  });

  it('refuses bytes that are not a whole terrain file', () => {
    expect(() => decodeTerrain(new Uint8Array(48))).toThrow(/not a terrain file/);
    expect(() => decodeTerrain(encodeTerrain(bakeTerrain(def)).subarray(0, 100))).toThrow(/bytes for 42 × 32 cells/);
  });
});

describe('contour lines (plan images)', () => {
  const length = (segs: readonly (readonly number[])[]): number => segs.reduce((s, [x0, z0, x1, z1]) => s + Math.sqrt((x1! - x0!) ** 2 + (z1! - z0!) ** 2), 0);

  it('draws a plane rising along x as straight lines across it, one per level', () => {
    // heights 0, 1, 2, 3, 4 at x = 0, 2, 4, 6, 8; 4 m deep
    const h = new Float32Array(15).map((_, i) => (i % 5) * 1);
    const lines = terrainContours(bakeTerrain({ origin: [0, 0], cell: 2, cols: 4, rows: 2, heights: h }), 1);
    expect(lines.map((l) => l.level)).toEqual([1, 2, 3, 4]);
    for (const l of lines) {
      expect(length(l.segments), `level ${l.level}`).toBeCloseTo(4, 9);
      for (const [x0, , x1] of l.segments) expect([x0, x1]).toEqual([2 * l.level, 2 * l.level]);
    }
  });

  it('rings a single raised vertex half way down the six edges that meet it', () => {
    const h = new Float32Array(9);
    h[4] = 1;
    const [ring] = terrainContours(bakeTerrain({ origin: [-2, -2], cell: 2, cols: 2, rows: 2, heights: h }), 0.5);
    expect(ring!.level).toBe(0.5);
    expect(length(ring!.segments)).toBeCloseTo(4 + 2 * Math.SQRT2, 9);
  });
});
