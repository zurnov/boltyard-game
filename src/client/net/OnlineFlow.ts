// "Online" panel (Stage 6, lobbies in protocol v2): one wide modal with three screens.
//   connect  server address + join code; on a page served by a game server it connects by
//            itself (when no join code is needed or one is remembered)
//   browser  after `rooms`: Quick play, Create lobby, join by room code, and the room list
//   lobby    after `lobby`: Red and Blue seat columns (players, placed bots, empty seats),
//            the room's settings (editable by the host of a custom lobby, read-only for
//            everyone else), presets, lobby chat, and Leave / Ready / Start
// Owns the connection until the match starts, then hands it to Game (hooks.start).
// Issue #19: the session outlives the panel (net/onlineSession.ts has the rules). Closing the
// panel while seated (✕ "Back to garage", Escape, Game's closeMenus) keeps the seat: the garage
// shows `chip` ("Online · Room K7QZ · 3 players", with Leave), which opens the lobby again.
// Closed with no seat, the connection is dropped as before. The robot picked in the garage is
// sent as `loadout` (robotChanged) and every seat shows each player's robot and rank.
// What to do once connected is the open() intent (ui/play/playMenu.ts): 'quick' joins quick play
// straight from the connect screen, never showing the browser (PLAY → Quick match); 'join' joins
// one room; 'browse' shows the browser. Deep links set the intent when open() is given none:
// ?lobby=quick and ?room=CODE — once per page load, however the panel was opened (?online=1
// opens it and connects). Not ?quick=1: that already starts an offline match at boot (boot.ts).
// Issue #121, parties: in a party of two or more only the leader starts matches, so the browser's
// Quick play / Create lobby / Join wait with the reason (hooks.party); a member called by the
// leader's queueing opens with the 'follow' intent (sends `quick`, which seats them with the party);
// the chip carries a "Party 3/5" badge. Issue #152: a member held in a lobby is taken out of it by
// the leader's queueing and seated with the party on the same connection (followParty: the room
// list in between does not let the session go; the chip then shows the party's room).
// The Server address sits behind an "Advanced" disclosure, closed when the page has its own server.
// Everything a server sends (names, chat, refusals) is shown with textContent, never as HTML.
// The lobby model and its rules live in src/shared/net/lobby.ts; this file only draws it.
// Maps show their plan (ui/maps/mapThumbs.ts): on the pool cards, beside the lobby's match line
// and in the room list; pointing at or focusing a single map shows the large preview.

import { BATTLE_MAP_IDS, getMap, hasMap } from '../../shared/maps';
import { FILL_OPTIONS, humanSeats, LOBBY_PRESETS, MAX_TEAM_SIZE, NON_LOBBY_MODES, poolLabel, SKILL_LABEL, TEAMS, type Fill, type HumanSeat, type LobbySettings, type LobbyView, type RoomKind, type RoomSummary } from '../../shared/net/lobby';
import { GAME_UPDATED_CODE, MAX_CHAT_LENGTH, NOT_OWNED_CODE, ROBOT_LOCKED_CODE, SERVER_UPDATING_CODE, type ClientMessage, type ServerMessage } from '../../shared/net/protocol';
import type { Difficulty, Loadout, Team } from '../../shared/types';
import { DEFAULT_MODE_ID, getModeInfo, listModes, modeFitsMap } from '../../sim/modes';
import { canChat, hideLobby, isBlocked, isMuted, showChatLine, toggleBlock, toggleMute, type ChatPrefs } from '../profile/chatPrefs';
import { openReportDialog } from '../ui/common/reportDialog';
import { copyText } from '../ui/dom';
import { legalLinksHtml } from '../ui/legal';
import { onlineIntro, onlineLinkIntent, type DeepLink, type OnlineIntent } from '../ui/play/playMenu';
import { canAutoRetry, LOBBY_RETRY_MS, retryableRefusal, RetryRun } from './connectionState';
import { lobbyMapItems, type MapItem } from '../ui/maps/mapItems';
import { MapPreview, poolThumb, prefetchThumbs, releaseThumbs, sizeText, thumbImg } from '../ui/maps/mapThumbs';
import { bootDeepLink } from './deepLink';
import { defaultServerAddress, fetchServerConfig, forgetServerAddress, helloMessage, looksLikeJoinCode, NetClient, netSimFromUrl, normaliseServerAddress, rememberedJoinCode, rememberJoinCode, rememberServerAddress, roomInviteLink, type NetCloseInfo, type ServerConfig } from './NetClient';
import type { MatchHandBack } from './NetDriver';
import { OnlineSession, PARTY_FOLLOW_MS, PARTY_PULL_MS, type SentRobot } from './onlineSession';
import { REJOIN_ATTEMPT_TIMEOUT_MS } from './rejoinSocket';
import type { PostMatchAction } from './postMatch';
import { refusalNotice, type RefusalNotice } from './refusalNotice';
import { padMarkHtml } from '../ui/padMark';

/** A refusal's tone for a garage notice: the calm ones (server updating) stay calm. */
const noticeTone = (n: RefusalNotice): 'info' | 'bad' => (n.tone === 'bad' ? 'bad' : 'info');
/** The garage notice when a held lobby's connection is gone for good. */
const LOST_LOBBY_NOTICE = 'Lost the connection to the online lobby.';
/** The robot as the session tracks it: its slot and its loadout as text (the comparison key). */
const sentRobot = (r: { slot: number; loadout: Loadout }): SentRobot => ({ slot: r.slot, key: JSON.stringify(r.loadout) });
import './online.css';
import { prompts } from '../promptHub';

export type HelloData = Omit<Extract<ClientMessage, { t: 'hello' }>, 't' | 'v' | 'code'>;
export type StartMessage = Extract<ServerMessage, { t: 'start' }>;

export interface OnlineFlowHooks {
  /** What to send in `hello` (name, the selected robot's loadout, ammo, damage, level), or an error text. */
  hello(): HelloData | string;
  /**
   * The match starts: Game takes over the connection. `room`: the lobby it started from (the Esc
   * menu's invite). `robotSlot`: the profile slot of the robot last sent to the server.
   */
  start(client: NetClient, msg: StartMessage, room: StartRoom | null, robotSlot: number | null): void;
  /** The garage's selected robot, or null when it is not complete (issue #19: sent as `loadout`). */
  robot(): { slot: number; loadout: Loadout } | null;
  /** A line for the garage while the panel is closed (the session was lost, a robot refused…). */
  notice(text: string, tone: 'info' | 'bad'): void;
  /** A picture of a robot (render/parts/icons.ts) for the lobby seats; none: the seats show initials. */
  robotIcon?(look: Loadout): string;
  /** Issue #38: this device's chat setting and the pilots muted or blocked on it (profile settings). */
  chatPrefs?(): ChatPrefs;
  /** Issue #38: a pilot was muted, blocked or let back (saved in the profile settings). */
  setChatPrefs?(p: ChatPrefs): void;
  /**
   * Issue #123: a verified pilot (a pilot account) was blocked or unblocked here. True when the block
   * is also kept on the server (this player is signed in too): their friend requests stop reaching you.
   */
  accountBlock?(name: string, blocked: boolean): boolean;
  /** Issue #35: open a signed-in pilot's card (a lobby seat's Profile). Unset: no Profile button. */
  viewPilot?(name: string): void;
  /** While a match's results show (issue #20): where the player stands changed (session.postMatch()). */
  changed?(): void;
  /**
   * Issue #121: the player's party when it has two members or more (else null): its size, and why
   * this player cannot start a match now (a member: the leader starts them; the leader: "Waiting for…").
   */
  party?(): { size: number; max: number; blocker: string | null } | null;
  /** Issue #45: the server refused this page as built from other rules (GAME_UPDATED_CODE): offer a reload. */
  updated?(): void;
}

/** The room a match was started from. */
export interface StartRoom {
  code: string;
  kind: RoomKind;
}

type Screen = 'connect' | 'browser' | 'lobby';
type Tone = '' | 'bad' | 'good';

const SKILLS: Difficulty[] = ['easy', 'normal', 'hard'];
const CHAT_LINES = 80;
/** The ?lobby=quick / ?room= deep link has been followed (once per page load). */
let deepLinkUsed = false;

/** The page's deep link (taken at startup, issue #29) while it has not been followed yet (the PLAY menu's default follows it). */
export function pendingDeepLink(): DeepLink {
  if (deepLinkUsed) return { lobby: null, room: null };
  const { lobby, room, party } = bootDeepLink();
  return { lobby, room, party };
}

const sameIntent = (a: OnlineIntent | null, b: OnlineIntent): boolean => !!a && a.kind === b.kind && (a.kind !== 'join' || (b.kind === 'join' && a.room === b.room));

// ------------------------------------------------------------------ small helpers

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement | DocumentFragment, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text !== undefined) e.textContent = text;
  parent?.appendChild(e);
  return e;
}

/** A button carrying its action in data-net (the panel has one delegated click handler). */
function btn(cls: string, parent: HTMLElement | DocumentFragment, text: string, net: string, data: Record<string, string | number> = {}): HTMLButtonElement {
  const b = el('button', cls, parent, text);
  b.type = 'button';
  b.dataset.net = net;
  for (const [k, v] of Object.entries(data)) b.dataset[k] = String(v);
  return b;
}

const modeName = (id: string): string => getModeInfo(id)?.name ?? id;
const mapName = (id: string): string => (hasMap(id) ? getMap(id).name : id);
const teamName = (t: Team): string => (t === 'red' ? 'Red' : 'Blue');
const otherTeam = (t: Team): Team => (t === 'red' ? 'blue' : 'red');
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Modes a lobby may pick. */
function lobbyModes(): { id: string; name: string; description: string }[] {
  return listModes().filter((m) => !NON_LOBBY_MODES.has(m.id));
}

/** The lobby's map line: one map by name, or "Random · N maps". */
const poolText = (pool: readonly string[], map: string): string => (pool.length > 1 ? poolLabel(pool, mapName) : mapName(pool[0] ?? map));

/** What an empty seat turns into at the start. */
function emptySeatText(fill: Fill): string {
  if (fill === 'off') return 'stays empty';
  if (fill === 'mixed') return 'a bot fills it (mixed skills)';
  return `${fill === 'easy' ? 'an' : 'a'} ${SKILL_LABEL[fill]} bot fills it`;
}

function roomBots(r: RoomSummary): string {
  if (r.bots <= 0) return 'No bots';
  return r.fill === 'off' ? plural(r.bots, 'bot') : `${plural(r.bots, 'bot')} · ${SKILL_LABEL[r.fill]}`;
}

function roomState(r: RoomSummary): { text: string; tone: string } {
  if (r.state === 'running') return { text: 'In battle', tone: 'bad' };
  if (r.state === 'starting') return { text: 'Starting', tone: 'warn' };
  if (r.kind === 'quick' && r.countdown !== null && r.countdown > 0) return { text: `Starts in ${r.countdown} s`, tone: 'warn' };
  return { text: 'Waiting', tone: 'good' };
}

function lobbyTitle(L: LobbyView): string {
  if (L.kind === 'quick') return 'Quick play';
  const host = humanSeats(L).find((s) => s.id === L.host);
  return host ? `${host.name}'s lobby` : 'Custom lobby';
}

const humansOn = (L: LobbyView, t: Team): number => L.teams[t].filter((s) => s.kind === 'human').length;
const myTeam = (L: LobbyView): Team | null => TEAMS.find((t) => L.teams[t].some((s) => s.kind === 'human' && s.id === L.you)) ?? null;
const isHost = (L: LobbyView): boolean => L.kind === 'custom' && L.host === L.you;

/** A segmented control (theme sub-tabs); its buttons carry data-net="set" + data-k / data-v. */
interface Seg {
  root: HTMLDivElement;
  buttons: HTMLButtonElement[];
}

