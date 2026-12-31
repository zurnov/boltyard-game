// Parties on the server (issue #120, parties 1/6 of #27): the party sockets' requests, checked
// and carried out on the pure model (src/shared/net/party.ts). GameServer owns one PartyDesk and
// passes it what arrives on a party socket (`hello` with `idle`, state 'idle').
//
// Memory only: parties, their codes, members and party chat are never written to disk, and a
// restart ends every party. The log gets counts, never names or codes ("[party P7] formed (2)").
// Party chat is kept (the last REPORT_CHAT_LINES lines, in memory, and only where reports are
// kept) for one reason: a report about a party member carries it to reports.jsonl.
//
// Limits:
//   - making a party and making a new code (both hand out an invite): PARTY_INVITES_PER_HOUR per
//     pilot (account, or guest party token: a new socket does not reset it) and
//     PARTY_INVITES_PER_ADDRESS_HOUR per address (a guest who drops the token), memory only
//   - join, leave, kick, promote: the socket's lobby command allowance (10/s, burst 20)
//   - wrong codes: counted with the room-code guesses (MAX_BAD_ROOM_CODES) per socket, and per
//     address within an hour (memory only), then the socket is let go
//   - chat: the chat allowance (1 line per 1.5 s, burst 3), the text filter, CHAT=off
//   - party size: PARTY_MAX; live parties: as many as MAX_IDLE party sockets allow
// Guests are told apart by a party token (96 random bits) handed out once and kept in the tab's
// sessionStorage; only its hash is held here, so a kicked guest who reconnects is still known.
//
// Drops and tabs (issue #122): a member whose socket goes stays in the party, away, for
// PARTY_AWAY_GRACE_MS (5 minutes), and a party socket that says hello as them (by account, or by
// the guest party token) is re-attached with their place and leadership. A leader away
// PARTY_LEADER_AWAY_MS (60 s, counted from when they were last heard) passes the lead on
// (update(), each server tick). One party socket per pilot: a newer one takes the party over and
// the older one is told PARTY_MOVED_MESSAGE and closed with SEAT_REPLACED_CLOSE (4000, never
// retried). Every hello is answered with the server's boot id, so a page that comes back to a
// restarted server can say its party ended with the restart (parties are memory only).
//
// Invites and joining a friend (issue #125; rules in partyInvite.ts and presence.ts), for account
// pilots, on the friend graphs PresenceDesk keeps (PartySocial):
//   - Invite: to a friend's garage socket, a toast for INVITE_TTL_MS (60 s); inviting with no party
//     makes one (counted as making a party). Dropped silently (the sender still hears `inviteSent`)
//     unless the target is an online friend, blocked neither way, whose invite switch is Friends.
//     Withdrawn when the party fills, starts a match (its leader flies in one) or ends.
//   - Ask to join: a friend's invite-only party; the toast goes to its leader.
//   - Join (joinFriend): a friend whose presence shows Join: into their party (made for them, with
//     them leading, when they are alone in the garage), never past Invite only, a full party or a
//     member who blocked the joiner either way (a code still works). Then, if the party's leader is
//     in a room, the joiner is called into it (`partyQueue`: their online panel's `quick` follows
//     the party in, a running match through #25's backfill).
//   - Accepting (or being let in) while flying in an online battle waits for its end.
//   - Memory only, like every party: invites, asks and declines are never written to disk.

import { createHash, randomBytes } from 'node:crypto';
import { PARTY_AWAY_GRACE_MS, PARTY_MAX, PartyBook, type Party, type PartyMemberStatus, type PartyPilot, type PartyRefusal } from '../src/shared/net/party';
import { InviteBook, inviteGate, type PartyInvite } from '../src/shared/net/partyInvite';
import type { Presence } from '../src/shared/net/presence';
import { queueBlocker } from '../src/shared/net/partyQueue';
import { cleanChat, PARTY_MOVED_MESSAGE, PARTY_TOKEN_RE, pilotKey, type PartyCommand, type PartyQueueKind, type ReportReason } from '../src/shared/net/protocol';
import type { Client } from './Client';
import { REPORT_CHAT_LINES, type ChatLine, type ReportPilot, type ReportRecord } from './moderation';
import type { TextFilter } from './textFilter';

/** Parties made plus new codes, per pilot per hour (#27's "caps and rate limits": party create 10 an hour). */
export const PARTY_INVITES_PER_HOUR = 10;
/** The same, per address (friends behind one router share it; a guest who drops the token is held here). */
export const PARTY_INVITES_PER_ADDRESS_HOUR = 30;
const HOUR_MS = 3600_000;
/** What party members hear when the server starts draining for an update (issue #122; parties end with the restart). */
export const DRAIN_PARTY_NOTICE = 'The server will restart for an update soon: your party will end then';
const INVITE_LIMIT_MESSAGE = `You can make ${PARTY_INVITES_PER_HOUR} parties or new codes an hour — use the code you have`;

