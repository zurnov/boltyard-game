// Presence (issue #124, parties 5/6 of #27 / #36): where a friend is, worked out from what the
// server already sees and never stored. Pure (no DOM, no Node), like party.ts: the server
// (server/PresenceDesk.ts) derives each signed-in pilot's presence from their sockets and sends
// each friend the changes at most once a second; the browser reads the batch, labels it and groups
// the Friends panel by party.
//
// - A pilot's sockets: the garage's party socket (`idle`, issue #120) and the online panel's play
//   socket. No socket = offline. The room list open = still the garage; a quick-play lobby =
//   queueing; a custom lobby = in a lobby; a match (or a lobby already starting) = in a battle.
//   What the server cannot see the browser says (`status`): practising (an offline battle or the
//   Test Yard) or away (the tab hidden more than AWAY_AFTER_MS). A lobby or a battle the server
//   sees wins over the browser's word.
// - Privacy: "Appear offline" (show online: nobody) reads exactly as offline. Only friends get a
//   pilot's presence, never a pilot either side blocked (the server's friend graph leaves them out).
// - The room code: to every friend when the room is listed (the room list shows it anyway), else
//   only to a friend in the same party.
// - joinable (#124; widened by #125, which builds Join on it): in the garage with a free party slot
//   (a pilot alone is a party of one), or alone in a listed custom lobby with a free seat; issue
//   #125: or in a party of two or more that is open to friends with a free slot, wherever it is
//   (garage, lobby, queue, battle: the joiner follows it into its room, a running match through
//   #25's backfill). Away or practising: never. Never your own party (presenceEntry).
// - ask (issue #125): the pilot's party is invite-only with a free slot: friends see Ask to join.
//   Sent as an 8th entry field only when true, so a 7-field reader is unchanged.

import { PARTY_MAX } from './party';

/** What a friend can be doing. */
export const PRESENCE_STATES = ['offline', 'garage', 'queue', 'lobby', 'battle', 'practice', 'away'] as const;
export type PresenceState = (typeof PRESENCE_STATES)[number];

/** What the browser says about itself (`status`): the states the server cannot see. */
export const PILOT_STATUSES = ['garage', 'practice', 'away'] as const;
export type PilotStatus = (typeof PILOT_STATUSES)[number];

/** Who sees a pilot online (social_settings.show_online): friends, or nobody ("Appear offline"). */
export type ShowOnline = 'friends' | 'nobody';

/** Changes go to each watcher at most this often (the target is under 2 s end to end, #36). */
export const PRESENCE_FLUSH_MS = 1000;
/** A tab hidden this long is away. */
export const AWAY_AFTER_MS = 5 * 60_000;
/** The browser sends its status at most this often (the server holds it to the same). */
export const STATUS_MIN_GAP_MS = 2000;

/** What the server sees of one signed-in pilot right now (null: no socket). */
export interface PilotActivity {
  /** The browser's last `status` (garage until it says otherwise). */
  status: PilotStatus;
  /** Their party (on the garage socket), or null: alone. `open` false (issue #125): invite only. */
  party: { id: string; size: number; max: number; open?: boolean } | null;
  /** The play socket and its room, or null: none open. */
  play: {
    socket: 'browse' | 'lobby' | 'match';
    /** Left the battle (a bot flies their robot): they are on the results screen or in the garage. */
    left: boolean;
    room: { code: string; kind: 'quick' | 'custom'; state: 'lobby' | 'starting' | 'running' | 'closed'; listed: boolean; open: boolean } | null;
  } | null;
}

/** A pilot's presence before it is tailored to one friend. */
export interface Presence {
  state: PresenceState;
  partySize: number;
  partyMax: number;
  joinable: boolean;
  /** The room code (lobby, queue, battle), whoever may see it. */
  room: string | null;
  roomListed: boolean;
  /** The party's label ("P7": no secret, not its code), or null: alone. */
  party: string | null;
  /** Issue #125: the party is invite-only with a free slot (friends may Ask to join). Absent = no. */
  ask?: true;
}

/** Whether two presences are the same (the server's "did this pilot change since the last flush"). */
export function samePresence(a: Presence, b: Presence): boolean {
  return a.state === b.state && a.partySize === b.partySize && a.partyMax === b.partyMax && a.joinable === b.joinable && a.room === b.room && a.roomListed === b.roomListed && a.party === b.party && a.ask === b.ask;
}

/**
 * What one friend gets about one pilot (`presence` message): [account id, state, party size, party
 * max, joinable, room code, party label, ask?]. `ask` (issue #125) is there only when true.
 */
