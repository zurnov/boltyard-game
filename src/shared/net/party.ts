// Parties (issue #120, parties 1/6 of #27): a group of up to PARTY_MAX pilots who stay together
// apart from any room. Pure (no DOM, no Node, no sim imports), like lobby.ts: the server keeps
// one PartyBook in memory (nothing about a party is ever written to disk; a restart ends every
// party) and the browser uses the same types and code rules to draw the party strip.
//
// Rules:
//   - A party is made by one pilot, its first leader, and gets a code: PARTY_CODE_LENGTH letters
//     or digits from the room-code alphabet, in a namespace of its own (room codes are 4 long and
//     kept apart). Anyone holding the code joins, up to PARTY_MAX pilots.
//   - The leader can kick a member, promote another member to leader, and make a new code, which
//     kills the old one at once. A kicked pilot cannot rejoin by code until the code is renewed.
//   - A leader who leaves passes leadership to the longest-tenured member (the one who joined
//     earliest; Nakama's rule, predictable rather than random). The last pilot leaving ends the
//     party and frees its code.
//   - Away (issue #122): a member whose socket goes stays in the party, `away`, for
//     PARTY_AWAY_GRACE_MS (5 minutes: longer than #25's 60 s seat rejoin), so a reload or a Wi-Fi
//     blip keeps the party; the server re-attaches them by key. A leader away for
//     PARTY_LEADER_AWAY_MS (60 s) passes the lead to the longest-tenured connected member. Past the
//     grace the member is removed, and the party ends when the last one is. graceStep is the rule,
//     with the clock passed in.
//   - Open or invite only (issue #125): a party is open to friends by default (a friend's Join from
//     the Friends panel seats them); the leader can make it invite only (friends then Ask to join).
//     The code works either way.
//   - Pilots are told apart by `key`: the account id for a signed-in pilot, or the hash of the
//     guest's party token (never the token itself). Keys never reach other members: they see
//     per-party member numbers, never reused within a party.

/** Most pilots in one party: a full team (owner decision, #27). */
export const PARTY_MAX = 5;
export const PARTY_CODE_LENGTH = 6;
/** The room-code alphabet (GameServer's room codes are base 36, upper case). */
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const CODE_RE = new RegExp(`^[0-9A-Z]{${PARTY_CODE_LENGTH}}$`);

/** A party code as typed (any case, spaces around it) in the one spelling the book keeps. */
export const normalisePartyCode = (raw: string): string => raw.trim().toUpperCase();
/** Whether text is a party code (after normalisePartyCode). */
export const isPartyCode = (s: string): boolean => CODE_RE.test(normalisePartyCode(s));

/** How long a member whose socket went stays in the party, `away` (issue #122). */
export const PARTY_AWAY_GRACE_MS = 5 * 60_000;
/** How long a leader may be away before the lead passes to a connected member (issue #122). */
export const PARTY_LEADER_AWAY_MS = 60_000;

/** One member as the away rules see them: in tenure order, `awaySince` null while connected. */
export interface GraceMember {
  id: number;
  awaySince: number | null;
}

/**
 * Who takes the lead from the members left (tenure order): the longest-tenured connected one, or,
 * with nobody connected, the longest-tenured of all; null when nobody is left.
 */
export function successor(members: readonly GraceMember[]): number | null {
  return (members.find((m) => m.awaySince === null) ?? members[0])?.id ?? null;
}

/**
 * The away rules at `now` (issue #122): members away PARTY_AWAY_GRACE_MS or longer are removed;
 * a leader away PARTY_LEADER_AWAY_MS or longer, or removed, passes the lead to the longest-tenured
 * connected member (a leader with nobody connected to take over keeps it while within grace).
 * With nobody left, `leader` is returned unchanged (the party ends).
 */
export function graceStep(members: readonly GraceMember[], leader: number, now: number): { remove: number[]; leader: number } {
  const remove = members.filter((m) => m.awaySince !== null && now - m.awaySince >= PARTY_AWAY_GRACE_MS).map((m) => m.id);
  const left = members.filter((m) => !remove.includes(m.id));
  if (!left.length) return { remove, leader };
  const lead = left.find((m) => m.id === leader);
  if (lead && (lead.awaySince === null || now - lead.awaySince < PARTY_LEADER_AWAY_MS)) return { remove, leader };
  if (lead && !left.some((m) => m.awaySince === null)) return { remove, leader };
  return { remove, leader: successor(left)! };
}

