// Party invites (issue #125, parties 6/6 of #27 / #36): a friend invited to a party, or a friend
// asking to join one, as pure rules with the clock passed in, like party.ts. The server keeps one
// InviteBook in memory (nothing about an invite is ever written to disk) and the browser uses the
// constants to count a toast down.
//
// Rules (the design on #27, 3.6 and 3.9; owner decisions on #125):
//   - An invite (or an Ask to join, to the party's leader) lives INVITE_TTL_MS (60 s). It is
//     answered once: accepted or declined. Past its time it reads "expired", whether or not the
//     server's sweep has taken it out yet.
//   - Withdrawn at once when its party starts a match, fills or ends (the toast changes live).
//   - Limits per sender: one invite per target per INVITE_TARGET_GAP_MS (30 s), one Ask to join per
//     target per ASK_TARGET_GAP_MS (a minute), INVITES_PER_MINUTE (20) in all. A refusal says so.
//   - DECLINES_TO_MUTE (3) declines from one sender within an hour mute that sender for that
//     target for DECLINE_MUTE_MS (an hour): their invites are dropped silently.
//   - The social gate (inviteGate): an invite reaches only an online friend (mutual, blocked
//     neither way) whose "who can invite you" switch is Friends. Anything else is dropped
//     silently: the sender sees "Invite sent" either way, so a block or the switch never shows.
//   - Pilots are told apart by their party key (the account: invites are for account pilots).

/** How long an invite or an Ask to join lives. */
export const INVITE_TTL_MS = 60_000;
/** One invite per sender per target this often. */
export const INVITE_TARGET_GAP_MS = 30_000;
/** One Ask to join per sender per target this often. */
export const ASK_TARGET_GAP_MS = 60_000;
/** Invites and asks per sender per minute. */
export const INVITES_PER_MINUTE = 20;
/** Declines from one sender to one target within DECLINE_WINDOW_MS that mute the sender for that target. */
export const DECLINES_TO_MUTE = 3;
export const DECLINE_WINDOW_MS = 3_600_000;
export const DECLINE_MUTE_MS = 3_600_000;
const MINUTE_MS = 60_000;

/** An invite to a party ('invite', to the friend) or a request to join one ('ask', to its leader). */
export type InviteKind = 'invite' | 'ask';

export interface PartyInvite<P> {
  id: number;
  kind: InviteKind;
  /** The sender's key, and their name as the target sees it. */
  from: string;
  fromName: string;
  /** The target's key. */
  to: string;
  party: P;
  at: number;
  expires: number;
}

export type InviteSend<P> = { kind: 'sent'; invite: PartyInvite<P> } | { kind: 'duplicate'; invite: PartyInvite<P> } | { kind: 'dropped' } | { kind: 'limited'; error: string };
export type InviteAnswer<P> = { kind: 'accepted'; invite: PartyInvite<P> } | { kind: 'declined'; invite: PartyInvite<P>; muted: boolean } | { kind: 'gone'; why: 'expired' };

/** What the gate knows about a sender and a target (the server reads it from the friend graphs). */
export interface InviteFacts {
  /** Accepted friends on both sides (the graphs leave out blocked pilots). */
  mutual: boolean;
  /** Either side blocked the other. */
  blocked: boolean;
  /** The target's "who can invite you to a party" switch. */
  invites: 'friends' | 'nobody';
  /** The target has a garage socket to show the toast on. */
  online: boolean;
}

/** Whether an invite reaches its target, or is dropped silently. */
export function inviteGate(f: InviteFacts): 'deliver' | 'drop' {
  return f.mutual && !f.blocked && f.invites === 'friends' && f.online ? 'deliver' : 'drop';
}

/** Every live invite and ask, and the limits' memory (sends, declines, mutes). */
export class InviteBook<P> {
  private readonly list: PartyInvite<P>[] = [];
  private nextId = 1;
  /** Send times per sender (last minute). */
  private readonly sends = new Map<string, number[]>();
  /** Last send per `kind sender target`. */
  private readonly lastTo = new Map<string, number>();
  /** Decline times per `sender target` (last hour), and mutes until when. */
  private readonly declines = new Map<string, number[]>();
  private readonly mutes = new Map<string, number>();

  /** Live invites to a party (the server sends each target a withdrawal). */
  live(party: P): PartyInvite<P>[] {
    return this.list.filter((i) => i.party === party);
  }

