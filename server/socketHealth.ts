// Issue #136: the WebSocket transport's rules, shared by the production server (serve.ts) and
// the dev server (index.ts). Pure.
//
// `ws` runs every compress and decompress, for every socket, through one module-global queue
// (permessage-deflate's `concurrencyLimit`). A slot frees only in the job's callback on the main
// thread, and each message takes 2 to 3 threadpool round trips, each finished in a LATER turn of
// the event loop. Each socket also inflates one message at a time and deflates one at a time.
// With the old limit of 4 an overloaded loop finished about 20 jobs a second for the whole
// server, so nothing reached anyone. Since each socket has at most one inflate and one deflate
// in flight, the queue holds at most two jobs per socket however high the limit; the zlib
// contexts exist per socket either way (context takeover). See the issue for the measurements.

import { SNAPSHOT_HOLD_BYTES } from './snapshotFeed';

/** permessage-deflate's concurrencyLimit: no cap beyond ws's own one job per direction per socket. */
export const DEFLATE_CONCURRENCY = Infinity;

/**
 * Messages shorter than this go uncompressed. ws's own `threshold` applies only without context
 * takeover, so before #136 every message was deflated, each taking a turn of the shared queue.
 */
export const COMPRESS_MIN_CHARS = 256;

/** Whether a message is sent compressed (ws.send's `compress`). */
export const compressMessage = (s: string): boolean => s.length >= COMPRESS_MIN_CHARS;

/**
 * At a keep-alive ping: whether the socket's client was alive since the last one. A pong proves
 * it, but ws parses a pong only after every message before it, and an overloaded server parses
 * each socket's messages a few a second (above). So bytes read from the socket prove it too, and
 * a socket whose reading ws paused (its parser's buffer is full: the server is behind on it) is
 * not judged at all; once the server has caught up, a dead peer shows no bytes and no pong.
 */
export function socketAlive(o: { pong: boolean; bytesReadBefore: number; bytesReadNow: number; readPaused: boolean }): boolean {
  return o.pong || o.bytesReadNow > o.bytesReadBefore || o.readPaused;
}

/** More than this stuck in a socket's TCP buffer drops it at once as too slow. */
export const SLOW_CLIENT_BYTES = 1024 * 1024;
/** Bytes stuck in the TCP socket (over SNAPSHOT_HOLD_BYTES) this long, without a moment under: the client is not reading. */
export const STUCK_SOCKET_MS = 15_000;

/**
 * When the bytes stuck in a socket (`wire`: written, not yet taken by the network) went over
 * SNAPSHOT_HOLD_BYTES and have stayed over since; null while they are under.
 */
export function stuckSince(since: number | null, wire: number, now: number): number | null {
  if (wire <= SNAPSHOT_HOLD_BYTES) return null;
  return since ?? now;
}

/**
 * "Connection too slow" (issue #136): judged from the bytes the network has not taken (the TCP
 * socket's part of bufferedAmount), never from messages waiting for the server's own deflate
 * queue: those mean the server is slow, and snapshots are skipped meanwhile (snapshotFeed.ts). A
 * slow event loop leaves nothing in the TCP socket either (the kernel takes each write while it
 * has room), so this holds while the server is behind too. `since`: stuckSince's value.
 */
export function tooSlow(wire: number, since: number | null, now: number): boolean {
  return wire > SLOW_CLIENT_BYTES || (since !== null && now - since >= STUCK_SOCKET_MS);
}
