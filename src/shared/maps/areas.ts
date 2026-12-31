// Issue #97: which named area (MapDef.areas) a point is in. Pure and deterministic, and a lookup
// allocates nothing (indexed loops, no destructuring): the HUD asks every frame. A map has a few
// dozen areas of a few points each, so a straight scan is cheap enough.

import type { MapArea, MapDef } from './types';

/**
 * The area the point (x, y, z) is in, or null when it is in none: the first of `map.areas`, in
 * order, whose outline holds (x, z) and whose height band holds y (MapArea).
 */
export function areaAt(map: Pick<MapDef, 'areas'>, x: number, y: number, z: number): MapArea | null {
  const areas = map.areas;
  if (!areas) return null;
  for (let i = 0; i < areas.length; i++) {
    const a = areas[i]!;
    if ((a.minY !== undefined && y < a.minY) || (a.maxY !== undefined && y >= a.maxY)) continue;
    if (inPoly(a.poly, x, z)) return a;
  }
  return null;
}

/**
 * Crossing-number test (even-odd). On an edge two neighbouring outlines share, a point counts for
 * exactly one of them, so outlines drawn edge to edge leave no seam.
 */
function inPoly(poly: readonly (readonly [number, number])[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const pi = poly[i]!;
    const pj = poly[j]!;
    const zi = pi[1];
    const zj = pj[1];
    if (zi > z !== zj > z && x < ((pj[0] - pi[0]) * (z - zi)) / (zj - zi) + pi[0]) inside = !inside;
  }
  return inside;
}
