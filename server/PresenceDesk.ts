// Presence on the server (issue #124, parties 5/6 of #27 / #36): each signed-in pilot's presence,
// worked out from their sockets (src/shared/net/presence.ts) and sent to the garage sockets of the
// friends allowed to see it, as deltas at most once a second (PRESENCE_FLUSH_MS). GameServer owns
// one PresenceDesk, calls `update` from its loop and passes on `changed` from the account store.
//
// Never stored: presence lives in memory only and goes with the sockets (or a restart).
//
// The friend graph (who watches whom, and each pilot's "who sees me online") comes from the
// account store (Accounts.social, a SQLite read of about 20 µs) and is cached per online pilot:
// read at their socket's hello, again when the store says it changed (a friendship accepted or
// ended, a block, a switch: read in that API request), and at the latest every GRAPH_REFRESH_MS,
// which catches changes made by another process (the admin commands). The flush itself reads at
// most GRAPH_READS_PER_FLUSH (only those safety-net refreshes, or a pilot somehow not read yet).
// A pilot is shown to a friend only when each one's graph has the other, so a block or a removal
// read on one side only already hides both ways. A blocked pilot is in neither graph.
//
// Each flush works out every online pilot's presence (one pass over the sockets), then sends each
// watcher only the friends whose presence changed since the last flush; a watcher is gone through
// in full only when its socket is new, its own graph was read again or its party changed.
// `npm run check:presence` (scripts/presence-load.ts) measures 50 pilots with 10 friends each
// against the tick budget.

import { PARTY_MAX } from '../src/shared/net/party';
import { derivePresence, presenceDelta, presenceEntry, PRESENCE_FLUSH_MS, samePresence, type PilotActivity, type Presence, type PresenceEntry, type ShowOnline } from '../src/shared/net/presence';
import type { SocialGraphEntry } from './accounts';
import type { Client } from './Client';

/** A cached graph is read again at the latest after this long (changes through the API are passed on at once; this catches the admin commands). */
export const GRAPH_REFRESH_MS = 5 * 60_000;
/** Graph reads (SQLite) in one flush; the rest wait for the next flushes (so refreshes spread out, one a second). */
export const GRAPH_READS_PER_FLUSH = 1;

/** Where the friend graph comes from (Accounts implements it). */
export interface SocialSource {
  social(accountId: string): SocialGraphEntry | null;
}

interface Graph {
  friends: Set<string>;
  showOnline: ShowOnline;
  /** Issue #125: who can invite this pilot, and the pilots they blocked. */
  invites: 'friends' | 'nobody';
  blocked: Set<string>;
  /** When it was read (the flush clock). */
  at: number;
}

interface Sockets {
  idle: Client | null;
  play: Client | null;
}

/** A garage socket that watches its friends: what it was last told, and its party then. */
interface Watcher {
  sent: Map<string, PresenceEntry>;
  party: string | null;
}

const OFFLINE: Presence = derivePresence(null, 'friends');

export class PresenceDesk {
  /** Online pilots' friend graphs (null: the account is gone or deleted: it watches nobody, nobody sees it). Not read yet: absent. */
  private readonly graphs = new Map<string, Graph | null>();
  /** Graphs read since the last flush (their watchers are gone through in full, they count as changed). */
  private readonly fresh = new Set<string>();
  /** Each online pilot's presence at the last flush. */
  private last = new Map<string, Presence>();
  private readonly watchers = new Map<Client, Watcher>();
  private lastFlush = -Infinity;

  constructor(private readonly source: SocialSource | null) {}

  /**
   * The store says these pilots' friends or settings changed: the graphs of those online are read
   * again now, in the request that changed them, not in the server's loop.
   */
  changed(ids: readonly string[]): void {
    for (const id of ids) if (this.graphs.has(id)) this.read(id, this.readTime());
  }

  /** A socket of this pilot account said hello: its graph is read now unless it is already known. */
  online(accountId: string): void {
    if (this.source && !this.graphs.has(accountId)) this.read(accountId, this.readTime());
  }

  /**
   * The age stamp of a graph read between flushes: the last flush's time (this desk only knows the
   * loop's clock), so the GRAPH_REFRESH_MS refresh may come up to one flush early, never late.
   */
  private readTime(): number {
    return Math.max(0, this.lastFlush);
  }

  /** Read a pilot's graph. A store that cannot answer now (it throws) keeps what was read before; the refresh tries again. */
  private read(id: string, at: number): void {
    let e: SocialGraphEntry | null;
    try {
      e = this.source!.social(id);
    } catch {
      return;
    }
    this.graphs.set(id, e ? { friends: new Set(e.friends), showOnline: e.showOnline, invites: e.invites ?? 'friends', blocked: new Set(e.blocked ?? []), at } : null);
    this.fresh.add(id);
  }

  // ---------------------------------------------------------------- invites and Join (issue #125)

  /** Whether two online pilot accounts are friends on both sides (their graphs leave out blocks either way). */
  mutual(a: string, b: string): boolean {
    return !!this.graphs.get(a)?.friends.has(b) && !!this.graphs.get(b)?.friends.has(a);
  }

  /** Whether either of two pilot accounts blocked the other (as far as the graphs of those online say). */
  blocked(a: string, b: string): boolean {
    return !!this.graphs.get(a)?.blocked.has(b) || !!this.graphs.get(b)?.blocked.has(a);
  }

  /** An online pilot's "who can invite you" switch ('nobody' when their graph is not known: nothing is delivered). */
  invites(id: string): 'friends' | 'nobody' {
    return this.graphs.get(id)?.invites ?? 'nobody';
  }