  /** Why the sender's limits refuse this send now, or null. Counts nothing (a caller can ask before making a party for it). */
  refusal(kind: InviteKind, from: string, to: string, now: number): string | null {
    const last = this.lastTo.get(`${kind} ${from} ${to}`);
    if (last !== undefined && now - last < (kind === 'ask' ? ASK_TARGET_GAP_MS : INVITE_TARGET_GAP_MS)) return kind === 'ask' ? 'You asked a moment ago — wait a minute before asking again' : 'Wait a few seconds before inviting that pilot again';
    const sent = (this.sends.get(from) ?? []).filter((t) => now - t < MINUTE_MS);
    if (sent.length >= INVITES_PER_MINUTE) return `You sent ${INVITES_PER_MINUTE} invites in the last minute — wait a moment`;
    return null;
  }

  /**
   * Send an invite or an ask. `deliver` false (or no party): the gate dropped it; it still counts
   * against the sender's limits (so a dropped one and a delivered one look the same to them) → 'dropped'.
   */
  send(o: { kind: InviteKind; from: string; fromName: string; to: string; party: P | null }, now: number, deliver = true): InviteSend<P> {
    const error = this.refusal(o.kind, o.from, o.to, now);
    if (error) return { kind: 'limited', error };
    const pair = `${o.from} ${o.to}`;
    const sent = (this.sends.get(o.from) ?? []).filter((t) => now - t < MINUTE_MS);
    sent.push(now);
    this.trim(this.sends);
    this.sends.set(o.from, sent);
    this.trim(this.lastTo);
    this.lastTo.set(`${o.kind} ${pair}`, now);
    const muted = this.mutes.get(pair);
    if (muted !== undefined && now < muted) return { kind: 'dropped' };
    if (!deliver || o.party === null) return { kind: 'dropped' };
    const same = this.list.find((i) => i.party === o.party && i.to === o.to && i.kind === o.kind && now < i.expires);
    if (same) return { kind: 'duplicate', invite: same };
    const party = o.party;
    const invite: PartyInvite<P> = { id: this.nextId++, kind: o.kind, from: o.from, fromName: o.fromName, to: o.to, party, at: now, expires: now + INVITE_TTL_MS };
    this.list.push(invite);
    return { kind: 'sent', invite };
  }

  /** The target answers. Anything not live for them (unknown, answered, withdrawn, past its time) reads as expired. */
  answer(id: number, by: string, accept: boolean, now: number): InviteAnswer<P> {
    const i = this.list.findIndex((x) => x.id === id && x.to === by);
    const invite = i >= 0 ? this.list[i]! : undefined;
    if (!invite) return { kind: 'gone', why: 'expired' };
    this.list.splice(i, 1);
    if (now >= invite.expires) return { kind: 'gone', why: 'expired' };
    if (accept) return { kind: 'accepted', invite };
    const pair = `${invite.from} ${invite.to}`;
    const times = (this.declines.get(pair) ?? []).filter((t) => now - t < DECLINE_WINDOW_MS);
    times.push(now);
    this.trim(this.declines);
    this.declines.set(pair, times);
    const muted = times.length >= DECLINES_TO_MUTE;
    if (muted) {
      this.declines.delete(pair);
      this.trim(this.mutes);
      this.mutes.set(pair, now + DECLINE_MUTE_MS);
    }
    return { kind: 'declined', invite, muted };
  }

  /** Take out the invites whose time is up → them (the server tells each target "Invite expired"). */
  expire(now: number): PartyInvite<P>[] {
    const out = this.list.filter((i) => now >= i.expires);
    if (out.length) for (const i of out) this.list.splice(this.list.indexOf(i), 1);
    return out;
  }

  /** Take out every live invite to a party (it filled or ended), or only those of one kind (it started a match: invites, not asks) → them. */
  withdraw(party: P, kind?: InviteKind): PartyInvite<P>[] {
    const out = this.live(party).filter((i) => !kind || i.kind === kind);
    for (const i of out) this.list.splice(this.list.indexOf(i), 1);
    return out;
  }

  /** Memory only, bounded: past 10,000 entries a map is forgotten wholesale (as PartyDesk's hourly counts). */
  private trim(m: Map<string, unknown>): void {
    if (m.size > 10_000) m.clear();
  }
}