/** Events per key within the last hour (memory only; forgotten wholesale past 10,000 keys). */
class HourlyCount {
  private readonly times = new Map<string, number[]>();
  /** Count one more for `key` if it has had fewer than `max` this hour → whether it was counted. */
  take(key: string, now: number, max: number): boolean {
    const recent = this.recent(key, now);
    if (recent.length >= max) return false;
    recent.push(now);
    return true;
  }
  /** Count one more for `key` whatever → how many it has had this hour, this one included. */
  add(key: string, now: number): number {
    const recent = this.recent(key, now);
    recent.push(now);
    return recent.length;
  }
  private recent(key: string, now: number): number[] {
    const recent = (this.times.get(key) ?? []).filter((t) => now - t < HOUR_MS);
    if (this.times.size > 10_000) this.times.clear();
    this.times.set(key, recent);
    return recent;
  }
}

export interface PartyDeskOptions {
  log: (s: string) => void;
  /** The name and chat filter in force. */
  filter: () => TextFilter;
  chatOff: boolean;
  /** Where reports go (null: no moderation folder; reports are only logged). */
  report: ((r: ReportRecord) => void) | null;
  /** Wall clock (reports, chat lines). */
  clock: () => number;
  /** Wrong room / party codes allowed per socket and per address. */
  maxBadCodes: number;
  /** A refusal that lets the socket go (GameServer.refuse). */
  refuse: (c: Client, code: string, message: string, now: number, closeCode: number) => void;
  /** Issue #122: let an older party socket go, its party taken over by a newer one (close 4000). */
  replace: (c: Client, now: number) => void;
  /** Issue #121: the play socket (online panel) of the pilot with this party key, if one is open. */
  play?: (key: string) => Client | undefined;
  /** Issue #125: the friend graphs (PresenceDesk): who may invite, ask or Join whom. Unset: no invites. */
  social?: PartySocial;
}

/** Issue #125: what invites and Join ask of the friend graphs (by account id). */
export interface PartySocial {
  /** Friends on both sides (never with a block between them). */
  mutual(a: string, b: string): boolean;
  /** Either blocked the other. */
  blocked(a: string, b: string): boolean;
  /** The pilot's "who can invite you" switch. */
  invites(id: string): 'friends' | 'nobody';
  /** The friend's presence as `viewer` may see it (null: not friends both ways). */
  seen(viewer: string, friend: string): Presence | null;
}

/** Issue #125: a signed-in pilot's party key, and the account id in a party key (null: a guest). */
const accountKey = (account: string): string => `a:${account}`;
const accountOf = (key: string): string | null => (key.startsWith('a:') ? key.slice(2) : null);
/** The `denied` code for a party refusal. */
const refusalCode = (code: PartyRefusal): string => (code === 'full' ? 'party-full' : code === 'kicked' ? 'party-kicked' : 'party');
const JOIN_REFUSED = 'That pilot\'s party cannot be joined right now';

/** Issue #121: a socket's pilot in a party of two or more: whether they lead it, and the leader's name. */
export interface PartyMembership {
  party: Party;
  member: number;
  leader: boolean;
  leaderName: string;
}

const sha = (s: string): string => createHash('sha256').update(s, 'utf8').digest('base64url');

export class PartyDesk {
  private readonly book: PartyBook;
  /** Each party's sockets, by member id. */
  private readonly sockets = new Map<Party, Map<number, Client>>();
  /** Parties that have had two members (they are logged as formed and, at the end, disbanded). */
  private readonly formed = new WeakSet<Party>();
  /** Each party's last chat lines, as typed (only where reports are kept). */
  private readonly chatLines = new WeakMap<Party, ChatLine[]>();
  /** Wrong codes per address, parties and new codes per pilot and per address (memory only). */
  private readonly badCodes = new HourlyCount();
  private readonly invitesByPilot = new HourlyCount();
  private readonly invitesByAddress = new HourlyCount();
  /** Issue #122: each pilot's party socket, by party key (one per pilot: a newer one takes over). */
  private readonly byKey = new Map<string, Client>();
  /** Issue #122: this run's id, sent with every hello (a page that sees a new one knows the server restarted). */
  readonly boot = randomBytes(9).toString('base64url');
  /** Issue #121: the last view each party socket got (refresh sends only changes). */
  private readonly lastView = new WeakMap<Client, string>();
  /** Issue #125: live invites and asks, and their limits. */
  private readonly invites = new InviteBook<Party>();
  /** Issue #125: invites accepted (and asks let in) while the pilot flies in an online battle: they join at its end. By party key. */
  private readonly queuedJoins = new Map<string, { party: Party; invite: PartyInvite<Party> }>();
  /** Issue #125: parties whose leader flies in an online battle (the start withdraws the invites out then). */
  private readonly playing = new WeakSet<Party>();

  constructor(
    private readonly opts: PartyDeskOptions,
    random: () => number,
  ) {
    this.book = new PartyBook(random);
  }

  /** Live parties (for /status). */
  get size(): number {
    return this.book.size;
  }

