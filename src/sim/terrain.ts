// Terrain zones (§2.4) from MapDef primitives flagged `slow` and/or `hazard`: water and rough
// ground slow robots by up to 40% (a frame's `terrain` stat cancels that fraction; hovers
// ignore it), hazards (molten metal) damage the chassis. Zones are tested by footprint, so
// non-solid water volumes work as well as thin solid floor strips. A zone draped over the
// terrain (MapPrimitive.drape, issue #89) is tested at the ground under the point.

import { MAX_TERRAIN_SLOW } from '../shared/constants';
import { containsXZ, hasOutline } from '../shared/maps/solids';
import { bakeTerrain, terrainContains, terrainHeightAt } from '../shared/maps/terrain';
import type { MapDef, MapPrimitive } from '../shared/maps/types';
import { deg2rad } from '../shared/math';
import type { Vec3 } from '../shared/types';
import { applyDamage } from './damage';
import type { Robot } from './Robot';
import type { World } from './World';

interface Zone {
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  cos: number;
  sin: number;
  top: number;
  bottom: number;
  slow: number;
  dps: number;
  /** A prism or convex zone is tested by its outline (issue #93); boxes and cylinders by the box above. */
  shaped: MapPrimitive | null;
  /** Draped over the terrain (MapPrimitive.drape): top and bottom follow the ground. */
  drape: boolean;
}

const cache = new WeakMap<MapDef, Zone[]>();

function zonesOf(map: MapDef): Zone[] {
  let z = cache.get(map);
  if (z) return z;
  z = [];
  for (const p of map.primitives) {
    if (!p.slow && !p.hazard) continue;
    const yaw = deg2rad(p.rotY ?? 0);
    const r = p.kind === 'cylinder' ? p.size[0] / 2 : 0;
    z.push({
      cx: p.pos[0],
      cz: p.pos[2],
      hx: r || p.size[0] / 2,
      hz: r || p.size[2] / 2,
      cos: Math.cos(yaw),
      sin: Math.sin(yaw),
      top: p.pos[1] + p.size[1] / 2,
      bottom: p.pos[1] - p.size[1] / 2,
      slow: Math.min(MAX_TERRAIN_SLOW, p.slow ?? 0),
      dps: p.hazard ? (p.hazardDps ?? 15) : 0,
      shaped: hasOutline(p) ? p : null,
      drape: !!p.drape && !!map.terrain,
    });
  }
  cache.set(map, z);
  return z;
}

/** Raw terrain at a ground point: strongest slow and summed hazard dps of zones underfoot. */
export function terrainAt(map: MapDef, pos: Vec3): { slow: number; dps: number } {
  let slow = 0;
  let dps = 0;
  const ground = map.terrain ? bakeTerrain(map.terrain) : null;
  for (const z of zonesOf(map)) {
    if (z.drape && ground && terrainContains(ground, pos[0], pos[2])) {
      // a decal over the terrain lies on the ground under the point (issue #89)
      const g = terrainHeightAt(ground, pos[0], pos[2]);
      if (pos[1] > g + (z.top - z.bottom) + 0.4 || pos[1] < g - 0.4) continue;
    } else if (pos[1] > z.top + 0.4 || pos[1] < z.bottom - 0.4) continue;
    const dx = pos[0] - z.cx;
    const dz = pos[2] - z.cz;
    // Inverse yaw rotation into the primitive's local frame (see shared/math.ts rotateYaw).
    const lx = dx * z.cos - dz * z.sin;
    const lz = dx * z.sin + dz * z.cos;
    if (Math.abs(lx) > z.hx || Math.abs(lz) > z.hz) continue;
    if (z.shaped && !containsXZ(z.shaped, pos[0], pos[2])) continue;
    slow = Math.max(slow, z.slow);
    dps += z.dps;
  }
  return { slow, dps };
}

/** Speed fraction lost to terrain for this robot right now (0..0.4). */
export function terrainSlowFor(world: World, r: Robot): number {
  if (r.stats.frameType === 'hover' || !r.grounded) return 0;
  return terrainAt(world.map, r.pos).slow * (1 - r.stats.terrain);
}

/**
 * Hazard damage to the chassis (hovers float over it). A destroyed chassis takes no more
 * hazard damage (the floor is not a "hit" that should re-break the jury-rig every tick).
 */
export function tickTerrainHazard(world: World, r: Robot, dt: number): void {
  if (!r.alive || r.stats.frameType === 'hover' || !r.grounded || r.modules.chassis.destroyed) return;
  const { dps } = terrainAt(world.map, r.pos);
  if (dps > 0) applyDamage(world, r, 'chassis', dps * dt, { robotId: null, weaponId: 'hazard' });
}
