// The garage's party connection (issue #120, parties 1/6 of #27): its own socket to the page's
// game server, apart from the online panel's (OnlineFlow), so a party lasts through the panel,
// a battle, the Test Yard and back. It says `hello` with `idle: true` (no robot; the server counts
// it against MAX_IDLE, not MAX_CLIENTS) and is opened only when the player makes or joins a party
// (PLAY stays offline-first: solo players open no socket), and closed when they leave it.
// A signed-in pilot sends the account's session token (only to the page's own server, as the
// online panel does); a guest keeps the party token the server hands out in sessionStorage (per
// tab, never in a URL or a log) and sends it as `hello.party`, so the server knows them again.
// Keep-alive: a ping every PARTY_PING_MS (the server drops a party socket silent for 60 s).
// Everything a server sends (names, chat) is shown with textContent by the strip, never as HTML.
//
// Drops and tabs (issue #122; rules in partyResume.ts and partyTabs.ts). The server keeps a
// dropped member away for 5 minutes and re-attaches them at their next party hello, so:
//   - a dropped socket (or one silent for PARTY_SILENT_MS) is reconnected with backoff
//     (PartyRetry, about the grace); the strip keeps the party, marked "Reconnecting".
//   - the tab remembers it is in a party (sessionStorage: the server's boot id, whether it led;
//     never the code), and a reload reconnects it (resume()), unless another tab of this browser
//     holds it. A new boot id in the answer means the server restarted: "Your party ended".
//   - a ?party= link opened while another tab holds a party is joined in that tab.
//   - close 4000 (another tab or device took the party) is never retried; a tab whose robot moved
//     to another tab (Game's 'replaced') hands the party over to it (handOff()).
//   - a restart (1012) ends the party: parties are memory only. A drained server (#50) is retried,
//     so the party lives on through a drain; the restart then answers with a new boot id.
//
// Presence (issue #124): a signed-in pilot with friends keeps this socket open in the garage
// without a party too (owner decision: stay connected, with "Appear offline"), unless another tab
// of this browser holds it, so friends' presence arrives (`presence` batches, passed to
// hooks.presence) and the browser's own status goes up (`status`: practising, from setPractice,
// or away; on change, at most every STATUS_MIN_GAP_MS). Such a presence-only socket is quiet: a
// drop or a refusal shows nothing; it reconnects through the same PartyRetry as a party (over
// and over), or, refused for the server's join code, once the page remembers another code. The
// strip shows no party for it (`connected` is about a party).
//
// Invites and joining a friend (issue #125): the same socket sends invite / ask / joinFriend /
// answer / open and brings `partyInvite`, `partyInviteGone` and `inviteSent`, passed to the hooks
// (Game draws the toasts, the Friends panel says "Invite sent").

import { STARTER_LOADOUT, cloneLoadout } from '../../shared/loadout';
import { showChatLine, type ChatPrefs } from '../profile/chatPrefs';
import { normalisePartyCode, type PartyView } from '../../shared/net/party';
import { queueBlocker } from '../../shared/net/partyQueue';
import { readPresence, STATUS_MIN_GAP_MS, type PilotStatus, type PresenceEntry } from '../../shared/net/presence';
import { GAME_UPDATED_CODE, MAX_CHAT_LENGTH, PARTY_MOVED_MESSAGE, PARTY_TOKEN_RE, type ClientMessage, type InviteGoneWhy, type PartyCommand, type PartyQueueKind, type ReportReason, type ServerMessage } from '../../shared/net/protocol';
import type { InviteMessage } from './partyInvites';
import { defaultServerAddress, fetchServerConfig, helloMessage, NetClient, netSimFromUrl, rememberedJoinCode, type NetCloseInfo } from './NetClient';
import { forgetParty, PARTY_RESTARTED_TEXT, PARTY_RETRY_MS, PARTY_SILENT_MS, partyClosed, PartyRetry, readParty, rememberParty, resumeAnswer } from './partyResume';
import { openTabPort, PartyTabs } from './partyTabs';