  /**
   * A party socket said hello: how its pilot is known. A signed-in pilot by account; a guest by
   * the party token their tab kept (a malformed one is ignored: a fresh one comes with their
   * first party).
   */
  hello(c: Client, token: unknown, now: number): void {
    this.identify(c, token);
    if (c.partyKey) {
      // Issue #122: this pilot's older party socket (another tab, a duplicated tab, a socket the
      // server has not noticed is dead yet) gives way; then the pilot is re-attached to their party.
      const older = this.byKey.get(c.partyKey);
      this.byKey.set(c.partyKey, c);
      if (older && older !== c) this.takeOver(older, now);
      const found = this.book.find(c.partyKey);
      if (found) return this.reattach(c, found.party, found.member);
    }
    c.send({ t: 'party', view: null, boot: this.boot });
  }

  /**
   * How a socket's pilot is known to the parties: the account, or the guest's party token. Issue
   * #121: a play socket (the online panel's) says so too, so the server knows which party member
   * queues and whom to seat with them.
   */
  identify(c: Client, token: unknown): void {
    if (c.join?.accountId) c.partyKey = accountKey(c.join.accountId);
    else if (typeof token === 'string' && PARTY_TOKEN_RE.test(token)) c.partyKey = `g:${sha(token)}`;
  }

  /** Issue #122: the older socket of a pilot whose newer one said hello: told why, out of the party (not away), and let go with 4000. */
  private takeOver(older: Client, now: number): void {
    const party = older.party;
    if (party && older.partyMember !== null) this.sockets.get(party)?.delete(older.partyMember);
    older.party = null;
    older.partyMember = null;
    older.send({ t: 'party', view: null, why: PARTY_MOVED_MESSAGE });
    this.opts.replace(older, now);
  }

  /** Issue #122: a pilot back on a new socket takes their place again (and the lead, if they still have it). */
  private reattach(c: Client, party: Party, member: number): void {
    const m = party.members.find((x) => x.id === member)!;
    const wasAway = m.awaySince !== null;
    this.seat(c, party, member);
    party.setBack(member);
    if (wasAway) this.tell(party, `${m.name} is back.`, c);
    this.sendViews(party, c, undefined, true);
  }

  /** Issue #122: each server tick: the away rules (graceStep) for every party, and who is told. */
  update(now: number): void {
    for (const ev of this.book.sweep(now)) {
      const party = ev.party;
      if (ev.ended) {
        this.sockets.delete(party);
        if (this.formed.has(party)) this.opts.log(`[party ${party.id}] disbanded`);
        this.withdraw(party, 'ended');
        continue;
      }
      for (const r of ev.removed) this.tell(party, `${r.name} was away too long and left the party.`);
      if (ev.promoted !== null) {
        const lead = this.sockets.get(party)?.get(ev.promoted);
        const newName = party.nameOf(ev.promoted) ?? 'A pilot';
        const old = party.nameOf(ev.previousLeader);
        this.tell(party, old ? `${old} is away, so ${newName} leads the party now.` : `${newName} leads the party now.`, lead);
        lead?.send({ t: 'sys', text: old ? `${old} is away. You lead the party now.` : 'You lead the party now.' });
      }
      this.sendViews(party);
    }
    // Issue #125: invites whose 60 s are up, and accepts that waited for a battle's end.
    for (const inv of this.invites.expire(now)) this.byKey.get(inv.to)?.send({ t: 'partyInviteGone', id: inv.id, why: 'expired' });
    if (this.queuedJoins.size) this.joinQueued();
  }

  /** Issue #122: the server starts draining for an update: party members are told their party ends with the restart. */
  drain(): void {
    for (const socks of this.sockets.values()) for (const s of socks.values()) s.send({ t: 'sys', text: DRAIN_PARTY_NOTICE });
  }

  // ---------------------------------------------------------------- queueing (issue #121)

  /**
   * The party a socket's pilot is in when it has two members or more (a party of one queues as a
   * solo player), with whether they lead it and the leader's name. A member who is away (#122) is
   * still in the party: they cannot queue alone either.
   */
  memberOf(c: Client): PartyMembership | null {
    const found = c.partyKey ? this.book.find(c.partyKey) : undefined;
    if (!found || found.party.members.length < 2) return null;
    const { party, member } = found;
    return { party, member, leader: member === party.leader, leaderName: party.nameOf(party.leader) ?? 'Your party leader' };
  }

  /** The party's members' keys, the leader first. */
  keys(party: Party): string[] {
    return [...party.members].sort((a, b) => (a.id === party.leader ? -1 : b.id === party.leader ? 1 : 0)).map((m) => m.key);
  }

  /** Why the leader cannot queue the party yet ("Waiting for Bo (Practice)", "… (Away)"), or null. */
  blocker(party: Party): string | null {
    return queueBlocker(party.view(party.leader, (m) => this.status(party, m)));
  }

