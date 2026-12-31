// Keeping a socket alive without timers (issue #62 follow-up). A muted background tab can have its
// timers slowed to about one a minute (Chrome's intensive wake-up throttling: hidden 5 minutes and
// silent 30 s), so the 2 s pings stop, and the server drops a socket silent for 15 s
// (SILENT_TIMEOUT_MS) — and takes one silent for 4 s as dead when the account connects again
// (STALE_SOCKET_MS). Network events still run there, so NetClient answers an arriving server
// message with a ping when it has sent nothing for KEEP_ALIVE_AFTER_MS. In front the regular 2 s
// pings and the inputs mean it never has to.
// It needs server traffic to answer: a battle's snapshots and a quick-play lobby's once-a-second
// update give it; a custom lobby, which the server updates only on changes, still relies on the
// 2 s ping timer. With the latency simulator on (?lag= / ?loss=, testing only) every message goes
// through a timer, so the keep-alive is starved too.

/** Nothing sent for this long (ms) when a server message arrives: send a keep-alive ping. */
export const KEEP_ALIVE_AFTER_MS = 3000;

/**
 * The `c` of a keep-alive ping: this rule's, and the loading screen's while the match is built
 * (issue #23, Game.ts). Negative, so NetDriver does not take its `pong` for a round trip.
 */
export const KEEP_ALIVE_PROBE = -1;

/** Whether a server message arriving at `now` should be answered with a keep-alive. */
export function keepAliveDue(now: number, lastSentAt: number): boolean {
  return now - lastSentAt >= KEEP_ALIVE_AFTER_MS;
}