/** A party socket pings this often (the server drops one silent for 60 s; proxies time out idle sockets at about 60 s). */
export const PARTY_PING_MS = 25_000;
/** Lines of party chat (and party notices) the strip keeps. */
export const PARTY_CHAT_LINES = 40;
const TOKEN_KEY = 'boltyard.partyToken';

/** One line of the party log: chat (from a pilot) or a notice (from null). */
export interface PartyLine {
  from: string | null;
  text: string;
}

export interface PartyLinkHooks {
  /** Settles once the pilot account is known (signed in or not), so a signed-in pilot never joins as a guest. */
  ready(): Promise<unknown>;
  /** The pilot's name and (signed in) the account's session token, or why there is no party now. */
  who(): { name: string; token?: string } | string;
  /** A line for the garage (a refusal, the connection lost…). */
  notice(text: string, tone: 'info' | 'bad'): void;
  /** Something the strip shows changed. */
  changed(): void;
  /** Issue #38's device settings: the Chat setting and muted / blocked pilots also filter party chat. */
  chatPrefs(): ChatPrefs;
  /** Issue #122: an online battle runs in this tab (the tab that took the robot takes the party with it). */
  flying(): boolean;
  /** Issue #121: the party's leader (`by`) queued the party: be seated with it (Game opens the online panel). */
  queued?(by: string, kind: PartyQueueKind): void;
  /** Issue #45: the server refused this page as built from other rules (GAME_UPDATED_CODE): offer a reload. */
  updated?(): void;
  /**
   * Issue #124: friends' presence that changed (a `presence` batch), or null when the socket went
   * (every friend is unknown again, shown offline).
   */
  presence?(entries: PresenceEntry[] | null): void;
  /** Issue #125: a friend's invite to their party, or (to a leader) a friend asking to join it. */
  invite?(m: InviteMessage): void;
  /** Issue #125: that invite is over (expired, withdrawn, or waiting for your battle's end). */
  inviteGone?(id: number, why: InviteGoneWhy): void;
  /** Issue #125: an invite or ask to this account went. */
  inviteSent?(account: string): void;
}

/** Issue #124: how often a presence socket refused for the join code looks whether the page has another code now (no network). */
const JOIN_CODE_POLL_MS = 3_000;

/** The invite link for a party code: this page with ?party=CODE (never the server's join code). */
export function partyInviteLink(code: string): string {
  const { origin, pathname } = window.location;
  return `${origin}${pathname}?party=${encodeURIComponent(code)}`;
}

function tabStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Issue #121: the guest party token this tab keeps (sessionStorage), for the online panel's
 * `hello.party`, so the server knows which party member queues. Undefined when there is none.
 */
export function partyToken(): string | undefined {
  return readToken();
}

function readToken(): string | undefined {
  try {
    const t = sessionStorage.getItem(TOKEN_KEY);
    return t && PARTY_TOKEN_RE.test(t) ? t : undefined;
  } catch {
    return undefined;
  }
}

function keepToken(t: string): void {
  try {
    sessionStorage.setItem(TOKEN_KEY, t);
  } catch {
    /* storage blocked: the guest is known for this socket only */
  }
}

