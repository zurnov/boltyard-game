// Issue #51, the load test's plan (pure: no network, no process): which rooms the bot clients
// fill, and which servers the load test refuses to load. scripts/load-test.ts runs it.

import { isLocalHostname } from '../src/shared/net/hosts';
import { ROOM_SIZE } from '../src/shared/net/protocol';

/** One room the load test fills: how many bot clients sit in it, and how they get there. */
export interface RoomPlan {
  humans: number;
  /** quick: every client sends `quick` (a full one starts at once); custom: one `create`s, the rest `join` by code. */
  kind: 'quick' | 'custom';
}

/** Named mixes: full rooms, and what the live telemetry shows (1–2 humans in every match). */
const NAMED: Record<string, string> = { full: `${ROOM_SIZE}q`, live: '1c,2c' };

/**
 * A mix: comma list of `<humans>[q|c][*count]`, or a name from NAMED. Without a letter, a full
 * room is quick play and any other custom (a quick room packs whoever queues, so only custom
 * rooms keep 1–2 humans apart).
 */
export function parseMix(spec: string): RoomPlan[] {
  const text = NAMED[spec.trim()] ?? spec;
  const out: RoomPlan[] = [];
  for (const part of text.split(',')) {
    const m = /^\s*(\d+)\s*([qc]?)\s*(?:\*\s*(\d+))?\s*$/.exec(part);
    if (!m || (m[3] !== undefined && Number(m[3]) < 1)) throw new Error(`cannot read the mix "${spec}" (example: 10q*2,2c,1c)`);
    const humans = Number(m[1]);
    if (humans < 1 || humans > ROOM_SIZE) throw new Error(`a room in the mix holds 1 to ${ROOM_SIZE} clients, not ${humans}`);
    const kind = m[2] === 'q' ? 'quick' : m[2] === 'c' ? 'custom' : humans === ROOM_SIZE ? 'quick' : 'custom';
    for (let i = 0; i < Number(m[3] ?? 1); i++) out.push({ humans, kind });
  }
  return out;
}

/** The rooms `clients` bot clients fill, going round the mix; the last room takes what is left. */
export function planRooms(clients: number, mix: readonly RoomPlan[]): RoomPlan[] {
  const out: RoomPlan[] = [];
  let left = clients;
  for (let i = 0; left > 0; i++) {
    const r = mix[i % mix.length]!;
    const humans = Math.min(r.humans, left);
    out.push({ humans, kind: r.kind });
    left -= humans;
  }
  return out;
}

/**
 * Why the load test will not run against this address, or null. Port 8080 is the live server on
 * the game's own machine and any internet host may be someone's real game: both need `--i-know`.
 */
export function targetProblem(url: string, iKnow: boolean): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return `"${url}" is not a ws:// or wss:// address`;
  }
  if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return `"${url}" is not a ws:// or wss:// address`;
  if (iKnow) return null;
  if (!isLocalHostname(u.hostname)) return `${u.hostname} is on the internet: load-testing someone's real server needs --i-know`;
  if (u.port === '8080') return 'port 8080 is the live game server on this machine: pass --i-know if you really mean it';
  return null;
}
