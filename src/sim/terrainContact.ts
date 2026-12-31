// Robots against terrain in the sim's own code (issue #156). The terrain collider stays in the
// physics world for shots, sight lines and other queries, but the character controller no longer
// sees it (sim/physics.ts): its capsule casts against a trimesh were most of a terrain map's tick.
// Instead a robot's move is shaped for the ground here before the controller moves it among
// walls, built pieces and other robots (planTerrainMove), and put on the ground after
// (settleTerrainMove). Both read the baked heights through terrainSupport, which rests the
// capsule's bottom ball (inflated by the controller's skin, as the controller does) on the ground.
//
// The rules are the controller's own, so robots drive on terrain as they did when it collided
// with them:
//  - a grounded robot's level move into ground it can climb (up to MAX_SLOPE_DEG, 35°) is laid
//    onto the slope: it keeps cos² of the slope of its speed across the ground going straight up
//    (slopeSpeedFactor), all of it across and down;
//  - steeper ground ahead is a wall: the move slides along it, level, and never climbs it;
//  - ground steeper than MIN_SLIDE_GRADE (40°) does not hold a robot: it falls, and its fall is
//    laid along the slope, so it slides off;
//  - a robot that was on the ground and is not rising is snapped down onto it from up to
//    SNAP_TO_GROUND below (driving downhill at full speed).
// Pure functions of the baked heights (+ − × ÷ and √ only, terrain.ts's determinism rule).

import { CAPSULE_RADIUS, CONTROLLER_OFFSET, MAX_CLIMB_GRADE, MIN_SLIDE_GRADE, SNAP_TO_GROUND } from '../shared/constants';
import { terrainSupport, type BakedTerrain } from '../shared/maps/terrain';
import type { Vec3 } from '../shared/types';

/** Radius of the ball the terrain holds a robot up by: the capsule's, plus the controller's skin. */
const BALL = CAPSULE_RADIUS + CONTROLLER_OFFSET;
/** Height differences below this are level ground (m). */
const EPS = 1e-6;

/** Where a robot's feet rest on the terrain at world xz, and the ground normal it touches there. */
export interface TerrainFoot {
  /** Feet height (Robot.pos[1]) of a robot standing there. */
  y: number;
  n: Vec3;
}

/** Feet height of a robot resting on the terrain at world xz (null off the grid). */
export function terrainFoot(t: BakedTerrain, x: number, z: number): TerrainFoot | null {
  const s = terrainSupport(t, x, z, BALL);
  return s && { y: s.y + CONTROLLER_OFFSET, n: s.n };
}

/** Whether ground of normal n is at most `grade` steep (rise per metre across). */
function notSteeper(n: Vec3, grade: number): boolean {
  return n[1] > 0 && n[0] * n[0] + n[2] * n[2] <= grade * grade * n[1] * n[1];
}

/**
 * A robot's desired translation `want` from feet `from`, shaped for the terrain before the
 * character controller moves it (the controller then deals with everything but the terrain).
 */