export class PartyLink {
  /** The party as this pilot sees it, or null. Kept while reconnecting (issue #122). */
  view: PartyView | null = null;
  /** Party chat and notices, oldest first. */
  readonly lines: PartyLine[] = [];
  /** Whether the server has party chat (CHAT=off: false). */
  serverChat = true;
  /**
   * Why the last party ended under this pilot (the server restarted, the connection was lost) and
   * whether they led it (the strip then offers "Make a new party"); cleared by the next party.
   */
  ended: { text: string; wasLeader: boolean } | null = null;
  private client: NetClient | null = null;
  /** Asking the page for its server before the socket opens. */
  private opening = false;
  /** The socket's hello was taken (the first `party` came back). */
  private ready = false;
  /** What to send once the socket is in. */
  private pending: PartyCommand | null = null;
  private pingTimer = 0;
  /** The server's refusal that came before a close (shown instead of "lost the connection"). */
  private refusal: { code: string; message: string } | null = null;
  /** Issue #122: this connection re-attaches a remembered party (a reload, a hand-off from another tab). */
  private resuming = false;
  /** Issue #122: the server run the party lives in (from the hello's answer). */
  private boot: string | null = null;
  /** Issue #122: when the socket last brought anything (performance.now()). */
  private lastHeard = 0;
  private readonly storage = tabStorage();
  /** Issue #122: a Leave made while reconnecting was already told; the server's answer is not shown again. */
  private leavingQuietly = false;
  private readonly retry: PartyRetry;
  private readonly tabs: PartyTabs;
  /** Issue #121: this pilot's Ready and whether they are in Practice (sent with `party` op 'ready'). */
  private myReady = true;
  private myPractice = false;
  /** Issue #124: keep the socket open for friends' presence, party or not. */
  private presenceWanted = false;
  /** Issue #124: a create or join sent on an open socket, its answer not here yet. */
  private asked = false;
  /** Issue #124: the tab hidden long enough to be away (Game decides). */
  private away = false;
  /** Issue #124: the browser's status last sent on this socket (null: none yet), when, and a send waiting for the gap. */
  private sentStatus: PilotStatus | null = null;
  private lastStatusAt = -Infinity;
  private statusTimer = 0;
  /** Issue #124: a presence socket refused for the join code waits for the page to remember another one. */
  private codeTimer = 0;

  constructor(private readonly hooks: PartyLinkHooks) {
    this.retry = new PartyRetry(PARTY_RETRY_MS, {
      now: () => performance.now(),
      set: (fn, ms) => window.setTimeout(fn, ms),
      clear: (id) => window.clearTimeout(id),
      attempt: () => void this.connect(),
      // Issue #124: a socket wanted only for presence starts another run (quietly, over and over).
      gaveUp: () => (this.view ? this.endParty('Your party ended: could not reconnect to the server', this.isLeader) : this.retryPresence()),
    });
    this.tabs = new PartyTabs(openTabPort(), {
      holds: () => this.holds,
      join: (code) => this.join(code, true),
      handedOff: () => this.takeHandOff(),
    });
    // Issue #122: the browser says the network is back: a waiting reconnect tries at once.
    window.addEventListener('online', () => {
      this.retry.hurry();
      this.hooks.changed();
    });
  }

  /**
   * Connecting or connected for a party (or reconnecting to one): a party, or a make / join on its
   * way. Issue #124: a socket open only for presence does not count (the strip offers "+ Party").
   */
  get connected(): boolean {
    return !!this.view || this.asked || this.pending !== null || this.resuming;
  }

  /** Issue #122: the party's socket dropped and is being reconnected; the strip says so. */
  get reconnecting(): boolean {
    return this.retry.active && !!this.view;
  }

  /** Issue #122: this tab holds a party socket (what other tabs ask before connecting one); a presence-only one too (#124). */
  get holds(): boolean {
    return !!this.view || !!this.client || this.opening || this.retry.active;
  }

  /** Issue #124: in Practice / the Test Yard (what setPractice said), for the browser's status. */
  get practising(): boolean {
    return this.myPractice;
  }

  /**
   * Issue #124: whether to stay connected for friends' presence (a signed-in pilot with friends).
   * On: connects unless connected, or another tab of this browser holds the pilot's party socket.
   * Off: a socket kept only for presence closes (a party keeps it).
   */
  setPresence(want: boolean): void {
    if (want === this.presenceWanted) return;
    this.presenceWanted = want;
    window.clearTimeout(this.codeTimer);
    if (want) {
      if (this.holds) return;
      void this.tabs.elsewhere().then((there) => {
        if (!there && this.presenceWanted && !this.holds) void this.connect();
      });
    } else if (!this.connected) this.disconnect();
  }

  /** Issue #124: the tab has been hidden long enough to be away (or is back). */
  setAway(away: boolean): void {
    if (this.away === away) return;
    this.away = away;
    this.flushStatus();
  }