/** Who joins a party. `key` stays on the server; `verified` = a signed-in account pilot. */
export interface PartyPilot {
  key: string;
  name: string;
  verified?: boolean;
}

/**
 * Issue #121: where a member is, as the party sees it. 'garage': in the garage or on a results
 * screen (may queue); 'practice': an offline battle, Practice or the Test Yard (their browser says
 * so); 'lobby' / 'battle': their online panel is seated in a room / flies in an online match.
 */
export type PartyMemberState = 'garage' | 'practice' | 'lobby' | 'battle';

/** One member as every member sees them. */
export interface PartyMemberView {
  id: number;
  name: string;
  verified?: boolean;
  /** Issue #122: the member's connection went; their place is kept for PARTY_AWAY_GRACE_MS. */
  away?: boolean;
  /** Issue #121: the member's own Ready (on by default; a member can switch to Not ready). Absent = ready. */
  ready?: boolean;
  /** Issue #121: where the member is (absent = garage). */
  state?: PartyMemberState;
}

/** Issue #121: a member's Ready and state, which the server works out (PartyView members carry them). */
export interface PartyMemberStatus {
  ready: boolean;
  state: PartyMemberState;
}

/** The party as one member sees it (protocol 6 `party` message). The code goes to members only. */
export interface PartyView {
  /** A label for the party ("P7"): no secret, not the code. */
  id: string;
  code: string;
  leader: number;
  you: number;
  /** In tenure order: the leader-in-waiting first after the leader. */
  members: PartyMemberView[];
  max: number;
  /** Issue #125: false = invite only (friends Ask to join); absent = open to friends. */
  open?: false;
}

export type PartyRefusal = 'no-party' | 'full' | 'already' | 'kicked' | 'not-leader' | 'self' | 'no-member' | 'away';
export type PartyResult<T = void> = { ok: true; value: T } | { ok: false; code: PartyRefusal; error: string };

const refuse = (code: PartyRefusal, error: string): { ok: false; code: PartyRefusal; error: string } => ({ ok: false, code, error });

interface Member extends PartyPilot {
  id: number;
  /** Issue #122: when their socket went (the server's clock), or null while connected. */
  awaySince: number | null;
}

/** What one sweep of the away rules did to a party (issue #122). */
export interface PartySweep {
  party: Party;
  /** Members whose grace ran out, as they were. */
  removed: Readonly<Member>[];
  /** Who leads now, if that changed. */
  promoted: number | null;
  /** Who led before the sweep (in removed, or still a member, away). */
  previousLeader: number;
  ended: boolean;
}

export class Party {
  leader: number;
  /** Issue #125: friends may Join from the Friends panel (false: invite only, they Ask to join). */
  open = true;
  private list: Member[] = [];
  private nextId = 1;
  /** Keys of pilots the leader kicked: refused by the code until it is renewed. */
  private kicked = new Set<string>();

  constructor(
    readonly id: string,
    public code: string,
    first: PartyPilot,
  ) {
    this.leader = this.add(first);
  }

  /** Members in tenure order (earliest first). */
  get members(): readonly Readonly<Member>[] {
    return this.list;
  }

  /** Issue #125: the leader's key. */
  get leaderKey(): string {
    return this.list.find((m) => m.id === this.leader)!.key;
  }

  /** The member with this key, if they are in the party. */
  memberByKey(key: string): Readonly<Member> | undefined {
    return this.list.find((m) => m.key === key);
  }

  /** A member's name by id (undefined: not in the party). */
  nameOf(member: number): string | undefined {
    return this.list.find((m) => m.id === member)?.name;
  }

  has(member: number): boolean {
    return this.list.some((m) => m.id === member);
  }

  /** Whether this pilot was kicked and the code has not been renewed since. */
  wasKicked(key: string): boolean {
    return this.kicked.has(key);
  }

