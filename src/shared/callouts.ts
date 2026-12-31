// Callouts (middle-click team pings): the fixed list of kinds and the shape of one callout.
// Shown to players as "Ping"; in code they are callouts so they never mix up with the Ping
// radar device (catalog `ping`) or the HUD's radar-ping readout.

import type { MapBounds } from './maps/types';
import type { Team, Vec3 } from './types';

/** Every kind a callout can have (the network accepts only these). */
export const CALLOUT_KINDS = ['here', 'enemy', 'danger', 'objective', 'ammo', 'repair', 'energy', 'speed'] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

export function isCalloutKind(v: unknown): v is CalloutKind {
  return typeof v === 'string' && (CALLOUT_KINDS as readonly string[]).includes(v);
}

/** What the crosshair marks: a kind, a world position and what was marked (robot / device / pick-up spot id), if anything. */
export interface CalloutTarget {
  kind: CalloutKind;
  pos: Vec3;
  targetId: number | null;
}

/** Highest and lowest a callout may sit (m): well past any map's floors. */
export const CALLOUT_MAX_HEIGHT = 100;
export const CALLOUT_MIN_HEIGHT = -50;

/** A callout position from the network kept on the map: x / z inside its bounds, y within the height limits. */
export function clampCalloutPos(p: Vec3, b: MapBounds): Vec3 {
  const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
  return [clamp(p[0], b.minX, b.maxX), clamp(p[1], CALLOUT_MIN_HEIGHT, CALLOUT_MAX_HEIGHT), clamp(p[2], b.minZ, b.maxZ)];
}

/** Seconds a callout stays up. */
export const CALLOUT_LIFETIME = 6;
/** Callouts one player can have up at once (a new one replaces that player's oldest). */
export const CALLOUT_MAX_PER_PLAYER = 2;
/** A player may place at most CALLOUT_BURST callouts in any CALLOUT_WINDOW seconds. */
export const CALLOUT_BURST = 3;
export const CALLOUT_WINDOW = 5;

/** One callout on the board: what was marked, by which robot, for which team, placed at time `at` (s). */
export interface Callout extends CalloutTarget {
  id: number;
  by: number;
  team: Team;
  at: number;
}

/** A player asking to place a callout. */
export interface CalloutRequest extends CalloutTarget {
  by: number;
  team: Team;
  alive: boolean;
}

/**
 * The callout rules as one small state machine, shared by the server room and the offline
 * driver (and used by the HUD to keep what it shows). Times are seconds on the caller's clock.
 */
export class CalloutBoard {
  callouts: Callout[] = [];
  private nextId = 1;
  /** Per player: times of the callouts accepted inside the last CALLOUT_WINDOW. */
  private placed = new Map<number, number[]>();

  /** Place a callout for a player: refused (null) when the player is dead or over the rate limit. */
  place(r: CalloutRequest, now: number): Callout | null {
    if (!r.alive) return null;
    const times = (this.placed.get(r.by) ?? []).filter((t) => now - t < CALLOUT_WINDOW);
    if (times.length >= CALLOUT_BURST) {
      this.placed.set(r.by, times);
      return null;
    }
    times.push(now);
    this.placed.set(r.by, times);
    const c: Callout = { id: this.nextId++, by: r.by, team: r.team, kind: r.kind, pos: [r.pos[0], r.pos[1], r.pos[2]], targetId: r.targetId, at: now };
    this.add(c);
    return c;
  }

  /** Show a callout already accepted elsewhere (by the server): kept from `now` on this clock; only the cap applies. */
  receive(c: Callout, now: number): void {
    this.add({ ...c, pos: [c.pos[0], c.pos[1], c.pos[2]], at: now });
  }

  private add(c: Callout): void {
    const mine = this.callouts.filter((x) => x.by === c.by);
    if (mine.length >= CALLOUT_MAX_PER_PLAYER) {
      const drop = new Set(mine.slice(0, mine.length - CALLOUT_MAX_PER_PLAYER + 1));
      this.callouts = this.callouts.filter((x) => !drop.has(x));
    }
    this.callouts.push(c);
  }

  /** Drop callouts older than CALLOUT_LIFETIME (allocates nothing while none expire: called every frame by the HUD). */
  step(now: number): void {
    for (const c of this.callouts) {
      if (now - c.at > CALLOUT_LIFETIME) {
        this.callouts = this.callouts.filter((x) => now - x.at <= CALLOUT_LIFETIME);
        return;
      }
    }
  }
}