  /** Issue #124: what the browser says it does (practising, away, in the garage). */
  private get status(): PilotStatus {
    return this.away ? 'away' : this.myPractice ? 'practice' : 'garage';
  }

  /** Issue #124: send the browser's status on change, at most every STATUS_MIN_GAP_MS. */
  private flushStatus(): void {
    window.clearTimeout(this.statusTimer);
    const c = this.client;
    if (!c || !this.ready || this.sentStatus === this.status) return;
    const wait = this.lastStatusAt + STATUS_MIN_GAP_MS - performance.now();
    if (wait > 0) {
      this.statusTimer = window.setTimeout(() => this.flushStatus(), wait);
      return;
    }
    this.lastStatusAt = performance.now();
    this.sentStatus = this.status;
    c.send({ t: 'status', s: this.status });
  }

  /** Issue #124: a presence-only socket that went: a reconnect run on the same plan as a party's. */
  private retryPresence(): void {
    if (this.presenceWanted && !this.view && !this.client && !this.opening) this.retry.start();
  }

  /** Issue #124: refused for the join code: no use asking again (every wrong try counts against the address) until the page remembers another code. */
  private waitForCode(): void {
    window.clearTimeout(this.codeTimer);
    const tried = rememberedJoinCode();
    const look = (): void => {
      this.codeTimer = window.setTimeout(() => {
        if (!this.presenceWanted || this.holds) return;
        if (rememberedJoinCode() !== tried) void this.connect();
        else look();
      }, JOIN_CODE_POLL_MS);
    };
    look();
  }

  /** Whether the chat line shows: chat on here (Settings) and on the server. */
  get chatOn(): boolean {
    return this.serverChat && this.hooks.chatPrefs().chat !== 'off';
  }

  get isLeader(): boolean {
    return !!this.view && this.view.leader === this.view.you;
  }

  /** Issue #121: in a party of two or more (queueing is the leader's then). */
  get grouped(): boolean {
    return !!this.view && this.view.members.length >= 2;
  }

  /** Issue #121: the leader's name (null while in no party). */
  get leaderName(): string | null {
    const v = this.view;
    return v ? (v.members.find((m) => m.id === v.leader)?.name ?? null) : null;
  }

  /**
   * Issue #121: why this pilot cannot start a match for the party now, or null: a member is told
   * the leader starts them; the leader waits until every member is ready ("Waiting for Bo (Practice)").
   */
  get queueBlocker(): string | null {
    if (!this.view || !this.grouped) return null;
    if (!this.isLeader) return `${this.leaderName ?? 'Your party leader'} leads your party and starts its matches`;
    return queueBlocker(this.view);
  }

  /** Issue #121: your own Ready as the party sees it. */
  get isReady(): boolean {
    return this.myReady;
  }

  /** Issue #121: switch your Ready (the leader's queueing waits for every member). */
  setReady(ready: boolean): void {
    if (this.myReady === ready) return;
    this.myReady = ready;
    this.sendStatus();
  }

  /** Issue #121: entering or leaving Practice / the Test Yard (an offline battle holds the party's queueing). */
  setPractice(practice: boolean): void {
    if (this.myPractice === practice) return;
    this.myPractice = practice;
    this.sendStatus();
    this.flushStatus(); // issue #124: friends see it too
  }

  private sendStatus(): void {
    if (this.view) this.send({ t: 'party', op: 'ready', ready: this.myReady, practice: this.myPractice });
  }

  /**
   * Issue #122, at page load: a tab that remembers a party (a reload, mid-garage or mid-match)
   * reconnects it, and the server puts the pilot back in their place, unless another tab of this
   * browser holds it (a duplicated tab leaves it there).
   */
  async resume(): Promise<void> {
    if (!readParty(this.storage) || this.holds) return;
    if (await this.tabs.elsewhere()) return this.hooks.notice('Your party is open in another tab', 'info');
    if (this.holds) return;
    this.resuming = true;
    void this.connect();
  }

