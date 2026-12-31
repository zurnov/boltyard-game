// Friends, browser side (issue #123, parties phase 4): the signed-in pilot's friends list,
// requests and server-side blocks through the account API (/api/friends…, server/accounts.ts).
// Account pilots only: a guest has none of it (the Friends panel shows a sign-in hint). The panel
// reads the list when it opens and after each change, and every answer from the server carries the
// whole list. Friends' presence (issue #124) arrives over the garage socket (PartyLink) and is
// kept here (`presence`), with the privacy switches in the list's settings.

import type { PresenceEntry, ShowOnline } from '../../shared/net/presence';
import type { Account, AccountResult } from './account';

export type FriendState = 'pending-in' | 'pending-out' | 'accepted';

export interface Friend {
  /** The other pilot account's id. */
  id: string;
  name: string;
  state: FriendState;
  /** When the request was sent, or the friendship accepted (ms). */
  since: number;
}

export interface FriendsView {
  friends: Friend[];
  /** Pilot accounts this pilot blocked (kept on the server). */
  blocked: { id: string; name: string; since: number }[];
  /** Who can send this pilot requests. */
  requests: 'everyone' | 'nobody';
  /** Issue #124: who sees this pilot online ('nobody' = Appear offline). */
  showOnline: ShowOnline;
  /** Issue #124: who can invite this pilot to a party (a party code always works). */
  invites: 'friends' | 'nobody';
}

/** Issue #124: the privacy switches, as the Friends panel changes them. */
export type SocialSettings = Pick<FriendsView, 'showOnline' | 'invites' | 'requests'>;

export type FriendsResult = { ok: true; view: FriendsView; result?: 'sent' | 'accepted' } | Extract<AccountResult, { ok: false }>;

const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The server's answer → a view, keeping only well-formed entries. */
export function readFriendsView(body: Record<string, unknown>): FriendsView {
  const friends: Friend[] = [];
  for (const f of Array.isArray(body.friends) ? (body.friends as Record<string, unknown>[]) : []) {
    if (f && isStr(f.id) && isStr(f.name) && isNum(f.since) && (f.state === 'pending-in' || f.state === 'pending-out' || f.state === 'accepted')) friends.push({ id: f.id, name: f.name, state: f.state, since: f.since });
  }
  const blocked: FriendsView['blocked'] = [];
  for (const b of Array.isArray(body.blocked) ? (body.blocked as Record<string, unknown>[]) : []) {
    if (b && isStr(b.id) && isStr(b.name) && isNum(b.since)) blocked.push({ id: b.id, name: b.name, since: b.since });
  }
  const s = body.settings as { requests?: unknown; showOnline?: unknown; invites?: unknown } | undefined;
  return { friends, blocked, requests: s?.requests === 'nobody' ? 'nobody' : 'everyone', showOnline: s?.showOnline === 'nobody' ? 'nobody' : 'friends', invites: s?.invites === 'nobody' ? 'nobody' : 'friends' };
}

/** The panel's sections: requests to answer (newest first), requests sent (newest first), friends (by name). */
export function friendSections(v: FriendsView): { incoming: Friend[]; outgoing: Friend[]; friends: Friend[] } {
  const newest = (a: Friend, b: Friend): number => b.since - a.since;
  return {
    incoming: v.friends.filter((f) => f.state === 'pending-in').sort(newest),
    outgoing: v.friends.filter((f) => f.state === 'pending-out').sort(newest),
    friends: v.friends.filter((f) => f.state === 'accepted').sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
  };
}

