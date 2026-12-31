// Friends between pilot accounts (issue #123, parties phase 4 of #36), in the account database
// (DATA_DIR/boltyard.db, schema step 3 in server/accountSchema.ts). Pure rules over account ids;
// server/accounts.ts resolves names, hides pilots whose account is deleted, applies the hourly
// request limit and serves /api/friends. Synchronous like the rest of the store (node:sqlite);
// every call is given the time, so the expiry and the cooldown follow the caller's clock.
//
// - friendships: one row per pair (a_id < b_id). A request is 'pending' for REQUEST_EXPIRE_DAYS;
//   accepted, it is a friendship until either removes it; declined, it is kept
//   DECLINE_COOLDOWN_DAYS, hidden from both lists, so the asker cannot ask again meanwhile. A row
//   past its time counts as no row at once (the sweep deletes it later).
// - blocks: a block between two account pilots (the #38 Block button). It deletes the friendship;
//   the blocked pilot's later requests are stored as usual (so they see one waiting, as for any
//   unanswered request) but never shown to the blocker, and an unblock deletes them: dropped
//   silently, the design's rule (#27 comment, 3.9). The blocker must unblock before asking.
// - social_settings: who can send requests ('everyone' / 'nobody'); checked before blocks, so a
//   refusal never tells a blocked pilot they are blocked. show_online (issue #124): who sees you
//   online, friends or nobody ("Appear offline"); invites: who can invite you to a party, friends
//   or nobody (applied by #125's invites: Nobody drops them silently; a party code always works).

import type { ShowOnline } from '../src/shared/net/presence';
import type { AccountDb } from './accountStore';

type Pair = { a: string; b: string };
const pair = (x: string, y: string): Pair => (x < y ? { a: x, b: y } : { a: y, b: x });

interface Row {
  a_id: string;
  b_id: string;
  state: 'pending' | 'accepted' | 'declined';
  requested_by: string;
  created_at: number;
  updated_at: number;
}

/** Days a request waits for an answer before it is gone. */
export const REQUEST_EXPIRE_DAYS = 30;
/** Days a declined request keeps its asker from asking again (then the row is gone). */
export const DECLINE_COOLDOWN_DAYS = 7;
/** Requests one pilot may have waiting at once. */
export const MAX_PENDING_OUT = 30;
/** Friends per pilot. */
export const MAX_FRIENDS = 100;
const DAY_MS = 86_400_000;
const live = (r: Row, now: number): boolean => r.state === 'accepted' || now - r.updated_at < (r.state === 'pending' ? REQUEST_EXPIRE_DAYS : DECLINE_COOLDOWN_DAYS) * DAY_MS;

export type FriendState = 'pending-in' | 'pending-out' | 'accepted';

export interface FriendEntry {
  /** The other pilot's account id. */
  id: string;
  state: FriendState;
  /** When the request was sent, or when it was accepted. */
  since: number;
}

export interface SocialSettings {
  /** Who sees you online (#124). */
  showOnline: ShowOnline;
  /** Who can invite you to a party (#125). */
  invites: 'friends' | 'nobody';
  /** Who can send you friend requests. */
  requests: 'everyone' | 'nobody';
}

export const DEFAULT_SOCIAL: SocialSettings = { showOnline: 'friends', invites: 'friends', requests: 'everyone' };

/** The friends part of a pilot's "download my data". */
export interface ExportedFriends {
  friendships: { pilot: string; state: 'pending' | 'accepted' | 'declined'; askedBy: 'you' | 'them'; created: number; updated: number }[];
  blocked: { pilot: string; since: number }[];
  settings: SocialSettings;
}

/**
 * What a request did. 'dropped' (the asked pilot blocked the asker) must look like 'sent' to the
 * asker; 'closed' = the asked pilot takes no requests; 'you-blocked' = the asker blocked them.
 */
export type RequestResult =
  | { kind: 'sent' }
  | { kind: 'dropped' }
  | { kind: 'accepted' }
  | { kind: 'already-friends' }
  | { kind: 'already-sent' }
  | { kind: 'self' }
  | { kind: 'cooldown'; until: number }
  | { kind: 'closed' }
  | { kind: 'you-blocked' }
  | { kind: 'pending-full' }
  | { kind: 'friends-full' };

export class FriendStore {
  constructor(private readonly db: AccountDb) {}

  /** The row between two pilots as it stands at `now`: a request past REQUEST_EXPIRE_DAYS, or a decline past its cooldown, counts as none. */
  private row(x: string, y: string, now: number): Row | null {
    const p = pair(x, y);
    const r = (this.db.statement('SELECT * FROM friendships WHERE a_id = ? AND b_id = ?').get(p.a, p.b) as unknown as Row | undefined) ?? null;
    return r && live(r, now) ? r : null;
  }