  /** Make a party. Issue #122: while another tab of this browser holds a party, it stays there (one party socket per pilot). */
  create(): void {
    this.ended = null;
    if (this.holds) return this.request({ t: 'party', op: 'create' });
    void this.tabs.elsewhere().then((there) => {
      if (there) this.hooks.notice('Your party is open in another tab — make or leave parties there', 'info');
      else this.request({ t: 'party', op: 'create' });
    });
  }

  /**
   * Join a party by its code. A ?party= link (issue #122): while another tab of this browser holds
   * a party, that tab joins it instead and this one connects nothing (one party socket per pilot).
   * `fromTab`: a link another tab passed here.
   */
  join(code: string, fromTab = false): void {
    this.ended = null;
    if (fromTab || this.holds) return this.request({ t: 'party', op: 'join', code });
    void this.tabs.passLink(code).then((taken) => {
      if (taken) this.hooks.notice('Joined the party in your other tab', 'info');
      else this.request({ t: 'party', op: 'join', code });
    });
  }

  leave(): void {
    if (this.client && this.ready) return this.send({ t: 'party', op: 'leave' });
    // Issue #122: no socket now (reconnecting): the party is gone here at once, and the Leave goes
    // to the server once a socket gets through (else the server lets the place go after the grace).
    if (!this.view) return;
    forgetParty(this.storage);
    this.disconnect();
    this.hooks.notice('You left the party', 'info');
    this.leavingQuietly = true;
    this.pending = { t: 'party', op: 'leave' };
    void this.connect();
  }

  kick(member: number): void {
    this.send({ t: 'party', op: 'kick', member });
  }

  promote(member: number): void {
    this.send({ t: 'party', op: 'promote', member });
  }

  newCode(): void {
    this.send({ t: 'party', op: 'code' });
  }

  say(text: string): void {
    const t = text.trim().slice(0, MAX_CHAT_LENGTH);
    if (t && this.view && this.chatOn) this.send({ t: 'party', op: 'chat', text: t });
  }

  /** Issue #125: invite a friend (by account id) to the party; with none yet the server makes one. */
  invite(account: string): void {
    this.ended = null;
    this.request({ t: 'party', op: 'invite', account });
  }

  /** Issue #125: ask to join a friend's invite-only party. */
  ask(account: string): void {
    this.request({ t: 'party', op: 'ask', account });
  }

  /** Issue #125: Join from the Friends panel: into the friend's party (and then their room). */
  joinFriend(account: string): void {
    this.ended = null;
    this.request({ t: 'party', op: 'joinFriend', account });
  }

  /** Issue #125: answer an invite (or, as the leader, an ask). */
  answer(invite: number, accept: boolean): void {
    this.send({ t: 'party', op: 'answer', invite, accept });
  }

  /** Issue #125: leader: open to friends, or invite only. */
  setOpen(open: boolean): void {
    this.send({ t: 'party', op: 'open', open });
  }

  /** Issue #125: whether the party is open to friends (Join) rather than invite only. */
  get open(): boolean {
    return this.view?.open !== false;
  }

  report(pilot: string, reason: ReportReason): void {
    this.send({ t: 'report', pilot, reason });
  }

  /**
   * Issue #122: this tab's robot was taken by another tab or device (close 4000), so the party goes
   * with it: the other tabs are told (one that remembers the party reconnects it, and the server
   * moves the member to that socket), and this tab lets go.
   */
  handOff(): void {
    if (!this.holds) return;
    this.tabs.handOff();
    forgetParty(this.storage);
    this.ended = null;
    this.disconnect();
    this.hooks.notice('Your party went with your robot to your other tab or device', 'info');
  }

  /** The invite link for the party (null while in none). */
  get inviteLink(): string | null {
    return this.view ? partyInviteLink(this.view.code) : null;
  }

  /**
   * Issue #122: another tab let go of the party because its robot moved: the tab that now flies it
   * (an online battle running here: only one tab can) takes the party, if it knows it (remembered,
   * or a signed-in pilot, re-attached by account). Other tabs leave it alone, so they never pull
   * the party between them.
   */
  private takeHandOff(): void {
    if (this.holds || !this.hooks.flying()) return;
    const who = this.hooks.who();
    if (!readParty(this.storage) && !(typeof who !== 'string' && who.token)) return;
    this.resuming = true;
    void this.connect();
  }

