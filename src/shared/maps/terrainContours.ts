// Contour lines of a baked terrain (issue #92), for plan images (scripts/map-plan.ts) and tools:
// the exact level lines of the surface the collider is made of (terrainTriangles), one straight
// segment per triangle a level crosses.

import { terrainTriangles, terrainVertices, type BakedTerrain } from './terrain';

export interface ContourLevel {
  /** Height of the line, metres. */
  level: number;
  /** Segments as [x0, z0, x1, z1] in world xz. */
  segments: [number, number, number, number][];
}

/**
 * The contour lines at every multiple of `interval` above the terrain's lowest point up to its
 * highest. A vertex exactly on a level counts as above it, so a line along a row of such vertices
 * is drawn once.
 */
export function terrainContours(t: BakedTerrain, interval: number): ContourLevel[] {
  if (!(interval > 0)) throw new Error(`terrainContours: interval ${interval}`);
  const v = terrainVertices(t);
  const tri = terrainTriangles(t);
  const out: ContourLevel[] = [];
  for (let n = Math.floor(t.min / interval) + 1; n * interval <= t.max; n++) {
    const level = n * interval;
    const segments: ContourLevel['segments'] = [];
    for (let k = 0; k < tri.length; k += 3) {
      const pts: number[] = [];
      for (let e = 0; e < 3; e++) {
        const a = tri[k + e]! * 3;
        const b = tri[k + ((e + 1) % 3)]! * 3;
        const ha = v[a + 1]!;
        const hb = v[b + 1]!;
        if (ha >= level === hb >= level) continue;
        const s = (level - ha) / (hb - ha);
        pts.push(v[a]! + (v[b]! - v[a]!) * s, v[a + 2]! + (v[b + 2]! - v[a + 2]!) * s);
      }
      if (pts.length === 4 && (pts[0] !== pts[2] || pts[1] !== pts[3])) segments.push(pts as [number, number, number, number]);
    }
    if (segments.length) out.push({ level, segments });
  }
  return out;
}