  private write(x: string, y: string, state: Row['state'], requestedBy: string, now: number): void {
    const p = pair(x, y);
    this.db
      .statement(
        `INSERT INTO friendships (a_id, b_id, state, requested_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (a_id, b_id) DO UPDATE SET state = excluded.state, requested_by = excluded.requested_by, updated_at = excluded.updated_at`,
      )
      .run(p.a, p.b, state, requestedBy, now, now);
  }

  private friendCount(me: string): number {
    return (this.db.statement("SELECT count(*) AS n FROM friendships WHERE (a_id = ? OR b_id = ?) AND state = 'accepted'").get(me, me) as { n: number }).n;
  }

  private pendingOut(me: string, now: number): number {
    return (this.db.statement("SELECT count(*) AS n FROM friendships WHERE requested_by = ? AND state = 'pending' AND updated_at > ?").get(me, now - REQUEST_EXPIRE_DAYS * DAY_MS) as { n: number }).n;
  }

  /** `from` asks `to` to be friends; a request from `to` already waiting makes them friends at once. */
  request(from: string, to: string, now: number): RequestResult {
    if (from === to) return { kind: 'self' };
    return this.db.tx((): RequestResult => {
      if (this.isBlocked(from, to)) return { kind: 'you-blocked' };
      const r = this.row(from, to, now);
      if (r?.state === 'accepted') return { kind: 'already-friends' };
      if (r?.state === 'pending') {
        if (r.requested_by === from) return { kind: 'already-sent' };
        return this.answer(from, to, true, now) === 'accepted' ? { kind: 'accepted' } : { kind: 'friends-full' };
      }
      if (r?.state === 'declined' && r.requested_by === from) return { kind: 'cooldown', until: r.updated_at + DECLINE_COOLDOWN_DAYS * DAY_MS };
      if (this.settings(to).requests === 'nobody') return { kind: 'closed' };
      if (this.friendCount(from) >= MAX_FRIENDS) return { kind: 'friends-full' };
      if (this.pendingOut(from, now) >= MAX_PENDING_OUT) return { kind: 'pending-full' };
      this.write(from, to, 'pending', from, now);
      return this.isBlocked(to, from) ? { kind: 'dropped' } : { kind: 'sent' };
    });
  }

  /** `me` answers the request `other` sent → 'none' when there is no such request (or it is hidden by a block); 'friends-full' when either has MAX_FRIENDS. */
  answer(me: string, other: string, accept: boolean, now: number): 'accepted' | 'declined' | 'friends-full' | 'none' {
    return this.db.tx(() => {
      const r = this.row(me, other, now);
      if (r?.state !== 'pending' || r.requested_by !== other || this.isBlocked(me, other)) return 'none';
      if (accept && (this.friendCount(me) >= MAX_FRIENDS || this.friendCount(other) >= MAX_FRIENDS)) return 'friends-full';
      this.write(me, other, accept ? 'accepted' : 'declined', other, now);
      return accept ? 'accepted' : 'declined';
    });
  }

  /** `me` ends a friendship, withdraws their request or drops one sent to them → false when there was none (a decline stays: its cooldown runs on). */
  remove(me: string, other: string): boolean {
    const p = pair(me, other);
    return Number(this.db.statement("DELETE FROM friendships WHERE a_id = ? AND b_id = ? AND state <> 'declined'").run(p.a, p.b).changes) > 0;
  }

  /** A pilot's friends and requests (both ways), without anything from pilots they blocked. */
  list(me: string, now: number): FriendEntry[] {
    const rows = this.db
      .statement(
        `SELECT f.* FROM friendships f
         WHERE (f.a_id = ? OR f.b_id = ?) AND f.state <> 'declined'
           AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.blocker_id = ? AND b.blocked_id = (CASE WHEN f.a_id = ? THEN f.b_id ELSE f.a_id END))
         ORDER BY f.updated_at, f.a_id, f.b_id`,
      )
      .all(me, me, me, me) as unknown as Row[];
    return rows.filter((r) => live(r, now)).map((r) => ({ id: r.a_id === me ? r.b_id : r.a_id, state: r.state === 'accepted' ? 'accepted' : r.requested_by === me ? 'pending-out' : 'pending-in', since: r.updated_at }));
  }

  /**
   * Issue #124: the pilots `me` is friends with (accepted), never one either side blocked — the
   * pilots whose presence `me` may get and who may get `me`'s.
   */
  acceptedFriends(me: string): string[] {
    const rows = this.db
      .statement(
        `SELECT CASE WHEN f.a_id = ? THEN f.b_id ELSE f.a_id END AS id FROM friendships f
         WHERE (f.a_id = ? OR f.b_id = ?) AND f.state = 'accepted'
           AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = f.a_id AND b.blocked_id = f.b_id) OR (b.blocker_id = f.b_id AND b.blocked_id = f.a_id))`,
      )
      .all(me, me, me) as unknown as { id: string }[];
    return rows.map((r) => r.id);
  }

