// Issue #82: how many pilots are on the server, for the garage's Play panel ("3 pilots online ·
// 1 lobby open"). Pure (no DOM, no Node), like presence.ts: the server (GameServer.presenceCounts)
// counts from its sockets at most once a second and answers GET /api/presence and /config.json;
// the browser reads the answer and words it.
//
// - Numbers only: no name, account id or room code is ever in the answer.
// - A pilot is counted once, however many sockets they have (the garage's party socket and the
//   online panel's play socket), by where they are: in a battle, else in a lobby (quick play's
//   queue too), else just online. Who is "online" is who the server sees: a socket open.
// - Privacy (#124): a pilot whose "Who sees me online" is "Appear offline" is in NO count. Not
//   even in the total: on a quiet server an aggregate does not hide anyone (1 pilot online, and
//   you know who plays at this hour), so the only safe count is one they are not part of. The
//   server also counts a pilot whose switch it has not read yet as hidden.
// - Open lobbies: the rooms the lobby browser lists (listed, still in their lobby, a free seat),
//   which anyone who opens the list sees anyway. A private room is never counted.

/** What the server sees of one socket (GameServer builds these from its clients). */
export interface PilotSocketFacts {
  /** Who: an account id, a guest's party key, or the socket's own id ("a:…", "g:…", "s:…"). Never sent anywhere. */
  pilot: string;
  /** The pilot appears offline (or their switch is not known yet): left out of every count. */
  hidden: boolean;
  /** The garage's party socket, or the play socket's state. */
  socket: 'garage' | 'browse' | 'lobby' | 'match';
  /** Left the battle (a bot flies their robot). */
  left: boolean;
  room: { state: 'lobby' | 'starting' | 'running' | 'closed' } | null;
}

/** A room as the count needs it. */
export interface RoomFacts {
  state: 'lobby' | 'starting' | 'running' | 'closed';
  listed: boolean;
  /** A free seat while in the lobby (Room.open). */
  open: boolean;
}

/** GET /api/presence's answer. `online` is everyone counted; `lobby` and `battle` are part of it. */
export interface PresenceCounts {
  online: number;
  /** In a lobby or quick play's queue. */
  lobby: number;
  /** In a battle (or a lobby that is starting one). */
  battle: number;
  /** Listed lobbies with a free seat. */
  lobbies: number;
}

/** Where a pilot is, ranked: a pilot with several sockets counts where the highest one is. */
const ONLINE = 0;
const IN_LOBBY = 1;
const IN_BATTLE = 2;
type Where = typeof ONLINE | typeof IN_LOBBY | typeof IN_BATTLE;

function where(s: PilotSocketFacts): Where {
  const r = s.room;
  if (!r || r.state === 'closed') return ONLINE;
  if (s.socket === 'match') return s.left ? ONLINE : IN_BATTLE;
  if (s.socket === 'lobby') return r.state === 'lobby' ? IN_LOBBY : IN_BATTLE;
  return ONLINE;
}

/** The counts from every socket and room the server has now. */
export function countPresence(sockets: Iterable<PilotSocketFacts>, rooms: Iterable<RoomFacts>): PresenceCounts {
  const pilots = new Map<string, Where>();
  const hidden = new Set<string>();
  for (const s of sockets) {
    if (s.hidden) hidden.add(s.pilot);
    const w = where(s);
    if ((pilots.get(s.pilot) ?? -1) < w) pilots.set(s.pilot, w);
  }
  const out: PresenceCounts = { online: 0, lobby: 0, battle: 0, lobbies: 0 };
  for (const [pilot, w] of pilots) {
    if (hidden.has(pilot)) continue;
    out.online++;
    if (w === IN_LOBBY) out.lobby++;
    else if (w === IN_BATTLE) out.battle++;
  }
  for (const r of rooms) if (r.state === 'lobby' && r.listed && r.open) out.lobbies++;
  return out;
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100_000;

/** The server's answer, if well-formed (the browser's check); extra fields are left. */
export function readPresenceCounts(v: unknown): PresenceCounts | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!isCount(o.online) || !isCount(o.lobby) || !isCount(o.battle) || !isCount(o.lobbies)) return null;
  return { online: o.online, lobby: o.lobby, battle: o.battle, lobbies: o.lobbies };
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The Play panel's line: "3 pilots online · 1 lobby open" (battles only when someone fights). */
export function presenceCountsLabel(c: PresenceCounts): string {
  if (c.online === 0 && c.lobbies === 0) return 'No pilots online right now';
  const parts = [plural(c.online, 'pilot online', 'pilots online')];
  if (c.battle > 0) parts.push(`${c.battle} in battle`);
  if (c.lobbies > 0) parts.push(plural(c.lobbies, 'lobby open', 'lobbies open'));
  return parts.join(' · ');
}