  /** Send now when connected, else connect and send once in. */
  private request(m: PartyCommand): void {
    if (this.client && this.ready) {
      // Issue #124: on a socket already open (for presence), the strip waits for the answer.
      this.asked = m.op === 'create' || m.op === 'join';
      return this.send(m);
    }
    this.pending = m;
    if (!this.client && !this.opening) void this.connect();
  }

  private send(m: ClientMessage): void {
    if (this.client && this.ready) this.client.send(m);
  }

  private async connect(): Promise<void> {
    if (this.client || this.opening) return;
    this.opening = true;
    this.hooks.changed();
    const [cfg] = await Promise.all([fetchServerConfig(), this.hooks.ready().catch(() => undefined)]);
    this.opening = false;
    const who = this.hooks.who();
    // Issue #124: a socket wanted only for presence says nothing when it cannot open.
    const forParty = !!this.pending || this.resuming || !!this.view;
    const wanted = forParty || this.retry.active || this.presenceWanted;
    if (typeof who === 'string') {
      this.pending = null;
      this.resuming = false;
      this.retry.stop();
      this.hooks.changed();
      if (forParty) this.hooks.notice(who, 'bad');
      return;
    }
    const hasServer = !!cfg || new URLSearchParams(window.location.search).has('server');
    if (!hasServer) {
      this.pending = null;
      this.resuming = false;
      this.retry.stop();
      this.hooks.changed();
      if (forParty) this.hooks.notice('Parties need this site\'s game server, and there is none here', 'bad');
      return;
    }
    if (this.client || !wanted) return this.hooks.changed();
    const url = defaultServerAddress(cfg);
    const c = new NetClient(url, netSimFromUrl());
    this.client = c;
    this.ready = false;
    this.refusal = null;
    this.lastHeard = performance.now();
    const party = readToken();
    c.onOpen = () => {
      c.send(helloMessage({ name: who.name, loadout: cloneLoadout(STARTER_LOADOUT), idle: true, ...(party ? { party } : {}), ...(who.token ? { token: who.token } : {}) }, { url, cfg, code: rememberedJoinCode() }));
      window.clearInterval(this.pingTimer);
      this.pingTimer = window.setInterval(() => this.heartbeat(c), PARTY_PING_MS);
    };
    c.listen((m) => {
      this.lastHeard = performance.now();
      this.onMessage(m);
    });
    c.onClose = (info) => this.onClosed(info);
    this.hooks.changed();
  }

  /** Every PARTY_PING_MS: a ping, or (issue #122) a socket that has heard nothing for PARTY_SILENT_MS is given up and reconnected. */
  private heartbeat(c: NetClient): void {
    if (this.client !== c) return;
    if (performance.now() - this.lastHeard < PARTY_SILENT_MS) return c.send({ t: 'ping', c: performance.now() });
    this.dropSocket();
    this.onClosed(null);
  }