  // ---------------------------------------------------------------- blocks

  /** `me` blocks `other`: any friendship or request between them goes. */
  block(me: string, other: string, now: number): void {
    if (me === other) return;
    const p = pair(me, other);
    this.db.tx(() => {
      this.db.statement('DELETE FROM friendships WHERE a_id = ? AND b_id = ?').run(p.a, p.b);
      this.db.statement('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)').run(me, other, now);
    });
  }

  /** `me` lifts a block → false when there was none. The requests the block dropped stay dropped. */
  unblock(me: string, other: string): boolean {
    const p = pair(me, other);
    return this.db.tx(() => {
      const gone = Number(this.db.statement('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(me, other).changes) > 0;
      if (gone) this.db.statement("DELETE FROM friendships WHERE a_id = ? AND b_id = ? AND state = 'pending' AND requested_by = ?").run(p.a, p.b, other);
      return gone;
    });
  }

  isBlocked(blocker: string, blocked: string): boolean {
    return !!this.db.statement('SELECT 1 AS x FROM blocks WHERE blocker_id = ? AND blocked_id = ?').get(blocker, blocked);
  }

  /** The pilots `me` blocked, oldest first. */
  blocks(me: string): { id: string; since: number }[] {
    return (this.db.statement('SELECT blocked_id AS id, created_at AS since FROM blocks WHERE blocker_id = ? ORDER BY created_at, blocked_id').all(me) as unknown as { id: string; since: number }[]).map((b) => ({ id: b.id, since: b.since }));
  }

  // ---------------------------------------------------------------- settings

  settings(me: string): SocialSettings {
    const r = this.db.statement('SELECT show_online, invites, requests FROM social_settings WHERE account_id = ?').get(me) as { show_online: SocialSettings['showOnline']; invites: SocialSettings['invites']; requests: SocialSettings['requests'] } | undefined;
    return r ? { showOnline: r.show_online, invites: r.invites, requests: r.requests } : { ...DEFAULT_SOCIAL };
  }

  setSettings(me: string, patch: Partial<SocialSettings>, now: number): SocialSettings {
    return this.db.tx(() => {
      const s = { ...this.settings(me), ...patch };
      this.db
        .statement(
          `INSERT INTO social_settings (account_id, show_online, invites, requests, updated_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (account_id) DO UPDATE SET show_online = excluded.show_online, invites = excluded.invites, requests = excluded.requests, updated_at = excluded.updated_at`,
        )
        .run(me, s.showOnline, s.invites, s.requests, now);
      return s;
    });
  }

  // ---------------------------------------------------------------- personal data (issue #33's hook)

  /**
   * A pilot's download of their data: every row they are part of (requests, friendships, a decline
   * still in its cooldown), with the other side by `nameOf`; the blocks they made; their settings.
   * Blocks others made against them are the other pilot's data and are left out.
   */
  exportFor(me: string, nameOf: (id: string) => string): ExportedFriends {
    const rows = this.db.statement('SELECT * FROM friendships WHERE a_id = ? OR b_id = ? ORDER BY created_at, a_id, b_id').all(me, me) as unknown as Row[];
    return {
      friendships: rows.map((r) => ({ pilot: nameOf(r.a_id === me ? r.b_id : r.a_id), state: r.state, askedBy: r.requested_by === me ? 'you' : 'them', created: r.created_at, updated: r.updated_at })),
      blocked: this.blocks(me).map((b) => ({ pilot: nameOf(b.id), since: b.since })),
      settings: this.settings(me),
    };
  }

  /** When a deleted account is removed for good: its rows, the blocks it made and the blocks against it, its settings. */
  forgetForGood(id: string): void {
    this.db.tx(() => {
      this.db.statement('DELETE FROM friendships WHERE a_id = ? OR b_id = ?').run(id, id);
      this.db.statement('DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?').run(id, id);
      this.db.statement('DELETE FROM social_settings WHERE account_id = ?').run(id);
    });
  }

  // ---------------------------------------------------------------- housekeeping

  /** Retention: delete requests past REQUEST_EXPIRE_DAYS and declines past DECLINE_COOLDOWN_DAYS → how many. */
  sweep(now: number): { requests: number; declines: number } {
    return this.db.tx(() => ({
      requests: Number(this.db.statement("DELETE FROM friendships WHERE state = 'pending' AND updated_at <= ?").run(now - REQUEST_EXPIRE_DAYS * DAY_MS).changes),
      declines: Number(this.db.statement("DELETE FROM friendships WHERE state = 'declined' AND updated_at <= ?").run(now - DECLINE_COOLDOWN_DAYS * DAY_MS).changes),
    }));
  }
}
