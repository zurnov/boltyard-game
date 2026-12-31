// Issues #54 and #132: how many rooms the server can run, from what its room ticks measurably
// cost. A new room is admitted only while all the live rooms plus the new one, each at the measured
// cost of a tick and 60 ticks a second, stay within a share of the thread (MAX_ROOM_CPU, default
// 50%), and under MAX_ROOMS. A loop that is already dropping overdue ticks takes no new room at all.
// Issue #53: with room workers (ROOM_WORKERS) each match ticks on a thread of its own, so the share
// is of every core the workers may use, the cost is what the workers measure, and a main thread
// whose event loop runs late (the sockets) closes the door too.
// Pure: GameServer feeds the window and asks; the tests drive both with plain numbers.

import { DT } from '../src/shared/constants';

/**
 * Issue #132: ms of room ticks one loop pass may spend catching up. Every room runs its first tick
 * due; further overdue ones run only while the pass's ticks so far took less than this, and the
 * rest are dropped (the match runs slower for a moment). So a hiccup is caught up in full while
 * ticks are cheap, but a loop that cannot keep up no longer runs passes longer than the time they
 * catch up (up to 30 ticks a room before), which served the sockets ever more rarely.
 * Since #136 a pass over every room may span several update calls (GameServer PASS_SLICE_MS);
 * since #53 a room worker spends at most this on a batch of messages it works through (RoomRunner).
 */
export const CATCH_UP_BUDGET_MS = 50;
/** The most time (ms) a room is given at once: a longer stall of the loop is not caught up (GameServer, RoomRunner). */
export const MAX_ROOM_ELAPSED_MS = 250;

/** How far back the measured cost reaches (ms). */
export const ROOM_COST_WINDOW_MS = 10_000;
const BUCKET_MS = 1000;
/**
 * A room's tick cost assumed before any tick is measured (a fresh server): a tenth of the thread
 * at 60 ticks a second, so five rooms at 50% — the plan from the #51 load test on the host.
 */
export const DEFAULT_ROOM_TICK_MS = 0.1 * DT * 1000;
/** The share of the thread room ticks may take once a new room runs (MAX_ROOM_CPU=50). */
export const DEFAULT_MAX_ROOM_LOAD = 0.5;
/**
 * The loop is behind (#132) when, over the window, the rooms dropped at least this share of the
 * ticks due, and at least BEHIND_MIN_DROPPED of them (a second of play): one hitch, or a few
 * ticks dropped just after a match started (few ticks in the window yet), is not behind.
 */
export const BEHIND_SHARE = 0.05;
export const BEHIND_MIN_DROPPED = 60;

export interface RoomCost {
  /** ms the room ticks took over the window. */
  tickMs: number;
  /** Ticks run over the window. */
  ticks: number;
  /** Overdue ticks dropped over the window (the loop could not run them, #132). */
  dropped: number;
}

export interface RoomLimits {
  /** MAX_ROOMS: at most this many live rooms (unset = no cap). */
  maxRooms?: number;
  /** MAX_ROOM_CPU / 100: the share of the thread (of each core, with room workers) the rooms may take; 0 = no CPU check. */
  maxLoad: number;
  /** Issue #53, ROOM_WORKERS: the cores the rooms' worker threads may use (default 1: every room on one thread). */
  cores?: number;
}

export interface Admission {
  ok: boolean;
  /** Why not: the room cap, the CPU share, the loop dropping ticks, or (issue #53) the main thread's event loop late. */
  why?: 'rooms' | 'cpu' | 'behind' | 'main';
  /** The cores' worth the live rooms take at the measured cost (60 ticks a second each; 0.5 = half a core). */
  load: number;
}

/**
 * Issue #53: with room workers the main thread runs the sockets (permessage-deflate both ways,
 * JSON) and no ticks; its event loop late by more than this (p99 over the metrics window, ms)
 * means it is the limit, and no new room opens however idle the cores are.
 */
export const MAIN_LAG_LIMIT_MS = 50;

/** One running room's share of the thread at the measured cost of a tick. */
export function roomShare(cost: RoomCost): number {
  const tickMs = cost.ticks > 0 ? cost.tickMs / cost.ticks : DEFAULT_ROOM_TICK_MS;
  return tickMs / (DT * 1000);
}

/** Whether the loop is behind: dropping overdue ticks over the window, beyond a hitch. */
export function loopBehind(cost: RoomCost): boolean {
  return cost.dropped >= BEHIND_MIN_DROPPED && cost.dropped / (cost.ticks + cost.dropped) >= BEHIND_SHARE;
}

/**
 * Whether one more room may open, `rooms` (lobbies and matches) being live now. `mainLagMs`
 * (issue #53, with room workers): the main thread's event-loop delay (p99 over the last window).
 */
export function roomAdmission(now: { rooms: number; window: RoomCost; mainLagMs?: number }, limits: RoomLimits): Admission {
  const share = roomShare(now.window);
  const load = now.rooms * share;
  if (limits.maxRooms !== undefined && now.rooms >= limits.maxRooms) return { ok: false, why: 'rooms', load };
  if (limits.maxLoad <= 0) return { ok: true, load };
  if (loopBehind(now.window)) return { ok: false, why: 'behind', load };
  if (now.mainLagMs !== undefined && now.mainLagMs > MAIN_LAG_LIMIT_MS) return { ok: false, why: 'main', load };
  // A small tolerance so a share that lands exactly on the limit (5 × 10% = 50%) is let in.
  if (load + share > limits.maxLoad * Math.max(1, limits.cores ?? 1) + 1e-9) return { ok: false, why: 'cpu', load };
  return { ok: true, load };
}

const emptyBucket = (at: number): RoomCost & { at: number } => ({ at, tickMs: 0, ticks: 0, dropped: 0 });

/** The room tick cost over the last ROOM_COST_WINDOW_MS, in one-second buckets. */
export class RoomCostWindow {
  private readonly buckets: (RoomCost & { at: number })[] = [];

  /** Move to `now` (monotonic ms): a new bucket each second; buckets older than the window go. */
  roll(now: number): void {
    const at = Math.floor(now / BUCKET_MS) * BUCKET_MS;
    const last = this.buckets[this.buckets.length - 1];
    if (!last || last.at !== at) this.buckets.push(emptyBucket(at));
    while (this.buckets.length && this.buckets[0]!.at <= now - ROOM_COST_WINDOW_MS) this.buckets.shift();
  }

  /** A room tick took `ms`. */
  tick(ms: number): void {
    const b = this.current();
    b.tickMs += ms;
    b.ticks++;
  }

  /** A room dropped `n` overdue ticks. */
  dropped(n: number): void {
    this.current().dropped += n;
  }

  totals(): RoomCost {
    const t: RoomCost = { tickMs: 0, ticks: 0, dropped: 0 };
    for (const b of this.buckets) {
      t.tickMs += b.tickMs;
      t.ticks += b.ticks;
      t.dropped += b.dropped;
    }
    return t;
  }

  private current(): RoomCost {
    if (!this.buckets.length) this.buckets.push(emptyBucket(0));
    return this.buckets[this.buckets.length - 1]!;
  }
}
