// Which map primitives belong to an enterable interior (Stage 11 houses, Stage 12 halls and
// tunnels): the pieces the client cuts away (roof / ceiling, walls toward the camera) and the
// camera boom ignores while the camera's robot is inside. Pure data, no rendering.

import type { InteriorDef, MapDef, MapPrimitive } from './types';

/** Wrenfield: the house shells are tagged; everything else near a house (fences, trees) is not. */
const HOUSE_TAGS = /^(house|roof|roofDeck|parapet)$/;

export function inInteriorFootprint(p: MapPrimitive, r: InteriorDef): boolean {
  return p.pos[0] >= r.min[0] - 0.1 && p.pos[0] <= r.max[0] + 0.1 && p.pos[2] >= r.min[1] - 0.1 && p.pos[2] <= r.max[1] + 0.1;
}

/**
 * True when `p` is part of interior `r`. Maps with tagged houses use the tags; other maps
 * (the blockout) take every solid piece centred in the footprint that rises above sill height
 * (walls, the ceiling slab and what stands on it), but never the ground slab or floor decals.
 */
export function isInteriorPiece(map: Pick<MapDef, 'primitives'>, p: MapPrimitive, r: InteriorDef, tagged = usesHouseTags(map)): boolean {
  if (p.solid === false || !inInteriorFootprint(p, r)) return false;
  if (tagged) return HOUSE_TAGS.test(p.material);
  const base = r.base ?? 0;
  const top = p.pos[1] + p.size[1] / 2;
  const bottom = p.pos[1] - p.size[1] / 2;
  return top > base + 1.3 && bottom > base - 0.5 && p.kind !== 'ramp';
}

const tagCache = new WeakMap<object, boolean>();
export function usesHouseTags(map: Pick<MapDef, 'primitives'>): boolean {
  let v = tagCache.get(map.primitives);
  if (v === undefined) {
    v = map.primitives.some((p) => p.material === 'house');
    tagCache.set(map.primitives, v);
  }
  return v;
}

/** Indices of the primitives of interior `r`. */
export function interiorPieces(map: Pick<MapDef, 'primitives'>, r: InteriorDef): Set<number> {
  const tagged = usesHouseTags(map);
  const out = new Set<number>();
  map.primitives.forEach((p, i) => {
    if (isInteriorPiece(map, p, r, tagged)) out.add(i);
  });
  return out;
}
