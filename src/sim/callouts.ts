// What a callout (middle-click team ping) marks: the robot's aim line — the very line the sim
// casts for shots (weapons/common.ts aimOriginFor + the aim angles; client/camera.ts explains
// the aim model) — to the first thing it meets.

import { isCalloutKind, type CalloutKind, type CalloutRequest, type CalloutTarget } from '../shared/callouts';
import { aimDir } from '../shared/math';
import type { Vec3 } from '../shared/types';
import { robotVisualTop } from '../shared/robotLayout';
import { shotMask, type ColliderTag } from './physics';
import type { Objective } from './modes/types';
import type { PickupSpot } from './pickups';
import type { Robot } from './Robot';
import { aimOriginFor, ignoreRobot } from './weapons/common';
import type { World } from './World';

/** How far a callout reaches along the aim line (m). */
export const CALLOUT_RANGE = 250;
/** Pick-ups are small: the aim line counts as on one when it passes this close to its middle (m). */
export const CALLOUT_PICKUP_NEAR = 1.2;
/** Height of a pick-up's middle above its spot (m). */
const PICKUP_MID = 0.6;
/** A surface point this close (ground distance, m) to a mode objective marks that objective. */
export const CALLOUT_OBJECTIVE_NEAR = 3;
/** Objective states with nothing there to point at (the HUD hides their markers too). */
const GONE_STATES = /^(delivered|done|inactive|gone|detonated|pending)$/;

/** A robot's request to place callout `t` (for CalloutBoard.place). */
export function calloutRequest(r: Robot, t: CalloutTarget): CalloutRequest {
  return { kind: t.kind, pos: t.pos, targetId: t.targetId, by: r.id, team: r.team, alive: r.alive };
}

export function resolveCallout(world: World, robot: Robot, aim: { yaw: number; pitch: number }): CalloutTarget | null {
  const o = aimOriginFor(world, robot.pos, robot.hoverHeight, robotVisualTop(robot.loadout.head));
  const d = aimDir(aim.yaw, aim.pitch);
  const hit = world.physics.raycast(o, d, CALLOUT_RANGE, shotMask(robot.team), hiddenFrom(world, robot));
  if (!hit) return null;
  const pos = [...hit.point] as Vec3;
  const t = hit.tag;
  if (t.kind === 'part' && world.getRobot(t.robotId)?.team !== robot.team) return { kind: 'enemy', pos, targetId: t.robotId };
  if (t.kind === 'device') {
    const e = world.devices.find((x) => x.id === t.entityId);
    if (e && e.team !== robot.team) return { kind: 'danger', pos: [...e.pos] as Vec3, targetId: e.id };
  }
  const spot = pickupNearLine(world, o, d, hit.distance);
  if (spot) return { kind: spot.kind as CalloutKind, pos: [...spot.pos] as Vec3, targetId: spot.index };
  const obj = objectiveNear(world, pos);
  if (obj) return { kind: 'objective', pos: [...obj.pos] as Vec3, targetId: null };
  return { kind: 'here', pos, targetId: null };
}

/** The live mode objective nearest to surface point p within CALLOUT_OBJECTIVE_NEAR (ground distance, and not a floor apart). */
function objectiveNear(world: World, p: Vec3): Objective | null {
  let best: Objective | null = null;
  let bestD = CALLOUT_OBJECTIVE_NEAR;
  for (const o of world.mode.objectives) {
    if (GONE_STATES.test(o.state) || Math.abs(o.pos[1] - p[1]) > 3) continue;
    const d = Math.hypot(o.pos[0] - p[0], o.pos[2] - p[2]);
    if (d <= bestD) {
      best = o;
      bestD = d;
    }
  }
  return best;
}

/**
 * Ray ignore predicate: the robot itself and the dead (as for shots), plus what its team must
 * not learn from a callout — enemy mines once buried (the client hides them, mine.ts) and veiled
 * enemy robots at any distance (players never see them: RobotView hides every veiled enemy; the
 * 8 m status.isVeiledFrom rule is the bots' and turrets' rule, not what a player sees).
 */
function hiddenFrom(world: World, robot: Robot): (t: ColliderTag) => boolean {
  const base = ignoreRobot(world, robot.id);
  return (t) => {
    if (base(t)) return true;
    if (t.kind === 'part') {
      const r = world.getRobot(t.robotId)!;
      return r.team !== robot.team && r.effects.veil > 0;
    }
    if (t.kind === 'device') {
      const e = world.devices.find((x) => x.id === t.entityId);
      return !!e && e.team !== robot.team && e.data['buried'] === true;
    }
    return false;
  };
}

/**
 * The live pick-up whose middle lies within CALLOUT_PICKUP_NEAR of the line o + d·t (0 ≤ t ≤ len),
 * nearest along the line first, and in plain view from o (so one just behind the wall the line
 * stops on does not count). Runs once per click; the sight cast only for a candidate.
 */
function pickupNearLine(world: World, o: Vec3, d: Vec3, len: number): PickupSpot | null {
  let best: PickupSpot | null = null;
  let bestT = Infinity;
  for (const s of world.pickups) {
    if (s.kind === null || !isCalloutKind(s.kind)) continue;
    const m: Vec3 = [s.pos[0] - o[0], s.pos[1] + PICKUP_MID - o[1], s.pos[2] - o[2]];
    const t = Math.max(0, Math.min(len, m[0] * d[0] + m[1] * d[1] + m[2] * d[2]));
    const off = Math.hypot(m[0] - d[0] * t, m[1] - d[1] * t, m[2] - d[2] * t);
    if (off <= CALLOUT_PICKUP_NEAR && t < bestT && world.physics.lineOfSight(o, [s.pos[0], s.pos[1] + PICKUP_MID, s.pos[2]])) {
      best = s;
      bestT = t;
    }
  }
  return best;
}