export type PresenceEntry = [id: string, state: PresenceState, partySize: number, partyMax: number, joinable: boolean, room: string | null, party: string | null, ask?: true];

const OFFLINE: Presence = { state: 'offline', partySize: 0, partyMax: 0, joinable: false, room: null, roomListed: false, party: null };

/** A pilot's presence from what the server sees, under their "who sees me online" switch. */
export function derivePresence(a: PilotActivity | null, showOnline: ShowOnline): Presence {
  if (!a || showOnline === 'nobody') return { ...OFFLINE };
  const partySize = a.party?.size ?? 1;
  const partyMax = a.party?.max ?? PARTY_MAX;
  const base = { partySize, partyMax, party: a.party?.id ?? null };
  // Issue #125: a party with a free slot takes friends: by Join while open, by Ask to join while invite only.
  const free = partySize < partyMax;
  const open = a.party?.open !== false;
  const partyJoin = partySize >= 2 && open && free;
  const ask = a.party && !open && free ? { ask: true as const } : {};
  const play = a.play;
  const r = play && !play.left ? play.room : null;
  if (play && r && r.state !== 'closed' && (play.socket === 'match' || r.state !== 'lobby')) return { ...base, state: 'battle', joinable: partyJoin, room: r.code, roomListed: r.listed, ...ask };
  if (play?.socket === 'lobby' && r?.state === 'lobby') {
    const quick = r.kind === 'quick';
    // The listed lobby is joined by its code only by a friend alone in it (a party's members are joined through the party).
    return { ...base, state: quick ? 'queue' : 'lobby', joinable: partyJoin || (partySize <= 1 && !quick && r.listed && r.open), room: r.code, roomListed: r.listed, ...ask };
  }
  if (a.status !== 'garage') return { ...base, state: a.status, joinable: false, room: null, roomListed: false };
  return { ...base, state: 'garage', joinable: free && open, room: null, roomListed: false, ...ask };
}

/** What a friend whose own party is `viewerParty` sees of pilot `id`. */
export function presenceEntry(id: string, p: Presence, viewerParty: string | null): PresenceEntry {
  const together = p.party !== null && p.party === viewerParty;
  const room = p.room && (p.roomListed || together) ? p.room : null;
  // Issue #125: nobody joins (or asks to join) the party they are in.
  if (together) return [id, p.state, p.partySize, p.partyMax, false, room, p.party];
  return p.ask ? [id, p.state, p.partySize, p.partyMax, p.joinable, room, p.party, true] : [id, p.state, p.partySize, p.partyMax, p.joinable, room, p.party];
}

const offlineEntry = (id: string): PresenceEntry => [id, 'offline', 0, 0, false, null, null];
/** Same presence (the id aside). Field by field: this runs for every (watcher, friend) each second. */
const sameEntry = (a: PresenceEntry, b: PresenceEntry): boolean => a[1] === b[1] && a[2] === b[2] && a[3] === b[3] && a[4] === b[4] && a[5] === b[5] && a[6] === b[6] && a[7] === b[7];

/**
 * One watcher's batch: `current` is every friend they watch now, `sent` what they were last told
 * (account id → entry; updated here, offline friends left out). Returns the entries that changed.
 * A friend not told before counts as offline (what the browser assumes); a friend no longer
 * watched (removed, blocked) is sent offline once and forgotten. `complete` false: `current`
 * holds only the friends who may have changed, so nobody missing from it is forgotten.
 */
export function presenceDelta(sent: Map<string, PresenceEntry>, current: readonly PresenceEntry[], complete = true): PresenceEntry[] {
  const out: PresenceEntry[] = [];
  let kept = 0;
  for (const e of current) {
    const was = sent.get(e[0]);
    const offline = e[1] === 'offline';
    if (offline ? !was : was && sameEntry(was, e)) {
      if (was) kept++;
      continue;
    }
    out.push(e);
    if (offline) sent.delete(e[0]);
    else {
      sent.set(e[0], e);
      kept++;
    }
  }
  if (complete && sent.size > kept) {
    const watched = new Set(current.map((e) => e[0]));
    for (const id of [...sent.keys()]) {
      if (watched.has(id)) continue;
      sent.delete(id);
      out.push(offlineEntry(id));
    }
  }
  return out;
}

/** The browser's status: practising (an offline battle or the Test Yard), away (hidden AWAY_AFTER_MS or more), else the garage. */
export function pilotStatus(o: { practising: boolean; hiddenSince: number | null; now: number }): PilotStatus {
  if (o.hiddenSince !== null && o.now - o.hiddenSince >= AWAY_AFTER_MS) return 'away';
  return o.practising ? 'practice' : 'garage';
}