function segmented(parent: HTMLElement, net: string, k: string, items: { v: string; label: string; title?: string }[], cls = ''): Seg {
  const root = el('div', `by-tabs by-tabs--sub net-seg ${cls}`, parent);
  root.setAttribute('role', 'group');
  const buttons = items.map((i) => {
    const b = btn('by-tab', root, i.label, net, { k, v: i.v });
    if (i.title) b.title = i.title;
    return b;
  });
  return { root, buttons };
}

function setSeg(s: Seg, v: string, disabled: boolean): void {
  for (const b of s.buttons) {
    const on = b.dataset.v === v;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', String(on));
    b.disabled = disabled;
  }
}

/** A labelled group in the settings panel. */
function group(parent: HTMLElement, label: string): HTMLDivElement {
  const g = el('div', 'net-set', parent);
  el('div', 'net-set__label', g, label);
  return g;
}

// ------------------------------------------------------------------ the panel

export class OnlineFlow {
  private root: HTMLDivElement | null = null;
  private box!: HTMLDivElement;
  /** Slot at the top of the box (setExtra). */
  private extra: HTMLDivElement | null = null;
  private screen: Screen = 'connect';
  private client: NetClient | null = null;
  private pingTimer = 0;
  /** The server's refusal, shown instead of the generic "disconnected" line. */
  private refused: RefusalNotice | null = null;
  /** The code of that refusal (issue #127: "already connected" is tried again while reconnecting). */
  private refusedCode: string | null = null;
  /** What the page's own origin said (production server) — resolved once per open. */
  private config: ServerConfig | null = null;
  private ready: Promise<void> = Promise.resolve();
  private configSettled = true;
  private addrEdited = false;
  /** What to do when the first room list arrives (null: show the browser). */
  private intent: OnlineIntent | null = null;
  /** The first room list of this connection has arrived. */
  private gotRooms = false;
  /** Quick match sent `quick` from the connect screen: the browser stays hidden until the lobby. */
  private quickPending = false;
  /** A server line that came outside a lobby (e.g. "you play as a guest", issue #31): repeated in the next lobby chat. */
  private joinNotice: string | null = null;
  /** Issue #38: false once the server said chat is off on it (CHAT=off); the chat input hides. */
  private serverChatOn = true;
  /** Issue #26: reconnecting by itself after the connection dropped in the browser or a lobby (connectionState.ts), and the timer of the next attempt. */
  private retry: RetryRun | null = null;
  private retryTimer = 0;
  /** Issue #119: reconnecting a held seat (the session runs the attempts): the server the seat is on, the timer of the next attempt, and the current attempt's give-up timer. */
  private seatServer: string | null = null;
  private heldRetryTimer = 0;
  private heldAttemptTimer = 0;

  // connect screen
  private connectView!: HTMLDivElement;
  private intro!: HTMLDivElement;
  private status!: HTMLDivElement;
  private advanced!: HTMLDetailsElement;
  private addr!: HTMLInputElement;
  private code!: HTMLInputElement;
  private codeField!: HTMLLabelElement;
  private connectBtn!: HTMLButtonElement;

  // browser screen
  private browserView!: HTMLDivElement;
  private serverLabel!: HTMLSpanElement;
  private browserStatus!: HTMLDivElement;
  /** Issue #121: why a party member (or a leader still waiting) cannot start a match from here. */
  private partyNote!: HTMLDivElement;
  private roomCode!: HTMLInputElement;
  private roomList!: HTMLDivElement;
  private roomCount!: HTMLSpanElement;
  private rooms: RoomSummary[] = [];
  /** A quick / create / join request is on its way (buttons wait for the answer). */
  private busy = false;
  private busyTimer = 0;

  // lobby screen
  private lobbyView!: HTMLDivElement;
  private lobbyHead!: HTMLDivElement;
  private teamsEl!: HTMLDivElement;
  private chatLog!: HTMLDivElement;
  private chatInput!: HTMLInputElement;
  private chatRow!: HTMLDivElement;
  private lobbyStatus!: HTMLDivElement;
  private readyBtn!: HTMLButtonElement;
  private startBtn!: HTMLButtonElement;
  private footNote!: HTMLDivElement;
  private set!: {
    panel: HTMLDivElement;
    note: HTMLSpanElement;
    presets: HTMLDivElement;
    mode: HTMLSelectElement;
    size: Seg;
    fill: Seg;
    backfill: Seg;
    afk: Seg;
    slowdown: Seg;
    pool: HTMLDivElement;
    summary: HTMLSpanElement;
    quick: HTMLDivElement;
  };
  /** Maps a lobby may pick, rotation first (the pool picker's order); worked out when the panel
   *  first needs them, never at boot. */
  private get mapList(): MapItem[] {
    return lobbyMapItems();
  }
  /** The large map preview inside the panel (while it is open). */
  private preview: MapPreview | null = null;
  private lobby: LobbyView | null = null;
  /** Left the lobby; ignore lobby updates still on the way until `rooms` arrives. */
  private leaving = false;
  /** Host: skill for the next "+ Add bot" on each team. */
  private addSkill: Record<Team, Difficulty> = { red: 'normal', blue: 'normal' };
  /** Host: a kick button waiting for its confirming second click. */
  private kickArm: { id: number; timer: number } | null = null;
  private copiedUntil = 0;
  private copyTimer = 0;
  /** Issue #29: Copy invite also carries the server's join code (in the link's #join= fragment). Off by default; never stored. */
  private inviteWithCode = false;
  /** Issue #29: the host pressed the browser's Back on the lobby once (the timer that forgets it); a second Back within a few seconds leaves it. */
  private leaveArmTimer = 0;
  private statusTimer = 0;

  /** The session's lifetime apart from the panel (issue #19). */
  readonly session = new OnlineSession();
  /** The garage's session chip (Game mounts it in the garage's bottom bar; hidden unless the session is held). */
  readonly chip: HTMLDivElement;
  private chipText!: HTMLElement;
  private chipStatus!: HTMLElement;
  private chipOpen!: HTMLButtonElement;
  /** Issue #121: the chip's "Party 3/5" badge. */
  private chipParty!: HTMLElement;
  /** Sends the garage's robot shortly after the last change (robotChanged). */
  private robotTimer = 0;
  /** Held, the server sent us back to the room list: wait a moment for its reason, then let go. */
  private orphanTimer = 0;
  /** Issue #152: a held seat called by the party's leader: the pull window, then the wait for the party's seat (followParty). */
  private partyTimer = 0;
  /** Issue #152: who queued the party (followParty), for the garage notice when the seat is pulled. */
  private partyBy = 'Your party leader';

  constructor(
    private readonly parent: HTMLElement,
    private readonly hooks: OnlineFlowHooks,
  ) {
    this.chip = this.buildChip();
  }

  /**
   * Issue #22: an element shown at the top of the panel in every view (the first-time controls
   * card, which must not float over the lobby), or null to remove it. Lasts until the panel is rebuilt.
   */
  setExtra(node: HTMLElement | null): void {
    if (!this.extra) return;
    this.extra.replaceChildren(...(node ? [node] : []));
    this.extra.hidden = !node;
  }

  /** The panel is on screen. */
  get isOpen(): boolean {
    return !!this.root && this.session.panelOpen;
  }

  /** Seated in a lobby (the panel open or not), or getting that seat back after a drop (issue #119). */
  get inLobby(): boolean {
    return (!!this.client && this.session.phase === 'lobby') || this.session.phase === 'reconnecting';
  }

  /**
   * Open the panel. `intent`: what to do once connected (default: the page's deep link, else the
   * browser). A 'quick' or 'join' intent connects by itself, like `autoConnect`. While seated in
   * a lobby (the panel closed) it shows that lobby again, whatever the intent.
   */
  open(opts: { autoConnect?: boolean; intent?: OnlineIntent } = {}): void {
    // Issue #119: the held seat is being got back; the chip shows how it goes, and the lobby once in.
    if (this.session.phase === 'reconnecting') return this.hooks.notice('Reconnecting to your online lobby…', 'info');
    if (this.root && this.inLobby) return this.reveal();
    this.close();
    this.intent = opts.intent ?? onlineLinkIntent(pendingDeepLink());
    const autoConnect = !!opts.autoConnect || (opts.intent !== undefined && opts.intent.kind !== 'browse');
    const root = this.buildPanel();
    this.session.showPanel();
    this.show('connect');
    // Is this page served by a game server (the production entry)? Then default to it.
    // (Asked again on every open when an earlier attempt got no answer.)
    this.config = null;
    this.configSettled = false;
    this.ready = fetchServerConfig().then((cfg) => {
      this.config = cfg;
      this.configSettled = true;
      if (!this.root || this.root !== root) return;
      this.intro.textContent = onlineIntro(!!cfg, window.location.hostname);
      // No server of its own: the address is the first thing to fill in.
      if (!cfg) this.advanced.open = true;
      if (cfg) {
        if (cfg.joinCode) this.codeField.hidden = false;
        // This page has its own server: a remembered address is at best redundant, at worst
        // something mistyped once (a join code in the Server field) that would stick forever.
        forgetServerAddress();
      }
      // Issue #25: a rejoin goes back to the server the battle was played on, whatever the default.
      const it = this.intent;
      if (!this.addrEdited && !this.client) this.addr.value = it?.kind === 'rejoin' ? it.server : defaultServerAddress(cfg);
    });
    // Straight to the lobby browser when nothing needs asking: a deep link, or a page served
    // by a game server that needs no join code (or has one remembered).
    void this.ready.then(() => {
      if (this.root !== root || this.client) return;
      const cfg = this.config;
      if (autoConnect || (cfg && (!cfg.joinCode || this.code.value.trim()))) this.connect();
    });
  }

  /** The panel's three screens, in the page (Online panel). */
  private buildPanel(): HTMLDivElement {
    const root = el('div', 'by-modal net-modal');
    this.box = el('div', 'by-modal__box net-box', root);
    // Issue #22: a slot at the top of the box for the lobby's controls card (setExtra).
    this.extra = el('div', 'net-extra', this.box);
    this.extra.hidden = true;
    this.buildConnect();
    this.buildBrowser(pendingDeepLink().room ?? '');
    this.buildLobby();
    root.addEventListener('click', (e) => this.onClick(e, root));
    this.preview = new MapPreview(root);
    this.parent.appendChild(root);
    this.root = root;
    return root;
  }

  /**
   * A match ended normally and Game hands its connection back (issue #20) while the results show.
   * The panel is built hidden: the server seats the player in the custom room's lobby again, or
   * sends it to the room list after quick play, and the results screen offers Back to lobby or
   * Queue again (afterResults). `back` carries the messages that came in since the match ended
   * and how the connection closed, if it has; `players` is how many humans played the match.
   */
  afterMatch(client: NetClient, back: MatchHandBack, room: StartRoom, players: number): void {
    this.close();
    const root = this.buildPanel();
    root.style.display = 'none';
    this.show('connect');
    this.client = client;
    this.gotRooms = true; // the join code (if any) was settled when this connection opened
    this.connectBtn.disabled = true;
    this.addr.disabled = this.code.disabled = true;
    this.addr.value = client.url;
    try {
      this.serverLabel.textContent = `Server ${new URL(client.url).host}`;
    } catch {
      this.serverLabel.textContent = `Server ${client.url}`;
    }
    this.session.matchOver(room, players);
    for (const m of back.pending) this.onMessage(m);
    if (back.closed) return this.onClosed(back.closed);
    client.onClose = (info) => this.onClosed(info);
    client.listen((m) => this.onMessage(m));
    this.pingTimer = window.setInterval(() => client.send({ t: 'ping', c: performance.now() }), 2000);
    this.hooks.changed?.();
  }