  /**
   * The leader queues the party: every other member is told (a party line and `partyQueue`). A
   * member whose online panel is closed opens it and sends `quick` to be seated with the party;
   * one at the room list (a results screen, the panel open) is seated without a word.
   */
  call(party: Party, kind: PartyQueueKind): void {
    const lead = party.members.find((m) => m.id === party.leader);
    const by = lead?.name ?? 'Your party leader';
    const what = kind === 'quick' ? 'finding a quick play match' : kind === 'create' ? 'opening a lobby' : 'joining a room';
    for (const [member, s] of this.sockets.get(party) ?? []) {
      if (member === party.leader) continue;
      s.send({ t: 'sys', text: `${by} is ${what} for the party…` });
      s.send({ t: 'partyQueue', by, kind });
    }
  }

  /** Each member's view again where it changed (their Ready, or where they are: lobby, battle…). GameServer calls it about once a second. */
  refresh(): void {
    for (const party of this.sockets.keys()) {
      this.withdrawIfDone(party);
      this.sendViews(party, undefined, undefined, false, true);
    }
  }

  /**
   * A member's Ready and state: from their party socket (Ready, Practice) and their play socket
   * (lobby, battle). Issue #152: a lobby whose match is already starting is a battle (as presence
   * reads it): a lobby no longer holds the leader, a battle does.
   */
  private status(party: Party, member: number): PartyMemberStatus {
    const s = this.sockets.get(party)?.get(member);
    const key = party.members.find((m) => m.id === member)?.key;
    const play = key ? this.opts.play?.(key) : undefined;
    const starting = play?.state === 'lobby' && !!play.room && play.room.state !== 'lobby';
    const state = play?.state === 'match' || starting ? 'battle' : play?.state === 'lobby' ? 'lobby' : s?.partyPractice ? 'practice' : 'garage';
    return { ready: s?.partyReady ?? true, state };
  }

  private ready(c: Client, ready: boolean, practice: boolean): void {
    const party = c.party;
    if (!party) return this.deny(c, 'party', 'You are not in a party');
    c.partyReady = ready;
    c.partyPractice = practice;
    this.sendViews(party, undefined, undefined, false, true);
  }

  command(c: Client, m: PartyCommand, now: number): void {
    if (!c.join) return;
    switch (m.op) {
      case 'create':
        return this.create(c, now);
      case 'code':
        return this.renew(c, now);
      case 'chat':
        return this.chat(c, m.text, now);
    }
    if (!c.lobbyBucket.take(now)) return this.deny(c, 'too-fast', 'Slow down a little');
    switch (m.op) {
      case 'join':
        return this.join(c, m.code, now);
      case 'leave':
        if (!c.party) return this.deny(c, 'party', 'You are not in a party');
        this.leave(c, 'left');
        c.send({ t: 'party', view: null, why: 'You left the party' });
        return;
      case 'kick':
        return this.kick(c, m.member);
      case 'promote':
        return this.promote(c, m.member);
      case 'ready':
        return this.ready(c, m.ready, m.practice);
      case 'invite':
        return this.invite(c, m.account, now);
      case 'ask':
        return this.ask(c, m.account, now);
      case 'joinFriend':
        return this.joinFriend(c, m.account, now);
      case 'answer':
        return this.answer(c, m.invite, m.accept, now);
      case 'open':
        return this.setOpen(c, m.open);
    }
  }

  /**
   * The socket went (issue #122): its pilot stays in the party, away since `awaySince` (when they
   * were last heard, for a socket dropped as silent), for PARTY_AWAY_GRACE_MS. `leave`: taken out
   * at once instead (a banned pilot).
   */
  gone(c: Client, awaySince: number, leave = false): void {
    if (c.partyKey && this.byKey.get(c.partyKey) === c) this.byKey.delete(c.partyKey);
    const party = c.party;
    const member = c.partyMember;
    if (!party || member === null) return;
    if (leave) return this.leave(c, 'left');
    c.party = null;
    c.partyMember = null;
    this.sockets.get(party)?.delete(member);
    party.setAway(member, awaySince);
    const name = party.nameOf(member) ?? 'A pilot';
    this.tell(party, `${name} lost the connection. Their place is kept for ${PARTY_AWAY_GRACE_MS / 60_000} minutes.`);
    this.sendViews(party);
  }

  // ---------------------------------------------------------------- membership

  /** Who this socket is to the party model; a guest without a token gets one now (sent with the view). */
  private pilot(c: Client): { pilot: PartyPilot; token?: string } {
    let token: string | undefined;
    if (!c.partyKey) {
      token = randomBytes(12).toString('base64url');
      c.partyKey = `g:${sha(token)}`;
      this.byKey.set(c.partyKey, c);
    }
    const j = c.join!;
    return { pilot: { key: c.partyKey, name: j.name, ...(j.verified !== undefined ? { verified: j.verified } : {}) }, ...(token ? { token } : {}) };
  }

