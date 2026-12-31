// A map's vertical profile (issue #94): how much level floor it has at each height, read from the
// nav grid, and the pitches of its ramps, read from its ramp pieces. The guide's contract asks
// for at least three floor heights, at least two of them the map's own (not the shared -7 / 0 /
// +7), and at least two ramp pitches: the 1 : 3 connector and a gentler slope used as a lane.

import type { MapDef, MapPrimitive } from '../../shared/maps/types';
import { NAV_CELL, type NavGrid } from './grid';

/** The floor heights every large map shares (sunk, street, upper). */
export const SHARED_LEVELS: readonly number[] = [-7, 0, 7];
/** A floor within this height (m) of a shared level counts as that level. */
const SHARED_TOL = 0.3;
/** Level floor smaller than this (m²) is a step, a perch or a landing, not a floor to fight on. */
export const MIN_LEVEL_AREA = 150;
/** Run per metre of rise of a ramp used as a lane: 1 : 4 to 1 : 8. */
export const GENTLE_PITCH: readonly [number, number] = [4, 8];
/** A lane slope is at least this wide (m); a narrower gentle ramp is a connector. */
export const LANE_MIN_WIDTH = 10;

/** Heights are grouped to this step (m). */
const BIN = 0.25;
/** Neighbours within this height (m) stand on the same level floor. */
const LEVEL_TOL = 0.05;

export interface FloorLevel {
  /** Height of the floor (m), to the nearest 0.25 m. */
  height: number;
  /** Level walkable floor at that height (m², one nav cell each). */
  area: number;
}

/**
 * Level walkable floor by height, lowest first. A node is level floor when, along x and along z,
 * at least one neighbour stands at the same height: the cells of a ramp fail along its slope, a
 * floor's edges and corners pass.
 */
export function floorLevels(g: NavGrid): FloorLevel[] {
  const sameAt = (i: number, j: number, h: number): boolean => {
    if (!g.inBounds(i, j)) return false;
    for (let l = 0; l < g.layers; l++) {
      const n = g.node(i, j, l);
      if (g.exists[n] && Math.abs(g.height[n]! - h) <= LEVEL_TOL) return true;
    }
    return false;
  };
  const bins = new Map<number, number>();
  for (let k = 0; k < g.size; k++) {
    if (!g.walkable[k]) continue;
    const [i, j] = g.ijOf(k);
    const h = g.height[k]!;
    if (!(sameAt(i - 1, j, h) || sameAt(i + 1, j, h))) continue;
    if (!(sameAt(i, j - 1, h) || sameAt(i, j + 1, h))) continue;
    const b = Math.round(h / BIN) * BIN + 0; // + 0: no -0
    bins.set(b, (bins.get(b) ?? 0) + 1);
  }
  return [...bins].sort((a, b) => a[0] - b[0]).map(([height, cells]) => ({ height, area: cells * NAV_CELL * NAV_CELL }));
}

/** The map's own floor levels: level floor of at least `minArea` m² at a height no shared level is within SHARED_TOL of. */
export function mapSpecificLevels(g: NavGrid, minArea = MIN_LEVEL_AREA): FloorLevel[] {
  return floorLevels(g).filter((l) => l.area >= minArea && SHARED_LEVELS.every((s) => Math.abs(l.height - s) > SHARED_TOL));
}

/** The distinct pitches of the map's ramp pieces as run per metre of rise (1 : 3 is 3), to 0.1, gentlest last. */
export function rampPitches(map: MapDef): number[] {
  const out = new Set<number>();
  for (const p of map.primitives) if (p.kind === 'ramp' && p.size[1] > 0) out.add(Math.round((p.size[2] / p.size[1]) * 10) / 10);
  return [...out].sort((a, b) => a - b);
}

/** The map's lane slopes: ramp pieces at GENTLE_PITCH and at least LANE_MIN_WIDTH wide. */
export function laneSlopes(map: MapDef): MapPrimitive[] {
  return map.primitives.filter((p) => {
    if (p.kind !== 'ramp' || p.size[1] <= 0) return false;
    const pitch = p.size[2] / p.size[1];
    return pitch >= GENTLE_PITCH[0] - 1e-6 && pitch <= GENTLE_PITCH[1] + 1e-6 && p.size[0] >= LANE_MIN_WIDTH - 1e-6;
  });
}