  /**
   * The player's choice on a match's results screen (issue #20): Back to lobby shows the room's
   * lobby again; Queue again asks for a new quick-play room with this connection (a new one if it
   * is gone); Garage leaves the room and closes the connection.
   */
  afterResults(action: Exclude<PostMatchAction, 'continue'>): void {
    this.session.leftResults();
    if (action === 'garage') return this.close();
    if (action === 'lobby') return this.inLobby ? this.open() : this.close();
    if (!this.root || !this.client || this.session.phase !== 'browsing') return this.open({ intent: { kind: 'quick' } });
    this.session.showPanel();
    this.root.style.display = '';
    this.show('connect');
    this.connectView.classList.add('net-connect--joining');
    this.quickPending = true;
    this.setStatus('Finding a quick play room…', '', 'connect');
    this.send({ t: 'quick' });
  }

  /**
   * Issue #152: the party's leader `by` queued the party while the panel is closed
   * (Game.partyQueued). A held seat is taken out of its lobby and seated with the party: the room
   * list in between does not let the connection go (onlineSession.ts partyCalled). A seat not taken
   * out within PARTY_PULL_MS was not pulled (the leader came to this room); one that was waits up
   * to PARTY_FOLLOW_MS for the party's seat. The panel stays closed; the chip shows the new room.
   */
  followParty(by: string): void {
    if (!this.client || !this.session.partyCalled()) return;
    this.partyBy = by;
    window.clearTimeout(this.orphanTimer);
    window.clearTimeout(this.partyTimer);
    // The pull's room list may already be in (it comes on the other socket): then it was pulled.
    if (this.session.phase === 'browsing') return this.awaitPartySeat();
    this.partyTimer = window.setTimeout(() => this.session.partyPullMissed(), PARTY_PULL_MS);
  }

  /** Issue #152: pulled out of the held lobby for the party: say so, and wait for the party's seat (PARTY_FOLLOW_MS at most). */
  private awaitPartySeat(): void {
    window.clearTimeout(this.orphanTimer);
    window.clearTimeout(this.partyTimer);
    this.hooks.notice(`${this.partyBy} is taking the party to a new match — joining them…`, 'info');
    this.partyTimer = window.setTimeout(() => {
      this.session.partyWaitOver();
      if (this.session.orphaned) this.letGo('Your party went on without you. PLAY finds a new battle.', 'info');
    }, PARTY_FOLLOW_MS);
  }

  /** Escape from the garage: closes the panel; a lobby seat is kept (issue #19: leaving is explicit). */
  escape(): boolean {
    if (!this.isOpen) return false;
    this.hide();
    return true;
  }

  /**
   * Close the panel. Seated in a lobby, the session is held: the seat and the connection stay
   * and the garage chip shows the room. Otherwise there is nothing to keep, so it closes.
   */
  hide(): void {
    if (!this.root) return;
    if (!this.inLobby) return this.close();
    this.session.hidePanel();
    this.root.style.display = 'none';
    this.preview?.hide();
    this.disarmKick();
    this.renderChip();
  }

  /** Show the held lobby again (the chip, or PLAY while seated). */
  private reveal(): void {
    if (!this.root) return;
    this.session.showPanel();
    this.root.style.display = '';
    this.show('lobby');
    this.renderLobby();
    this.renderChip();
  }

  /** Close the panel and the connection (a seat is given up: the server takes the player out). */
  close(): void {
    this.stopRetry();
    this.session.hidePanel();
    this.dropClient();
    window.clearTimeout(this.statusTimer);
    window.clearTimeout(this.busyTimer);
    window.clearTimeout(this.copyTimer);
    this.inviteWithCode = false;
    this.disarmLeave();
    this.disarmKick();
    this.preview?.hide();
    this.preview = null;
    this.root?.remove();
    this.root = null;
    releaseThumbs(); // a battle keeps none of the lobby's map pictures
    this.lobby = null;
    this.rooms = [];
    this.renderChip();
  }

  /** Leave the lobby from the garage chip: the seat and the connection go. */
  private leaveFromChip(): void {
    if (!this.inLobby) return this.close();
    this.send({ t: 'leave' });
    this.close();
    this.hooks.notice('You left the online lobby.', 'info');
  }

  /**
   * The garage's selected robot may have changed (Game calls this on every profile change): the
   * robot is sent shortly after the last change, and only when it differs from the server's.
   */
  robotChanged(): void {
    if (!this.client) return;
    window.clearTimeout(this.robotTimer);
    this.robotTimer = window.setTimeout(() => this.syncRobot(), 200);
  }

  private syncRobot(): void {
    if (!this.client) return;
    const r = this.hooks.robot();
    // An unfinished robot is never sent: the seat keeps the last complete one.
    if (r && this.session.robotPicked(sentRobot(r))) this.send({ t: 'loadout', loadout: r.loadout });
  }

  // ------------------------------------------------------------------ garage chip

  private buildChip(): HTMLDivElement {
    const chip = el('div', 'net-chip');
    chip.hidden = true;
    chip.setAttribute('role', 'status');
    const open = (this.chipOpen = el('button', 'net-chip__open', chip));
    open.type = 'button';
    open.title = 'Open the lobby — your seat is kept while you change your robot';
    el('span', 'net-chip__dot', open);
    const txt = el('span', 'net-chip__txt', open);
    this.chipText = el('b', 'net-chip__room', txt);
    this.chipStatus = el('span', 'net-chip__status', txt);
    this.chipParty = el('span', 'by-chip net-chip__party', open);
    this.chipParty.hidden = true;
    const leave = el('button', 'by-btn by-btn--sm by-btn--ghost net-chip__leave', chip, 'Leave');
    leave.type = 'button';
    leave.title = 'Leave the online lobby';
    open.addEventListener('click', () => this.open());
    leave.addEventListener('click', () => this.leaveFromChip());
    return chip;
  }

  private renderChip(): void {
    const c = this.session.chip();
    this.chip.hidden = !c;
    if (!c) return;
    this.chipText.textContent = c.text;
    this.chipStatus.textContent = c.status;
    // Issue #119: while reconnecting there is no lobby to open yet (Leave still gives the seat up).
    const reconnecting = this.session.phase === 'reconnecting';
    this.chip.classList.toggle('net-chip--reconnecting', reconnecting);
    this.chipOpen.disabled = reconnecting;
    // Issue #121: "Party 3/5" while in a party of two or more.
    const p = this.hooks.party?.();
    this.chipParty.hidden = !p;
    this.chipParty.textContent = p ? `Party ${p.size}/${p.max}` : '';
  }

  // ------------------------------------------------------------------ building

  private buildConnect(): void {
    const v = (this.connectView = el('div', 'net-view net-connect', this.box));
    el('div', 'by-modal__title', v, 'Online');
    this.intro = el('div', 'by-sub net-intro', v, onlineIntro(false, window.location.hostname));
    const form = el('div', 'net-form', v);
    // The raw address is for running your own server: behind "Advanced" (opened when the page
    // has no server of its own, or the player asks to change server).
    this.advanced = el('details', 'net-adv', form);
    el('summary', 'net-adv__summary by-sub', this.advanced, 'Advanced');
    const l1 = el('label', 'net-field', this.advanced);
    el('span', 'by-sub', l1, 'Server');
    this.addr = el('input', 'by-input net-addr', l1);
    this.addr.value = defaultServerAddress();
    this.addr.spellcheck = false;
    this.addr.setAttribute('aria-label', 'Server address');
    // Friends-only servers: the join code (asked once, remembered for this site).
    this.codeField = el('label', 'net-field net-field--code', form);
    el('span', 'by-sub', this.codeField, 'Join code');
    this.code = el('input', 'by-input net-code', this.codeField);
    this.code.maxLength = 64;
    this.code.spellcheck = false;
    this.code.autocomplete = 'off';
    this.code.setAttribute('aria-label', 'Join code');
    this.code.value = rememberedJoinCode();
    this.codeField.hidden = !this.code.value;
    this.addr.addEventListener('input', () => (this.addrEdited = true));
    for (const inp of [this.addr, this.code]) inp.addEventListener('keydown', (e) => e.key === 'Enter' && (this.stopRetry(), this.connect()));
    this.status = el('div', 'net-status by-sub', v, 'Not connected.');
    const actions = el('div', 'by-modal__actions', v);
    btn('by-btn by-btn--ghost', actions, 'Cancel', 'cancel');
    this.connectBtn = btn('by-btn by-btn--primary by-btn--lg', actions, 'Connect', 'connect');
    el('div', 'by-sub g-legal net-legal', v).innerHTML = legalLinksHtml();
  }

  private buildBrowser(roomParam: string): void {
    const v = (this.browserView = el('div', 'net-view net-browser', this.box));
    const head = el('div', 'net-bhead', v);
    el('div', 'by-modal__title net-bhead__title', head, 'Online');
    const srv = el('div', 'net-bhead__server', head);
    this.serverLabel = el('span', 'by-sub net-bhead__addr', srv);
    btn('net-link', srv, 'Change server', 'change-server');
    btn('by-btn by-btn--ghost by-btn--sm by-btn--icon net-close', head, '✕', 'close').setAttribute('aria-label', 'Close');

    const hero = el('div', 'net-hero', v);
    const q = el('div', 'net-hero__card net-hero__card--quick', hero);
    btn('by-btn by-btn--battle net-hero__btn', q, 'Quick play', 'quick');
    el('div', 'by-sub', q, '5v5 right now. Bots fill the empty seats.');
    const c = el('div', 'net-hero__card', hero);
    btn('by-btn by-btn--primary by-btn--lg net-hero__btn', c, 'Create lobby', 'create');
    el('div', 'by-sub', c, 'Your lobby: pick teams, bots, mode and map.');
    const j = el('div', 'net-hero__card net-hero__card--join', hero);
    el('div', 'net-hero__label', j, 'Room code');
    const row = el('div', 'net-hero__joinrow', j);
    this.roomCode = el('input', 'by-input net-roomcode', row);
    this.roomCode.maxLength = 16;
    this.roomCode.placeholder = 'ROOM';
    this.roomCode.spellcheck = false;
    this.roomCode.autocomplete = 'off';
    this.roomCode.setAttribute('aria-label', 'Room code');
    this.roomCode.value = roomParam.toUpperCase();
    this.roomCode.addEventListener('keydown', (e) => e.key === 'Enter' && this.joinByCode());
    btn('by-btn by-btn--sm', row, 'Join', 'join-code');
    // Issue #121: why a party member (or a leader still waiting) cannot start a match here.
    this.partyNote = el('div', 'net-status by-sub net-party-note', v);
    this.partyNote.hidden = true;

    this.browserStatus = el('div', 'net-status by-sub', v);
    const listHead = el('div', 'net-listhead', v);
    el('span', 'net-listhead__title', listHead, 'Open lobbies');
    this.roomCount = el('span', 'by-chip net-listhead__count', listHead, '0');
    const cols = el('div', 'by-row by-row--head net-room net-room--head', v);
    for (const h of ['Lobby', 'Mode · Map', 'Size', 'Players', 'Bots', 'State', '']) el('span', '', cols, h);
    this.roomList = el('div', 'by-list by-scroll net-rooms', v);
    el('div', 'by-sub g-legal net-legal', v).innerHTML = legalLinksHtml();
  }