  get full(): boolean {
    return this.list.length >= PARTY_MAX;
  }

  /** Add a pilot (the book checks the code, the cap and kicks first) → their member id. */
  add(p: PartyPilot): number {
    const id = this.nextId++;
    this.list.push({ id, key: p.key, name: p.name, ...(p.verified !== undefined ? { verified: p.verified } : {}), awaySince: null });
    return id;
  }

  /** Take a member out; a leader leaving passes the lead to the longest-tenured connected member left (successor) → that member, or null. */
  remove(member: number): number | null {
    const i = this.list.findIndex((m) => m.id === member);
    if (i < 0) return null;
    this.list.splice(i, 1);
    if (member !== this.leader || !this.list.length) return null;
    this.leader = successor(this.list)!;
    return this.leader;
  }

  /** Issue #122: the member's socket went at `since` (kept for PARTY_AWAY_GRACE_MS). */
  setAway(member: number, since: number): void {
    const m = this.list.find((x) => x.id === member);
    if (m && m.awaySince === null) m.awaySince = since;
  }

  /** Issue #122: the member is connected again. */
  setBack(member: number): void {
    const m = this.list.find((x) => x.id === member);
    if (m) m.awaySince = null;
  }

  /** Issue #122: apply the away rules at `now` (graceStep) → who was removed and who leads now if that changed. */
  sweep(now: number): Omit<PartySweep, 'party' | 'ended'> {
    const previousLeader = this.leader;
    const step = graceStep(this.list, this.leader, now);
    const removed = this.list.filter((m) => step.remove.includes(m.id));
    if (removed.length) this.list = this.list.filter((m) => !step.remove.includes(m.id));
    const promoted = step.leader !== this.leader && this.list.length ? step.leader : null;
    this.leader = step.leader;
    return { removed, promoted, previousLeader };
  }

  /** The leader removes a member; they cannot come back by this code. */
  kick(by: number, target: number): PartyResult {
    if (by !== this.leader) return refuse('not-leader', 'Only the party leader can remove a member');
    if (target === by) return refuse('self', 'Use Leave to leave the party');
    const m = this.list.find((x) => x.id === target);
    if (!m) return refuse('no-member', 'That pilot is not in the party');
    this.kicked.add(m.key);
    this.remove(target);
    return { ok: true, value: undefined };
  }

  /** The leader hands the lead to another member. */
  promote(by: number, target: number): PartyResult {
    if (by !== this.leader) return refuse('not-leader', 'Only the party leader can promote a member');
    const m = this.list.find((x) => x.id === target);
    if (!m) return refuse('no-member', 'That pilot is not in the party');
    // Issue #122: an away member would have the lead handed straight back by the away rules.
    if (m.awaySince !== null) return refuse('away', `${m.name} is away — wait until they are back`);
    this.leader = target;
    return { ok: true, value: undefined };
  }

  /** Issue #125: the leader makes the party open to friends, or invite only. */
  setOpen(by: number, open: boolean): PartyResult {
    if (by !== this.leader) return refuse('not-leader', 'Only the party leader can change who may join');
    this.open = open;
    return { ok: true, value: undefined };
  }

  /** A new code: the kicked list is cleared with it (the book swaps the code). */
  renew(code: string): void {
    this.code = code;
    this.kicked.clear();
  }

  /** The party as member `you` sees it (issue #122: away members marked); `status` (issue #121) adds each member's Ready and state. */
  view(you: number, status?: (member: number) => PartyMemberStatus): PartyView {
    return {
      id: this.id,
      code: this.code,
      leader: this.leader,
      you,
      max: PARTY_MAX,
      ...(this.open ? {} : { open: false as const }),
      members: this.list.map((m) => ({ id: m.id, name: m.name, ...(m.verified !== undefined ? { verified: m.verified } : {}), ...(m.awaySince !== null ? { away: true } : {}), ...(status ? status(m.id) : {}) })),
    };
  }
}

/** Every live party, by code. `random` returns [0, 1) (the server's random source). */
export class PartyBook {
  private byCodeMap = new Map<string, Party>();
  private nextId = 1;

  constructor(private readonly random: () => number) {}