const isState = (v: unknown): v is PresenceState => (PRESENCE_STATES as readonly unknown[]).includes(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100;
const strOrNull = (v: unknown): v is string | null => v === null || (typeof v === 'string' && v.length <= 40);

/** A `presence` message's entries, well-formed ones only (the browser's check). */
export function readPresence(p: unknown): PresenceEntry[] {
  if (!Array.isArray(p)) return [];
  const out: PresenceEntry[] = [];
  for (const e of p) {
    // A later server may add fields at the end: the first seven are read (and #125's ask), the rest left.
    if (!Array.isArray(e) || e.length < 7) continue;
    const [id, state, size, max, joinable, room, party, ask] = e as unknown[];
    if (typeof id === 'string' && id.length <= 64 && isState(state) && isCount(size) && isCount(max) && typeof joinable === 'boolean' && strOrNull(room) && strOrNull(party)) out.push(ask === true ? [id, state, size, max, joinable, room, party, true] : [id, state, size, max, joinable, room, party]);
  }
  return out;
}

const LABELS: Record<PresenceState, string> = {
  offline: 'Offline',
  garage: 'In the garage',
  queue: 'Queueing for a match',
  lobby: 'In a lobby',
  battle: 'In a battle',
  practice: 'Practising',
  away: 'Away',
};

/** A friend row's line: where they are, the room code when it is shown, the party size. */
export function presenceLabel(e: PresenceEntry): string {
  const [, state, size, , , room] = e;
  if (state === 'offline' || state === 'practice' || state === 'away' || state === 'queue') return LABELS[state];
  if (room && state === 'lobby') return `${LABELS[state]} · ${room}`;
  return size > 1 ? `${LABELS[state]} · party of ${size}` : LABELS[state];
}

/** One block of the Friends panel: friends in one party (party set), or one friend. */
export interface FriendGroup<F> {
  party: string | null;
  online: boolean;
  friends: F[];
}

const byName = (a: { name: string }, b: { name: string }): number => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

/**
 * The Friends panel's friend rows: online friends first, two or more friends in one party
 * together (Steam's grouping), each block in the name order of its first friend; then offline
 * friends by name. A friend without an entry is offline.
 */
export function friendGroups<F extends { id: string; name: string }>(friends: readonly F[], presence: ReadonlyMap<string, PresenceEntry>): FriendGroup<F>[] {
  const online: F[] = [];
  const offline: F[] = [];
  for (const f of friends) (presence.get(f.id)?.[1] ?? 'offline') === 'offline' ? offline.push(f) : online.push(f);
  const byParty = new Map<string, F[]>();
  for (const f of online) {
    const party = presence.get(f.id)![6];
    if (party) byParty.set(party, [...(byParty.get(party) ?? []), f]);
  }
  const groups: FriendGroup<F>[] = [];
  const grouped = new Set<F>();
  for (const [party, members] of byParty) {
    if (members.length < 2) continue;
    members.sort(byName);
    members.forEach((m) => grouped.add(m));
    groups.push({ party, online: true, friends: members });
  }
  for (const f of online) if (!grouped.has(f)) groups.push({ party: null, online: true, friends: [f] });
  groups.sort((a, b) => byName(a.friends[0]!, b.friends[0]!));
  return [...groups, ...offline.sort(byName).map((f) => ({ party: null, online: false, friends: [f] }))];
}

/** Issue #125: the actions on a friend's row of the Friends panel. */
export interface FriendActions {
  /**
   * 'party': Join (the server seats you in their party, and with it in its room); 'room': Join
   * their listed lobby by its code (they are alone in it); 'ask': Ask to join (an invite-only
   * party); null: nothing to join now.
   */
  join: 'party' | 'room' | 'ask' | null;
  /** The listed lobby's code, with join 'room'. */
  room?: string;
  /** Invite to your party: any friend online (in a battle the answer waits for its end) not in it already. */
  invite: boolean;
  /** In your party already. */
  together?: true;
}

/** What a friend row offers, from the friend's presence (undefined: offline) and your own party's label. */
export function friendActions(e: PresenceEntry | undefined, myParty: string | null): FriendActions {
  if (!e || e[1] === 'offline') return { join: null, invite: false };
  const [, state, size, , joinable, room, party, ask] = e;
  if (party !== null && party === myParty) return { join: null, invite: false, together: true };
  if (joinable && state === 'lobby' && room && size <= 1) return { join: 'room', room, invite: true };
  return { join: joinable ? 'party' : ask ? 'ask' : null, invite: true };
}
