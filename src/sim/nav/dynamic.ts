// Dynamic nav state read from the live world: props (until destroyed), enemy shield walls,
// deployed turrets (solid to everyone),
// elevator platforms that are away from their bottom stop, and whether the sim implements
// jump pads / elevators at all (src/sim/traversal.ts TRAVERSAL_SUPPORTED; without it links
// are ignored and bots use ramps).
// Destroyed robots leave non-colliding wrecks (Stage 2), so wrecks are not obstacles.
// Read-only: never mutates the world.

import { deg2rad } from '../../shared/math';
import type { Team, Vec3 } from '../../shared/types';
import type { PropState } from '../props';
import { elevatorTopY, TRAVERSAL_SUPPORTED, type ElevatorState } from '../traversal';
import type { World } from '../World';
import type { NavGrid } from './grid';

/** Live props (src/sim/props.ts). */
export function liveProps(world: World): PropState[] {
  return world.props ?? [];
}

/** Elevator runtime states (src/sim/traversal.ts). */
export function elevatorStates(world: World): ElevatorState[] | null {
  return TRAVERSAL_SUPPORTED && Array.isArray(world.elevators) ? world.elevators : null;
}

/** True when jump pads and elevators actually move robots in this sim build. */
export function traversalActive(world: World): boolean {
  return TRAVERSAL_SUPPORTED && (world.map.jumpPads?.length ?? 0) + (world.map.elevators?.length ?? 0) > 0;
}

/** Current platform top height of elevator `index` (low stop when unknown). */
export function elevatorTop(world: World, index: number): number {
  return elevatorTopY(world, index);
}

const cache = new WeakMap<World, { tick: number; byTeam: Partial<Record<Team, Uint8Array>> }>();

/**
 * Cells blocked right now for robots of `team`: live props, enemy bulkheads and raised
 * elevator platforms (their column fills the shaft). Cached per world tick.
 */
export function blockedCells(world: World, g: NavGrid, team: Team): Uint8Array {
  let c = cache.get(world);
  if (!c || c.tick !== world.tick) {
    c = { tick: world.tick, byTeam: {} };
    cache.set(world, c);
  }
  const hit = c.byTeam[team];
  if (hit) return hit;
  const out = new Uint8Array(g.size);
  for (const p of liveProps(world)) {
    if (p.destroyed) continue;
    stampBox(g, out, p.pos, [p.size[0] / 2 + 0.6, p.size[2] / 2 + 0.6], deg2rad(p.rotY ?? 0));
  }
  for (const d of world.devices) {
    // Turrets are solid to every robot (Stage 5).
    if (d.deviceId === 'pal' || d.deviceId === 'torch' || d.deviceId === 'lob') {
      stampBox(g, out, d.pos, [1.1, 1.1], 0);
      continue;
    }
    if (d.deviceId !== 'bulkhead' || d.team === team) continue;
    const wdt = typeof d.data['width'] === 'number' ? d.data['width'] : 6;
    stampBox(g, out, d.pos, [wdt / 2 + 0.5, 0.9], d.yaw);
  }
  const els = elevatorStates(world);
  if (els) {
    for (const st of els) {
      const def = world.map.elevators?.[st.index];
      if (!def || st.offset < 0.4) continue;
      stampBox(g, out, def.pos, [def.size[0] / 2, def.size[2] / 2], deg2rad(def.rotY ?? 0));
    }
  }
  c.byTeam[team] = out;
  return out;
}

/** Marks the nodes under a footprint on the floor at pos[1] (the right layer under a bridge). */
function stampBox(g: NavGrid, out: Uint8Array, pos: Vec3, half: [number, number], yaw: number): void {
  const r = Math.hypot(half[0], half[1]);
  const [i0, j0] = g.cellOf(pos[0] - r, pos[2] - r);
  const [i1, j1] = g.cellOf(pos[0] + r, pos[2] + r);
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      if (!g.inBounds(i, j)) continue;
      const dx = g.minX + (i + 0.5) - pos[0];
      const dz = g.minZ + (j + 0.5) - pos[2];
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;
      if (Math.abs(lx) > half[0] || Math.abs(lz) > half[1]) continue;
      const k = g.nodeNear(i, j, pos[1], 1.5, false);
      if (k >= 0) out[k] = 1;
    }
  }
}
