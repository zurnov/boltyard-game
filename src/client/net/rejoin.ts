// Issue #25: what the browser keeps to take its robot back after a reload or a lost connection,
// and the "you can rejoin" hint built from it. Pure (no DOM, no storage): Game keeps the seat on
// the stored unresolved battle (profile pendingBattles, local only, never synced) and refreshes
// `seenAt` while the battle runs; issue #26 draws the hint as a Rejoin battle button.

import { rejoinMsLeft } from '../../shared/net/seats';
import type { OnlineSeat } from '../profile/model';

/** An online battle this page can still rejoin, and how (issue #26 shows it with the time left). */
export interface ResumableMatch {
  /** The stored battle (profile pendingBattles id) this would rejoin. */
  pendingId: number;
  server: string;
  room: string;
  resume: string;
  /** Milliseconds left to rejoin, counted from when it was last seen (the server's own window ends a little later). */
  msLeft: number;
}

/** The online battle that can still be rejoined (the one seen last), or null. */
export function resumableMatch(pending: readonly { id: number; online?: OnlineSeat }[], now: number): ResumableMatch | null {
  let best: { id: number; online: OnlineSeat } | null = null;
  for (const p of pending) if (p.online && (!best || p.online.seenAt > best.online.seenAt)) best = { id: p.id, online: p.online };
  if (!best) return null;
  const msLeft = rejoinMsLeft(best.online.seenAt, now);
  if (msLeft <= 0) return null;
  const { server, room, resume } = best.online;
  return { pendingId: best.id, server, room, resume, msLeft };
}