  /** A refusal on the way: a guest token minted for it still goes to the guest (it is who they are from now on). */
  private refuseWithToken(c: Client, token: string | undefined, code: string, message: string): void {
    if (token) c.send({ t: 'party', view: c.party ? c.party.view(c.partyMember!) : null, token });
    this.deny(c, code, message);
  }

  private create(c: Client, now: number): void {
    const { pilot, token } = this.pilot(c);
    if (!this.takeInvite(c, now)) return this.refuseWithToken(c, token, 'party-limit', INVITE_LIMIT_MESSAGE);
    if (c.party) this.leave(c, 'left');
    const { party, member } = this.book.create(pilot);
    this.seat(c, party, member);
    this.sendViews(party, c, token);
  }

  private join(c: Client, raw: string, now: number): void {
    const { pilot, token } = this.pilot(c);
    const r = this.book.join(raw, pilot);
    if (!r.ok) {
      if (r.code === 'no-party') return this.wrongCode(c, r.error, now);
      return this.refuseWithToken(c, token, refusalCode(r.code), r.error);
    }
    if (c.party) this.leave(c, 'left');
    this.welcome(c, r.value.party, r.value.member, token);
  }

  /** A pilot is in the party now (by code, invite or Join): seated, logged as a count, the others told, everyone's view. */
  private welcome(c: Client, party: Party, member: number, token: string | undefined): void {
    this.seat(c, party, member);
    const n = party.members.length;
    if (!this.formed.has(party)) {
      this.formed.add(party);
      this.opts.log(`[party ${party.id}] formed (${n})`);
    } else this.opts.log(`[party ${party.id}] ${n} pilots`);
    this.tell(party, `${c.join!.name} joined the party.`, c);
    this.sendViews(party, c, token);
    this.withdrawIfDone(party);
  }

  private seat(c: Client, party: Party, member: number): void {
    c.party = party;
    c.partyMember = member;
    let socks = this.sockets.get(party);
    if (!socks) this.sockets.set(party, (socks = new Map()));
    socks.set(member, c);
  }

  /** Take this socket's pilot out of its party ('left' or 'kicked'); the others are told and get the new view. */
  private leave(c: Client, how: 'left' | 'kicked'): void {
    const party = c.party;
    const member = c.partyMember;
    c.party = null;
    c.partyMember = null;
    if (!party || member === null) return;
    this.sockets.get(party)?.delete(member);
    const { promoted, ended } = how === 'left' ? this.book.leave(party, member) : { promoted: null, ended: false };
    if (ended) {
      this.sockets.delete(party);
      if (this.formed.has(party)) this.opts.log(`[party ${party.id}] disbanded`);
      this.withdraw(party, 'ended');
      return;
    }
    const name = c.join?.name ?? 'A pilot';
    const said = how === 'kicked' ? `${name} was removed from the party.` : `${name} left the party.`;
    const lead = promoted !== null ? this.sockets.get(party)?.get(promoted) : undefined;
    this.tell(party, said, lead);
    lead?.send({ t: 'sys', text: `${said} You lead it now.` });
    this.sendViews(party);
  }

  private kick(c: Client, target: number): void {
    const party = c.party;
    if (!party) return this.deny(c, 'party', 'You are not in a party');
    const victim = this.sockets.get(party)?.get(target);
    const r = party.kick(c.partyMember!, target);
    if (!r.ok) return this.deny(c, 'party', r.error);
    if (!victim) return this.sendViews(party);
    this.leave(victim, 'kicked');
    victim.send({ t: 'party', view: null, why: 'The party leader removed you from the party' });
  }

  private promote(c: Client, target: number): void {
    const party = c.party;
    if (!party) return this.deny(c, 'party', 'You are not in a party');
    const r = party.promote(c.partyMember!, target);
    if (!r.ok) return this.deny(c, 'party', r.error);
    const lead = this.sockets.get(party)?.get(target);
    this.tell(party, `${lead?.join?.name ?? 'A pilot'} leads the party now.`, lead);
    lead?.send({ t: 'sys', text: 'You lead the party now.' });
    this.sendViews(party);
  }

  private renew(c: Client, now: number): void {
    const party = c.party;
    if (!party) return this.deny(c, 'party', 'You are not in a party');
    if (!this.takeInvite(c, now)) return this.deny(c, 'party-limit', INVITE_LIMIT_MESSAGE);
    const r = this.book.renewCode(party, c.partyMember!);
    if (!r.ok) return this.deny(c, 'party', r.error);
    this.tell(party, 'The party has a new code: old invite links no longer work.');
    this.sendViews(party);
  }

  // ---------------------------------------------------------------- invites and Join (issue #125)

  /** The signed-in pilot behind an invite, ask or Join, with the friend graphs; null (refused) for a guest. */
  private social(c: Client, account: string, guest: string): { me: string; social: PartySocial } | null {
    const me = c.join?.accountId;
    const social = this.opts.social;
    if (!me || !social || !c.partyKey) {
      this.deny(c, 'party', guest);
      return null;
    }
    if (account === me) {
      this.deny(c, 'party', 'That is you');
      return null;
    }
    return { me, social };
  }