  private buildLobby(): void {
    const v = (this.lobbyView = el('div', 'net-view net-lobby', this.box));
    this.lobbyHead = el('div', 'net-lhead', v);
    // 2x2: teams | setup on top, map pool | chat below (stacks on narrow windows).
    const grid = el('div', 'net-lgrid', v);
    this.teamsEl = el('div', 'net-teams', grid);
    const side = el('div', 'net-lside', grid);
    const poolBox = el('div', 'net-pool', grid);
    // Chat keeps its own container: lobby updates rebuild the rest, never the log or input.
    const chat = el('div', 'net-lchat', grid);
    this.chatLog = el('div', 'net-lchat__log by-scroll', chat);
    this.chatLog.setAttribute('aria-live', 'polite');
    const crow = (this.chatRow = el('div', 'net-lchat__row', chat));
    this.chatInput = el('input', 'by-input net-lchat__input', crow);
    this.chatInput.maxLength = MAX_CHAT_LENGTH;
    this.chatInput.placeholder = 'Say something to the lobby…';
    this.chatInput.setAttribute('aria-label', 'Lobby chat');
    this.chatInput.addEventListener('keydown', (e) => e.key === 'Enter' && this.sendChat());
    btn('by-btn by-btn--sm', crow, 'Send', 'chat-send');

    // Settings: built once, updated in place (an open dropdown survives lobby updates).
    const st = el('div', 'by-panel__title net-lside__title', side, 'Battle setup');
    const note = el('span', 'net-lside__note', st);
    const pg = group(side, 'Presets');
    const presets = el('div', 'net-presets', pg);
    for (const p of LOBBY_PRESETS) {
      const b = btn('net-preset', presets, p.name, 'preset', { id: p.id });
      b.title = p.description;
    }
    const mode = el('select', 'by-select net-sel', group(side, 'Mode'));
    for (const m of lobbyModes()) {
      const o = el('option', '', mode, m.name);
      o.value = m.id;
      o.title = prompts.text(m.description);
    }
    mode.addEventListener('change', () => this.sendSettings({ mode: mode.value }));
    const size = segmented(
      group(side, 'Team size'),
      'set',
      'teamSize',
      Array.from({ length: MAX_TEAM_SIZE }, (_, i) => ({ v: String(i + 1), label: `${i + 1}v${i + 1}` })),
    );
    const fg = group(side, 'Empty seats');
    const fill = segmented(
      fg,
      'set',
      'fill',
      FILL_OPTIONS.map((f) => ({ v: f, label: SKILL_LABEL[f], title: f === 'off' ? 'Empty seats stay empty' : `Empty seats get ${f === 'mixed' ? 'bots of mixed skill' : `${SKILL_LABEL[f]} bots`} when the match starts` })),
    );
    fg.title = 'Bot difficulty for every seat nobody took';
    // Issue #25: what may happen to seats once the match runs (both on unless the host says no).
    const mg = group(side, 'During the battle');
    const backfill = segmented(mg, 'set', 'backfill', [
      { v: '1', label: 'Late joiners', title: 'Players who arrive in the first minute take over a bot' },
      { v: '0', label: 'No joining', title: 'Nobody joins once the match has started (dropped players can still rejoin)' },
    ]);
    const afk = segmented(mg, 'set', 'afk', [
      { v: '1', label: 'Idle → bot', title: 'A bot flies the robot of a player idle for 40 s, until they move again' },
      { v: '0', label: 'Idle stays', title: 'Idle players keep their robot' },
    ]);
    // Issue #68: controller players' opt-in aim slowdown (it never turns the camera), on unless the host says no.
    const slowdown = segmented(mg, 'set', 'slowdown', [
      { v: '1', label: 'Pad slowdown', title: 'Controller players who turned it on get aim slowdown: the stick turns slower over an enemy. It never turns the camera by itself' },
      { v: '0', label: 'No slowdown', title: 'No aim slowdown for anyone in this room' },
    ]);

    // Map pool: the host ticks maps; several = a random one of them when the match starts.
    const ph = el('div', 'net-pool__head', poolBox);
    el('span', 'net-set__label', ph, 'Map pool');
    const summary = el('span', 'net-pool__summary', ph);
    const quick = el('div', 'net-pool__quick', ph);
    btn('net-chipbtn', quick, 'Rotation maps', 'pool-rotation').title = 'The maps in the random rotation';
    btn('net-chipbtn', quick, 'All maps', 'pool-all');
    const tiles = el('div', 'net-pool__tiles', poolBox);
    const rot = new Set<string>(BATTLE_MAP_IDS);
    for (const m of this.mapList) {
      const tile = el('div', 'net-map', tiles);
      tile.dataset.map = m.id;
      // The preview hangs on the tile, so a guest (whose toggle is disabled) reaches it too.
      tile.dataset.previewMap = m.id;
      const tg = btn('net-map__toggle', tile, '', 'pool-toggle', { map: m.id });
      const pic = el('span', 'net-map__pic', tg);
      pic.appendChild(thumbImg(m.id, 'small'));
      el('span', 'net-map__tick', pic);
      const tx = el('span', 'net-map__text', tg);
      el('span', 'net-map__name', tx, m.name).title = m.name;
      el('span', 'net-map__size', tx, sizeText(m));
      const th = el('span', 'net-map__theme', tx);
      if (rot.has(m.id)) el('span', 'net-map__tag', th, 'Rotation');
      th.append(m.theme);
      const only = btn('net-map__only', tile, 'Only', 'pool-only', { map: m.id });
      only.title = `Play only ${m.name}`;
    }
    this.set = { panel: side, note, presets: pg, mode, size, fill, backfill, afk, slowdown, pool: poolBox, summary, quick };

    const foot = el('div', 'net-lfoot', v);
    const fl = el('div', 'net-lfoot__left', foot);
    btn('by-btn by-btn--ghost', fl, 'Leave', 'leave').title = 'Leave this lobby (back to the lobby list)';
    btn('by-btn by-btn--ghost net-lfoot__garage', fl, 'Back to garage', 'hide').title = 'Keep your seat and go to the garage: pick or tune your robot there, the lobby sees it';
    this.lobbyStatus = el('div', 'net-status net-lfoot__status by-sub', foot);
    this.footNote = el('div', 'net-lfoot__note', foot);
    this.readyBtn = btn('by-btn by-btn--lg net-ready', foot, 'Ready', 'ready');
    this.startBtn = btn('by-btn by-btn--primary by-btn--lg', foot, 'Start battle', 'start');
  }

  private show(s: Screen): void {
    this.screen = s;
    this.preview?.hide();
    this.connectView.hidden = s !== 'connect';
    this.browserView.hidden = s !== 'browser';
    this.lobbyView.hidden = s !== 'lobby';
    this.box.classList.toggle('net-box--wide', s !== 'connect');
    if (s !== 'lobby') this.disarmKick();
    if (s === 'browser') this.applyParty();
    if (s === 'lobby') {
      // The pool cards below the fold and the previews, after the visible cards (queued once;
      // already drawn pictures are skipped). Last, so the screen has switched whatever happens.
      const ids = this.mapList.map((m) => m.id);
      prefetchThumbs(ids, 'small');
      prefetchThumbs(ids, 'preview');
    }
  }

  // ------------------------------------------------------------------ status lines

  private setStatus(text: string, tone: Tone = '', on: Screen = this.screen, transientMs = 0): void {
    const node = on === 'connect' ? this.status : on === 'browser' ? this.browserStatus : this.lobbyStatus;
    if (!node) return;
    window.clearTimeout(this.statusTimer);
    node.textContent = text;
    node.className = `${node.className.replace(/\s*net-status--\w+/g, '')}${tone ? ` net-status--${tone}` : ''}`;
    if (transientMs > 0) {
      this.statusTimer = window.setTimeout(() => {
        if (node.textContent === text) node.textContent = '';
      }, transientMs);
    }
  }

  /** A refusal before a close, on the connect screen; issue #45's "the game was updated" gets a Reload button. */
  private showRefusal(n: RefusalNotice): void {
    this.setStatus(n.text, n.tone);
    if (!n.reload) return;
    const reload = el('button', 'by-btn by-btn--primary net-reload', undefined, 'Reload');
    reload.type = 'button';
    reload.addEventListener('click', () => window.location.reload());
    this.status.append(' ', reload);
  }

  // ------------------------------------------------------------------ connection

  private connect(): void {
    if (this.client || !this.root) return;
    if (!this.configSettled) {
      // Still asking the page's origin about its server: connect once that is known, so the
      // join code check and the default address are right.
      const root = this.root;
      this.setStatus('Looking for this site\'s server…', '', 'connect');
      this.connectBtn.disabled = true;
      void this.ready.then(() => {
        if (this.root !== root) return;
        this.connectBtn.disabled = false;
        this.connect();
      });
      return;
    }
    this.show('connect');
    const hello = this.hooks.hello();
    if (typeof hello === 'string') return this.setStatus(hello, 'bad');
    if (looksLikeJoinCode(this.addr.value)) {
      // The join code went into the Server field: move it where it belongs.
      if (!this.code.value.trim()) this.code.value = this.addr.value.trim();
      this.addr.value = defaultServerAddress(this.config);
      this.addrEdited = false;
      this.codeField.hidden = false;
      this.code.focus();
      return this.setStatus('That looked like a join code, so it is now in the Join code box. Check the server address, then Connect.', 'bad');
    }
    if (this.config?.joinCode && !this.code.value.trim()) {
      this.codeField.hidden = false;
      this.code.focus();
      return this.setStatus('This server needs a join code — ask whoever runs it.', 'bad');
    }
    const url = normaliseServerAddress(this.addr.value, this.config);
    this.addr.value = url;
    // Remember the address only where there is no server next to the page (dev / home
    // network); a page served by a game server always defaults to that server.
    if (!this.config) rememberServerAddress(url);
    this.setStatus(`Connecting to ${url}…`);
    // Quick match: nothing to fill in on the way, only the status line (the form comes back if
    // the connection fails).
    this.connectView.classList.toggle('net-connect--joining', this.intent?.kind === 'quick' || this.intent?.kind === 'follow');
    this.connectBtn.disabled = true;
    this.addr.disabled = this.code.disabled = true;
    const robot = this.hooks.robot();
    this.session.connecting(robot ? sentRobot(robot) : null);
    let host = url;
    try {
      host = new URL(url).host || url;
    } catch {
      /* keep the text */
    }
    this.serverLabel.textContent = `Server ${host}`;
    const sim = this.openSocket(url, hello);
    if (sim.lagMs || sim.lossPct) this.setStatus(`Connecting to ${url}… (simulating ${sim.lagMs} ms lag each way, ${sim.lossPct}% loss)`);
  }

  /** Open the connection to `url` and send `hello` (with the join code) once it is open. Returns the simulated network, if any. */
  private openSocket(url: string, hello: HelloData): ReturnType<typeof netSimFromUrl> {
    const sim = netSimFromUrl();
    const c = new NetClient(url, sim);
    this.client = c;
    this.serverChatOn = true;
    this.applyChatRow();
    const code = this.code.value.trim();
    c.onOpen = () => {
      this.setStatus('Connected. Fetching the lobbies…');
      // The account's session token goes only to this page's own server (helloMessage, issue #31).
      // Issue #127: Rejoin battle also sends the resume token, so a signed-in pilot's socket the
      // server still holds is replaced rather than refusing this one as already connected.
      const it = this.intent;
      c.send(helloMessage(it?.kind === 'rejoin' ? { ...hello, resume: it.resume } : hello, { url, cfg: this.config, code }));
      this.pingTimer = window.setInterval(() => c.send({ t: 'ping', c: performance.now() }), 2000);
    };
    c.listen((m) => this.onMessage(m));
    c.onClose = (info) => this.onClosed(info);
    return sim;
  }

