// Issue #80: the kill cam, and whom the camera may follow after the local robot is destroyed.
// Pure: no DOM, no three (Game reads the reduced-motion preference: ui/motionPreference.ts).
//
// The kill cam is live (there is no replay): for up to KILL_CAM_SECONDS the dead player's camera
// follows the robot that destroyed them, gliding there with the camera's usual spectate glide,
// then the normal spectator view takes over. It shows only what the victim's team already sees:
//  - a veiled killer is never drawn for the victim (RobotView), and online, far from every robot
//    of the team, it is not even in the team's snapshot (issue #40, sim/netView.ts: its position
//    is a parking spot under the map). Following it would show where it is, so the kill cam is
//    skipped, and it ends at once if the killer veils during it. Holding on its last seen
//    position was considered and rejected: a veiled robot may never have been seen at all, and the
//    victim's own wreck view is already that spot.
//  - a killer already destroyed (a trade) is skipped: the wreck is not who to learn from.
// The camera rules stay: it follows the killer as spectating does (no tilt, no zoom: FOV changes
// only for the player's own zoom). With reduced motion the extra glide is skipped altogether.

import type { RobotId, Team } from '../../shared/types';

/** Longest kill cam, seconds. */
export const KILL_CAM_SECONDS = 3;

/** What the camera choice needs of a robot (a sim Robot fits). */
export interface ViewRobot {
  id: RobotId;
  team: Team;
  alive: boolean;
  effects: { veil: number };
}

export interface KillCam {
  killerId: RobotId;
  /** Seconds left. */
  left: number;
}

/** The robot can be followed by a pilot of `viewer`'s team: alive, and not an enemy hidden under Veil. */
function showable(r: ViewRobot, viewer: ViewRobot): boolean {
  return r.alive && (r.team === viewer.team || r.effects.veil <= 0);
}

function canFollow(victim: ViewRobot, killer: ViewRobot | undefined): killer is ViewRobot {
  return !victim.alive && !!killer && killer.id !== victim.id && killer.team !== victim.team && showable(killer, victim);
}

/** The kill cam for `victim` just destroyed by `killer`, or null when it is skipped (see the file comment). */
export function startKillCam(victim: ViewRobot, killer: ViewRobot | undefined, reducedMotion: boolean): KillCam | null {
  if (reducedMotion || !canFollow(victim, killer)) return null;
  return { killerId: killer.id, left: KILL_CAM_SECONDS };
}

/** One frame (`dt` real seconds): the same kill cam (updated in place), or null once it is over. */
export function stepKillCam(cam: KillCam, dt: number, victim: ViewRobot, killer: ViewRobot | undefined): KillCam | null {
  if (!canFollow(victim, killer) || killer.id !== cam.killerId) return null;
  cam.left -= dt;
  return cam.left > 1e-6 ? cam : null;
}

/**
 * The robot a destroyed pilot `me` watches, `index` presses of Next robot on, or null when there
 * is none. While the match runs: living teammates, or with none left, any robot it can see (the
 * team view then holds every robot, issue #40). Once the match has ended: every robot it can see,
 * enemies included. Never a veiled enemy (not drawn for this team). Allocates nothing (every frame).
 */
export function pickSpectate<R extends ViewRobot>(robots: readonly R[], me: ViewRobot, ended: boolean, index: number): R | null {
  let mates = 0;
  let any = 0;
  for (const r of robots) {
    if (r.id === me.id || !showable(r, me)) continue;
    any++;
    if (r.team === me.team) mates++;
  }
  const teamOnly = !ended && mates > 0;
  const n = teamOnly ? mates : any;
  if (n === 0) return null;
  let k = ((index % n) + n) % n;
  for (const r of robots) {
    if (r.id === me.id || !showable(r, me) || (teamOnly && r.team !== me.team)) continue;
    if (k-- === 0) return r;
  }
  return null;
}