  get size(): number {
    return this.byCodeMap.size;
  }

  byCode(raw: string): Party | undefined {
    return this.byCodeMap.get(normalisePartyCode(raw));
  }

  create(first: PartyPilot): { party: Party; member: number } {
    const party = new Party(`P${this.nextId++}`, this.freshCode(), first);
    this.byCodeMap.set(party.code, party);
    return { party, member: party.leader };
  }

  /**
   * Issue #125: a pilot comes in by an invite they accepted, or a friend's Join (the caller checked
   * the friendship, Open and blocks): no code, but the cap, and a kick unless `overrideKick`.
   */
  admit(party: Party, p: PartyPilot, overrideKick = false): PartyResult<number> {
    if (this.byCodeMap.get(party.code) !== party) return refuse('no-party', 'That party has ended');
    if (party.memberByKey(p.key)) return refuse('already', 'You are already in this party');
    if (!overrideKick && party.wasKicked(p.key)) return refuse('kicked', 'The party leader removed you from this party');
    if (party.full) return refuse('full', `That party is full (${PARTY_MAX} pilots)`);
    return { ok: true, value: party.add(p) };
  }

  /** Issue #125: whether this party is still live (not ended). */
  isLive(party: Party): boolean {
    return this.byCodeMap.get(party.code) === party;
  }

  join(raw: string, p: PartyPilot): PartyResult<{ party: Party; member: number }> {
    const code = normalisePartyCode(raw);
    const party = CODE_RE.test(code) ? this.byCodeMap.get(code) : undefined;
    if (!party) return refuse('no-party', 'No party with that code — ask for a new invite link');
    if (party.memberByKey(p.key)) return refuse('already', 'You are already in this party');
    if (party.wasKicked(p.key)) return refuse('kicked', 'The party leader removed you from this party');
    if (party.full) return refuse('full', `That party is full (${PARTY_MAX} pilots)`);
    return { ok: true, value: { party, member: party.add(p) } };
  }

  /** Issue #122: the party and member id of the pilot with this key, if they are in one. */
  find(key: string): { party: Party; member: number } | undefined {
    for (const party of this.byCodeMap.values()) {
      const m = party.memberByKey(key);
      if (m) return { party, member: m.id };
    }
    return undefined;
  }

  /** Issue #122: the away rules at `now` for every party → what changed (parties left alone are not listed). */
  sweep(now: number): PartySweep[] {
    const out: PartySweep[] = [];
    for (const party of [...this.byCodeMap.values()]) {
      const { removed, promoted, previousLeader } = party.sweep(now);
      if (!removed.length && promoted === null) continue;
      const ended = !party.members.length;
      if (ended) this.byCodeMap.delete(party.code);
      out.push({ party, removed, promoted, previousLeader, ended });
    }
    return out;
  }

  /** A member leaves (or their socket went): who leads now if that changed, and whether the party ended. */
  leave(party: Party, member: number): { promoted: number | null; ended: boolean } {
    const promoted = party.remove(member);
    if (party.members.length) return { promoted, ended: false };
    if (this.byCodeMap.get(party.code) === party) this.byCodeMap.delete(party.code);
    return { promoted: null, ended: true };
  }

  /** The leader makes a new code; the old one stops working at once → the new code. */
  renewCode(party: Party, by: number): PartyResult<string> {
    if (by !== party.leader) return refuse('not-leader', 'Only the party leader can make a new code');
    const code = this.freshCode();
    this.byCodeMap.delete(party.code);
    party.renew(code);
    this.byCodeMap.set(code, party);
    return { ok: true, value: code };
  }

  /** A code no live party has: a random one, stepped on until free. */
  private freshCode(): string {
    const space = ALPHABET.length ** PARTY_CODE_LENGTH;
    let n = Math.floor(this.random() * space);
    const spell = (k: number): string => {
      let s = '';
      for (let i = 0, v = k % space; i < PARTY_CODE_LENGTH; i++, v = Math.floor(v / ALPHABET.length)) s = ALPHABET[v % ALPHABET.length]! + s;
      return s;
    };
    while (this.byCodeMap.has(spell(n))) n++;
    return spell(n);
  }
}
