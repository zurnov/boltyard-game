// Helpers shared by the objective modes (Battery Run, Bomb Squad).

import type { RobotId, Team, Vec3 } from '../../shared/types';
import { G_MAP } from '../physics';
import type { Robot } from '../Robot';
import type { World } from '../World';
import type { BotTask, Objective } from './types';

/** Ground distance at which a robot touches an item (battery, bomb). */
export const TOUCH_RADIUS = 2.4;
/** Radius around a stand / target inside which delivery, planting and defusing work. */
export const ZONE_RADIUS = 3.2;
/** Height window of `near` (metres above or below the point). */
export const MAX_DY = 2.6;

export function near(r: { readonly pos: Readonly<Vec3> }, p: Readonly<Vec3>, radius: number): boolean {
  return Math.hypot(r.pos[0] - p[0], r.pos[2] - p[2]) <= radius && Math.abs(r.pos[1] - p[1]) < MAX_DY;
}

/** Whether the robot held interact (F) on the tick just simulated. */
export function holdingInteract(r: Robot): boolean {
  return r.alive && r.prevInput.interact;
}

/** Floor point below p (map geometry only, so items never rest on props or elevators). */
export function groundPoint(world: World, p: Vec3): Vec3 {
  const hit = world.physics.raycast([p[0], p[1] + 1.5, p[2]], [0, -1, 0], 40, G_MAP, (t) => t.kind !== 'map' || t.navIgnore);
  return hit ? [p[0], hit.point[1], p[2]] : [p[0], Math.max(0, p[1]), p[2]];
}

export function makeObjective(id: string, kind: string, team: Team | null, pos: Vec3, label: string, state: string): Objective {
  return { id, kind, team, pos: [...pos] as Vec3, label, state, carrierId: null, progress: 0, timer: null };
}

/**
 * Mark a robot as carrying an objective item (or not). `speedMult` (< 1) slows the carrier
 * while it carries (read by movement.speedMultiplier via modeData.carrySpeed).
 */
export function setCarrying(r: Robot, objectiveId: string | null, speedMult = 1): void {
  if (objectiveId) {
    r.modeData['carrying'] = objectiveId;
    if (speedMult < 1) r.modeData['carrySpeed'] = speedMult;
    else delete r.modeData['carrySpeed'];
  } else {
    delete r.modeData['carrying'];
    delete r.modeData['carrySpeed'];
  }
}

export function carrying(r: Robot): string | null {
  const c = r.modeData['carrying'];
  return typeof c === 'string' ? c : null;
}

/**
 * Greedy role assignment for one team, recomputed from the live robots (so roles re-assign
 * as robots die). `wants` are processed in order; each takes the `count` free robots
 * nearest to its `near` point. Unassigned robots get `rest`.
 */
export interface RoleWant {
  count: number;
  near: Vec3;
  task: BotTask | ((r: Robot) => BotTask);
}

export function assignRoles(robots: Robot[], wants: RoleWant[], rest: BotTask | ((r: Robot) => BotTask)): Map<RobotId, BotTask> {
  const out = new Map<RobotId, BotTask>();
  const free = [...robots];
  for (const w of wants) {
    for (let n = 0; n < w.count && free.length > 0; n++) {
      let bi = 0;
      let bd = Infinity;
      free.forEach((r, i) => {
        const d = Math.hypot(r.pos[0] - w.near[0], r.pos[2] - w.near[2]) + r.id * 1e-3;
        if (d < bd) {
          bd = d;
          bi = i;
        }
      });
      const r = free.splice(bi, 1)[0]!;
      out.set(r.id, typeof w.task === 'function' ? w.task(r) : w.task);
    }
  }
  for (const r of free) out.set(r.id, typeof rest === 'function' ? rest(r) : rest);
  return out;
}

/** Per-tick cache of a team's role assignment (derived data, not part of the snapshot). */
export class RoleCache {
  private tick = -1;
  private byTeam = new Map<Team, Map<RobotId, BotTask>>();
  get(world: World, team: Team, compute: () => Map<RobotId, BotTask>): Map<RobotId, BotTask> {
    if (world.tick !== this.tick) {
      this.tick = world.tick;
      this.byTeam.clear();
    }
    let m = this.byTeam.get(team);
    if (!m) {
      m = compute();
      this.byTeam.set(team, m);
    }
    return m;
  }
}