/** The friends API for the signed-in pilot. */
export class Friends {
  /** Requests waiting for this pilot's answer, as of the last answer from the server (the chip's badge). */
  private waitingCount = 0;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly account: Account) {}

  /** Friends are for signed-in pilot accounts. */
  get available(): boolean {
    return this.account.enabled && this.account.signedIn;
  }

  /** Requests waiting for an answer (0 when signed out). */
  get waiting(): number {
    return this.available ? this.waitingCount : 0;
  }

  /** Called when `waiting` may have changed. */
  onChange(fn: () => void): void {
    this.listeners.add(fn);
  }

  private async call(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<FriendsResult> {
    const r = await this.account.friendsCall(method, path, body);
    if (!r.ok) return r;
    const result = r.body.result === 'sent' || r.body.result === 'accepted' ? r.body.result : undefined;
    const view = readFriendsView(r.body);
    const waiting = view.friends.filter((f) => f.state === 'pending-in').length;
    if (waiting !== this.waitingCount) {
      this.waitingCount = waiting;
      for (const fn of this.listeners) fn();
    }
    this.noteList(view);
    return { ok: true, view, ...(result ? { result } : {}) };
  }

  list(): Promise<FriendsResult> {
    return this.call('GET', '/api/friends');
  }

  /** Ask a pilot by their exact name. */
  request(name: string): Promise<FriendsResult> {
    return this.call('POST', '/api/friends/request', { name: name.normalize('NFC').replace(/\s+/g, ' ').trim() });
  }

  answer(id: string, accept: boolean): Promise<FriendsResult> {
    return this.call('POST', '/api/friends/answer', { id, accept });
  }

  /** End a friendship, withdraw a request, or drop one sent to you. */
  remove(id: string): Promise<FriendsResult> {
    return this.call('POST', '/api/friends/remove', { id });
  }

  /** A block between two pilot accounts, by account id (panel) or by name (a lobby seat). */
  block(who: { id: string } | { name: string }): Promise<FriendsResult> {
    return this.call('POST', '/api/friends/block', who);
  }

  unblock(who: { id: string } | { name: string }): Promise<FriendsResult> {
    return this.call('POST', '/api/friends/unblock', who);
  }

  setRequests(requests: 'everyone' | 'nobody'): Promise<FriendsResult> {
    return this.setSettings({ requests });
  }

  /** Issue #124: change any of the privacy switches. */
  setSettings(patch: Partial<SocialSettings>): Promise<FriendsResult> {
    return this.call('POST', '/api/friends/settings', patch);
  }

  // ---------------------------------------------------------------- presence (issue #124)

  /** Friends' presence from the garage socket (account id → entry); a friend not in it is offline. */
  readonly presence = new Map<string, PresenceEntry>();
  /** Accepted friends in the last list from the server (the garage socket stays open while there are any). */
  friendCount = 0;
  /** Issue #125: the accepted friends in the last list (the results screen's Party up finds them by name). */
  accepted: { id: string; name: string }[] = [];
  private readonly presenceListeners = new Set<() => void>();
  private readonly listListeners = new Set<() => void>();

  /** Called when friends' presence changed. */
  onPresence(fn: () => void): void {
    this.presenceListeners.add(fn);
  }

  /** Called after every list the server sent (any friends call that went through). */
  onList(fn: () => void): void {
    this.listListeners.add(fn);
  }

  /** A `presence` batch (null: the socket went, everyone is unknown again). → ids not on the last list (a friendship made elsewhere: read the list again). */
  applyPresence(entries: PresenceEntry[] | null): string[] {
    const unknown: string[] = [];
    if (!entries) this.presence.clear();
    else {
      for (const e of entries) {
        if (e[1] === 'offline') this.presence.delete(e[0]);
        else this.presence.set(e[0], e);
        if (e[1] !== 'offline' && !this.knownIds.has(e[0])) unknown.push(e[0]);
      }
    }
    for (const fn of this.presenceListeners) fn();
    return unknown;
  }

  /** Accepted friends' ids in the last list. */
  private knownIds = new Set<string>();

  private noteList(view: FriendsView): void {
    const accepted = view.friends.filter((f) => f.state === 'accepted');
    this.friendCount = accepted.length;
    this.accepted = accepted.map((f) => ({ id: f.id, name: f.name }));
    this.knownIds = new Set(accepted.map((f) => f.id));
    for (const fn of this.listListeners) fn();
  }
}
