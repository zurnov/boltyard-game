// The terrain's splat (issue #90): how much of each of four ground layers covers each point, baked
// once per map into an RGBA texture at 0.5 m per texel and blended in the terrain shader
// (material.ts). Pure, no three.js.
//
// Layers (the theme picks their colour and grain, TerrainLook): 0 turf (level open ground), 1 dirt
// (slopes, ridges, worn patches), 2 scree (the hollow at the foot of a slope), 3 dark soil (low
// hollows, and round slow / hazard zones draped over the ground). Rock is not a layer here: the
// shader puts it on any pixel steeper than ~35° (where robots cannot climb), so cliffs follow the
// surface at full resolution.

import { terrainHeightAt, type BakedTerrain } from '../../../../shared/maps/terrain';
import type { DrapeZone } from './drape';

/** What the weights read at a point. */
export interface SplatSample {
  /** Height in the terrain's range, 0 (lowest vertex) .. 1 (highest). */
  height: number;
  /** Slope as rise per metre across. */
  grade: number;
  /** Laplacian of the height (1/m): positive in hollows and at the foot of slopes, negative on ridges. */
  curvature: number;
  /** Smooth noise 0..1 (patches). */
  noise: number;
  /** 0..1: inside (1) or near a zone draped over the ground. */
  zone: number;
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Weights of the four layers at a point (see the file header); they sum to 1. */
export function splatWeights(s: SplatSample): [number, number, number, number] {
  const concave = smooth(0.05, 0.2, s.curvature);
  const turf = (1 - smooth(0.25, 0.45, s.grade)) * (0.6 + 0.4 * s.noise);
  const dirt = smooth(0.2, 0.45, s.grade) * (1 - smooth(0.6, 0.75, s.grade)) + 0.6 * smooth(0.05, 0.25, -s.curvature) + 0.7 * smooth(0.65, 0.85, s.noise);
  const scree = 1.5 * concave * smooth(0.15, 0.4, s.grade) + smooth(0.6, 0.8, s.grade);
  const flatish = 1 - smooth(0.2, 0.4, s.grade);
  const soil = smooth(0.03, 0.15, s.curvature) * flatish + 0.8 * (1 - smooth(0, 0.2, s.height)) * (1 - smooth(0.2, 0.35, s.grade)) + 2 * s.zone;
  const sum = turf + dirt + scree + soil;
  if (!(sum > 1e-9)) return [1, 0, 0, 0];
  return [turf / sum, dirt / sum, scree / sum, soil / sum];
}

export interface Splat {
  /** RGBA bytes, row by row from the grid's (−x, −z) corner: texel (i, j) covers world origin + (i, j) × texel. */
  data: Uint8Array;
  width: number;
  height: number;
  /** World xz of texel (0, 0)'s centre. */
  origin: [number, number];
  /** Metres per texel. */
  texel: number;
}

/** Zones fade out over this many metres past their edge. */
const ZONE_FEATHER = 1.5;
/** Spacing of the height samples for slope and curvature (smooths over the grid's facets). */
const PROBE = 1.5;

/** Value noise 0..1 on a lattice of `scale` m (deterministic: integer hash, smooth interpolation). */
function valueNoise(x: number, z: number, scale: number, seed: number): number {
  const fx = x / scale;
  const fz = z / scale;
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const hash = (a: number, b: number): number => {
    let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ seed;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const u = fx - ix;
  const v = fz - iz;
  const su = u * u * (3 - 2 * u);
  const sv = v * v * (3 - 2 * v);
  const a = hash(ix, iz) + (hash(ix + 1, iz) - hash(ix, iz)) * su;
  const b = hash(ix, iz + 1) + (hash(ix + 1, iz + 1) - hash(ix, iz + 1)) * su;
  return a + (b - a) * sv;
}

/** The splat of a terrain (0.5 m per texel by default), with zones draped over it. */
export function buildSplat(t: BakedTerrain, zones: readonly DrapeZone[], opts: { texel?: number; seed?: number } = {}): Splat {
  const texel = opts.texel ?? 0.5;
  const seed = opts.seed ?? 7;
  const w = Math.round((t.cols * t.cell) / texel) + 1;
  const hgt = Math.round((t.rows * t.cell) / texel) + 1;
  const data = new Uint8Array(w * hgt * 4);
  const range = Math.max(1e-6, t.max - t.min);
  const H = (x: number, z: number): number => terrainHeightAt(t, x, z);
  const zs = zones.map((q) => ({ ...q, cos: Math.cos(q.yaw), sin: Math.sin(q.yaw) }));
  for (let j = 0; j < hgt; j++) {
    for (let i = 0; i < w; i++) {
      const x = t.origin[0] + i * texel;
      const z = t.origin[1] + j * texel;
      const h = H(x, z);
      const hx0 = H(x - PROBE, z);
      const hx1 = H(x + PROBE, z);
      const hz0 = H(x, z - PROBE);
      const hz1 = H(x, z + PROBE);
      const gx = (hx1 - hx0) / (2 * PROBE);
      const gz = (hz1 - hz0) / (2 * PROBE);
      let zone = 0;
      for (const q of zs) {
        const dx = x - q.cx;
        const dz = z - q.cz;
        const lx = Math.abs(dx * q.cos - dz * q.sin) - q.hx;
        const lz = Math.abs(dx * q.sin + dz * q.cos) - q.hz;
        const out = Math.hypot(Math.max(lx, 0), Math.max(lz, 0));
        zone = Math.max(zone, 1 - smooth(0, ZONE_FEATHER, out));
      }
      const wt = splatWeights({
        height: (h - t.min) / range,
        grade: Math.hypot(gx, gz),
        curvature: (hx0 + hx1 + hz0 + hz1 - 4 * h) / (PROBE * PROBE),
        noise: 0.65 * valueNoise(x, z, 9, seed) + 0.35 * valueNoise(x, z, 3, seed + 1),
        zone,
      });
      // bytes that sum to 255: round the first three, the last takes the rest
      const k = (j * w + i) * 4;
      const a = Math.round(wt[0] * 255);
      const b = Math.min(255 - a, Math.round(wt[1] * 255));
      const c = Math.min(255 - a - b, Math.round(wt[2] * 255));
      data[k] = a;
      data[k + 1] = b;
      data[k + 2] = c;
      data[k + 3] = 255 - a - b - c;
    }
  }
  return { data, width: w, height: hgt, origin: [t.origin[0], t.origin[1]], texel };
}