  /**
   * Issue #82: whether an online pilot is left out of the garage's presence counts: "Appear
   * offline", an account that is gone, or a switch not read yet (counted once it is known). With
   * no friend graphs on this server (no accounts) there is no switch, and nobody is hidden.
   */
  hidden(id: string): boolean {
    if (!this.source) return false;
    const g = this.graphs.get(id);
    return !g || g.showOnline === 'nobody';
  }

  /** A friend's presence as the last flush saw it, if `viewer` and they are friends on both sides (null otherwise). Appear offline reads offline. */
  seen(viewer: string, friend: string): Presence | null {
    if (!this.mutual(viewer, friend)) return null;
    return this.last.get(friend) ?? OFFLINE;
  }

  /** From the server loop: a flush once PRESENCE_FLUSH_MS has passed since the last. */
  update(clients: Iterable<Client>, now: number): void {
    if (!this.source || now - this.lastFlush < PRESENCE_FLUSH_MS) return;
    this.lastFlush = now;
    this.flush(clients, now);
  }

  /** Work out everyone's presence and send each watcher what changed. */
  flush(clients: Iterable<Client>, now: number): void {
    const online = new Map<string, Sockets>();
    for (const c of clients) {
      const id = c.join?.accountId;
      if (!id || c.state === 'new' || c.state === 'closed') continue;
      let s = online.get(id);
      if (!s) online.set(id, (s = { idle: null, play: null }));
      if (c.state === 'idle') s.idle = c;
      else s.play = c;
    }
    const read = this.readGraphs(online, now);
    // Who changed since the last flush: their presence, or their graph (who may see them).
    const presence = new Map<string, Presence>();
    const changed = new Set<string>(read);
    for (const [id, s] of online) {
      const g = this.graphs.get(id);
      const p = g ? derivePresence(activity(s), g.showOnline) : OFFLINE;
      presence.set(id, p);
      const was = this.last.get(id);
      if (!was || !samePresence(was, p)) changed.add(id);
    }
    for (const id of this.last.keys()) if (!online.has(id)) changed.add(id);
    this.last = presence;

    const watching = new Set<Client>();
    for (const [id, s] of online) {
      const sock = s.idle;
      const g = this.graphs.get(id);
      if (!sock || !g) continue;
      watching.add(sock);
      const party = sock.party?.id ?? null;
      let w = this.watchers.get(sock);
      const full = !w || read.has(id) || w.party !== party;
      if (!w) this.watchers.set(sock, (w = { sent: new Map(), party }));
      w.party = party;
      if (!full && changed.size === 0) continue;
      // The friends to tell about: all of them (full), else those who changed, found by going
      // through whichever set is smaller. Each is shown only if their graph has this pilot too.
      const current: PresenceEntry[] = [];
      if (full) for (const f of g.friends) current.push(this.entry(f, id, presence, party));
      else if (changed.size < g.friends.size) {
        for (const f of changed) if (g.friends.has(f)) current.push(this.entry(f, id, presence, party));
      } else {
        for (const f of g.friends) if (changed.has(f)) current.push(this.entry(f, id, presence, party));
      }
      const delta = presenceDelta(w.sent, current, full);
      if (delta.length) sock.send({ t: 'presence', p: delta });
    }
    for (const sock of this.watchers.keys()) if (!watching.has(sock)) this.watchers.delete(sock);
  }

  /** What `viewer` (in party `party`) is told about friend `f`: offline unless f's graph has the viewer too. */
  private entry(f: string, viewer: string, presence: Map<string, Presence>, party: string | null): PresenceEntry {
    return presenceEntry(f, this.graphs.get(f)?.friends.has(viewer) ? (presence.get(f) ?? OFFLINE) : OFFLINE, party);
  }

  /**
   * Forget the graphs of pilots who left; then, up to GRAPH_READS_PER_FLUSH reads: an online pilot
   * not read yet (normally read at hello), then graphs older than GRAPH_REFRESH_MS → the ids read
   * since the last flush (here, at hello or on a change).
   */
  private readGraphs(online: Map<string, Sockets>, now: number): Set<string> {
    for (const id of this.graphs.keys()) if (!online.has(id)) this.graphs.delete(id);
    let reads = 0;
    for (const id of online.keys()) {
      if (reads >= GRAPH_READS_PER_FLUSH) break;
      if (!this.graphs.has(id)) {
        this.read(id, now);
        reads++;
      }
    }
    for (const [id, g] of this.graphs) {
      if (reads >= GRAPH_READS_PER_FLUSH) break;
      if (g && now - g.at >= GRAPH_REFRESH_MS) {
        this.read(id, now);
        reads++;
      }
    }
    const read = new Set(this.fresh);
    this.fresh.clear();
    return read;
  }
}

/** What the server sees of one pilot (presence.ts's PilotActivity). */
function activity(s: Sockets): PilotActivity {
  const party = s.idle?.party ?? null;
  const play = s.play;
  const room = play?.room ?? null;
  // The browser's word: its `status` (away, practising), or a party member's Practice (#121's `ready` op).
  const said = s.idle?.status ?? 'garage';
  return {
    status: said === 'garage' && s.idle?.partyPractice ? 'practice' : said,
    party: party ? { id: party.id, size: party.members.length, max: PARTY_MAX, ...(party.open ? {} : { open: false }) } : null,
    play:
      play && (play.state === 'browse' || play.state === 'lobby' || play.state === 'match')
        ? { socket: play.state, left: play.left, room: room ? { code: room.id, kind: room.kind, state: room.state, listed: room.lobby.settings.listed, open: room.open } : null }
        : null,
  };
}