  /** Whether any signed-in member of the party blocked this pilot account, or was blocked by it (Join, invites and asks all stop there; a code still works). */
  private blockedIn(account: string, party: Party): boolean {
    const social = this.opts.social;
    return !!social && party.members.some((m) => {
      const other = accountOf(m.key);
      return !!other && other !== account && social.blocked(account, other);
    });
  }

  /** Invite a friend (by account id) to this pilot's party, making one if they have none. */
  private invite(c: Client, account: string, now: number): void {
    const who = this.social(c, account, 'Sign in to invite friends to your party');
    if (!who) return;
    const { me, social } = who;
    const to = accountKey(account);
    if (c.party?.memberByKey(to)) return this.deny(c, 'party', 'That pilot is already in your party');
    if (c.party?.full) return this.deny(c, 'party-full', `Your party is full (${PARTY_MAX} pilots)`);
    // The limits first, so a refused invite leaves no party behind.
    const limit = this.invites.refusal('invite', c.partyKey!, to, now);
    if (limit) return this.deny(c, 'party-limit', limit);
    if (!c.party) {
      if (!this.takeInvite(c, now)) return this.deny(c, 'party-limit', INVITE_LIMIT_MESSAGE);
      const { party, member } = this.book.create(this.pilot(c).pilot);
      this.seat(c, party, member);
      this.sendViews(party, c);
    }
    const party = c.party!;
    // A pilot the leader kicked comes back only by the leader's own invite.
    const kicked = party.wasKicked(to) && c.partyMember !== party.leader;
    const deliver = !kicked && !this.blockedIn(account, party) && inviteGate({ mutual: social.mutual(me, account), blocked: social.blocked(me, account), invites: social.invites(account), online: this.byKey.has(to) }) === 'deliver';
    const r = this.invites.send({ kind: 'invite', from: c.partyKey!, fromName: c.join!.name, to, party }, now, deliver);
    if (r.kind === 'limited') return this.deny(c, 'party-limit', r.error);
    if (r.kind === 'sent') this.deliver(r.invite);
    c.send({ t: 'inviteSent', account });
  }

  /** Ask to join a friend's (invite-only) party: the toast goes to its leader. Dropped silently like an invite. */
  private ask(c: Client, account: string, now: number): void {
    const who = this.social(c, account, 'Sign in to join friends');
    if (!who) return;
    const { me, social } = who;
    const party = this.book.find(accountKey(account))?.party ?? null;
    if (party && party === c.party) return this.deny(c, 'party', 'You are in that party already');
    const visible = (social.seen(me, account)?.state ?? 'offline') !== 'offline';
    const deliver = !!party && this.byKey.has(party.leaderKey) && !party.full && !party.wasKicked(c.partyKey!) && visible && !social.blocked(me, account) && !this.blockedIn(me, party);
    const r = this.invites.send({ kind: 'ask', from: c.partyKey!, fromName: c.join!.name, to: party?.leaderKey ?? accountKey(account), party }, now, deliver);
    if (r.kind === 'limited') return this.deny(c, 'party-limit', r.error);
    if (r.kind === 'sent') this.deliver(r.invite);
    c.send({ t: 'inviteSent', account });
  }

  /** The toast on the target's garage socket. */
  private deliver(inv: PartyInvite<Party>): void {
    this.byKey.get(inv.to)?.send({ t: 'partyInvite', id: inv.id, kind: inv.kind, from: inv.fromName, size: inv.party.members.length, max: PARTY_MAX, expires: inv.expires - inv.at });
  }

  /** An invite answered by its target (or an ask, by the leader it went to). */
  private answer(c: Client, id: number, accept: boolean, now: number): void {
    if (!c.partyKey) return;
    const r = this.invites.answer(id, c.partyKey, accept, now);
    if (r.kind === 'gone') return c.send({ t: 'partyInviteGone', id, why: 'expired' });
    if (r.kind === 'declined') return;
    const inv = r.invite;
    if (inv.kind === 'invite') return this.letIn(c, inv);
    if (c.party !== inv.party || c.partyMember !== inv.party.leader) return this.deny(c, 'party', 'Only the party leader can let a pilot in');
    const asker = this.byKey.get(inv.from);
    if (!asker) return this.deny(c, 'party', `${inv.fromName} is not online any more`);
    this.letIn(asker, inv);
  }

  /** An accepted invite or ask: in now, or (flying in an online battle) once the battle ends. */
  private letIn(joiner: Client, inv: PartyInvite<Party>): void {
    const party = inv.party;
    if (!this.book.isLive(party)) {
      joiner.send({ t: 'partyInviteGone', id: inv.id, why: 'ended' });
      return this.deny(joiner, 'party', 'That party has ended');
    }
    if (this.flying(joiner.partyKey!)) {
      this.queuedJoins.set(joiner.partyKey!, { party, invite: inv });
      if (inv.kind === 'invite') joiner.send({ t: 'partyInviteGone', id: inv.id, why: 'queued' });
      else joiner.send({ t: 'sys', text: `${party.nameOf(party.leader) ?? 'The leader'} let you in: you join the party when your battle ends.` });
      return;
    }
    this.enterBy(joiner, inv);
  }