  /** The connection closed (not by us): say why where the player is looking. */
  private onClosed(info: NetCloseInfo): void {
    const refused = this.refused;
    const refusedCode = this.refusedCode;
    this.refused = null;
    this.refusedCode = null;
    // Issue #127: "already connected" while reconnecting only means the account's dropped socket
    // has not gone yet: the run goes on (the server replaces that socket once it is silent).
    const notYet = refusedCode !== null && retryableRefusal(refusedCode);
    if (this.session.postMatch()) {
      // A match's results are on screen: their choices say it (issue #20).
      this.close();
      this.hooks.changed?.();
      return;
    }
    if (!this.session.panelOpen) {
      // Issue #119: a held seat dropped by the network (or a reconnect attempt that failed) is
      // tried again by itself, the chip showing how it goes.
      const url = this.client?.url ?? this.seatServer;
      if (this.session.connectionLost(info.code, refused ? (refusedCode ?? true) : false, performance.now())) {
        this.seatServer = url;
        this.dropClient(false);
        this.renderChip();
        return this.scheduleHeldRetry();
      }
      // Lost while the panel was closed (the garage chip): say so there and start afresh next time.
      this.close();
      this.hooks.notice(refused?.text ?? (info.reason ? `Online lobby: disconnected (${info.reason})` : LOST_LOBBY_NOTICE), refused ? noticeTone(refused) : 'bad');
      return;
    }
    const wasIn = this.screen !== 'connect';
    // Issue #26: where the player was, to go back there once reconnected (a lobby by its code).
    const back: OnlineIntent | null = this.lobby ? { kind: 'join', room: this.lobby.room } : null;
    this.dropClient();
    this.show('connect');
    if (refused && !(notYet && this.retry)) {
      this.stopRetry();
      return this.showRefusal(refused);
    }
    // Issue #26: a dropped connection in the browser or a lobby is tried again by itself, a few
    // times with backoff (connectionState.ts), before the connect screen is left to the player.
    const now = performance.now();
    if (this.retry) this.retry.failed(now, !notYet && !canAutoRetry(info.code));
    else if (wasIn && canAutoRetry(info.code)) {
      this.retry = new RetryRun(LOBBY_RETRY_MS, now);
      this.intent = back;
    }
    if (this.retry && !this.retry.exhausted) return this.scheduleRetry();
    const tried = this.retry?.tried ?? 0;
    this.stopRetry();
    const triedText = tried ? ` Tried ${tried} time${tried === 1 ? '' : 's'}.` : '';
    if (wasIn || tried > 0) return this.setStatus(`${info.reason ? `Disconnected: ${info.reason}` : 'Lost the connection to the server.'}${triedText}`, 'bad');
    this.setStatus(info.reason ? `Disconnected: ${info.reason}` : this.config ? 'Could not reach the server. Try again in a moment.' : 'Could not reach the server. Check the address and try again.', 'bad');
  }

  /** Issue #26: say when the next reconnect attempt comes, and make it then. */
  private scheduleRetry(): void {
    const run = this.retry;
    if (!run) return;
    window.clearTimeout(this.retryTimer);
    const wait = run.msUntilNext(performance.now()) ?? 0;
    const next = run.progress;
    this.setStatus(`Lost the connection. Reconnecting in ${Math.ceil(wait / 1000)} s (attempt ${next?.attempt ?? 1} of ${next?.of ?? 1})…`, 'bad');
    this.retryTimer = window.setTimeout(() => {
      if (this.retry !== run || !this.root || this.client || !run.due(performance.now())) return;
      this.connect();
      if (!this.client) {
        // Could not even start (the robot or the join code is missing): the connect screen says why.
        this.stopRetry();
        return;
      }
      this.setStatus(`Reconnecting… (attempt ${run.progress?.attempt ?? 1} of ${run.progress?.of ?? 1})`);
    }, wait);
  }

  /** Issue #26: no more reconnect attempts (back in, the player took over, or the panel closed). */
  private stopRetry(): void {
    window.clearTimeout(this.retryTimer);
    window.clearTimeout(this.heldRetryTimer);
    this.retry = null;
  }

  /** Issue #119: the held seat's next reconnect attempt, when the session says it is due. */
  private scheduleHeldRetry(): void {
    window.clearTimeout(this.heldRetryTimer);
    const wait = this.session.msUntilRetry(performance.now());
    if (wait !== null) this.heldRetryTimer = window.setTimeout(() => this.attemptHeld(), wait);
  }

  /** Issue #119: open a new connection for the held seat; its room list then joins the room by code (see 'rooms'). */
  private attemptHeld(): void {
    if (this.client || this.session.phase !== 'reconnecting') return;
    if (!this.session.retryDue(performance.now())) return this.scheduleHeldRetry();
    const hello = this.hooks.hello();
    if (typeof hello === 'string' || !this.seatServer) return this.letGo(typeof hello === 'string' ? hello : LOST_LOBBY_NOTICE, 'bad');
    const robot = this.hooks.robot();
    this.session.attempting(robot ? sentRobot(robot) : null);
    this.openSocket(this.seatServer, hello);
    this.renderChip();
    // An attempt that hangs (no answer, no close) counts as failed after a while.
    window.clearTimeout(this.heldAttemptTimer);
    this.heldAttemptTimer = window.setTimeout(() => {
      if (this.session.phase !== 'reconnecting' || !this.client) return;
      this.client.onClose = null;
      this.onClosed({ code: 1006, reason: '' });
    }, REJOIN_ATTEMPT_TIMEOUT_MS);
  }

  private send(m: ClientMessage): void {
    this.client?.send(m);
  }

  /** Drop the connection. `endSession` false: the session goes on without it (reconnecting, issue #119). */
  private dropClient(endSession = true): void {
    window.clearInterval(this.pingTimer);
    window.clearTimeout(this.robotTimer);
    window.clearTimeout(this.orphanTimer);
    window.clearTimeout(this.partyTimer);
    window.clearTimeout(this.heldAttemptTimer);
    if (endSession) this.session.ended();
    const c = this.client;
    this.client = null;
    c?.close();
    this.lobby = null;
    this.leaving = false;
    this.gotRooms = false;
    this.quickPending = false;
    this.joinNotice = null;
    this.setBusy(false);
    if (this.root) {
      this.connectView.classList.remove('net-connect--joining');
      this.connectBtn.disabled = false;
      this.addr.disabled = this.code.disabled = false;
      if (!this.codeField.hidden && !this.code.value) this.code.focus();
    }
  }

  private changeServer(): void {
    this.dropClient();
    this.show('connect');
    this.setStatus('Not connected.');
    this.advanced.open = true;
    this.addr.focus();
  }

  // ------------------------------------------------------------------ messages

  private onMessage(m: ServerMessage): void {
    const returning = this.session.phase === 'returning';
    this.handleMessage(m, returning);
    // Back from a match (issue #20): the server may not have the garage's robot; the results
    // screen's choices follow where the player stands.
    if (returning && this.session.phase !== 'returning' && this.session.phase !== 'closed') this.robotChanged();
    if (this.session.postMatch()) this.hooks.changed?.();
  }

  /** `returning`: the first word from the server after a match (issue #20). */
  private handleMessage(m: ServerMessage, returning: boolean): void {
    switch (m.t) {
      case 'rooms': {
        const wasSeated = this.session.phase === 'lobby';
        this.session.roomList();
        const rejoin = this.session.rejoinRoom;
        if (rejoin) {
          // Issue #119: a reconnect attempt for the held seat is in: the same room again, by its code.
          if (!this.gotRooms) this.send({ t: 'join', room: rejoin });
          this.gotRooms = true;
          break;
        }
        if (this.session.waitingForParty && !this.session.panelOpen) {
          // Issue #152: the party's leader took this held seat out of its lobby: the party's lobby follows (followParty).
          this.rooms = m.rooms;
          this.renderChip();
          if (wasSeated) this.awaitPartySeat();
          break;
        }
        if (this.session.orphaned) {
          // Held in the garage and sent back to the room list (kicked, the lobby expired, the
          // server is updating): its reason (`denied`) follows; then the session is let go.
          window.clearTimeout(this.orphanTimer);
          this.orphanTimer = window.setTimeout(() => this.letGo('The online lobby closed.', 'info'), 1000);
          break;
        }
        const first = !this.gotRooms;
        this.gotRooms = true;
        if (first) {
          // Issue #26: back in after a drop: the retries are over.
          this.stopRetry();
          // In: the join code (if any) was right — remember it for this site.
          rememberJoinCode(this.code.value.trim());
          this.setStatus('');
          // A robot picked while connecting (hello was already on its way) goes now.
          this.robotChanged();
        }
        this.rooms = m.rooms;
        if (first && (this.intent?.kind === 'quick' || this.intent?.kind === 'follow')) {
          // Quick match: straight into quick play; the browser is never shown on the way.
          this.followIntent();
          break;
        }
        if (this.quickPending) break;
        // The room list after a Leave: the leave is done, the next lobby is a new one. (leaveLobby
        // shows the browser at once, so this cannot wait for the screen change below: a lobby
        // created or joined after leaving was ignored.)
        this.leaving = false;
        if (this.screen !== 'browser') {
          this.lobby = null;
          this.show('browser');
          if (!first) this.setBusy(false);
        }
        this.renderRooms();
        if (first) this.followIntent();
        break;
      }
      case 'lobby': {
        if (this.leaving) break;
        const rejoining = this.session.rejoinRoom !== null;
        // Issue #119: back in the room after a drop: the team and Ready the seat had are asked for again.
        for (const fix of this.session.lobbyUpdate(m.lobby)) this.send(fix);
        // Seated (held again if the panel is closed, issue #152): nothing to let go any more.
        window.clearTimeout(this.orphanTimer);
        if (rejoining && this.session.rejoinRoom === null) {
          window.clearTimeout(this.heldAttemptTimer);
          this.joinNotice = 'Reconnected after the connection dropped.';
          this.robotChanged(); // a robot picked while reconnecting
        }
        this.renderChip();
        this.quickPending = false;
        const fresh = !this.lobby || this.lobby.room !== m.lobby.room;
        this.lobby = m.lobby;
        this.setBusy(false);
        if (fresh) {
          this.chatLog.textContent = '';
          const line = returning
            ? isHost(m.lobby)
              ? 'Back in your lobby after the match. Start the next one when everyone is ready.'
              : 'Back in the lobby after the match. Press Ready when you are set.'
            : m.lobby.kind === 'quick'
              ? 'You joined quick play. The match starts on its own.'
              : isHost(m.lobby)
                ? 'Your lobby is open. Invite friends with the room code, add bots, then Start battle.'
                : 'You joined the lobby. Press Ready when you are set.';
          this.chatLine(null, null, false, line);
          this.lobbyStatus.textContent = '';
          if (this.joinNotice) this.chatLine(null, null, false, this.joinNotice);
          this.joinNotice = null;
        }
        if (this.screen !== 'lobby') this.show('lobby');
        this.renderLobby();
        break;
      }
      case 'denied': {
        const notice = refusalNotice(m);
        if (this.session.phase === 'reconnecting') {
          // Issue #119: the room lost would not take the player back (gone — a lobby left empty
          // closes within a second —, full, started): the drop's notice, with the reason. A
          // refusal is not tried again.
          this.letGo(`${LOST_LOBBY_NOTICE} ${notice.text}`, 'bad');
          break;
        }
        // Issue #152: waiting at the room list for the party's seat and refused (its team full, no room): over.
        if (this.session.waitingForParty && this.session.phase === 'browsing') this.session.partyWaitOver();
        if (this.session.orphaned) {
          // The reason the held lobby is gone (see 'rooms').
          this.letGo(notice.text, noticeTone(notice));
          break;
        }
        // A robot the server would not take: picking it again sends it again. Refused for
        // sending too fast (any lobby command could be the one), the garage's robot is sent
        // again in a moment (the server ignores a robot it already has).
        // Issue #37: a robot the account does not own yet is offered again once the garage has saved.
        if (m.code === 'bad-loadout' || m.code === NOT_OWNED_CODE || m.code === ROBOT_LOCKED_CODE || m.code === 'too-fast') this.session.robotRefused();
        if (m.code === 'too-fast') this.robotChanged();
        if (m.code === SERVER_UPDATING_CODE) this.session.serverUpdating();
        // On a match's results screen its choices say it (issue #20); in the garage, a notice.
        if (!this.session.panelOpen && !this.session.postMatch()) this.hooks.notice(notice.text, noticeTone(notice));
        this.setBusy(false);
        if (this.quickPending) {
          // No quick play room for us: the browser, with the reason, is the way on.
          this.quickPending = false;
          this.show('browser');
          this.renderRooms();
        }
        // "Server updating" (a deploy is draining the server, issue #50) stays; others fade.
        const n = refusalNotice(m);
        this.setStatus(n.text, n.tone, this.screen, n.transientMs);
        // Controls the host just changed snap back to what the room really has.
        if (this.screen === 'lobby' && this.lobby) this.renderLobby();
        break;
      }
      case 'sys':
        if (this.screen === 'lobby') this.chatLine(null, null, false, m.text);
        else {
          if (this.screen === 'browser') this.setStatus(m.text, '', 'browser', 6000);
          // Said again in the next lobby's chat: a status line fades, and Quick match never shows the browser.
          this.joinNotice = m.text;
        }
        break;
      case 'chat':
        // Issue #38: muted and blocked pilots, and the Chat setting, decide what shows here.
        if (this.screen === 'lobby' && showChatLine(this.prefs(), { from: m.from, teamOnly: m.teamOnly })) this.chatLine(m.from, m.team, m.teamOnly, m.text);
        break;
      case 'features':
        // Issue #38: CHAT=off on the server — the chat input goes; system lines stay.
        this.serverChatOn = m.chat !== false;
        this.applyChatRow();
        break;
      case 'error': {
        const n = refusalNotice(m);
        this.refused = n;
        this.refusedCode = m.code;
        if (m.code === SERVER_UPDATING_CODE) this.session.serverUpdating();
        if (m.code === GAME_UPDATED_CODE) this.hooks.updated?.();
        if (m.code === 'join-code') {
          rememberJoinCode('');
          this.codeField.hidden = false;
          this.code.value = '';
        }
        this.show('connect');
        this.showRefusal(n);
        break;
      }
      case 'start': {
        const c = this.client!;
        window.clearInterval(this.pingTimer);
        this.client = null; // handed over
        c.onClose = null;
        // Messages from here on (the first, full snapshot!) wait in the client's backlog until
        // the match driver listens, while Game builds the mirror World.
        c.onMessage = null;
        // A rejoin or a late join (issue #25) saw no lobby: the start says which room it is.
        const room: StartRoom | null = this.lobby ? { code: this.lobby.room, kind: this.lobby.kind } : m.kind ? { code: m.config.room, kind: m.kind } : null;
        const slot = this.session.sentSlot;
        this.session.leftResults();
        this.close();
        this.hooks.start(c, m, room, slot);
        break;
      }
      default:
        break;
    }
  }

