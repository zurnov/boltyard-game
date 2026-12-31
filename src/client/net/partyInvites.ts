// Party invites in the browser (issue #125, parties 6/6): what the toasts show, the hidden-tab
// title badge, and which teammates on a results screen get a "Party up" icon. Pure (no DOM): the
// toasts' view (ui/common/InviteToasts.ts) draws InviteTray.view(); Game feeds it the garage
// socket's partyInvite / partyInviteGone messages and sets document.title from inviteTitle.
//
// A toast is live while its 60 s run (counted down here from `expires`, the server's ms left); then,
// or when the server says it is over (expired, the party started a match, filled or ended), it
// reads why for OVER_SHOW_MS and goes. Accepted in a battle, it waits ("You join Ana's party when
// this battle ends") until the party view comes (settle). Answered or dismissed: gone at once.

import { pilotKey, type InviteGoneWhy } from '../../shared/net/protocol';
import type { Team } from '../../shared/types';

/** How long a toast that is over (expired, withdrawn) stays to say why. */
export const OVER_SHOW_MS = 4000;
/** Toasts shown at once (the oldest goes first). */
export const MAX_TOASTS = 4;

export interface InviteMessage {
  id: number;
  kind: 'invite' | 'ask';
  from: string;
  size: number;
  max: number;
  /** ms left when it was sent. */
  expires: number;
}

/** One toast as drawn: 'live' (Join / Dismiss, or Accept / Decline for an ask), 'over' (why), 'waiting' (accepted in a battle). */
export interface ToastView {
  id: number;
  kind: 'invite' | 'ask';
  state: 'live' | 'over' | 'waiting';
  text: string;
  /** Whole seconds left while live. */
  seconds: number;
}

interface Toast extends InviteMessage {
  deadline: number;
  /** When the server said it is over, and why (null: not yet). */
  over: { at: number; why: InviteGoneWhy } | null;
}

const liveText = (t: InviteMessage): string => (t.kind === 'ask' ? `${t.from} asks to join your party (${t.size}/${t.max})` : `${t.from} invites you to their party (${t.size}/${t.max})`);

function overText(t: InviteMessage, why: InviteGoneWhy): string {
  switch (why) {
    case 'expired':
      return t.kind === 'ask' ? `${t.from}'s request expired` : 'Invite expired';
    case 'started':
      return `${t.from}'s party started a match`;
    case 'full':
      return t.kind === 'ask' ? 'Your party is full' : `${t.from}'s party is full`;
    case 'ended':
      return `${t.from}'s party ended`;
    case 'queued':
      return `You join ${t.from}'s party when this battle ends`;
  }
}

export class InviteTray {
  private list: Toast[] = [];

  add(m: InviteMessage, now: number): void {
    this.list = this.list.filter((t) => t.id !== m.id);
    this.list.push({ ...m, deadline: now + m.expires, over: null });
    if (this.list.length > MAX_TOASTS) this.list.splice(0, this.list.length - MAX_TOASTS);
  }

  /** The server says this invite is over. */
  gone(id: number, why: InviteGoneWhy, now: number): void {
    const t = this.list.find((x) => x.id === id);
    if (t) t.over = { at: now, why };
  }

  /** Answered (Join, Accept, Decline) or dismissed: it goes → whether it was there and still live. */
  answered(id: number): boolean {
    const t = this.list.find((x) => x.id === id);
    this.list = this.list.filter((x) => x.id !== id);
    return !!t && !t.over;
  }

  /** The party view came: a toast waiting for the battle's end is done. */
  settle(): void {
    this.list = this.list.filter((t) => t.over?.why !== 'queued');
  }

  private timedOut(t: Toast, now: number): boolean {
    return !t.over && now >= t.deadline;
  }

  /** The toasts at `now`: past their deadline they read expired; over ones go after OVER_SHOW_MS. */
  view(now: number): ToastView[] {
    for (const t of this.list) if (this.timedOut(t, now)) t.over = { at: t.deadline, why: 'expired' };
    this.list = this.list.filter((t) => !t.over || t.over.why === 'queued' || now - t.over.at < OVER_SHOW_MS);
    return this.list.map((t) => {
      if (!t.over) return { id: t.id, kind: t.kind, state: 'live', text: liveText(t), seconds: Math.max(0, Math.ceil((t.deadline - now) / 1000)) };
      return { id: t.id, kind: t.kind, state: t.over.why === 'queued' ? 'waiting' : 'over', text: overText(t, t.over.why), seconds: 0 };
    });
  }
}

/** The tab's title while invites wait unseen in a hidden tab ("(1) Party invite · BOLTYARD"). */
export function inviteTitle(base: string, unseen: number): string {
  if (unseen <= 0) return base;
  return `(${unseen}) Party invite${unseen === 1 ? '' : 's'} · ${base}`;
}

/** A results row as Party up needs it. */
export interface PartyUpRow {
  id: number;
  name: string;
  team: Team;
  isMe: boolean;
  bot: boolean;
  /** Flown by a signed-in pilot account (account names are unique; a guest cannot take one). */
  verified?: boolean;
}

/**
 * Teammates who get a "Party up" icon: signed-in pilots on your team who are your friends (by
 * name, any capitals) and not in your party already (`partyNames`). Non-friend teammates get none
 * (owner call: later, opt-in by both).
 */
export function partyUpTargets(rows: readonly PartyUpRow[], myTeam: Team, friends: readonly { id: string; name: string }[], partyNames: readonly string[]): { row: number; account: string; name: string }[] {
  const byName = new Map(friends.map((f) => [pilotKey(f.name), f]));
  const inParty = new Set(partyNames.map(pilotKey));
  const out: { row: number; account: string; name: string }[] = [];
  for (const r of rows) {
    if (r.isMe || r.bot || !r.verified || r.team !== myTeam) continue;
    const f = byName.get(pilotKey(r.name));
    if (f && !inParty.has(pilotKey(r.name))) out.push({ row: r.id, account: f.id, name: f.name });
  }
  return out;
}