  /** In by an invite or ask: a kick is overridden only by the leader's own invite (the leader at the time of the answer). */
  private enterBy(joiner: Client, inv: PartyInvite<Party>): boolean {
    return this.enter(joiner, inv.party, inv.kind === 'invite' && inv.from === inv.party.leaderKey);
  }

  /** Whether this pilot flies in an online battle (their play socket is in a match they have not left). */
  private flying(key: string): boolean {
    const p = this.opts.play?.(key);
    return !!p && p.state === 'match' && !p.left;
  }

  /** Accepts that waited for a battle: those whose battle is over go in now (a toast still waiting is told when it cannot). */
  private joinQueued(): void {
    for (const [key, q] of [...this.queuedJoins]) {
      if (this.book.isLive(q.party) && this.flying(key)) continue;
      this.queuedJoins.delete(key);
      const s = this.byKey.get(key);
      if (!s) continue;
      if (!this.book.isLive(q.party)) {
        if (q.invite.kind === 'invite') s.send({ t: 'partyInviteGone', id: q.invite.id, why: 'ended' });
        s.send({ t: 'sys', text: 'The party you were joining has ended.' });
      } else if (!this.enterBy(s, q.invite) && q.invite.kind === 'invite') s.send({ t: 'partyInviteGone', id: q.invite.id, why: 'full' });
    }
  }

  /** Join from the Friends panel: into the friend's party (made for them when they are alone in the garage). */
  private joinFriend(c: Client, account: string, now: number): void {
    const who = this.social(c, account, 'Sign in to join friends');
    if (!who) return;
    const { me, social } = who;
    const friendKey = accountKey(account);
    const friend = this.byKey.get(friendKey);
    const seen = social.seen(me, account);
    if (!friend || !seen?.joinable || social.blocked(me, account)) return this.deny(c, 'party', JOIN_REFUSED);
    let party = this.book.find(friendKey)?.party;
    if (party) {
      if (party === c.party) return this.deny(c, 'party', 'You are in that party already');
      if (!party.open || party.full) return this.deny(c, 'party', JOIN_REFUSED);
    } else {
      // A friend alone in a listed lobby is joined by its code (the panel does that); otherwise they must be in the garage.
      if (seen.state !== 'garage') return this.deny(c, 'party', JOIN_REFUSED);
      if (!this.takeInvite(c, now)) return this.deny(c, 'party-limit', INVITE_LIMIT_MESSAGE);
      const made = this.book.create(this.pilot(friend).pilot);
      this.seat(friend, made.party, made.member);
      party = made.party;
    }
    this.enter(c, party, false);
  }

  /**
   * Into a party by an invite, an ask or Join (leaving the party they were in), never past a block
   * between them and a member; then called into its room if the leader is in one → whether they are in.
   */
  private enter(c: Client, party: Party, overrideKick: boolean): boolean {
    if (c.party === party) return true;
    const account = c.join?.accountId;
    if (account && this.blockedIn(account, party)) {
      this.deny(c, 'party', JOIN_REFUSED);
      return false;
    }
    const { pilot, token } = this.pilot(c);
    const r = this.book.admit(party, pilot, overrideKick);
    if (!r.ok) {
      this.refuseWithToken(c, token, refusalCode(r.code), r.error);
      return false;
    }
    if (c.party) this.leave(c, 'left');
    this.welcome(c, party, r.value, token);
    const lead = party.leaderKey !== c.partyKey ? this.opts.play?.(party.leaderKey) : undefined;
    if (lead?.room && !lead.left && (lead.state === 'lobby' || lead.state === 'match')) c.send({ t: 'partyQueue', by: party.nameOf(party.leader) ?? 'Your party leader', kind: 'join' });
    return true;
  }

  /** Leader: open to friends (Join), or invite only (Ask to join). */
  private setOpen(c: Client, open: boolean): void {
    const party = c.party;
    if (!party) return this.deny(c, 'party', 'You are not in a party');
    if (party.open === open) return;
    const r = party.setOpen(c.partyMember!, open);
    if (!r.ok) return this.deny(c, 'party', r.error);
    this.tell(party, open ? 'Friends can join the party now.' : 'The party is invite only now: friends ask to join.');
    this.sendViews(party);
  }

  /**
   * Invites to a party that filled are withdrawn; so are those out when it starts a match (its
   * leader begins flying in one). Asks stay (the leader may still let a friend in: they follow
   * through backfill), and so do invites sent while it plays.
   */
  private withdrawIfDone(party: Party): void {
    const flying = this.flying(party.leaderKey);
    const started = flying && !this.playing.has(party);
    if (flying) this.playing.add(party);
    else this.playing.delete(party);
    if (!this.invites.live(party).length) return;
    if (party.full) this.withdraw(party, 'full');
    else if (started) this.withdraw(party, 'started');
  }