  /** The held session is over (the lobby closed under it): close everything and say why in the garage. */
  private letGo(text: string, tone: 'info' | 'bad'): void {
    this.close();
    this.hooks.notice(text, tone);
  }

  /** The first room list is in: carry out the open() intent (once; a deep link once per page). */
  private followIntent(): void {
    const it = this.intent;
    this.intent = null;
    if (!it || it.kind === 'browse') return;
    // Followed what the deep link asks for (by the link or its PLAY tile): used up for this page.
    if (sameIntent(onlineLinkIntent(pendingDeepLink()), it)) deepLinkUsed = true;
    this.setBusy(true);
    if (it.kind === 'join') {
      this.setStatus(`Joining room ${it.room}…`, '', 'browser');
      this.send({ t: 'join', room: it.room });
      return;
    }
    if (it.kind === 'rejoin') {
      // Issue #25: the answer is `start` (the battle again) or `denied` (the browser says why).
      const on = this.screen === 'connect' ? 'connect' : 'browser';
      this.quickPending = on === 'connect';
      this.setStatus(`Rejoining your battle in room ${it.room}…`, '', on);
      this.send({ t: 'join', room: it.room, resume: it.resume });
      return;
    }
    // Quick: sent from the connect screen, which stays up (with this line) until the lobby. Issue
    // #121, 'follow': the party's leader queued; the server seats this member with the party.
    const on = this.screen === 'connect' ? 'connect' : 'browser';
    this.quickPending = on === 'connect';
    this.setStatus(it.kind === 'follow' ? 'Joining your party…' : 'Finding a quick play room…', '', on);
    this.send({ t: 'quick' });
  }

  // ------------------------------------------------------------------ input

