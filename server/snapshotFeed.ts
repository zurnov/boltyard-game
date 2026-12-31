// Issue #136: snapshots for a socket that is behind. Pure: no sockets, no clock.
//
// `ws` compresses outgoing messages through ONE deflate queue shared by every socket in the
// process (permessage-deflate's `concurrencyLimit`, socketHealth.ts), and each finished job needs
// the event loop to start the next. When the rooms' ticks overload the thread, that queue falls
// behind, every snapshot queued behind it waits, and the sockets' unsent bytes (`ws.bufferedAmount`:
// the messages waiting for deflate plus what the TCP socket has not taken) grew until every
// player passed the old 1 MB "connection too slow" limit, though no client was slow.
//
// So a socket with more than SNAPSHOT_HOLD_BYTES still waiting is not sent this snapshot. Its
// pilot holds the last state it was sent (its base); its next snapshot is a delta from that base
// (Room keeps one per socket: a catch-up delta when the base is no longer its view's last state),
// carrying the recent events of the snapshots it missed, and is decodable whatever the team's
// chain did meanwhile. The snapshot with the end state is never held back: `end` follows it.
//
// Who is dropped as too slow is decided from the TCP socket alone (socketHealth.ts tooSlow).

import type { TickEvents } from '../src/shared/net/protocol';

/** A socket with more than this many bytes still unsent skips the snapshot. */
export const SNAPSHOT_HOLD_BYTES = 8 * 1024;
/**
 * A skipping socket's events are kept for its next snapshot this many ticks back (2 s); older
 * ones are let go. The game shows every event older than half a second at once on arrival, so
 * a long skip would otherwise end in seconds of stale shots, blasts and hits in one frame.
 */
export const MAX_HELD_EVENT_TICKS = 120;

/**
 * What a socket is sent this snapshot: nothing (`skip`), a delta on its view's chain (`delta`),
 * a delta from an older state it holds (`catchUp`: after skips, or a team change), or the state
 * in full (`full`: it holds none yet).
 */
export type SnapshotSend = 'skip' | 'delta' | 'catchUp' | 'full';

/**
 * The rule: skipped while more than SNAPSHOT_HOLD_BYTES of the socket are still unsent (never
 * when `force`d), else by the state it holds: its view's last one (`chain`), another (`older`) or none.
 */
export function snapshotSend(o: { buffered: number; base: 'chain' | 'older' | 'none'; force: boolean }): SnapshotSend {
  if (!o.force && o.buffered > SNAPSHOT_HOLD_BYTES) return 'skip';
  return o.base === 'chain' ? 'delta' : o.base === 'older' ? 'catchUp' : 'full';
}

/** Add a snapshot's events (per tick) to a skipping socket's `held` ones, keeping only the last MAX_HELD_EVENT_TICKS ticks before `tick`. */
export function holdEvents(held: TickEvents[], events: readonly TickEvents[], tick: number): void {
  held.push(...events);
  let old = 0;
  while (old < held.length && held[old]![0] <= tick - MAX_HELD_EVENT_TICKS) old++;
  if (old) held.splice(0, old);
}

/** Snapshot messages of one kind sent, and their bytes. */
export interface SendCount {
  sends: number;
  bytes: number;
}

/** A room's snapshot feed figures (RoomStats, /status, the load test). */
export interface SnapshotFeedFigures {
  /** Snapshots skipped for backed-up sockets. */
  skipped: number;
  delta: SendCount;
  catchUp: SendCount;
  full: SendCount;
}

/** All feed figures at zero (a room's new match). */
export const freshFeedFigures = (): SnapshotFeedFigures => ({ skipped: 0, delta: { sends: 0, bytes: 0 }, catchUp: { sends: 0, bytes: 0 }, full: { sends: 0, bytes: 0 } });