  private withdraw(party: Party, why: 'full' | 'started' | 'ended'): void {
    for (const inv of this.invites.withdraw(party, why === 'started' ? 'invite' : undefined)) this.byKey.get(inv.to)?.send({ t: 'partyInviteGone', id: inv.id, why });
  }

  // ---------------------------------------------------------------- limits

  /**
   * One more party or new code for this pilot (their key: the account, or the guest's token, so a
   * new socket starts no fresh count) and their address within the hour → whether it is allowed.
   */
  private takeInvite(c: Client, now: number): boolean {
    const ip = c.conn.ip ?? 'unknown';
    if (!this.invitesByAddress.take(ip, now, PARTY_INVITES_PER_ADDRESS_HOUR)) return false;
    return this.invitesByPilot.take(c.partyKey ?? `socket:${c.id}`, now, PARTY_INVITES_PER_HOUR);
  }

  /** A code that matches no party: counted per socket and per address; past the limit the socket goes. */
  private wrongCode(c: Client, message: string, now: number): void {
    const atAddress = this.badCodes.add(c.conn.ip ?? 'unknown', now);
    if (++c.badRoomCodes > this.opts.maxBadCodes || atAddress > this.opts.maxBadCodes) return this.opts.refuse(c, 'party-guessing', 'Too many wrong party codes', now, 1008);
    this.deny(c, 'party-code', message);
  }

  // ---------------------------------------------------------------- chat and reports

  private chat(c: Client, raw: string, now: number): void {
    const party = c.party;
    if (!party || !c.join || this.opts.chatOff) return;
    if (!c.chatBucket.take(now)) return c.send({ t: 'sys', text: 'You are chatting too fast' });
    const typed = cleanChat(raw);
    if (!typed) return;
    const text = this.opts.filter().maskChat(typed);
    for (const s of this.sockets.get(party)?.values() ?? []) s.send({ t: 'partyChat', from: c.join.name, text });
    if (!this.opts.report) return;
    const lines = this.chatLines.get(party) ?? [];
    this.chatLines.set(party, lines);
    lines.push({ at: this.opts.clock(), from: c.join.name, team: 'red', teamOnly: false, party: true, text: typed });
    if (lines.length > REPORT_CHAT_LINES) lines.splice(0, lines.length - REPORT_CHAT_LINES);
  }

  /**
   * A party member reports another (issue #38's report, from the party strip): kept with the
   * party's last chat lines. One report per target per socket; only members; not yourself.
   * `allowed`: GameServer's per-address limit, asked last (a refused report does not count).
   */
  report(c: Client, pilot: string, reason: ReportReason, allowed: () => boolean): { ok: true; record: ReportRecord } | { ok: false; error: string } {
    const party = c.party;
    if (!party || !c.join) return { ok: false, error: 'You can report a pilot from their lobby, battle or party' };
    const key = pilotKey(pilot);
    if (key === pilotKey(c.join.name)) return { ok: false, error: 'You cannot report yourself' };
    const target = [...(this.sockets.get(party)?.values() ?? [])].find((s) => s.join && pilotKey(s.join.name) === key);
    if (!target?.join) return { ok: false, error: 'No pilot of that name in your party' };
    if (c.partyReported.has(key)) return { ok: false, error: `You already reported ${target.join.name}` };
    if (!allowed()) return { ok: false, error: 'Too many reports from your address — try again later' };
    c.partyReported.add(key);
    const who = (x: Client): ReportPilot => ({ name: x.join!.name, account: x.join!.accountId });
    return { ok: true, record: { v: 1, at: this.opts.clock(), room: party.id, mode: 'party', map: '-', reason, reporter: who(c), target: who(target), chat: [...(this.chatLines.get(party) ?? [])] } };
  }

  // ---------------------------------------------------------------- telling

  private deny(c: Client, code: string, message: string): void {
    c.send({ t: 'denied', code, message });
  }

  /** A system line to every member but `except`. */
  private tell(party: Party, text: string, except?: Client): void {
    for (const s of this.sockets.get(party)?.values() ?? []) if (s !== except) s.send({ t: 'sys', text });
  }

  /**
   * Every member's view of the party, with each member's Ready and state (issue #121); `token` (a
   * guest's new party token) and `boot` (a hello's answer, issue #122) go to `to` only.
   * `changedOnly`: skip a member whose view is the one they last got.
   */
  private sendViews(party: Party, to?: Client, token?: string, boot = false, changedOnly = false): void {
    for (const [member, s] of this.sockets.get(party) ?? []) {
      const view = party.view(member, (m) => this.status(party, m));
      const text = JSON.stringify(view);
      if (changedOnly && this.lastView.get(s) === text) continue;
      this.lastView.set(s, text);
      s.send({ t: 'party', view, ...(s === to && token ? { token } : {}), ...(s === to && boot ? { boot: this.boot } : {}) });
    }
  }
}