  private onMessage(m: ServerMessage): void {
    switch (m.t) {
      case 'party': {
        if (m.token && PARTY_TOKEN_RE.test(m.token)) keepToken(m.token);
        if (m.boot) this.boot = m.boot;
        const first = !this.ready;
        this.ready = true;
        if (first) {
          // Issue #124: the server starts every socket in the garage; the browser's own status goes up now.
          this.sentStatus = 'garage';
          this.flushStatus();
        } else this.asked = false;
        // Issue #122: the answer to a reconnect or a reload: still in the party, or it ended meanwhile.
        if (first && (this.resuming || this.retry.active)) {
          this.resuming = false;
          this.retry.succeeded();
          // Storage blocked: what this page still shows stands in for what the tab remembered.
          const known = readParty(this.storage) ?? (this.view ? { boot: this.boot ?? '', lead: this.isLeader } : null);
          const answer = resumeAnswer(known, m);
          if (answer.kind === 'ended') {
            this.view = null;
            forgetParty(this.storage);
            this.showEnded(answer.text, answer.wasLeader);
            // A link to join came with the reload: carry on with it; otherwise nothing to stay for
            // (unless presence wants the socket, #124).
            if (!this.pending && !this.presenceWanted) return this.disconnect();
          }
        }
        const had = this.view;
        this.view = m.view;
        if (m.view && !this.leavingQuietly) {
          this.ended = null;
          rememberParty(this.storage, { boot: this.boot ?? '', lead: this.isLeader });
        }
        if (first && this.pending) {
          const p = this.pending;
          this.pending = null;
          // Already in that party (a reload of a ?party= page): nothing to join. Re-attached to a
          // party this pilot is in (from another tab or device): no new party over it. A Leave made
          // while reconnecting goes now, and only if the server still had the place.
          const skip = (p.op === 'join' && !!m.view && normalisePartyCode(p.code) === m.view.code) || (p.op === 'create' && !!m.view) || (p.op === 'leave' && !m.view);
          if (!skip) this.send(p);
          if (!skip && (p.op === 'create' || p.op === 'join')) this.asked = true;
          if (p.op === 'leave' && !m.view) {
            this.leavingQuietly = false;
            if (!this.presenceWanted) return this.disconnect();
          }
        }
        // Issue #121: a party joined, or this pilot re-attached on a new socket (#122), starts them as
        // ready in the garage on the server; say otherwise.
        if (m.view && (first || !had || had.id !== m.view.id) && (!this.myReady || this.myPractice)) this.sendStatus();
        // Out of the party (left, removed, taken over by another tab): nothing to stay connected
        // for. (A view-less message that only brings a guest's token, before a refusal, keeps the
        // socket for that refusal.)
        if (!m.view && had) {
          forgetParty(this.storage);
          if (m.why && !this.leavingQuietly) this.hooks.notice(m.why, 'info');
          this.leavingQuietly = false;
          if (!this.presenceWanted) return this.disconnect();
          // Issue #124: the socket stays for presence; only the party goes.
          this.lines.length = 0;
        }
        this.hooks.changed();
        return;
      }
      case 'presence':
        this.hooks.presence?.(readPresence(m.p));
        return;
      case 'partyChat':
        // A private group, like team chat: shown with Chat on or Team only, never from a muted pilot.
        if (!showChatLine(this.hooks.chatPrefs(), { from: m.from, teamOnly: true })) return;
        return this.line(m.from, m.text);
      case 'sys':
        return this.line(null, m.text);
      case 'partyQueue':
        return this.hooks.queued?.(m.by, m.kind);
      case 'partyInvite':
        return this.hooks.invite?.({ id: m.id, kind: m.kind, from: m.from, size: m.size, max: m.max, expires: m.expires });
      case 'partyInviteGone':
        return this.hooks.inviteGone?.(m.id, m.why);
      case 'inviteSent':
        return this.hooks.inviteSent?.(m.account);
      case 'features':
        this.serverChat = m.chat !== false;
        return this.hooks.changed();
      case 'denied':
        this.asked = false;
        this.hooks.notice(m.message, 'bad');
        // Nothing to stay connected for (a refused first join or create), unless presence wants it.
        if (!this.view && !this.pending && !this.presenceWanted) this.disconnect();
        else this.hooks.changed();
        return;
      case 'error':
        this.refusal = { code: m.code, message: m.message };
        if (m.code === GAME_UPDATED_CODE) this.hooks.updated?.();
        return;
      default:
        return;
    }
  }

  private line(from: string | null, text: string): void {
    this.lines.push({ from, text });
    if (this.lines.length > PARTY_CHAT_LINES) this.lines.splice(0, this.lines.length - PARTY_CHAT_LINES);
    this.hooks.changed();
  }