export function planTerrainMove(t: BakedTerrain, from: Vec3, want: Vec3, grounded: boolean): Vec3 {
  let dx = want[0];
  let dz = want[2];
  let dy = want[1];
  if (grounded) {
    const higher = (f: TerrainFoot | null): f is TerrainFoot => !!f && f.y > from[1] + EPS;
    let ahead = terrainFoot(t, from[0] + dx, from[2] + dz);
    if (higher(ahead) && notSteeper(ahead.n, MAX_CLIMB_GRADE)) {
      // climbable: laid onto the slope (the controller's projection onto the ground's plane)
      const n = ahead.n;
      const into = dx * n[0] + dz * n[2];
      if (into < 0) {
        dx -= into * n[0];
        dz -= into * n[2];
        ahead = terrainFoot(t, from[0] + dx, from[2] + dz);
      }
    }
    // too steep: a wall; the move slides along it, level (twice, for a corner)
    for (let i = 0; i < 2 && higher(ahead) && !notSteeper(ahead.n, MAX_CLIMB_GRADE); i++) {
      const [nx, , nz] = ahead.n;
      const into = dx * nx + dz * nz;
      if (into >= 0) break;
      const k = into / (nx * nx + nz * nz);
      dx -= k * nx;
      dz -= k * nz;
      ahead = terrainFoot(t, from[0] + dx, from[2] + dz);
    }
    // still climbing steep ground faster than the limit allows: blocked
    if (higher(ahead) && !notSteeper(ahead.n, MAX_CLIMB_GRADE) && ahead.y - from[1] > MAX_CLIMB_GRADE * Math.sqrt(dx * dx + dz * dz) + EPS) {
      dx = 0;
      dz = 0;
      ahead = terrainFoot(t, from[0], from[2]);
    }
    if (ahead && ahead.y > from[1] + dy) dy = ahead.y - from[1];
  } else {
    const to = terrainFoot(t, from[0] + dx, from[2] + dz);
    if (to && from[1] + dy < to.y && !notSteeper(to.n, MIN_SLIDE_GRADE)) {
      // falling onto ground too steep to hold the robot: the fall is laid along it (a slide)
      const [nx, ny, nz] = to.n;
      const into = dx * nx + dy * ny + dz * nz;
      if (into < 0) {
        dx -= into * nx;
        dy -= into * ny;
        dz -= into * nz;
      }
    }
  }
  return [dx, dy, dz];
}

/** What the robot was doing when it moved (settleTerrainMove). */
export interface SettleState {
  /** On the ground (terrain or a built piece) before this move. */
  wasGrounded: boolean;
  /** Going up (a jump pad launch): never snapped down. */
  rising: boolean;
  /** The character controller found ground after the move (a built piece; or any contact it counts, such as another robot). */
  controllerGrounded: boolean;
  /**
   * Whether a built piece (or anything else the controller stands robots on) lies within `depth`
   * under the robot's feet after the move: the snap down onto the terrain stops there, as the
   * controller's own snap cast would. Asked only before snapping a robot down.
   */
  floorBelow: (depth: number) => boolean;
}

/** A climb the controller gave back less of than this (m) was cut short (settleTerrainMove). */
const CUT_SHORT = 1e-4;

/**
 * After the character controller moved a robot by `moved` from feet `from` (it was asked for
 * `planned`, planTerrainMove's output): the move put on the terrain, and whether the robot now
 * stands on ground (terrain that holds it, or what the controller found).
 */
export function settleTerrainMove(t: BakedTerrain, from: Vec3, planned: Vec3, moved: Vec3, state: SettleState): { moved: Vec3; grounded: boolean } {
  const out: Vec3 = [moved[0], moved[1], moved[2]];
  let at = terrainFoot(t, from[0] + out[0], from[2] + out[2]);
  if (!at) return { moved: out, grounded: state.controllerGrounded };
  let gap = from[1] + out[1] - at.y;
  if (gap < -EPS && planned[1] > EPS && out[1] < planned[1] - CUT_SHORT) {
    // The controller let the robot rise less than its climb asked (a deck over a bank stopped
    // it): putting it on the ground would push it into that. It makes headway across the ground
    // only in proportion to the rise it was allowed; none under a deck, as against a wall.
    const f = Math.max(0, out[1]) / planned[1];
    out[0] *= f;
    out[2] *= f;
    at = terrainFoot(t, from[0] + out[0], from[2] + out[2]);
    if (!at) return { moved: out, grounded: state.controllerGrounded };
    gap = from[1] + out[1] - at.y;
  }
  let touching = gap <= EPS;
  if (gap < 0) {
    // ended in the ground (a landing, a climb a little steeper than planned): put on it
    out[1] -= gap;
  } else if (state.wasGrounded && !state.rising && gap <= SNAP_TO_GROUND && (gap <= EPS || !state.floorBelow(gap))) {
    // was on the ground: snapped back down onto it, as the controller's snap-to-ground does
    out[1] -= gap;
    touching = true;
  }
  return { moved: out, grounded: state.controllerGrounded || (touching && notSteeper(at.n, MIN_SLIDE_GRADE)) };
}