  private onClick(e: MouseEvent, root: HTMLDivElement): void {
    if (e.target === root) {
      if (!this.client) this.close();
      return;
    }
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-net]');
    if (!t || (t as HTMLButtonElement).disabled) return;
    const d = t.dataset;
    const team = d.team === 'blue' ? 'blue' : 'red';
    switch (d.net) {
      case 'cancel':
        return this.close();
      case 'close':
      case 'hide':
        return this.hide();
      case 'connect':
        this.stopRetry();
        return this.connect();
      case 'change-server':
        return this.changeServer();
      case 'quick':
        this.setBusy(true);
        this.setStatus('Finding a quick play room…', '', 'browser');
        return this.send({ t: 'quick' });
      case 'create':
        this.setBusy(true);
        this.setStatus('Opening your lobby…', '', 'browser');
        // No map: the server starts the pool with the rotation maps.
        return this.send({ t: 'create', settings: { mode: DEFAULT_MODE_ID, teamSize: MAX_TEAM_SIZE, fill: 'mixed', listed: true } });
      case 'join-code':
        return this.joinByCode();
      case 'join':
        if (!d.room) return;
        this.setBusy(true);
        return this.send({ t: 'join', room: d.room });
      case 'leave':
        return this.leaveLobby();
      case 'invite-code':
        this.inviteWithCode = (t as HTMLInputElement).checked;
        return;
      case 'team':
        return this.send({ t: 'team', team });
      case 'move':
        return this.send({ t: 'move', player: Number(d.player), team });
      case 'kick':
        return this.kick(Number(d.player));
      case 'bot-add':
        return this.send({ t: 'bot', op: 'add', team, skill: this.addSkill[team] });
      case 'add-skill':
        this.addSkill[team] = (d.v as Difficulty) ?? 'normal';
        return this.renderTeams();
      case 'bot-remove':
        return this.send({ t: 'bot', op: 'remove', team, index: Number(d.index) });
      case 'bot-skill':
        return this.send({ t: 'bot', op: 'skill', team, index: Number(d.index), skill: d.v });
      case 'preset':
        if (d.id) this.send({ t: 'preset', id: d.id });
        return;
      case 'set': {
        const v = d.v ?? '';
        if (d.k === 'teamSize') this.sendSettings({ teamSize: Number(v) });
        else if (d.k === 'fill') this.sendSettings({ fill: v as Fill });
        else if (d.k === 'listed') this.sendSettings({ listed: v === '1' });
        else if (d.k === 'backfill') this.sendSettings({ backfill: v === '1' });
        else if (d.k === 'afk') this.sendSettings({ afk: v === '1' });
        else if (d.k === 'slowdown') this.sendSettings({ slowdown: v === '1' });
        return;
      }
      case 'pool-toggle': {
        if (!this.lobby || !d.map) return;
        const pool = this.pool(this.lobby);
        return this.sendPool(pool.includes(d.map) ? pool.filter((id) => id !== d.map) : [...pool, d.map]);
      }
      case 'pool-only':
        if (d.map) this.sendPool([d.map]);
        return;
      case 'pool-all':
        return this.sendPool(this.mapList.map((m) => m.id));
      case 'pool-rotation':
        return this.sendPool([...BATTLE_MAP_IDS]);
      case 'copy':
        return this.copyInvite();
      case 'ready': {
        const me = this.lobby && humanSeats(this.lobby).find((s) => s.id === this.lobby!.you);
        return this.send({ t: 'ready', ready: !me?.ready });
      }
      case 'start':
        return this.send({ t: 'start' });
      case 'chat-send':
        return this.sendChat();
      case 'mute':
      case 'block':
        if (d.name) this.toggleChatPref(d.net, d.name, d.verified === '1');
        return;
      case 'pilot':
        if (d.name) this.hooks.viewPilot?.(d.name);
        return;
      case 'report': {
        const name = d.name;
        if (name && this.root) openReportDialog(this.root, name, (reason) => this.send({ t: 'report', pilot: name, reason }));
        return;
      }
      default:
        return;
    }
  }

  /** The Esc key while the panel is open (Game's one Esc handler, issue #29): Esc in a text box of the lobby just leaves the box, else the panel closes. */
  escapeKey(target: EventTarget | null): void {
    if (this.screen === 'lobby' && (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) && this.root?.contains(target)) {
      target.blur();
      return;
    }
    this.escape();
  }

  /** The panel's view: closed, or the screen it shows (issue #29: the address bar's route). */
  get view(): 'closed' | Screen {
    return this.isOpen ? this.screen : 'closed';
  }

  /** The room of the lobby on screen (issue #29), or null. */
  get lobbyRoom(): string | null {
    return this.screen === 'lobby' ? (this.lobby?.room ?? null) : null;
  }

  /** The player hosts the lobby on screen. */
  get hosting(): boolean {
    return this.screen === 'lobby' && !!this.lobby && isHost(this.lobby);
  }

  /** The host pressed Back once on this lobby a moment ago (routes.ts backAction). */
  get leaveArmed(): boolean {
    return this.leaveArmTimer !== 0;
  }

  /**
   * The browser's Back on the lobby (issue #29): leave it, back to the lobby list. The host is
   * asked first (`confirm`): the status line says that Back again, or Leave, leaves the lobby.
   */
  backFromLobby(confirm: boolean): void {
    if (this.screen !== 'lobby' || !this.lobby) return;
    this.disarmLeave();
    if (!confirm) return this.leaveLobby();
    this.leaveArmTimer = window.setTimeout(() => {
      this.leaveArmTimer = 0;
    }, 5000);
    this.setStatus('You host this lobby. Press Back again (or Leave) to leave it.', 'bad', 'lobby', 5000);
  }

  private setBusy(on: boolean): void {
    this.busy = on;
    window.clearTimeout(this.busyTimer);
    if (on) this.busyTimer = window.setTimeout(() => this.setBusy(false), 6000);
    if (!this.root) return;
    this.applyParty();
    this.renderRooms();
    if (!on && this.browserStatus.textContent && /…$/.test(this.browserStatus.textContent)) this.browserStatus.textContent = '';
  }

  /**
   * Issue #121: the player's party changed (Game calls this): in a party of two or more only the
   * leader starts matches, once everyone is ready, so the browser's Quick play / Create lobby /
   * Join wait with the reason; the garage chip carries a "Party 3/5" badge.
   */
  partyChanged(): void {
    this.applyParty();
    this.renderChip();
  }

  private applyParty(): void {
    if (!this.root) return;
    const why = this.hooks.party?.()?.blocker ?? null;
    for (const b of this.browserView.querySelectorAll<HTMLButtonElement>('[data-net="quick"],[data-net="create"],[data-net="join-code"]')) {
      b.disabled = this.busy || !!why;
      b.title = why ?? '';
    }
    this.partyNote.hidden = !why;
    this.partyNote.textContent = why ?? '';
  }

  private joinByCode(): void {
    const room = this.roomCode.value.trim().toUpperCase();
    if (!room) {
      this.roomCode.focus();
      return this.setStatus('Type the room code a friend gave you.', 'bad', 'browser', 4000);
    }
    this.setBusy(true);
    this.setStatus(`Joining room ${room}…`, '', 'browser');
    this.send({ t: 'join', room });
  }

  private leaveLobby(): void {
    if (this.screen !== 'lobby') return;
    this.disarmLeave();
    this.send({ t: 'leave' });
    this.session.leftLobby();
    this.leaving = true;
    this.lobby = null;
    this.show('browser');
    this.setStatus('', '', 'browser');
    this.renderRooms();
  }

  private sendSettings(patch: Partial<LobbySettings>): void {
    if (!this.lobby || !isHost(this.lobby)) return;
    this.send({ t: 'set', settings: patch });
  }

  /** Issue #38: this device's chat preferences (defaults when the game gives none). */
  private prefs(): ChatPrefs {
    return this.hooks.chatPrefs?.() ?? { chat: 'on', muted: [], blocked: [] };
  }

  /** Whether chat is on for this connection: false after the server said CHAT=off (issue #38). The battle's chat line asks too. */
  get serverChat(): boolean {
    return this.serverChatOn;
  }

  /** Show the lobby chat input only when chat is on here and on the server (issue #38). */
  applyChatRow(): void {
    if (!this.chatRow) return;
    this.chatRow.hidden = !canChat(this.prefs(), this.serverChatOn);
  }

  /** Mute / block a pilot, or let them back (issue #38); the seats and the room list redraw. */
  private toggleChatPref(kind: 'mute' | 'block', name: string, verified = false): void {
    const p = this.prefs();
    const next: ChatPrefs = kind === 'mute' ? { ...p, muted: toggleMute(p.muted, name) } : { ...p, blocked: toggleBlock(p.blocked, name) };
    this.hooks.setChatPrefs?.(next);
    const now = kind === 'mute' ? isMuted(next, name) : isBlocked(next, name);
    // Issue #123: a block between two signed-in pilots is kept on the server as well.
    const onServer = kind === 'block' && verified && (this.hooks.accountBlock?.(name, now) ?? false);
    this.chatLine(
      null,
      null,
      false,
      kind === 'mute'
        ? now
          ? `${name} is muted on this device: you will not see their chat or pings.`
          : `${name} is no longer muted.`
        : now
          ? `${name} is blocked on this device: muted, and their lobbies are hidden from your list.${onServer ? ' Kept on your account too: their friend requests never reach you.' : ''}`
          : `${name} is no longer blocked.`,
    );
    if (this.lobby) this.renderTeams();
    this.renderRooms();
  }

  private sendChat(): void {
    const text = this.chatInput.value.trim();
    if (!text) return;
    this.send({ t: 'chat', text, team: false });
    this.chatInput.value = '';
  }

  private kick(id: number): void {
    if (this.kickArm?.id === id) {
      this.disarmKick();
      this.send({ t: 'kick', player: id });
      return;
    }
    this.disarmKick();
    this.kickArm = {
      id,
      timer: window.setTimeout(() => {
        this.kickArm = null;
        if (this.screen === 'lobby') this.renderTeams();
      }, 3000),
    };
    this.renderTeams();
  }

  private disarmLeave(): void {
    window.clearTimeout(this.leaveArmTimer);
    this.leaveArmTimer = 0;
  }

  private disarmKick(): void {
    if (this.kickArm) window.clearTimeout(this.kickArm.timer);
    this.kickArm = null;
  }

  private copyInvite(): void {
    if (!this.lobby) return;
    const room = this.lobby.room;
    const url = roomInviteLink(room, this.inviteWithCode ? this.code.value.trim() || rememberedJoinCode() : '');
    void copyText(url).then((ok) => {
      // Not copied: the link goes on screen, without the join code (never shown in the panel).
      if (!ok) return this.setStatus(`Invite link${url.includes('#join=') ? ' (without the join code)' : ''}: ${roomInviteLink(room)}`, '', 'lobby', 12000);
      this.copiedUntil = performance.now() + 2000;
      window.clearTimeout(this.copyTimer);
      this.copyTimer = window.setTimeout(() => this.lobby && this.renderHead(), 2050);
      if (this.lobby) this.renderHead();
    });
  }

  // ------------------------------------------------------------------ browser

  private renderRooms(): void {
    if (!this.root || this.screen !== 'browser') return;
    const focusRoom = (document.activeElement as HTMLElement | null)?.closest?.('.net-rooms') ? (document.activeElement as HTMLElement).dataset.room : undefined;
    const frag = document.createDocumentFragment();
    this.roomCount.textContent = String(this.rooms.length);
    if (!this.rooms.length) {
      const empty = el('div', 'net-rooms__empty', frag);
      el('b', '', empty, 'No lobbies yet');
      el('span', 'by-sub', empty, 'Create one, or try Quick play.');
    }
    for (const r of this.rooms) {
      if (hideLobby(this.prefs(), r)) continue; // a lobby hosted by a pilot you blocked (issue #38)
      const row = el('div', `by-row net-room ${r.state !== 'lobby' ? 'is-dim' : ''}`, frag);
      row.dataset.room = r.id;
      const name = el('span', 'net-room__name', row);
      el('b', '', name, r.name);
      el('span', `net-kind net-kind--${r.kind}`, name, r.kind === 'quick' ? 'Quick' : 'Custom');
      const mm = el('span', 'net-room__mm', row);
      mm.appendChild(poolThumb(r.pool?.length ? r.pool : [r.map]));
      const mt = el('span', 'net-room__mmtext', mm);
      el('span', '', mt, modeName(r.mode));
      el('span', 'by-sub', mt, poolText(r.pool ?? [], r.map));
      el('span', 'by-num net-room__size', row, `${r.teamSize}v${r.teamSize}`);
      el('span', 'by-num net-room__players', row, `${r.humans}/${r.seats}`);
      el('span', 'by-sub net-room__bots', row, roomBots(r));
      const st = roomState(r);
      el('span', `by-chip by-chip--${st.tone} net-room__state`, row, st.text);
      const full = r.humans >= r.seats;
      const join = btn('by-btn by-btn--sm net-room__join', row, full ? 'Full' : 'Join', 'join', { room: r.id });
      join.disabled = this.busy || r.state !== 'lobby' || full;
    }
    this.roomList.replaceChildren(frag);
    if (focusRoom) this.roomList.querySelector<HTMLElement>(`button[data-room="${CSS.escape(focusRoom)}"]`)?.focus();
  }

  // ------------------------------------------------------------------ lobby

  private renderLobby(): void {
    if (!this.lobby) return;
    this.renderHead();
    this.renderTeams();
    this.renderSettings();
    this.renderFooter();
  }

  private renderHead(): void {
    const L = this.lobby!;
    // Issue #29 / #65: a focused control (Copy invite, Include join code, Listed / Private) keeps the focus across the redraw.
    const was = document.activeElement instanceof HTMLElement && this.lobbyHead.contains(document.activeElement) ? document.activeElement.dataset : null;
    const focusKey = was?.net ? `[data-net="${was.net}"]${was.v ? `[data-v="${was.v}"]` : ''}` : null;
    const frag = document.createDocumentFragment();
    const left = el('div', 'net-lhead__left', frag);
    el('div', 'net-lhead__title', left, lobbyTitle(L));
    const chips = el('div', 'net-lhead__chips', left);
    const code = el('span', 'by-chip net-code-chip', chips);
    el('span', 'net-code-chip__k', code, 'Room');
    el('b', '', code, L.room);
    const copied = performance.now() < this.copiedUntil;
    btn(`by-btn by-btn--sm ${copied ? 'net-copied' : ''}`, chips, copied ? 'Copied' : 'Copy invite', 'copy');
    if (this.config?.joinCode) {
      // Issue #29: a friends-only server: the invite may carry its join code (off unless ticked, each time the panel opens).
      const lab = el('label', 'by-sub net-invite-code', chips);
      lab.title = "Put this server's join code in the invite link, so a friend joins without typing it. Share it only with people you trust.";
      const box = el('input', '', lab);
      box.type = 'checkbox';
      box.checked = this.inviteWithCode;
      box.dataset.net = 'invite-code';
      lab.append(' Include join code');
    }
    if (isHost(L)) {
      // Visibility: the host flips it right here, next to the code people join with.
      const vis = el('div', 'net-mini net-vis', chips);
      vis.setAttribute('role', 'group');
      vis.setAttribute('aria-label', 'Visibility');
      for (const [v, label, title] of [
        ['1', 'Listed', 'Shown in the lobby browser'],
        ['0', 'Private', 'Only people with the room code can join'],
      ] as const) {
        const on = (v === '1') === L.settings.listed;
        const b = btn(`net-mini__b ${on ? 'is-active' : ''}`, vis, label, 'set', { k: 'listed', v });
        b.title = title;
        b.setAttribute('aria-pressed', String(on));
      }
    } else {
      el('span', `by-chip ${L.settings.listed ? '' : 'by-chip--warn'}`, chips, L.settings.listed ? 'Listed' : 'Private').title = L.settings.listed ? 'Shown in the lobby browser' : 'Only people with the room code can join';
    }
    if (L.kind === 'quick') el('span', 'by-chip by-chip--good', chips, 'Quick play');
    const match = el('div', 'net-lhead__match', frag);
    const right = el('div', 'net-lhead__matchtext', match);
    el('div', 'net-lhead__mode', right, modeName(L.settings.mode));
    el('div', 'by-sub net-lhead__map', right, `${poolText(this.pool(L), L.settings.map)} · ${L.settings.teamSize}v${L.settings.teamSize}`);
    match.appendChild(poolThumb(this.pool(L)));
    this.lobbyHead.replaceChildren(frag);
    if (focusKey) this.lobbyHead.querySelector<HTMLElement>(focusKey)?.focus({ preventScroll: true });
  }

  private renderTeams(): void {
    const L = this.lobby;
    if (!L) return;
    const active = document.activeElement as HTMLElement | null;
    const focusKey = active && this.teamsEl.contains(active) ? active.dataset.k : undefined;
    const host = isHost(L);
    const mine = myTeam(L);
    const size = L.settings.teamSize;
    const frag = document.createDocumentFragment();
    for (const t of TEAMS) {
      const seats = L.teams[t];
      const col = el('section', `net-team net-team--${t}`, frag);
      col.dataset.team = t;
      const head = el('div', 'net-team__head', col);
      el('div', 'net-team__name', head, `${teamName(t)} team`);
      const humans = humansOn(L, t);
      const robots = L.settings.fill === 'off' ? seats.length : size;
      el('div', 'net-team__count', head, `${plural(humans, 'player')} · ${plural(robots, 'robot')}`);
      if (mine && mine !== t) {
        const j = btn('by-btn by-btn--sm net-team__join', head, `Join ${teamName(t)}`, 'team', { team: t, k: `team:${t}` });
        if (humans >= size) {
          j.disabled = true;
          j.title = `${teamName(t)} is full`;
        } else if (L.kind === 'quick' && humans >= humansOn(L, mine)) {
          j.disabled = true;
          j.title = 'Quick play keeps the teams even';
        }
      }
      const list = el('ol', 'net-team__seats', col);
      for (let i = 0; i < Math.max(size, seats.length); i++) {
        const s = seats[i];
        if (!s) this.emptySeat(list, t, L.settings.fill);
        else if (s.kind === 'human') this.humanSeat(list, t, s, L, host);
        else this.botSeat(list, t, i, s.skill, host);
      }
      if (host && seats.length < size) {
        const add = el('div', 'net-team__add', col);
        btn('by-btn by-btn--sm net-addbot', add, '+ Add bot', 'bot-add', { team: t, k: `add:${t}` });
        const seg = el('div', 'net-mini', add);
        for (const sk of SKILLS) {
          const b = btn(`net-mini__b net-mini__b--${sk} ${this.addSkill[t] === sk ? 'is-active' : ''}`, seg, SKILL_LABEL[sk], 'add-skill', { team: t, v: sk, k: `addsk:${t}:${sk}` });
          b.setAttribute('aria-pressed', String(this.addSkill[t] === sk));
        }
      }
    }
    this.teamsEl.replaceChildren(frag);
    if (focusKey) this.teamsEl.querySelector<HTMLElement>(`[data-k="${CSS.escape(focusKey)}"]`)?.focus();
  }

  private seatRow(list: HTMLElement, t: Team, kind: string): HTMLLIElement {
    const li = el('li', `net-seat net-seat--${kind}`, list);
    li.dataset.team = t;
    return li;
  }

  private emptySeat(list: HTMLElement, t: Team, fill: Fill): void {
    const li = this.seatRow(list, t, 'empty');
    el('span', 'net-av net-av--empty', li);
    const txt = el('div', 'net-seat__text', li);
    el('div', 'net-seat__name', txt, 'Empty seat');
    el('div', 'net-seat__sub', txt, emptySeatText(fill));
  }

  private humanSeat(list: HTMLElement, t: Team, s: HumanSeat, L: LobbyView, host: boolean): void {
    const you = s.id === L.you;
    const li = this.seatRow(list, t, 'human');
    li.classList.add('net-lobby__player');
    if (you) li.classList.add('is-you');
    li.dataset.player = String(s.id);
    // The robot they bring (issue #19): its picture, name and rank; a player's initial before protocol 3.
    const icon = s.robot && this.hooks.robotIcon?.(s.robot.look);
    if (icon) {
      const img = el('img', 'net-av net-av--robot', li);
      img.src = icon;
      img.alt = '';
    } else el('span', 'net-av', li, (s.name.trim()[0] ?? '?').toUpperCase());
    const txt = el('div', 'net-seat__text', li);
    const nm = el('div', 'net-seat__name', txt);
    el('span', 'net-seat__nm', nm, s.name).title = s.name;
    // Issue #31: a signed-in pilot account gets the verified mark; a guest is tagged (only on servers with accounts).
    if (s.verified === true) el('span', 'net-verified', nm, '✓').title = 'Verified pilot account';
    // Issue #37: a guest's robot and progress are not checked against an account: unverified.
    else if (s.verified === false) {
      const g = el('span', 'net-guest', nm);
      g.title = 'Not signed in to a pilot account: the server does not check this robot against owned parts';
      // Issue #149: in a narrow seat "· unverified" gives way first; "Guest" always shows.
      el('span', 'net-guest__word', g, 'Guest');
      el('span', 'net-guest__note', g, ' · unverified');
    }
    // Issue #68: pad use is disclosed: the pilot plays with a controller.
    if (s.pad) nm.insertAdjacentHTML('beforeend', padMarkHtml());
    if (L.host === s.id && L.kind === 'custom') el('span', 'net-crown', nm).title = 'Host';
    if (you) el('span', 'net-you', nm, 'You');
    const sub = el('div', 'net-seat__sub', txt, `Lv ${s.level}${L.host === s.id && L.kind === 'custom' ? ' · Host' : ''}`);
    if (s.robot) {
      sub.append(` · ${s.robot.name}`);
      const rk = el('span', 'net-rank', sub, String(s.robot.rank));
      rk.title = `Robot rank ${s.robot.rank} of 7`;
      sub.title = `${s.name}'s robot: ${s.robot.name}, rank ${s.robot.rank}`;
    }
    if (L.kind === 'custom') {
      const r = el('span', `net-ready-pill ${s.ready ? 'is-ready' : ''}`, li, s.ready ? '✓ Ready' : 'Not ready');
      r.title = s.ready ? 'Ready' : 'Not ready yet';
    }
    if (host && !you) {
      const ctl = el('div', 'net-seat__ctl', li);
      const mv = btn('net-ic', ctl, '⇄', 'move', { team: otherTeam(t), player: s.id, k: `move:${s.id}` });
      mv.title = `Move ${s.name} to ${teamName(otherTeam(t))}`;
      mv.setAttribute('aria-label', mv.title);
      const armed = this.kickArm?.id === s.id;
      const k = btn(`net-ic net-ic--bad ${armed ? 'is-armed' : ''}`, ctl, armed ? 'Remove?' : '✕', 'kick', { player: s.id, k: `kick:${s.id}` });
      k.title = armed ? `Click again to remove ${s.name}` : `Remove ${s.name} from the lobby`;
      k.setAttribute('aria-label', k.title);
    }
    // Last, after the ready pill and the host's controls (issue #149): when the row is too narrow
    // these wrap to a second line, and the tab order follows what is on screen.
    if (!you) this.seatModeration(li, s);
  }

  /** Mute, Block and Report on another player's seat (issue #38). Mute and Block stay on this device. */
  private seatModeration(li: HTMLElement, s: HumanSeat): void {
    const p = this.prefs();
    const blocked = isBlocked(p, s.name);
    const muted = isMuted(p, s.name);
    const mod = el('div', 'net-seat__mod', li);
    // Issue #149: the Muted / Blocked tag leads the buttons' line, leaving the name line to the name.
    if (muted) el('span', 'net-muted', mod, blocked ? 'Blocked' : 'Muted');
    const add = (net: string, text: string, title: string, on = false): void => {
      const b = btn(`net-ic ${on ? 'is-on' : ''}`, mod, text, net, { name: s.name, k: `${net}:${s.id}`, ...(s.verified === true ? { verified: 1 } : {}) });
      b.title = title;
      b.setAttribute('aria-label', title);
      if (net !== 'report' && net !== 'pilot') b.setAttribute('aria-pressed', String(on));
    };
    if (!blocked) add('mute', muted ? 'Unmute' : 'Mute', muted ? `Show ${s.name}'s chat and pings again` : `Hide ${s.name}'s chat and pings on this device`, muted);
    add('block', blocked ? 'Unblock' : 'Block', blocked ? `Unblock ${s.name}` : `Mute ${s.name} and hide the lobbies they host, on this device`, blocked);
    add('report', 'Report', `Report ${s.name} to whoever runs this server`);
    // Issue #35: a signed-in pilot has a pilot page (guests have none).
    if (s.verified === true && this.hooks.viewPilot) add('pilot', 'Profile', `View ${s.name}'s pilot page`);
  }

  private botSeat(list: HTMLElement, t: Team, index: number, skill: Difficulty, host: boolean): void {
    const li = this.seatRow(list, t, 'bot');
    el('span', 'net-av net-av--bot', li);
    const txt = el('div', 'net-seat__text', li);
    el('div', 'net-seat__name', txt, 'Bot');
    el('div', `net-seat__sub net-skill net-skill--${skill}`, txt, `${SKILL_LABEL[skill]} skill`);
    if (!host) return;
    const ctl = el('div', 'net-seat__ctl', li);
    const seg = el('div', 'net-mini', ctl);
    for (const sk of SKILLS) {
      const b = btn(`net-mini__b net-mini__b--${sk} ${sk === skill ? 'is-active' : ''}`, seg, SKILL_LABEL[sk][0]!, 'bot-skill', { team: t, index, v: sk, k: `skill:${t}:${index}:${sk}` });
      b.title = `${SKILL_LABEL[sk]} bot`;
      b.setAttribute('aria-pressed', String(sk === skill));
    }
    const rm = btn('net-ic net-ic--bad', ctl, '✕', 'bot-remove', { team: t, index, k: `rm:${t}:${index}` });
    rm.title = 'Remove this bot';
    rm.setAttribute('aria-label', rm.title);
  }

  private renderSettings(): void {
    const L = this.lobby!;
    const s = this.set;
    const edit = isHost(L);
    s.panel.classList.toggle('is-readonly', !edit);
    s.pool.classList.toggle('is-readonly', !edit);
    s.presets.hidden = !edit;
    s.quick.hidden = !edit;
    s.note.textContent = edit ? 'Host' : 'View only';
    s.note.className = `net-lside__note ${edit ? 'is-host' : ''}`;
    s.panel.title = L.kind === 'quick' ? 'Quick play always runs 5v5 with mixed bots' : edit ? '' : 'Only the host can change the setup';
    const mode = L.settings.mode;
    if (![...s.mode.options].some((o) => o.value === mode)) el('option', '', s.mode, modeName(mode)).value = mode;
    if (s.mode.value !== mode) s.mode.value = mode;
    s.mode.disabled = !edit;
    setSeg(s.size, String(L.settings.teamSize), !edit);
    setSeg(s.fill, L.settings.fill, !edit);
    setSeg(s.backfill, L.settings.backfill === false ? '0' : '1', !edit);
    setSeg(s.afk, L.settings.afk === false ? '0' : '1', !edit);
    setSeg(s.slowdown, L.settings.slowdown === false ? '0' : '1', !edit);
    for (const b of s.presets.querySelectorAll<HTMLButtonElement>('button')) b.disabled = !edit;
    // Map pool: ticks in place; read-only viewers see only the maps in the pool.
    const pool = this.pool(L);
    s.summary.textContent = pool.length > 1 ? `Random from ${pool.length} maps` : `Map: ${mapName(pool[0] ?? L.settings.map)}`;
    for (const tile of s.pool.querySelectorAll<HTMLElement>('.net-map')) {
      const on = pool.includes(tile.dataset.map!);
      tile.classList.toggle('is-on', on);
      tile.hidden = !edit && !on;
      tile.tabIndex = edit ? -1 : 0; // the host tabs to the toggle; a guest to the tile (its preview)
      const tg = tile.querySelector<HTMLButtonElement>('.net-map__toggle')!;
      // a map the mode cannot run on (King of the Yard without a hold point) cannot be ticked; the server refuses it too
      const fits = hasMap(tile.dataset.map!) && modeFitsMap(mode, getMap(tile.dataset.map!));
      tile.classList.toggle('is-unfit', !fits);
      tg.setAttribute('aria-pressed', String(on));
      tg.disabled = !edit || !fits;
      tg.title = !fits ? `${modeName(mode)} needs a map with a hold point` : edit ? (on ? (pool.length > 1 ? 'In the pool — click to take it out' : 'The only map — tick another first') : 'Click to add to the pool') : '';
      tile.querySelector<HTMLButtonElement>('.net-map__only')!.hidden = !edit || !fits;
    }
    for (const b of s.quick.querySelectorAll<HTMLButtonElement>('button')) b.disabled = !edit;
  }

  /** The lobby's map pool (falls back to the one map). */
  private pool(L: LobbyView): string[] {
    return L.settings.pool?.length ? L.settings.pool : [L.settings.map];
  }

  /** Host: send a new pool (in picker order), refusing an empty one. */
  private sendPool(ids: string[]): void {
    const want = new Set(ids);
    const pool = this.mapList.filter((m) => want.has(m.id)).map((m) => m.id);
    if (!pool.length) return this.setStatus('Keep at least one map in the pool.', 'bad', 'lobby', 4000);
    this.sendSettings({ pool });
  }

  private renderFooter(): void {
    const L = this.lobby!;
    const host = isHost(L);
    this.readyBtn.hidden = L.kind !== 'custom' || host;
    this.startBtn.hidden = L.kind !== 'custom' || !host;
    this.footNote.className = 'net-lfoot__note';
    if (L.kind === 'quick') {
      const n = L.countdown;
      this.footNote.textContent = n === null ? 'Waiting for players…' : n > 0 ? `Match starts in ${n} s (or when ${L.settings.teamSize * 2} players are in)` : 'Starting…';
      this.footNote.classList.add('is-good');
    } else if (host) {
      this.startBtn.disabled = L.blocker !== null;
      this.footNote.textContent = L.blocker ?? 'Everyone is ready.';
      this.footNote.classList.add(L.blocker ? 'is-warn' : 'is-good');
    } else {
      const me = humanSeats(L).find((s) => s.id === L.you);
      const ready = !!me?.ready;
      this.readyBtn.textContent = ready ? 'Not ready' : 'Ready';
      this.readyBtn.classList.toggle('by-btn--primary', !ready);
      this.readyBtn.classList.toggle('is-ready', ready);
      this.readyBtn.setAttribute('aria-pressed', String(ready));
      this.footNote.textContent = ready ? 'Waiting for the host to start.' : 'Press Ready when you are set.';
      this.footNote.classList.add(ready ? 'is-good' : 'is-warn');
    }
  }

  /** One chat-log line (textContent only: names and text come from other players). */
  private chatLine(from: string | null, team: Team | null, teamOnly: boolean, text: string): void {
    const log = this.chatLog;
    const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 8;
    const line = el('div', `net-lchat__line ${from === null ? 'is-sys' : ''}`, log);
    if (from !== null) {
      el('b', `net-lchat__from ${team ? `is-${team}` : ''}`, line, `${teamOnly ? '[team] ' : ''}${from}: `);
    }
    el('span', '', line, text);
    while (log.childElementCount > CHAT_LINES) log.firstElementChild?.remove();
    if (stick) log.scrollTop = log.scrollHeight;
  }
}