  /** The socket closed (`info` null: this page gave up a silent one). */
  private onClosed(info: NetCloseInfo | null): void {
    const inParty = !!this.view;
    const wasLeader = this.isLeader;
    const refusal = this.refusal;
    const wasResuming = this.resuming;
    // Issue #124: a socket that was open only for presence ends quietly (presenceClosed).
    const presenceOnly = this.presenceWanted && !inParty && !wasResuming && this.pending === null && !this.asked;
    this.dropSocket();
    this.resuming = false;
    this.asked = false;
    const outcome = partyClosed({ closeCode: info?.code ?? null, refusal: refusal?.code ?? null, inParty: inParty || this.retry.active || wasResuming || this.presenceWanted });
    if (presenceOnly) return this.presenceClosed(outcome, refusal?.code ?? null);
    // An attempt of a reconnect run failed: the run goes on (or gives up) unless the answer is final.
    if (this.retry.active) {
      if (outcome === 'retry') {
        this.retry.failed();
        return this.hooks.changed();
      }
      this.retry.stop();
    }
    switch (outcome) {
      case 'retry':
        // Issue #122: the server keeps the place for 5 minutes; the strip keeps the party, marked reconnecting.
        this.retry.start();
        return this.hooks.changed();
      case 'moved':
        // The party lives on in the other tab or device: no "make a new party" here.
        forgetParty(this.storage);
        this.disconnect();
        return this.hooks.notice(PARTY_MOVED_MESSAGE, 'info');
      case 'restarted':
        return this.endParty(PARTY_RESTARTED_TEXT, wasLeader || !!readParty(this.storage)?.lead);
      case 'over':
        if (inParty) return this.endParty(refusal ? `Your party ended: ${refusal.message}` : 'Your party ended: the connection to the server was lost', wasLeader);
        this.disconnect();
        if (refusal) this.hooks.notice(refusal.message, 'bad');
        else if (!wasResuming && !this.leavingQuietly) this.hooks.notice('Could not reach the server for a party — try again in a moment', 'bad');
        this.leavingQuietly = false;
        return;
    }
  }

  /**
   * Issue #124: a presence-only socket closed. A drop, a drain or a restart: reconnect on the party
   * plan (PartyRetry; it starts again when it runs out). Refused for the join code: wait for another
   * code. Another tab took the pilot's socket (4000), or any other refusal: let it be. Nothing is said.
   */
  private presenceClosed(outcome: ReturnType<typeof partyClosed>, code: string | null): void {
    if (outcome === 'retry' && this.retry.active) this.retry.failed();
    else if (outcome === 'retry' || outcome === 'restarted' || code === 'server-full') this.retry.start();
    else {
      this.retry.stop();
      if (code === 'join-code' || code === 'join-code-limit') this.waitForCode();
    }
    this.hooks.changed();
  }

  /** The party is over for this pilot: say why (a leader is offered a new party), forget it, close. */
  private endParty(text: string, wasLeader: boolean, tone: 'info' | 'bad' = 'bad'): void {
    forgetParty(this.storage);
    this.disconnect();
    this.showEnded(text, wasLeader, tone);
    this.retryPresence(); // issue #124: the socket comes back for presence
  }

  private showEnded(text: string, wasLeader: boolean, tone: 'info' | 'bad' = 'bad'): void {
    this.ended = { text, wasLeader };
    this.hooks.notice(wasLeader ? `${text} — make a new party and send the new link` : text, tone);
    this.hooks.changed();
  }

  /** Close the socket and forget the party view (no party to keep). */
  private disconnect(): void {
    this.retry.stop();
    this.resuming = false;
    this.dropSocket();
    this.pending = null;
    this.asked = false;
    this.view = null;
    this.lines.length = 0;
    this.hooks.changed();
  }

  /** Close the socket only: the party view stays (a reconnect may follow). Friends' presence goes with it (#124). */
  private dropSocket(): void {
    window.clearInterval(this.pingTimer);
    window.clearTimeout(this.statusTimer);
    const c = this.client;
    this.client = null;
    this.ready = false;
    this.sentStatus = null;
    c?.close();
    if (c) this.hooks.presence?.(null);
  }
}
