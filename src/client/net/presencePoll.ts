// Issue #82: asks the page's own game server who is on (GET /api/presence: counts only, no names)
// and when the next play night is. The Play panel asks while it is open, every PRESENCE_POLL_MS.

import { readPlayNight, type PlayNightSession } from '../../shared/net/playNights';
import { readPresenceCounts, type PresenceCounts } from '../../shared/net/presenceCounts';

/** The Play panel asks again this often while it is open. */
export const PRESENCE_POLL_MS = 30_000;
/** One request's timeout. */
const PRESENCE_TIMEOUT_MS = 8000;

export interface PresenceAnswer {
  counts: PresenceCounts | null;
  playNight: PlayNightSession | null;
}

/** The server's answer (/api/presence, or /config.json's same fields), well-formed parts only. */
export function readPresenceAnswer(v: unknown): PresenceAnswer {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  return { counts: readPresenceCounts(o.presence), playNight: readPlayNight(o.playNight) };
}

/** Ask now; null when there is no answer (no server here, an older server, offline). */
export async function fetchPresence(): Promise<PresenceAnswer | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), PRESENCE_TIMEOUT_MS);
  try {
    const r = await fetch('/api/presence', { cache: 'no-store', headers: { accept: 'application/json' }, signal: ctl.signal });
    if (!r.ok) return null;
    return readPresenceAnswer(await r.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
