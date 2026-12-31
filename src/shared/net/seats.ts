// Issue #25: the rules for handing a robot between a human and a bot mid-match. Pure: no DOM, no
// Node APIs, no clock of its own (callers pass times). The server's Room applies them; the
// browser reads REJOIN_GRACE_MS for its "rejoin" hint (issue #26 draws it).
//
//   rejoin    a pilot whose connection dropped keeps a claim on their robot for REJOIN_GRACE_MS
//             while a bot flies it; reconnecting within the window takes it back
//   AFK       a pilot whose robot lives and who gives no meaningful input during the active phase
//             is warned after AFK_WARN_SECONDS and handed to a bot after AFK_HANDOFF_SECONDS;
//             meaningful input takes the robot back while it lives
//   backfill  a player who arrives in the first BACKFILL_SECONDS of the active phase takes over a
//             living bot on the team with fewer humans
//   getting back in (issue #127)  a signed-in pilot's new socket replaces the account's stale one
//             (accountSocketVerdict); an empty lobby a player dropped out of is held EMPTY_LOBBY_HOLD_MS

import type { InputFrame, RobotId, Team } from '../types';

/** How long a dropped pilot's claim on their robot lasts (milliseconds). */
export const REJOIN_GRACE_MS = 60_000;

/** Milliseconds left to rejoin, for a pilot who dropped at `droppedAt` (0 = the window has closed). */
export function rejoinMsLeft(droppedAt: number, now: number): number {
  return Math.max(0, droppedAt + REJOIN_GRACE_MS - now);
}

/** Seconds of the active phase without meaningful input before the pilot is warned. */
export const AFK_WARN_SECONDS = 30;
/** ...and before a bot takes the robot over (the warning says how long is left). */
export const AFK_HANDOFF_SECONDS = 40;

/** Where an idle pilot stands after `idleSeconds` of the active phase without meaningful input. */
export function afkVerdict(idleSeconds: number): 'ok' | 'warn' | 'handoff' {
  if (idleSeconds >= AFK_HANDOFF_SECONDS) return 'handoff';
  return idleSeconds >= AFK_WARN_SECONDS ? 'warn' : 'ok';
}

/** A late joiner may take a bot's seat during the countdown and this many seconds of the active phase. */
export const BACKFILL_SECONDS = 60;

/** Whether a running match takes late joiners: `activeSeconds` = time since the active phase began. */
export function backfillOpen(phase: 'countdown' | 'active' | 'ended', activeSeconds: number): boolean {
  if (phase === 'countdown') return true;
  return phase === 'active' && activeSeconds < BACKFILL_SECONDS;
}

/** A living robot a bot flies that no human has a claim on (not held for a dropped pilot, not an idle pilot's). */
export interface FreeBot {
  id: RobotId;
  team: Team;
  /** Remaining durability, 0..1 (Robot.durabilityFraction). */
  durability: number;
}

/**
 * The robot a late joiner takes over, or null. Only the team with fewer humans, so a late joiner
 * never makes the teams more uneven; with as many humans on each side, the side with more free
 * bots (Red when that is even too). On that team, the healthiest free bot, then the lowest id.
 */
export function backfillSeat(free: readonly FreeBot[], humans: Record<Team, number>, only?: Team): RobotId | null {
  const on = (t: Team): FreeBot[] => free.filter((b) => b.team === t);
  let team: Team;
  // Issue #121: a party member joins their party's team (the party was placed where it fits).
  if (only) team = only;
  else if (humans.red !== humans.blue) team = humans.red < humans.blue ? 'red' : 'blue';
  else team = on('blue').length > on('red').length ? 'blue' : 'red';
  const best = on(team).sort((a, b) => b.durability - a.durability || a.id - b.id)[0];
  return best ? best.id : null;
}

/** Stick travel below this is noise (a resting gamepad, rounding), not movement. */
export const MOVE_ACTIVITY = 0.1;
/** An aim change larger than this (radians, about 3°) since the aim last counted is activity. */
export const AIM_ACTIVITY_RAD = 0.05;

/** The angle between two yaws, the short way round (radians, 0..π). */
const yawGap = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/**
 * Tells meaningful input apart from a player who is away: movement, an aim change of more than
 * AIM_ACTIVITY_RAD since the last time the aim counted, a trigger, a device or a weapon toggle.
 * The aim is compared with where it was when it last counted, not with the previous frame, so
 * a slow steady turn counts and a twitching mouse at rest does not.
 */
export class ActivityTracker {
  /** Where the aim was when it last counted (null until the first frame). */
  private aim: { yaw: number; pitch: number } | null = null;

  /** True when this frame is meaningful input. */
  note(f: InputFrame): boolean {
    let aimed = false;
    if (!this.aim) this.aim = { yaw: f.aimYaw, pitch: f.aimPitch };
    else if (Math.hypot(yawGap(f.aimYaw, this.aim.yaw), f.aimPitch - this.aim.pitch) > AIM_ACTIVITY_RAD) {
      this.aim = { yaw: f.aimYaw, pitch: f.aimPitch };
      aimed = true;
    }
    if (aimed || Math.abs(f.moveX) > MOVE_ACTIVITY || Math.abs(f.moveY) > MOVE_ACTIVITY) return true;
    return f.fireL || f.fireR || f.device1 || f.device2 || f.weaponToggle !== 0;
  }
}

// ---------------------------------------------------------------- issue #127: getting back in

/**
 * A signed-in pilot's play socket silent this long (ms) is taken for dead when a new socket of the
 * same account says hello: the new one replaces it. A live tab pings every 2 s (and sends inputs
 * in a battle), so this is two missed pings; the server itself drops a silent socket only after
 * 15 s (SILENT_TIMEOUT_MS). The lobby's reconnect makes its second attempt 4 s or more after the
 * drop (LOBBY_RETRY_MS 1 s + 3 s), so that attempt always gets in.
 */
export const STALE_SOCKET_MS = 4000;

/**
 * What a signed-in pilot's new play socket does about the account's play socket already here:
 * replace it (close 4000) when it has gone silent past STALE_SOCKET_MS (a dropped network the
 * server has not noticed yet), or when the new hello carries the resume token of the robot it
 * flies (issue #25's proof); otherwise refuse the new one, so a live second tab cannot take over.
 */
export function accountSocketVerdict(old: { silentMs: number; resumeMatches: boolean }): 'replace' | 'refuse' {
  return old.resumeMatches || old.silentMs >= STALE_SOCKET_MS ? 'replace' : 'refuse';
}

/**
 * An empty lobby a player dropped out of (not left) within this long (ms) is kept for them to
 * reconnect. The lobby's reconnect gets in at its first attempt (1–1.4 s after the drop) or, for a
 * signed-in pilot whose dead socket the server still holds, at its second (5.6 s at the latest
 * with jitter); the third comes 11 s or more after the drop.
 */
export const EMPTY_LOBBY_HOLD_MS = 15_000;

/**
 * Whether a lobby with nobody seated closes now. `droppedAt`: when a player's connection last
 * dropped out of it (when they were last heard), or null when nobody's has (everyone left on
 * purpose or was removed, or it never had a player). A lobby someone dropped out of waits
 * EMPTY_LOBBY_HOLD_MS for them; otherwise it closes once it is a second old, as it always did.
 * (A drain closes every lobby at once, held or not.)
 */
export function emptyLobbyCloses(o: { now: number; createdAt: number; droppedAt: number | null }): boolean {
  if (o.droppedAt !== null) return o.now - o.droppedAt >= EMPTY_LOBBY_HOLD_MS;
  return o.now - o.createdAt > 1000;
}
