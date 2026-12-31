// Game: screen state machine (garage ⇄ battle ⇄ results) and the match loop. Fixed 60 Hz
// sim with an accumulator; rendering interpolates robot poses between the last two ticks
// (§3 rule 3).
//
// Layout of this file:
//   1. construction + settings
//   2. GARAGE / MENU FLOW   — garage hub, the Play panel (issue #18): Quick match, Lobbies,
//                             Practice vs bots (Random = the old Battle button), Test Yard
//   3. BATTLE WIRING        — startMatch / startOnline, teardown, the match driver (local sim
//                             or online server, match/driver.ts), events → VFX/sound/HUD, render
//   4. RESULTS + BACKGROUND — results screen, rewards to the profile, matches left early
//   5. URL params

import * as THREE from 'three';
import type { Callout } from '../shared/callouts';
import { CAMERA_RIGS, cameraVariantFrom, type CameraVariant } from '../shared/cameraRig';
import { COUNTDOWN_TIME, DT } from '../shared/constants';
import { DEFAULT_MAP_ID, getMap, hasMap, mapIdOrDefault } from '../shared/maps';
import { robotRank, validateLoadout } from '../shared/loadout';
import { pilotTitle } from '../shared/progression';
import { LOAD_WAIT_MS, type LoadProgress, type ServerMessage } from '../shared/net/protocol';
import type { BotSkill, Difficulty, InputFrame, Loadout, RobotId, Team, Vec3 } from '../shared/types';
import { BotBrain, BotController } from '../sim/ai/BotBrain';
import { listBotPresets } from '../sim/ai/presets';
import { buildBootcampRoster, buildRoster, buildTestYardRoster } from '../sim/ai/roster';
import type { SimEvent } from '../sim/events';
import { DEFAULT_MODE_ID, getModeInfo, hasMode, modeFitsMap } from '../sim/modes';
import type { Robot } from '../sim/Robot';
import { resolveCallout } from '../sim/callouts';
import { sideFireState } from '../sim/weapons/common';
import { World } from '../sim/World';
import { Sfx, type PositionalSink } from './audio/Sfx';
import { ThirdPersonCamera } from './camera';
import { Input, isTextField } from './input';
import { Gamepads, HTTPS_NOTICE, UNRECOGNISED_NOTICE } from './gamepad';
import type { PadPoll } from './padReader';
import { rumbleCue, scaleRumble } from './padRumble';
import { applySlowdown, easeSlowdown, slowdownFactor } from './aimSlowdown';
import { slowdownInput } from './aimSlowdownWorld';
import { mouseTurn } from './lookTransfer';
import { padTuneOverride, padTuning } from './profile/padPrefs';
import { aimDir } from '../shared/math';
import { MotionSettings } from './ui/motion';
import type { AccessPrefs } from './profile/accessPrefs';
import { atInteractSpot } from '../sim/modes/interactSpot';
import type { DriverHooks, MatchDriver } from './match/driver';
import { LocalDriver } from './match/LocalDriver';
import { buildDeathRecap, DamageLog, type DeathRecap } from './match/deathRecap';
import { pickSpectate, startKillCam, stepKillCam, type KillCam } from './match/killCam';
import { ChatBox } from './net/Chat';
import { fetchServerConfig, helloMessage, rememberedJoinCode, serverConfigUnknown, type NetClient } from './net/NetClient';
import { fetchPresence, PRESENCE_POLL_MS, type PresenceAnswer } from './net/presencePoll';
import { NetDriver, type NetHooks } from './net/NetDriver';
import { KEEP_ALIVE_PROBE } from './net/keepAlive';
import { netReadoutOf } from './net/netReadout';
import { NetReadoutOverlay } from './net/NetReadoutOverlay';
import { OnlineFlow, pendingDeepLink, type HelloData, type StartMessage, type StartRoom } from './net/OnlineFlow';
import { PartyLink, partyToken } from './net/PartyLink';
import { InviteTray, inviteTitle, partyUpTargets, type InviteMessage } from './net/partyInvites';
import { InviteToasts } from './ui/common/InviteToasts';
import { pilotStatus } from '../shared/net/presence';
import { PartyStrip } from './ui/garage/PartyStrip';
import { resumableMatch, type ResumableMatch } from './net/rejoin';
import { SEAT_REPLACED_MESSAGE } from '../shared/net/protocol';
import { BATTLE_RETRY_MS, canAutoRetry, connectionBanner, rejoinLabel, RetryRun, socketGivenUp, type BannerAction, type ConnectionBanner, type ConnectionFacts } from './net/connectionState';
import { ConnectionBannerView } from './net/ConnectionBannerView';
import { RejoinAttempt } from './net/rejoinSocket';
import { fieldedSlot } from './net/onlineSession';
import { rewardSummaryOf, serverPaysMatch } from './net/onlineRewards';
import { postMatchChoices, seatedByParty, type PostMatchAction, type PostMatchParty } from './net/postMatch';
import { Telemetry } from './net/Telemetry';
import { updateChip } from './net/updateCheck';
import { UpdateWatcher } from './net/UpdateWatcher';
import { UpdateChipView } from './ui/garage/UpdateChipView';
import { WHATS_NEW, WHATS_NEW_SEEN_KEY, whatsNewAction, whatsNewHtml } from './ui/garage/whatsNew';
import { BUILD_ID } from '../shared/build';
import { OUTDATED_MESSAGE, Profile } from './profile/Profile';
import { Account } from './profile/account';
import { canChat, isBlocked, isMuted, normalizeChatPrefs, showCallout, showChatLine, toggleBlock, toggleMute, type ChatPrefs } from './profile/chatPrefs';
import { Friends } from './profile/friends';
import { PilotPages } from './profile/pilotPage';
import { PilotCard } from './ui/garage/PilotCard';
import { esc } from './ui/format';
import { MenuNav } from './ui/nav/MenuNav';
import { escTarget } from './ui/nav/escapeKey';
import { Router } from './ui/nav/Router';
import { backAction, parseRoute, routeHash, screenRoute, type Route } from './ui/nav/routes';
import { bootDeepLink, opensOnline } from './net/deepLink';
import { FriendsUI } from './ui/garage/FriendsUI';
import { openReportDialog } from './ui/common/reportDialog';
import { openFeedbackDialog } from './ui/common/feedbackDialog';
import { feedbackBody, feedbackPerf, sendFeedback, type FeedbackContext } from './net/feedback';
import { AccountUI } from './ui/garage/AccountUI';
import * as PM from './profile/model';
import { exposureScale, normalizeDisplayPrefs } from './profile/displayPrefs';
import type { GarageStage } from './render/api';
import { EntityViews } from './render/EntityViews';
import { createGarageStage } from './render/garage';
import { WorldView } from './render/world/WorldView';
import { applyRobotFade } from './render/world/fade';
import { qualityHash } from './render/world/graphicsSettings';
import { partIcons } from './render/parts/icons';
import { Renderer } from './render/Renderer';
import { PerfManager } from './render/perf/PerfManager';
import { showPerfNotice } from './render/perf/PerfOverlay';
import { RobotView } from './render/RobotView';
import { Vfx } from './render/vfx/Vfx';
import { BattleOverlay } from './ui/battle/BattleOverlay';
import { DeathRecapCard } from './ui/battle/deathRecapCard';
import { reducedMotionPreferred } from './ui/motionPreference';
import { escMenu, type EscMenu } from './ui/battle/escMenu';
import { MatchLoading } from './ui/battle/MatchLoading';
import { MODELS, prepareScenery } from './render/world/scenery';
import { battleBlocker, GarageUI } from './ui/garage/GarageUI';
import type { ScreenId } from './ui/garage/context';
import { calloutLine } from './ui/hud/areaText';
import { CALLOUT_LABEL } from './ui/hud/CalloutLayer';
import { Hud, worldBoardView, type HudFrame } from './ui/hud/Hud';
import type { BoardPilots } from './ui/hud/boardView';
import { flownByBot, type BoardOnline } from './ui/hud/scoreboard';
import { Results, type ResultsData, type ResultsRow } from './ui/results/Results';
import { SettingsPanel } from './ui/settings/SettingsPanel';
import { setUiSize } from './ui/scale';
import { BattleTally } from '../sim/tally';
import { localDay, missionDef, rollCrate, type Reward } from './profile/meta';
import { dayOp } from './profile/ops';
import { rewardText } from './ui/common/meta';
import { CustomBattle, type MatchChoice } from './ui/setup/CustomBattle';
import { PlayPanel } from './ui/play/PlayPanel';
import { deepLinkIntent, playMenu, RANDOM, resolvePractice, type OnlineIntent, type PlayEntry, type PracticeChoice, type ServerReach } from './ui/play/playMenu';
import { holdResultLine } from './ui/hud/holdView';
import { finishMatchLoading } from './render/battleWarmup';
import { FirstRun } from './tutorial/FirstRun';
import { FLAG, firstBattlePractice } from './tutorial/onboarding';
import { padLayout, type Bindings } from './bindings';
import { prompts } from './promptHub';
import { bindingCaptureActive, feedBindingCapture } from './ui/settings/bindingsPanel';

export type { MatchChoice } from './ui/setup/CustomBattle';
export type GameState = 'garage' | 'loading' | 'match' | 'results';

export interface MatchOptions extends MatchChoice {
  autoplay: boolean;
  seed?: number;
  /** Debug override: fight with this loadout instead of the selected robot (no profile effects). */
  loadout?: Loadout;
  /** Test Yard: no rewards. */
  testYard?: boolean;
}

/** What the current battle means for the profile. */
interface BattleContext {
  slot: number;
  rank: number;
  testYard: boolean;
  /** false for debug matches (?quick=1 with a custom loadout etc.) that must not touch the profile. */
  affectsProfile: boolean;
  startTick: number;
  endTick: number | null;
  seed: number;
  /** Id of the stored PendingBattle (profile) until the result is applied. */
  pendingId: number | null;
  /** Resumed after a page reload ("While you were away…"). */
  away?: boolean;
  /** Mission/achievement counters tallied from this battle's events (Stage 7). */
  tally?: BattleTally;
  /** Issue #39: the online match's id (MatchConfig.match); carried by its reported result. */
  match?: string;
  /**
   * Issue #39: the server pays this battle (a signed-in pilot account's online match): this
   * browser never applies it, also not after a lost connection or a reload (the server plays the
   * match to its end and pays then); it shows the server's reward when the socket brings it.
   */
  serverPays?: boolean;
}

/** A battle the player left: keeps running off-screen until it ends (§2.8). */
interface BackgroundMatch {
  world: World;
  bots: BotController;
  brain: BotBrain | null;
  localId: RobotId;
  ctx: BattleContext;
}

/** Issue #26: an online battle whose connection dropped, being reconnected (Game.reconnect). */
interface Reconnect {
  drv: NetDriver;
  run: RetryRun | null;
  attempt: RejoinAttempt | null;
  refused: string | null;
}

/** Issue #80: longest the camera holds on the local wreck waiting for its robotDestroyed event (online it trails the state), real s. */
const DEATH_EVENT_WAIT = 0.5;

export class Game {
  state: GameState = 'garage';
  world: World | null = null;
  readonly profile: Profile;
  /** Stage 9: pilot account (sync with the page's server when it has accounts). */
  readonly account: Account;
  /** Issue #123: the signed-in pilot's friends (the account API). */
  readonly friends: Friends;
  readonly renderer: Renderer;
  /** Stage 10 performance safety net: Auto quality, dynamic resolution, perf overlay. */
  readonly perf: PerfManager;
  private readonly uiLayer: HTMLDivElement;
  private readonly input: Input;
  /** Issue #60: gamepads, polled once per drawn frame while a battle is on screen. */
  private readonly pads = new Gamepads();
  /** Issue #65: the garage and every menu with a pad or the keyboard alone. */
  private readonly menuNav = new MenuNav({ orbit: (dx, dy) => this.menuOrbit(dx, dy) });
  /** Issue #66: the bindings last handed to Input and the pad reader. */
  private appliedBindings: Bindings | null = null;
  /** The pads were polled on the last frame (a battle is on screen); a new run of polls starts with a reset. */
  private padsPolling = false;
  /** Issue #61: camera shake, hit-stop, recoil kick and reduced motion in force. */
  private readonly motion = new MotionSettings();
  private camera: ThirdPersonCamera;
  private readonly stage: GarageStage;
  private readonly garage: GarageUI;
  private readonly results: Results;
  private readonly overlay: BattleOverlay;
  private readonly settingsPanel: SettingsPanel;
  private readonly custom: CustomBattle;
  private readonly playPanel: PlayPanel;
  /** Issue #22: the first-time flow (name step, Boot camp, garage walkthrough, mode cards). */
  readonly firstRun: FirstRun;
  /** Is there a game server to play on (the Play panel's Quick match)? Settled by refreshServerReach. */
  private serverReach: ServerReach = 'checking';
  /** Issue #82: who is on and the next play night, as this site's server last said (the Play panel's live line). */
  private live: PresenceAnswer | null = null;
  /** Issue #82: asks again every PRESENCE_POLL_MS while the Play panel is open (null: not polling). */
  private livePoll: ReturnType<typeof setInterval> | null = null;
  private readonly sfx = new Sfx();
  private hud: Hud | null = null;
  /** Issue #63: what Sfx tells of each positional sound heard, while "Show sound cues" is on. */
  private readonly soundCueSink: PositionalSink = (name, category, x, y, z, gain) => this.hud?.soundCue(name, category, x, y, z, gain);
  private matchRoot = new THREE.Group();
  private worldView: WorldView | null = null;
  private loading!: MatchLoading;
  private entities: EntityViews | null = null;
  private vfx: Vfx | null = null;
  private robotViews = new Map<RobotId, RobotView>();
  /** What moves the current battle: the local sim or the online server (Stage 6, match/driver.ts). */
  private driver: MatchDriver | null = null;
  /** Online battles the player left: snapshots keep arriving until the result is known. */
  private netBackground: { driver: NetDriver; ctx: BattleContext }[] = [];
  /**
   * Issue #25: stored online battles lost to a reload or a dropped connection that can still be
   * rejoined (pending ids). They are not finished offline until their rejoin window closes, so a
   * rejoin never counts the battle twice; then bots finish them from the last snapshot as before.
   */
  private heldOnline = new Set<number>();
  private lastHeldCheck = 0;
  /** Issue #26: the online battle's connection banner (net/ConnectionBannerView.ts); null outside online battles. */
  private connBanner: ConnectionBannerView | null = null;
  /**
   * Issue #26: the online battle's connection dropped and the robot can still be taken back. The
   * battle stays on screen, frozen (the driver headless), while `run` reconnects by itself (null:
   * the close is not one to retry, or the player pressed nothing yet) and `attempt` is the try
   * under way. `refused`: the server's word that the seat is gone.
   */
  private reconnect: Reconnect | null = null;
  /** Issue #26: when the garage's Rejoin battle button was last redrawn (it counts down once a second). */
  private lastRejoinShown = 0;
  /** The room the current online battle was started from (the Esc menu's invite). */
  private onlineRoom: StartRoom | null = null;
  /** The connection of the current online battle: handed back to the Online panel when the match ends (issue #20). */
  private onlineClient: NetClient | null = null;
  private readonly onlineFlow: OnlineFlow;
  /** Issue #120: the garage's party (its own socket) and its strip. */
  private readonly party: PartyLink;
  /** Issue #120: settles once the pilot account is known (the party socket waits for it). */
  private accountReady: Promise<unknown> = Promise.resolve();
  /** Issue #124: when the page was hidden (null: shown), for the "away" status. */
  private hiddenSince: number | null = null;
  /** Issue #124: a friends list read is on its way for a pilot presence named that the list lacks. */
  private friendsRereading = false;
  private readonly partyStrip: PartyStrip;
  /** Issue #125: friends' party invites (and asks, for a leader) as toasts; the title badge counts the ones a hidden tab has not seen. */
  private readonly inviteTray = new InviteTray();
  private inviteToasts!: InviteToasts;
  private unseenInvites = 0;
  private readonly baseTitle = document.title || 'BOLTYARD';
  /** Issue #125: the Friends panel (once the account store is known), for its Join / Invite answers. */
  private friendsUI: FriendsUI | null = null;
  /** Issue #35: the pilot card (another pilot's profile page), once the account store is known to have accounts. */
  private pilotCard: PilotCard | null = null;
  /** Issue #125: the party view's label last seen (a new one settles a toast that waited for a battle). */
  private lastPartyId: string | null = null;
  private chat: ChatBox | null = null;
  /** Last results shown (debug hook / automated checks). */
  lastResults: ResultsData | null = null;
  /** Issue #46: the page's own server keeps feedback. */
  private feedbackOn = false;
  /** Issue #46: the last finished battle, for feedback sent from its results. */
  private lastBattle: Omit<FeedbackContext, 'state'> | null = null;
  private bots: BotController | null = null;
  private localBrain: BotBrain | null = null;
  private localAim: { yaw: number; pitch: number } | null = null;
  localId: RobotId = 1;
  private opts: MatchOptions;
  private battle: BattleContext | null = null;
  private background: BackgroundMatch[] = [];
  private spectateIndex = 0;
  /** Issue #80: the local robot's incoming damage this battle, for the death recap. */
  private readonly damageLog = new DamageLog();
  /** Issue #80: the kill cam running after the local robot was destroyed, or null. */
  private killCam: KillCam | null = null;
  /**
   * Issue #80: real seconds the local robot has been dead without its robotDestroyed event yet, or
   * -1 once that event came (or no wait applies). Online the snapshot state runs ahead of the events
   * (interpolation clock), so the camera holds on the wreck for that moment rather than gliding to a
   * teammate and then again to the killer when the kill cam starts.
   */
  private deathWait = -1;
  private recapCard!: DeathRecapCard;
  /** Issue #80: the death recap of this battle, once the local robot is destroyed (debug hook / automated checks). */
  lastRecap: DeathRecap | null = null;
  private last = 0;
  private seq = 0;
  private endTimer = -1;
  private matchToken = 0;
  /** Debug: sim speed multiplier (?speed=N), for automated checks. */
  timeScale = 1;
  private _paused = false;
  private pauseListeners = new Set<(paused: boolean) => void>();
  private lastSnapshotAt = 0;
  /** The network readout (Settings → "Network readout"): on screen during online battles only. */
  private netReadout: NetReadoutOverlay | null = null;
  /** What this game reports to the server's telemetry log during online battles (net/Telemetry.ts). */
  private readonly telemetry: Telemetry;
  /** Issue #45: whether the server now serves another build than this page (net/updateCheck.ts). */
  private readonly updates: UpdateWatcher;
  private readonly updateChipView: UpdateChipView;
  /** Issue #45: What's new (ui/garage/whatsNew.ts) — 'auto' once per version, 'force' (?whatsnew=1), 'off'. */
  private readonly whatsNewMode: 'auto' | 'force' | 'off';
  private whatsNewTimer = 0;

  // ================================================================== 1. construction

  constructor(container: HTMLElement, defaults: MatchOptions & { screen?: string | null; richProfile?: boolean; online?: boolean }) {
    this.opts = defaults;
    this.profile = new Profile({ rich: !!defaults.richProfile });
    this.renderer = new Renderer(container);
    this.renderer.scene.add(this.matchRoot);
    this.uiLayer = document.createElement('div');
    this.uiLayer.className = 'ui-layer';
    container.appendChild(this.uiLayer);
    this.loading = new MatchLoading(this.uiLayer, (look) => partIcons.robot(look, 64));
    this.perf = new PerfManager(this.renderer, {
      state: () => this.state,
      paused: () => this._paused && this.state === 'match' && !this.driver?.online,
      settings: () => this.profile.data.settings,
      notice: (msg) => (this.state === 'match' ? showPerfNotice(this.uiLayer, msg) : this.garage.toast(msg, 'info', 4000)),
    });
    this.telemetry = new Telemetry({
      state: () => this.state,
      quality: () => ({ tier: this.renderer.quality.level, renderScale: Math.round(this.renderer.renderScale * 100) / 100, gfx: qualityHash(this.renderer.quality) }),
      gpu: () => this.perf.device.renderer,
      // Issue #46: the page's own server takes errors over HTTP (not a ?server= one: another origin).
      reportErrors: () => fetchServerConfig().then((c) => !!c?.errors),
    });
    // Issue #46: "Send feedback" (Esc menu, results) when the page's own server keeps it.
    void fetchServerConfig().then((c) => {
      this.feedbackOn = !!c?.feedback;
      this.results?.setFeedback(this.feedbackOn);
    });
    this.telemetry.install(this.renderer.renderer.domElement);
    this.input = new Input(this.renderer.renderer.domElement);
    // issue #64: the prompts follow the device in use
    this.input.onDeviceChange = (d) => prompts.setDevice(d);
    prompts.watchLayout();
    this.camera = new ThirdPersonCamera(this.renderer.camera);
    this.stage = createGarageStage(this.renderer);

    this.garage = new GarageUI(this.uiLayer, this.profile, this.stage, partIcons, {
      play: () => this.openPlay(),
      // Issue #26: back into the online battle this page dropped out of (Online panel, issue #25's rejoin).
      rejoin: () => {
        if (!this.rejoinOnline()) this.garage.toast('That battle can no longer be rejoined.', 'info', 4000);
      },
      testYard: () => void this.startTestYard(),
      settings: () => {
        this.garage.ui.hideTip();
        this.settingsPanel.open();
      },
      // Esc in the Online panel: in a lobby it means Leave (back to the browser), not a silent disconnect.
      closeOverlays: () => (this.onlineFlow.isOpen ? this.onlineFlow.escape() : this.closeMenus()),
    });
    this.menuNav.registerTabs(this.garage.root, (dir) => this.garage.cycleScreen(dir)); // issue #65: LB / RB
    // Issue #45: "Update available · Reload" in the garage after a deploy (never in a battle).
    this.updateChipView = new UpdateChipView(this.garage.root);
    this.updates = new UpdateWatcher({ changed: () => this.syncUpdateChip(), inGarage: () => this.state === 'garage' });
    this.results = new Results(
      this.uiLayer,
      (a) => this.resultsAction(a),
      () => {
        return this.openCrateNow();
      },
      () => this.openFeedback('results'),
    );
    // Issue #125: Party up with a teammate who is a friend: an invite to this pilot's party.
    this.results.onPartyUp = (account) => this.party.invite(account);
    this.overlay = new BattleOverlay(this.uiLayer, {
      resume: () => this.resumeBattle(),
      settings: () => this.settingsPanel.open(),
      leave: () => this.leaveBattle(),
      // during the kill cam, Next robot skips it (to the first teammate)
      nextSpectate: () => {
        if (this.killCam) this.killCam = null;
        else this.spectateIndex++;
      },
      pilot: (act, name) => this.pilotAction(act, name),
      feedback: () => this.openFeedback('pause'),
      controlsDone: () => {
        this.firstRun.controlsClosed(); // issue #22: a first-time mode card waits for this card
        if (this.profile.data.flags.controlsSeen) return;
        this.profile.apply({ op: 'flag', key: 'controlsSeen', value: true });
      },
    });
    this.recapCard = new DeathRecapCard(this.overlay.root);
    this.settingsPanel = new SettingsPanel(
      this.uiLayer,
      this.profile,
      (s) => this.applySettings(s),
      () => void this.confirmReset(),
      this.perf,
      { available: () => this.state === 'garage', start: () => this.firstRun.replayBootcamp() },
    );
    // Practice vs bots: Random mode, map and team unless the URL names them (?mode= / ?map= / ?team=).
    const url = new URLSearchParams(window.location.search);
    const practiceDefaults: PracticeChoice = {
      mode: url.has('mode') ? defaults.mode : RANDOM,
      map: url.has('map') ? defaults.map : RANDOM,
      team: url.has('team') ? defaults.team : RANDOM,
      teamSize: defaults.teamSize,
      difficulty: defaults.difficulty,
    };
    this.custom = new CustomBattle(this.uiLayer, practiceDefaults, (c) => void this.startBattle({ ...resolvePractice(c, Math.random), autoplay: this.opts.autoplay }));
    this.playPanel = new PlayPanel(this.uiLayer, (e) => this.onPlayPick(e));
    void this.refreshServerReach();
    this.onlineFlow = new OnlineFlow(this.uiLayer, {
      hello: () => this.onlineHello(),
      start: (c, m, r, slot) => void this.startOnline(c, m, r, slot),
      robot: () => {
        const p = this.profile.data;
        const loadout = PM.robotLoadout(p, p.selectedSlot);
        return loadout ? { slot: p.selectedSlot, loadout } : null;
      },
      notice: (text, tone) => this.garage.toast(text, tone, 6000),
      robotIcon: (look) => partIcons.robot(look, 64),
      chatPrefs: () => this.chatPrefs(),
      setChatPrefs: (prefs) => this.setChatPrefs(prefs),
      // Issue #123: a block of a verified pilot by a signed-in one is kept on the server too.
      accountBlock: (name, blocked) => this.accountBlock(name, blocked),
      // Issue #35: a lobby seat's Profile opens the pilot's card.
      viewPilot: (name) => this.pilotCard?.open(name),
      // Issue #20: the results screen's choices follow the session (seated again, connection closed…).
      changed: () => this.postMatchChanged(),
      // Issue #121: the party (two or more) for the browser's buttons and the chip's badge.
      party: () => (this.party.grouped && this.party.view ? { size: this.party.view.members.length, max: this.party.view.max, blocker: this.party.queueBlocker } : null),
      updated: () => this.updates.refusedByServer(),
    });
    // Issue #19: seated in a lobby, the robot picked or changed in the garage goes to the lobby;
    // the garage shows the session chip beside the robot platforms.
    this.profile.onChange(() => this.onlineFlow.robotChanged());
    // Issue #26: the browser says the network is back: a waiting reconnect tries at once.
    window.addEventListener('online', () => this.reconnect?.run?.hurry(performance.now()));
    // Issue #124: what the server cannot see goes up on the garage socket: practising (#121's
    // setPractice, at startMatch and back in the garage) and away (hidden 5 minutes, looked at
    // every second here). PartyLink sends the status on change.
    this.hiddenSince = document.visibilityState === 'hidden' ? performance.now() : null;
    document.addEventListener('visibilitychange', () => {
      this.hiddenSince = document.visibilityState === 'hidden' ? performance.now() : null;
      this.syncPresenceStatus();
      // Issue #125: back to the tab: the invites are on screen, the title badge goes.
      if (document.visibilityState === 'visible' && this.unseenInvites) {
        this.unseenInvites = 0;
        document.title = this.baseTitle;
      }
    });
    window.setInterval(() => this.syncPresenceStatus(), 1000);
    this.garage.setSessionChip(this.onlineFlow.chip);
    this.account = new Account(this.profile);
    this.inviteToasts = new InviteToasts(this.uiLayer, this.inviteTray, {
      answer: (id, accept) => this.party.answer(id, accept),
      leavesParty: () => this.party.grouped,
    });
    this.party = new PartyLink({
      ready: () => this.accountReady,
      who: () => this.partyWho(),
      notice: (text, tone) => {
        this.garage.toast(text, tone, 6000);
        if (tone === 'bad') this.friendsUI?.refused(text); // issue #125: a refused Join or invite, said in the open panel too
      },
      changed: () => {
        // Issue #125: in a new party now: a toast that waited for the battle's end is done.
        const pid = this.party?.view?.id ?? null;
        if (pid !== this.lastPartyId) {
          this.lastPartyId = pid;
          if (pid) {
            this.inviteTray.settle();
            this.inviteToasts.render();
          }
        }
        this.partyStrip?.render();
        // Issue #121: who may queue changed (members, the leader, everyone's Ready).
        this.onlineFlow.partyChanged();
        if (this.playPanel.isOpen) this.playPanel.update(this.currentPlayMenu());
        this.postMatchChanged();
      },
      chatPrefs: () => this.chatPrefs(),
      flying: () => this.driver instanceof NetDriver,
      queued: (by) => this.partyQueued(by),
      updated: () => this.updates.refusedByServer(),
      // Issue #124: friends' presence; one from a pilot not on the last list (a friendship made
      // elsewhere) reads the list again, for the name.
      presence: (entries) => {
        if (this.friends.applyPresence(entries).length) this.rereadFriends();
      },
      invite: (m) => this.onPartyInvite(m),
      inviteGone: (id, why) => {
        this.inviteTray.gone(id, why, performance.now());
        this.inviteToasts.render();
      },
      inviteSent: (account) => this.friendsUI?.inviteSent(account),
    });
    this.partyStrip = new PartyStrip(this.party, this.uiLayer);
    // Issue #120: parties need a game server: the strip shows once one is known to be there.
    this.partyStrip.setAvailable(this.serverReach === 'own' || this.serverReach === 'named');
    this.garage.setPartyStrip(this.partyStrip.root);
    // Issue #122: a reload (in the garage or mid-match) finds the party this tab was in.
    void this.party.resume();
    this.friends = new Friends(this.account);
    this.account.notice = (msg, kind) => this.garage.toast(msg, kind ?? 'info', 4000);
    // Issue #37: online, the server checks the robot against the account's own copy, so while
    // seated changes are sent at once, and once they are saved the robot is offered again
    // (a robot refused as not yet owned goes through then).
    this.account.urgent = () => this.onlineFlow.inLobby;
    this.account.onChange(() => {
      if (this.account.state === 'saved') this.onlineFlow.robotChanged();
    });
    // Issue #30: a save from a newer version of the game is never written over; say why nothing saves.
    this.profile.onOutdated = () => this.garage.toast(OUTDATED_MESSAGE, 'bad', 60_000);
    if (this.profile.outdated !== null) this.profile.onOutdated(this.profile.outdated);
    this.accountReady = this.account.init();
    void this.accountReady.then(() => {
      if (this.account.enabled) {
        const accountUI = new AccountUI(this.garage.root, this.account, this.garage.ui, () => this.profile.data, () => this.garage.refresh());
        this.garage.setAccountUI(accountUI);
        // Issue #35: pilot cards, from the results, lobby seats, friends' rows and the Pilot record screen.
        const pages = new PilotPages(this.account);
        const card = new PilotCard(this.uiLayer, pages, { robotPicture: (l, size) => partIcons.robot(l, size), signIn: () => accountUI.openDialog('login') });
        this.pilotCard = card;
        this.results.onViewPilot = (name) => card.open(name);
        this.garage.setPilotPages({
          mine: async () => {
            if (!pages.me) return null;
            const r = await pages.view(pages.me);
            return r.ok ? r.pilot : null;
          },
          setSettings: (patch) => pages.setSettings(patch),
          open: (name) => card.open(name),
        });
        // Issue #123: the Friends panel, opened from the chip's menu (disabled with a sign-in hint for guests).
        const friendsUI = new FriendsUI(this.garage.root, this.friends, this.garage.ui, {
          signIn: (tab) => accountUI.openDialog(tab),
          unblocked: (name) => {
            const p = this.chatPrefs();
            if (isBlocked(p, name)) this.setChatPrefs({ ...p, blocked: toggleBlock(p.blocked, name) });
          },
          // Issue #125: Join / Ask to join / Invite on a friend's row.
          party: () => this.party.view?.id ?? null,
          leavesParty: () => this.party.grouped,
          invite: (account) => this.party.invite(account),
          ask: (account) => this.party.ask(account),
          joinFriend: (account) => this.party.joinFriend(account),
          viewPilot: (name) => card.open(name),
          joinRoom: (code) => {
            friendsUI.close();
            if (this.party.grouped) this.party.leave();
            this.openOnline(true, { kind: 'join', room: code });
          },
        });
        this.friendsUI = friendsUI;
        accountUI.setFriends(() => friendsUI.open(), () => this.friends.waiting);
        // Requests waiting for an answer show on the chip: read once per sign-in and whenever the page
        // is shown again (live updates come with presence, #124).
        this.friends.onChange(() => accountUI.friendsChanged());
        let friendsReadFor = '';
        const readFriends = (again = false): void => {
          const who = this.friends.available ? this.account.name : '';
          if (who === friendsReadFor && !again) return;
          friendsReadFor = who;
          if (who) void this.friends.list();
          else accountUI.friendsChanged();
        };
        this.account.onChange(() => readFriends());
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible' && this.friends.available && !friendsUI.isOpen) readFriends(true);
        });
        readFriends();
        // Issue #124: a signed-in pilot with friends keeps the garage socket open for presence
        // (owner decision: with "Appear offline"); signed out, or another pilot, it closes first.
        let presenceFor = '';
        const presence = (): void => {
          const who = this.friends.available ? this.account.name : '';
          if (who !== presenceFor) {
            presenceFor = who;
            this.party.setPresence(false);
          }
          this.party.setPresence(!!who && this.friends.friendCount > 0);
        };
        this.friends.onList(presence);
        this.account.onChange(presence);
        this.garage.setRecentMatches(() => this.account.recentMatches()); // issue #39: Stats
      }
    });

    this.input.onPause = () => {
      if (this.state === 'match' && !this.localBrain) this.setPaused(true);
    };
    window.addEventListener('keydown', (e) => this.onKey(e));
    // Issue #29: the mouse's side buttons do not go Back / Forward while they fly the robot
    // (Chrome navigates on their mouseup under pointer lock). Back from a battle would only open
    // its Esc menu anyway (onHistoryPop), but a thumb on the button mid-fight should do nothing.
    window.addEventListener('mouseup', (e) => {
      if ((e.button === 3 || e.button === 4) && this.state === 'match' && this.input.locked) e.preventDefault();
    });
    // Effects and sound freeze with the battle (A3's setPaused hooks).
    this.onPauseChange((p) => {
      this.sfx.setPaused(p);
      this.vfx?.setPaused(p);
    });
    // Issue #22: the first-time flow. Automated pages (checks drive a fresh profile through the
    // garage), ?quick= / ?autoplay= / ?screen= / ?profile=rich / ?name= pages and a page whose
    // save is from a newer version skip it; ?onboarding=1 forces it on (the checks of the flow
    // itself), ?onboarding=0 off. An invite link (?online=1, ?lobby=, ?room=) still opens the
    // online panel at once, after at most the name step.
    const onboarding = url.get('onboarding');
    const automated = navigator.webdriver || url.get('quick') === '1' || defaults.autoplay || !!defaults.screen || !!defaults.richProfile || url.has('name');
    this.firstRun = new FirstRun(
      {
        uiLayer: this.uiLayer,
        profile: this.profile,
        ui: this.garage.ui,
        hasAccount: () => this.account.hasAccount,
        inGarage: () => this.garageFree(),
        garageView: () => (this.state === 'garage' && this.garage.isVisible ? { screen: this.garage.screen, moduleUids: this.profile.data.modules.map((m) => m.uid), playOpen: this.playPanel.isOpen } : null),
        showInOnlinePanel: (node) => this.onlineFlow.setExtra(node),
        continueInvite: () => {
          // Issue #120: ?party=CODE joins that party from the garage (read before the panel uses the link up).
          const link = deepLinkIntent(pendingDeepLink());
          // Issue #29: ?lobby=quick and ?room=CODE (or #/lobby/CODE) go online by themselves too, not only ?online=1.
          if (defaults.online || opensOnline()) this.openOnline(true);
          if (link?.kind === 'party') this.party.join(link.code);
        },
        startBootcamp: () => void this.startBootcamp(),
        leaveBattle: () => this.leaveBattle(),
        hud: () => this.hud,
      },
      {
        invite: defaults.online || opensOnline() || !!bootDeepLink().party,
        suppressed: onboarding === '0' || this.profile.outdated !== null || (onboarding !== '1' && automated),
      },
    );
    // Issue #45: What's new, once per version; automated pages skip it, ?whatsnew=1 forces it (checks), ?whatsnew=0 off.
    const whatsNew = url.get('whatsnew');
    this.whatsNewMode = whatsNew === '1' ? 'force' : whatsNew === '0' || automated || this.profile.outdated !== null ? 'off' : 'auto';
    this.applySettings(this.profile.data.settings);
    // Issue #29: the address names the garage screen (#/garage/store); ?screen= (the checks) wins.
    // An overlay's route (#/play) is not opened again by a reload: the garage shows under it.
    // (#/online and #/lobby/CODE are deep links: net/deepLink.ts.)
    const bootRoute = parseRoute(window.location.hash);
    this.showGarage(defaults.screen || bootRoute.kind !== 'garage' ? this.screenFromParam(defaults.screen) : bootRoute.screen);
    this.router = new Router();
    this.router.onPop = (dir, to) => this.onHistoryPop(dir, to);
    // `&pay=delayed` (issue #118): the sample as a signed-in online battle whose server pay was delayed.
    if (defaults.screen === 'results') this.showSampleResults(url.get('pay') === 'delayed');
    void this.resumePendingBattles();
    this.updates.start();
    // Issue #25: a reload or a closed tab stores the battle's last state and when it was last seen.
    window.addEventListener('pagehide', () => this.saveSnapshots());
    requestAnimationFrame(this.frame);
  }

  // ------------------------------------------------------------------ pause

  /**
   * The Esc menu is open. Single-player: the battle's sim step is frozen while true. Online
   * the battle goes on (the menu says so, escMenu.ts). Battles the player left keep running in
   * the background. Effects/audio subscribe with onPauseChange.
   */
  get paused(): boolean {
    return this._paused;
  }

  setPaused(on: boolean): void {
    const want = on && this.state === 'match';
    if (want !== this._paused) {
      this._paused = want;
      if (want) this.pausedAt = performance.now();
      // Online battles never stop: the menu opens but effects and sound keep running.
      const freeze = want && !this.driver?.online;
      for (const fn of this.pauseListeners) fn(freeze);
    }
    // Menus get the cursor; the robot gets no input while the menu is up.
    if (want) this.input.releaseLock(true);
    this.syncInput();
    if (want) this.syncEscMenu();
    else this.overlay.setMenu(null);
  }

  /** World tick the open Esc menu was last drawn for (-1: draw on the next frame). */
  private escMenuTick = -1;

  /**
   * Draw the Esc menu for the battle as it is now (escMenu.ts: a pause offline, a menu online),
   * with the scoreboard when it has one. Online the battle goes on under it: renderFrame calls
   * this again whenever the world has moved on a tick.
   */
  private syncEscMenu(): void {
    const world = this.world;
    const online = !!this.driver?.online;
    const menu: EscMenu = escMenu({
      online,
      testYard: !!this.battle?.testYard,
      bootcamp: this.firstRun.bootcampActive,
      alive: this.localAlive(),
      ended: world?.mode.phase === 'ended',
      room: online ? this.onlineRoom : null,
      feedback: this.feedbackOn,
    });
    this.overlay.setMenu(menu);
    if (menu.scoreboard && world) this.overlay.setBoard(worldBoardView(world, { localId: this.localId, modeName: getModeInfo(world.mode.state.id)?.name ?? world.mode.state.id, mapName: world.map.name, ...this.boardOnline(), pilots: this.boardPilots() }));
    this.escMenuTick = world?.tick ?? -1;
  }

  private pausedAt = 0;

  /** Issue #38: this device's chat setting and muted / blocked pilots (profile settings, per device). */
  private chatPrefs(): ChatPrefs {
    return normalizeChatPrefs(this.profile.data.settings);
  }

  private setChatPrefs(p: ChatPrefs): void {
    Object.assign(this.profile.data.settings, p);
    this.profile.commit();
    this.onlineFlow.applyChatRow();
    this.escMenuTick = -1;
  }

  /**
   * Issue #123: the lobby's Block on a verified pilot, while this player is signed in, is kept on the
   * server too (their friend requests are dropped); a guest's block stays on this device only. → true
   * when it goes to the server.
   */
  private accountBlock(name: string, blocked: boolean): boolean {
    if (!this.friends.available) return false;
    void (blocked ? this.friends.block({ name }) : this.friends.unblock({ name })).then((r) => {
      if (!r.ok) this.garage.toast(`${blocked ? 'Block' : 'Unblock'} not saved on your account: ${esc(r.message)}`, 'bad', 5000);
    });
    return true;
  }

  /** What the scoreboard shows of an online battle (issues #24, #31): pilots' marks, pings and the room; nothing offline. */
  private boardOnline(): BoardOnline {
    const drv = this.driver;
    if (!(drv instanceof NetDriver)) return { online: false };
    return { online: true, verified: this.verifiedPilots, pings: drv.pilotPings, pads: drv.pilotPads, room: this.onlineRoom };
  }

  /** The online scoreboard's Mute / Report buttons (issue #38): the other human pilots, not the player or bots. */
  private boardPilots(): BoardPilots | undefined {
    if (!this.driver?.online || !this.world) return undefined;
    const prefs = this.chatPrefs();
    const ids = new Set([...this.pilotLevels.keys()].filter((id) => id !== this.localId));
    return { ids, muted: (name) => isMuted(prefs, name) };
  }

  /** Mute or report a pilot from the online scoreboard (issue #38). */
  private pilotAction(act: 'mute' | 'report', name: string): void {
    const drv = this.driver;
    if (!(drv instanceof NetDriver)) return;
    if (act === 'report') {
      openReportDialog(this.uiLayer, name, (reason) => drv.sendReport(name, reason));
      return;
    }
    const p = this.chatPrefs();
    this.setChatPrefs({ ...p, muted: toggleMute(p.muted, name) });
    this.hud?.pushSystem(isMuted(this.chatPrefs(), name) ? `${name} is muted on this device` : `${name} is no longer muted`);
    this.syncEscMenu();
  }

  /** Keys/mouse drive the robot only while a human plays an unpaused battle. */
  private syncInput(): void {
    // Issue #26: a battle frozen while its connection is down takes no input (its banner takes clicks).
    const playing = this.state === 'match' && !!this.world && !this.localBrain && !this.chat?.isOpen && !this.reconnect;
    this.input.active = playing && !this._paused;
    this.input.lockAllowed = playing && !this._paused && this.localAlive() && this.world?.mode.phase !== 'ended';
  }

  /** Subscribe to pause changes; returns an unsubscribe function. */
  onPauseChange(fn: (paused: boolean) => void): () => void {
    this.pauseListeners.add(fn);
    return () => this.pauseListeners.delete(fn);
  }

  private applySettings(s: PM.Settings): void {
    this.sfx.setMix({ master: s.masterVolume, sfx: s.sfxVolume, music: s.musicVolume, ui: s.uiVolume, mono: s.monoAudio, background: s.backgroundSound });
    this.perf.apply(s);
    // issue #76: field of view, brightness and vignette (Settings → Display)
    this.camera.baseFov = this.fieldOfView(s);
    this.renderer.exposureScale = exposureScale(s.brightness);
    this.renderer.vignetteOn = s.vignette;
    this.hud?.setDamageNumbers(s.damageNumbers);
    this.hud?.setSoundCues(s.soundCues);
    this.sfx.onPositional = s.soundCues && this.hud ? this.soundCueSink : null;
    setUiSize(s.uiSize);
    // Issue #38: Chat off hides the lobby's chat input at once (a settings panel can open before the online panel exists).
    this.onlineFlow?.applyChatRow();
    this.applyAccess(s.access);
    // issue #60 (#67: stick tuning); `?padtune=` overrides the stick numbers for this page only (never stored)
    const pad = padTuneOverride(s.pad, typeof location === 'undefined' ? '' : location.search);
    this.input.setPadPrefs(pad);
    this.pads.setTuning(padTuning(pad)); // issue #67: deadzones, inversion, swapped sticks
    this.input.rawInput = s.aim.rawInput; // issue #67: from the next pointer lock
    // issues #66 / #64: the bindings drive the keys, the pad and the prompts
    if (s.bindings !== this.appliedBindings) {
      this.appliedBindings = s.bindings;
      this.input.setBindings(s.bindings);
      this.pads.setLayout(padLayout(s.bindings));
    }
    prompts.setBindings(s.bindings);
    prompts.setGlyphs(s.padGlyphs);
  }

  /** Issue #61 (Settings → Accessibility): hold-or-toggle modes, camera shake, recoil kick, reduced motion. */
  private applyAccess(a: AccessPrefs): void {
    this.input.setModes(a);
    this.motion.apply(a);
    this.hud?.setInteractLatch(a.interact === 'latch');
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') return this.onEscape(e);
    if (e.repeat) return;
    // Issue #66: a key bound to pause pauses and resumes too; Esc always does (it is never bound).
    // With Settings open only Esc acts (it closes Settings); a bound pause key waits for the menu.
    const bound = this.state === 'match' && this.profile.data.settings.bindings.kbm.pause.includes(e.code) && !isTextField(e.target) && !this.chat?.isOpen;
    if (!bound || this.settingsPanel.isOpen) return;
    if (this._paused) this.resumeBattle();
    else this.setPaused(true);
  }

  /**
   * Issue #29: the page's one Esc handler (the garage, the Online panel, the results and the
   * battle each had their own). Dialogs that handle Esc on their own element have done so before
   * the press gets here; the pad's B arrives here as an Esc press (MenuNav). The order is
   * escapeKey.ts's.
   */
  private onEscape(e: KeyboardEvent): void {
    const target = escTarget({
      state: this.state,
      settingsOpen: this.settingsPanel.isOpen,
      garageVisible: this.garage.isVisible,
      // a garage dialog over the panel (its own Esc first: GarageUI.escape)
      onlineOpen: this.onlineFlow.isOpen && !this.garage.ui.modalOpen,
      resultsReady: this.results.ready,
    });
    switch (target) {
      case 'settings':
        if (!e.repeat) this.settingsPanel.close();
        return;
      case 'battle':
        if (e.repeat) return;
        // Esc with the mouse captured always pauses. The browser may also release the lock for
        // the same key press (Input.onPause), so a "resume" right after a pause is the same press.
        if (this.input.locked || !this._paused) return this.setPaused(true);
        if (performance.now() - this.pausedAt < 350) return;
        return this.resumeBattle();
      case 'results':
        e.preventDefault();
        return this.results.escape();
      case 'online':
        return this.onlineFlow.escapeKey(e.target);
      case 'garage':
        e.preventDefault();
        return this.garage.escape();
      case 'none':
        return;
    }
  }

  // ------------------------------------------------------------------ URL routes (issue #29)

  /** The address bar (ui/nav/Router.ts): follows the screen, reports Back and Forward. */
  private router!: Router;
  private lastRouteSync = 0;

  /** The route of the screen up now (ui/nav/routes.ts). */
  private currentRoute(): Route {
    return screenRoute({ state: this.state, garageScreen: this.garage.screen, playOpen: this.playPanel.isOpen, online: this.onlineFlow.view, room: this.onlineFlow.lobbyRoom });
  }

  /** What tells whether an Esc press did anything: the route and which overlays are up. */
  private screenFingerprint(): string {
    let shown = 0;
    for (const m of this.uiLayer.querySelectorAll('.by-modal')) if (m.getClientRects().length) shown++;
    return `${routeHash(this.currentRoute())}|${shown}|${this.garage.ui.modalOpen}|${this.settingsPanel.isOpen}|${this.custom.isOpen}|${this._paused}`;
  }

  /**
   * The browser's Back (dir -1) or Forward (1) took the address to `to`. Back does what
   * routes.ts backAction says (a battle opens its Esc menu, a lobby is left, else Esc's job);
   * Forward opens the garage screen, PLAY or the Online panel it names. Whatever the screen is
   * afterwards, the next route sync puts the address on it (forward again onto the battle's
   * entry, for one).
   */
  private onHistoryPop(dir: -1 | 1, to: Route): void {
    if (dir > 0) return this.openRoute(to);
    const action = backAction({ state: this.state, paused: this._paused, settingsOpen: this.settingsPanel.isOpen, online: this.onlineFlow.view, host: this.onlineFlow.hosting, leaveArmed: this.onlineFlow.leaveArmed });
    switch (action) {
      case 'escMenu':
        if (!this._paused) this.setPaused(true);
        break;
      case 'ignore':
        break;
      case 'confirmLeave':
      case 'leaveLobby':
        this.onlineFlow.backFromLobby(action === 'confirmLeave');
        break;
      case 'escape': {
        // Esc's job, as if Esc was pressed where the focus is (a dialog's own Esc handler hears it).
        const before = this.screenFingerprint();
        const at = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
        at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
        if (this.screenFingerprint() !== before) break;
        // Nothing to close (the garage hub, with entries behind it from before a reload): go to
        // the garage screen that entry names, else that entry now names this screen, so the next
        // Back goes on back (the garage never traps it). Back never opens an overlay (PLAY, the
        // panel). The results waiting for their way out are not left this way: the address goes
        // forward again.
        if (to.kind === 'garage') this.openRoute(to);
        if (this.state === 'garage' && routeHash(this.currentRoute()) !== routeHash(to)) this.router.adopt(this.currentRoute());
        break;
      }
    }
    this.lastRouteSync = 0;
  }

  /** Show the garage screen, PLAY or the Online panel a route names, from the garage (Forward, or an entry Back went to). */
  private openRoute(to: Route): void {
    if (this.state !== 'garage' || !this.garage.isVisible || this.garage.ui.modalOpen || this.settingsPanel.isOpen || this.custom.isOpen) return;
    if (to.kind === 'garage') {
      if (this.playPanel.isOpen) this.playPanel.close();
      if (this.onlineFlow.isOpen) this.onlineFlow.hide();
      this.garage.go(to.screen);
    } else if (to.kind === 'play') {
      if (this.onlineFlow.isOpen) this.onlineFlow.hide();
      if (!this.playPanel.isOpen) this.openPlay();
    } else if (to.kind === 'online' && !this.onlineFlow.isOpen) {
      if (this.playPanel.isOpen) this.playPanel.close();
      this.openOnline();
    }
  }

  /** Resume from the pause menu: unpause and capture the mouse again (needs a click/gesture; a pad needs no mouse). */
  private resumeBattle(): void {
    this.setPaused(false);
    if (!this.localBrain && this.localAlive() && this.input.device !== 'pad') this.input.requestLock();
  }

  /**
   * Issue #60: read the gamepads once per drawn frame while a battle is on screen (paused too, so
   * Menu can resume and a pull-out is seen). Menu opens and closes the pause menu like Esc; the pad
   * in use being pulled out pauses (offline) or opens the menu (online), like Esc.
   */
  private pollPads(now: number, dt: number): void {
    // Issue #65: outside a live battle the menus take the pad (and the arrow keys): the garage,
    // the results and the pause menu. The same poll serves both; nothing reads the pads twice.
    const menus = this.state === 'garage' || this.state === 'results' || (this.state === 'match' && this._paused);
    this.menuNav.enabled = menus;
    this.menuNav.frame(now);
    if (this.state !== 'match' || !this.world) {
      this.padsPolling = false;
      if (!menus || !this.pads.worthPolling) return;
      const p = this.pads.poll(true); // an unchanged pad is not read again (no per-frame allocation)
      for (const id of p.unrecognised) this.garage.toast(`${UNRECOGNISED_NOTICE}: ${esc(id.slice(0, 60))}`);
      if (p.lost && !p.connected) this.garage.toast('Controller disconnected');
      else if (p.plugged) this.garage.toast('Controller connected');
      if (p.connected) prompts.setPadId(this.pads.padId); // issue #64: menu hints and Settings name its buttons
      this.input.applyPad(p);
      this.padToMenus(p, now, dt);
      return;
    }
    if (!this.padsPolling) {
      // a new battle: the pad is the device again only once it is used in this battle (the
      // controls card and a pull-out go by this battle's input, not the last one's)
      this.padsPolling = true;
      this.pads.reset();
      this.input.resetDevice(); // issue #68: the last battle's device is kept for the lobby's pad mark
      this.slowdownNow = 1;
    }
    const p: PadPoll = this.pads.poll();
    if (this.pads.takeHttpsNotice()) this.hud?.pushSystem(HTTPS_NOTICE);
    for (const id of p.unrecognised) this.hud?.pushSystem(`${UNRECOGNISED_NOTICE}: ${id.slice(0, 60)}`);
    if (p.lost && !p.connected && this.input.device === 'pad') {
      this.hud?.pushSystem('Controller disconnected');
      this.input.device = 'kbm';
      if (!this._paused) this.setPaused(true);
    }
    if (p.plugged) this.hud?.pushSystem('Controller connected');
    if (p.connected) prompts.setPadId(this.pads.padId); // issue #64: its glyph family, before the device flips
    this.input.applyPad(p);
    // Issue #67: a controller has driven a battle on this device: Settings shows its stick rows from now on.
    const pad = this.profile.data.settings.pad;
    if (this.input.padDriving && !pad.seen) {
      pad.seen = true;
      this.profile.commit();
    }
    if (p.pressed.includes('pause')) this.padPause();
    this.padToMenus(p, now, dt); // the pause menu (nothing while the battle takes input)
  }

  /**
   * The pad poll for the menus (#65), unless a Bindings slot is listening for a pad button (#66):
   * then the slot takes the raw buttons and the menus are held, so the press that makes the
   * binding never also confirms.
   */
  private padToMenus(p: PadPoll, now: number, dt: number): void {
    if (feedBindingCapture(p.buttons)) this.menuNav.holdPad();
    else this.menuNav.pad(p, now, dt);
  }

  /** Issue #65: the pad's right stick turns the garage, workbench or podium view while nothing covers it. */
  private menuOrbit(dx: number, dy: number): void {
    if (this.state === 'results' ? this.results.isVisible && !this.settingsPanel.isOpen : this.garageFree()) this.stage.orbitBy(dx, dy);
  }

  /** The pad's Menu button: Esc's job (close Settings, else pause or resume). */
  private padPause(): void {
    if (this.state !== 'match' || this.chat?.isOpen || bindingCaptureActive()) return;
    if (this.settingsPanel.isOpen) return this.settingsPanel.close();
    if (!this._paused) return this.setPaused(true);
    this.resumeBattle();
  }

  /** Close garage-level modals (Play panel, settings, Practice vs bots, online). True if something was closed. */
  private closeMenus(): boolean {
    if (this.playPanel.isOpen) {
      this.playPanel.close();
      return true;
    }
    if (this.settingsPanel.isOpen) {
      this.settingsPanel.close();
      return true;
    }
    if (this.custom.isOpen) {
      this.custom.close();
      return true;
    }
    if (this.onlineFlow.isOpen) {
      this.onlineFlow.hide(); // a lobby seat is kept (issue #19)
      return true;
    }
    return false;
  }

  /** Seated in an online lobby, an offline battle could be cut short by that match starting (issue #19). */
  private onlineSeatBlocker(): string | null {
    return this.onlineFlow.inLobby ? 'You are in an online lobby — leave it first (Leave on the Online chip, bottom right)' : null;
  }

  private async confirmReset(): Promise<void> {
    const yes = await this.garage.ui.confirm({
      title: 'Reset profile?',
      body: `Deletes all robots, parts, credits, levels and stats and starts again with Patch and 1,500 credits.${this.account.signedIn ? ' This also resets the progress of your pilot account on the server.' : ''} This cannot be undone.`,
      ok: 'Reset everything',
      danger: true,
    });
    if (!yes) return;
    this.settingsPanel.close();
    for (const b of this.background) b.world.dispose();
    this.background = [];
    for (const n of this.netBackground) {
      n.driver.dispose();
      n.driver.world.dispose();
    }
    this.netBackground = [];
    this.profile.reset();
    this.garage.toast('Profile reset');
    this.firstRun.reset();
  }

  get matchOptions(): MatchOptions {
    return this.opts;
  }

  /** Online battle debug info (automated checks): prediction / interpolation stats, render pose, aim. */
  get netDebug(): { stats: NetDriver['stats']; serverTick: number; localPos: Vec3; cameraYaw: number; aimYaw: number | null; robotAimYaw: number } | null {
    const d = this.driver;
    if (!(d instanceof NetDriver)) return null;
    const me = d.world.getRobot(d.localId)!;
    return { stats: { ...d.stats }, serverTick: d.serverTickNow(), localPos: d.curPose(d.localId).pos, cameraYaw: this.camera.yaw, aimYaw: this.localAim?.yaw ?? null, robotAimYaw: me.aimYaw };
  }

  resetNetStats(): void {
    if (this.driver instanceof NetDriver) this.driver.resetStats();
  }

  /** Current garage screen (debug / automated checks). */
  get garageScreen(): ScreenId {
    return this.garage.screen;
  }

  // ================================================================== 2. GARAGE / MENU FLOW

  private screenFromParam(s: string | null | undefined): ScreenId {
    if (s === 'workbench' || s === 'store' || s === 'build' || s === 'upgrade' || s === 'paint' || s === 'stats' || s === 'missions' || s === 'achievements') return s;
    return 'hub';
  }

  showGarage(screen?: ScreenId): void {
    this.loading.hide();
    this.teardownMatch();
    this.results.hide();
    this.overlay.hide();
    this.input.releaseLock();
    this.state = 'garage';
    this.party.setPractice(false);
    this.syncInput();
    this.garage.show(screen);
    this.firstRun.check();
    this.syncUpdateChip();
    this.updates.poll('garage');
    // A moment later, so a first-time step or a resumed battle opened now goes first.
    window.clearTimeout(this.whatsNewTimer);
    this.whatsNewTimer = window.setTimeout(() => this.showWhatsNew(), 1200);
  }

  /** The garage is on screen with nothing over it (no dialog, panel or menu). */
  private garageFree(): boolean {
    return this.state === 'garage' && this.garage.isVisible && !this.garage.ui.modalOpen && !this.playPanel.isOpen && !this.custom.isOpen && !this.onlineFlow.isOpen && !this.settingsPanel.isOpen;
  }

  /** Issue #45: this version's notes, once (whatsNew.ts decides; the version seen is kept on this device). */
  private showWhatsNew(): void {
    if (this.whatsNewMode === 'off' || !WHATS_NEW || !this.garageFree()) return;
    let seen: string | null = null;
    try {
      seen = localStorage.getItem(WHATS_NEW_SEEN_KEY);
    } catch {
      /* storage blocked: treated as never seen */
    }
    const action = this.whatsNewMode === 'force' ? 'show' : whatsNewAction({ notes: WHATS_NEW, seen, firstRunPending: this.firstRun.pending });
    if (action === 'none') return;
    try {
      localStorage.setItem(WHATS_NEW_SEEN_KEY, WHATS_NEW.version);
    } catch {
      /* storage blocked: it may show again on the next visit */
    }
    if (action === 'show') {
      void this.garage.ui.confirm({ title: `What's new in ${WHATS_NEW.version}`, body: `<div class="g-whatsnew">${whatsNewHtml(WHATS_NEW)}</div>`, ok: 'Got it', cancel: null });
    }
  }

  /** Issue #45: the update chip shows what updateChip() decides for the current state. */
  private syncUpdateChip(): void {
    this.updateChipView.render(updateChip(this.updates.state(this.state === 'garage')));
  }

  /** Kept for the debug hook / old callers. */
  goMenu(): void {
    this.showGarage('hub');
  }

  setLoadout(l: Loadout): void {
    const v = validateLoadout(l);
    if (!v.ok) throw new Error(`Invalid loadout: ${v.errors.join('; ')}`);
    this.profile.setLoadout(l);
  }

  /** PLAY: the Play panel (issue #18). Quick match waits for the server check; the panel redraws when it settles. */
  private openPlay(): void {
    this.garage.ui.hideTip();
    const blocker = battleBlocker(this.profile.data);
    if (blocker) return this.garage.toast(blocker, 'bad');
    this.playPanel.open(this.currentPlayMenu());
    if (this.serverReach === 'checking' || this.serverReach === 'failed') {
      // 'failed' asks again: the earlier attempt may have been a passing network hiccup.
      void this.refreshServerReach().then(() => {
        this.playPanel.update(this.currentPlayMenu());
        void this.refreshLive();
      });
    } else void this.refreshLive();
    this.livePoll ??= setInterval(() => void this.refreshLive(), PRESENCE_POLL_MS);
  }

  /**
   * Issue #82: ask this site's server who is on (only while the Play panel is open, and only a
   * page served by its own game server); the poll stops once the panel has closed.
   */
  private async refreshLive(): Promise<void> {
    if (!this.playPanel.isOpen) {
      if (this.livePoll !== null) clearInterval(this.livePoll);
      this.livePoll = null;
      return;
    }
    if (this.serverReach !== 'own') return;
    const a = await fetchPresence();
    if (!a || !this.playPanel.isOpen) return;
    this.live = a;
    this.playPanel.update(this.currentPlayMenu());
  }

  private currentPlayMenu(): ReturnType<typeof playMenu> {
    const live = this.live ? { ...this.live, now: Date.now() } : undefined;
    return playMenu({ server: this.serverReach, deepLink: pendingDeepLink(), partyBlocker: this.party.queueBlocker, live });
  }

  /** Whether there is a game server to play on: ?server= names one, or the page's /config.json does. */
  private async refreshServerReach(): Promise<void> {
    if (new URLSearchParams(window.location.search).get('server')) {
      this.serverReach = 'named';
      this.partyStrip?.setAvailable(true);
      return;
    }
    if (this.serverReach === 'failed') this.serverReach = 'checking';
    const cfg = await fetchServerConfig();
    this.serverReach = cfg ? 'own' : serverConfigUnknown() ? 'failed' : 'none';
    this.partyStrip?.setAvailable(this.serverReach === 'own');
  }

  private onPlayPick(e: PlayEntry): void {
    const a = e.action;
    if (a.kind === 'online') return this.openOnline(false, a.intent);
    const seated = this.onlineSeatBlocker();
    if (seated) return this.garage.toast(seated, 'bad');
    if (a.kind === 'testyard') return void this.startTestYard();
    this.custom.open(battleBlocker(this.profile.data), firstBattlePractice(this.profile.data.stats) ?? undefined);
  }

  /** A battle with the selected robot that counts for the profile. */
  private async startBattle(o: Partial<MatchOptions>): Promise<void> {
    const seated = this.onlineSeatBlocker();
    if (seated) return this.garage.toast(seated, 'bad');
    const blocker = battleBlocker(this.profile.data);
    if (blocker && !o.loadout) return this.garage.toast(blocker, 'bad');
    await this.startMatch(o);
  }

  /** Boot camp (issue #22): the Test Yard with the guided steps (tutorial/FirstRun.ts). Pays once. */
  private async startBootcamp(): Promise<void> {
    const blocker = battleBlocker(this.profile.data);
    if (blocker) return this.garage.toast(blocker, 'bad');
    this.settingsPanel.close();
    await this.startMatch({ map: 'testyard', mode: 'bootcamp', teamSize: 1, difficulty: 'easy', team: 'red', testYard: true });
  }

  /** Test Yard: the selected robot on the practice map. Nothing persists. */
  private async startTestYard(): Promise<void> {
    const blocker = this.onlineSeatBlocker() ?? battleBlocker(this.profile.data);
    if (blocker) return this.garage.toast(blocker, 'bad');
    const mode = hasMode('range') ? 'range' : DEFAULT_MODE_ID;
    await this.startMatch({ map: hasMap('testyard') ? 'testyard' : DEFAULT_MAP_ID, mode, teamSize: 1, difficulty: 'easy', team: 'red', testYard: true });
  }

  // ================================================================== 3. BATTLE WIRING

  async startMatch(partial: Partial<MatchOptions> = {}): Promise<void> {
    const o: MatchOptions = { ...this.opts, ...partial };
    if (!hasMode(o.mode)) {
      console.info(`[boltyard] mode "${o.mode}" not available yet, using ${DEFAULT_MODE_ID}`);
      o.mode = DEFAULT_MODE_ID;
    }
    if (!hasMap(o.map)) {
      console.info(`[boltyard] map "${o.map}" not available yet, using ${DEFAULT_MAP_ID}`);
      o.map = mapIdOrDefault(o.map);
    }
    if (!modeFitsMap(o.mode, getMap(o.map))) {
      // e.g. ?mode=hold&map=testyard: the map has no hold point
      console.info(`[boltyard] mode "${o.mode}" cannot run on map "${o.map}", using ${DEFAULT_MODE_ID}`);
      o.mode = DEFAULT_MODE_ID;
    }
    this.opts = { ...o, seed: undefined, loadout: undefined, testYard: undefined };
    const token = ++this.matchToken;
    // Issue #121: an offline battle (Practice, the Test Yard, Boot camp) holds the party's queueing until the garage.
    this.party.setPractice(true);
    this.state = 'loading';
    this.garage.hide();
    this.syncUpdateChip();
    this.closeMenus();
    this.results.hide();
    this.teardownMatch();
    this.stage.hide();

    const seed = o.seed ?? (Date.now() ^ 0x2545f491) >>> 0;
    const p = this.profile.data;
    const slot = p.selectedSlot;
    const profileLoadout = PM.robotLoadout(p, slot);
    const affectsProfile = !o.loadout && !!profileLoadout && !o.testYard;
    const loadout = o.loadout ?? profileLoadout ?? this.profile.loadout;
    const rank = robotRank(loadout);
    // Every battle starts intact and fully loaded (Stage 7: no repairs, no resupply).
    const human = { name: p.name, team: o.team, loadout };
    // Bots are built to the player's robot rank by the roster (§2.10).
    const players = o.testYard && o.mode === 'bootcamp'
      ? buildBootcampRoster({ human: { ...human, team: 'red' } })
      : o.testYard && o.mode === 'range'
      ? buildTestYardRoster({ human: { ...human, team: 'red' } })
      : buildRoster({ teamSize: Math.max(1, Math.min(5, o.teamSize)), difficulty: o.difficulty, seed, rank, human, maxPartLevel: botPartLevelFor(this.profile.level) });
    // Issue #23: the rosters and the objective on the loading screen (the player flies robot 1).
    this.loading.show({ mode: o.mode, map: o.map, players, humans: [1], localId: 1 });
    // ?cam=old|close: another camera variant for comparison, offline only (the sim aims from its P0)
    this.useCamera(cameraVariantFrom(new URLSearchParams(window.location.search).get('cam')));
    const world = await World.create({ map: o.map, mode: o.mode, players, seed, aimOriginRise: CAMERA_RIGS[this.camera.variant].rise });
    if (token !== this.matchToken) {
      world.dispose();
      return;
    }
    if (!(await this.loadScenery(world, token))) return;
    this.world = world;
    this.localId = 1;
    this.pilotLevels.clear();
    this.verifiedPilots.clear();
    this.roomSlowdown = true; // issue #68: offline, aim slowdown follows the player's own setting
    this.bots = BotController.forWorld(world);
    this.localBrain = o.autoplay ? new BotBrain(this.localId, (o.difficulty === 'mixed' ? 'normal' : o.difficulty) as Difficulty, seed + 7) : null;
    const drv: LocalDriver = new LocalDriver(world, this.localId, this.bots, this.driverHooks(() => this.driver === drv));
    this.driver = drv;
    let pendingId: number | null = null;
    if (affectsProfile) {
      p.flags[FLAG.firstMatch] = true; // issue #22: no "your first battle" pointer after this
      // Stored until the result is applied, so a reload cannot dodge the battle.
      pendingId = Date.now();
      p.pendingBattles.push({
        id: pendingId,
        slot,
        map: o.map,
        mode: o.mode,
        seed,
        rank,
        localId: this.localId,
        startTick: world.tick,
        players: JSON.parse(JSON.stringify(players)),
        snapshot: null,
      });
      this.profile.save();
    }
    this.battle = { slot, rank, testYard: !!o.testYard, affectsProfile, startTick: world.tick, endTick: null, seed, pendingId };
    this.spectateIndex = 0;
    this.lastSnapshotAt = performance.now();
    await this.setupBattleView(world, !!o.testYard, token);
  }

  /** Stage 11 (checks / overlay): model load results and which visual each registry kind uses. */
  scenery(): { models: Record<string, string>; kinds: Record<string, string> } {
    return { models: MODELS.status(), kinds: this.worldView?.entities.scenerySources() ?? {} };
  }

  /**
   * Stage 11: load the map's scenery models behind the loading screen (progress per model).
   * False (world disposed) if another match was started meanwhile. A failed model is logged
   * once and drawn with its code-built mesh — it never stops the battle.
   */
  private async loadScenery(world: World, token: number): Promise<boolean> {
    this.loading.set(0.5, 'Unpacking the scenery…');
    await prepareScenery(world.map, (done, total) => this.loading.set(0.5 + 0.45 * (done / Math.max(1, total)), `Unpacking the scenery… ${done}/${total}`));
    if (token !== this.matchToken) {
      world.dispose();
      return false;
    }
    return true;
  }

  /**
   * Battle visuals, HUD and overlay for the current world (offline and online battles). The
   * views are built and their shaders compiled behind the loading screen (issue #71), so the
   * first battle frame does not stall; the battle starts when that is done or has timed out.
   */
  private async setupBattleView(world: World, testYard: boolean, token: number): Promise<void> {
    const loaded = await finishMatchLoading({
      renderer: this.renderer,
      build: () => this.buildBattleView(world),
      progress: (fraction, text) => this.loading.set(fraction, text),
      // another match started, or anything sent the player to the garage meanwhile
      isCurrent: () => token === this.matchToken && this.state === 'loading',
      // dt 0: the camera is placed and the views drawn, the sim does not move
      warmUp: () => this.renderFrame(this.driver!.alpha, 0, 0),
      nextFrame: () => new Promise((resolve) => requestAnimationFrame(() => resolve())),
      start: () => (this.driver instanceof NetDriver ? this.awaitOnlineGo(this.driver, token, () => this.startBattleView(testYard)) : this.startBattleView(testYard)),
    });
    this.perf.log.push({ t: performance.now(), what: `battle shaders ${loaded.outcome} in ${Math.round(loaded.compileMs)} ms, hidden first frame ${Math.round(loaded.warmUpMs)} ms (behind the loading screen)` });
  }

  /** The match's views in the scene, settings applied (shader-relevant), nothing rendered yet. */
  private buildBattleView(world: World): void {
    const p = this.profile.data;
    this.renderer.applyPalette(world.map);
    this.worldView = new WorldView(world, this.renderer);
    this.entities = new EntityViews();
    this.vfx = new Vfx();
    this.vfx.setPaused(this._paused);
    this.matchRoot.add(this.worldView.root, this.entities.root, this.vfx.root);
    for (const r of world.robots) {
      const v = new RobotView(r, r.id === this.localId);
      this.robotViews.set(r.id, v);
      this.matchRoot.add(v.root);
    }
    const me = world.getRobot(this.localId)!;
    this.camera.yaw = me.aimYaw;
    this.camera.pitch = -0.12;
    // issue #80: a fresh damage log for the death recap, no recap or kill cam left from the last battle
    this.damageLog.reset(me);
    this.killCam = null;
    this.deathWait = me.alive ? 0 : -1; // a robot already destroyed (rejoin) has no event to wait for
    this.lastRecap = null;
    this.recapCard.hide();
    this.hud = new Hud(this.uiLayer);
    // Issue #81: other pilots' titles (from the levels in the match config) on their nameplates.
    this.hud.setPilotTitles(new Map([...this.pilotLevels].flatMap(([id, level]): [RobotId, string][] => {
      const title = pilotTitle(level);
      return title ? [[id, title]] : [];
    })));
    this.applySettings(p.settings);
    // before the hidden warm-up frame: a timer left from the last battle must not end this one
    this.endTimer = -1;
  }

  /**
   * Issue #23: online, this game's battle view is built and warmed up, so the room is told
   * (`loaded`), and the loading screen stays up showing who is still loading until the room
   * starts the countdown. It does not wait past the room's own limit (plus a margin, should the
   * room's word never come), nor once the connection is lost: the battle screen then says so.
   * A player who joins late (the countdown started without them) goes straight in.
   */
  private awaitOnlineGo(drv: NetDriver, token: number, start: () => void): void {
    drv.sendLoaded();
    this.loading.markLoaded();
    const until = performance.now() + LOAD_WAIT_MS + 5000;
    let timer: ReturnType<typeof setInterval> | undefined;
    const check = (): boolean => {
      if (token !== this.matchToken || this.state !== 'loading' || this.driver !== drv) return true;
      if (!drv.loadProgress?.go && !drv.lost && performance.now() < until) return false;
      start();
      return true;
    };
    if (check()) return;
    timer = setInterval(() => {
      if (check()) clearInterval(timer);
    }, 100);
  }

  /**
   * Issue #23: a `ping` every 2 s while an online match loads (the match driver pings once the
   * battle is on): the room may wait up to LOAD_WAIT_MS for the slowest player, and the server
   * drops a client silent for 15 s.
   */
  private loadingKeepAlive(client: NetClient, token: number): void {
    const timer = setInterval(() => {
      if (token !== this.matchToken || this.state !== 'loading' || client.state === 'closed') return clearInterval(timer);
      client.send({ t: 'ping', c: KEEP_ALIVE_PROBE });
    }, 2000);
  }

  /** Loading screen off, battle on: the loop renders battle frames from here. */
  private startBattleView(testYard: boolean): void {
    const online = !!this.driver?.online;
    this.overlay.show();
    // Issue #22: never first shown during an online countdown (the lobby shows it); Boot camp teaches the keys.
    if (this.firstRun.controlsInBattle(online, testYard)) this.overlay.showControls(online);
    if (this.world) this.firstRun.battleStarted(this.world.mode.state.id, this.overlay.controlsShown);
    this.state = 'match';
    this.loading.hide();
    this.syncInput();
    // Offline, the battle's clock starts now: the hidden warm-up frame is not time to catch up
    // (up to 60 sim steps in one frame). Online keeps its catch-up: the server ticked meanwhile.
    if (!this.driver?.online) this.last = performance.now();
  }

  /** Hooks a match driver calls; `isCurrent` keeps a driver left in the background quiet. */
  private driverHooks(isCurrent: () => boolean): NetHooks {
    const hooks: DriverHooks = {
      localInput: (world) => this.localInput(world),
      // issue #68: frames the pad drove carry the disclosure bit (never the autoplay brain's)
      padDriving: () => this.input.padDriving && !this.localBrain,
      onEvents: (events) => {
        if (isCurrent()) this.handleEvents(events);
      },
      afterTick: (world) => {
        if (!isCurrent()) return;
        if (world.mode.phase === 'ended' && this.state === 'match' && this.endTimer < 0) {
          this.endTimer = 3;
          if (this.battle && this.battle.endTick === null) this.battle.endTick = world.tick;
        }
      },
      onCallout: (c) => {
        if (isCurrent()) this.showCallout(c);
      },
    };
    return {
      ...hooks,
      onChat: (from, team, teamOnly, text) => {
        if (!isCurrent()) return;
        // Issue #38: muted and blocked pilots, and the Chat setting, decide what shows.
        if (!showChatLine(this.chatPrefs(), { from, teamOnly })) return;
        const mine = this.world?.getRobot(this.localId)?.team === team;
        this.hud?.pushSystem(`${teamOnly ? '[TEAM] ' : ''}${from}: ${text}`, mine ? 'good' : 'bad');
      },
      onSystem: (text) => {
        if (isCurrent()) this.hud?.pushSystem(text);
      },
    };
  }

  /** A teammate's (or the player's own) callout: marker, radar mark, a feed line and a soft sound. */
  private showCallout(c: Callout): void {
    const hud = this.hud;
    if (!hud) return;
    const by = this.world?.getRobot(c.by)?.name;
    if (c.by !== this.localId && by && !showCallout(this.chatPrefs(), by)) return; // a muted pilot's ping (issue #38)
    hud.callouts.add(c);
    const who = c.by === this.localId ? 'You' : (this.world?.getRobot(c.by)?.name ?? 'A teammate');
    // issue #97: "at <area>": a callout reaches only its own team, which placed it
    hud.pushSystem(calloutLine(this.world?.map ?? {}, who, CALLOUT_LABEL[c.kind], c.pos), 'good');
    this.sfx.play('callout', { priority: true });
  }

  /**
   * Issue #68: the multiplier on the right stick's turn this frame. 1 unless the player turned
   * aim slowdown on, a controller drives the look, the room allows it, and the stick is turning
   * with an enemy the player can see near the reticle (aimSlowdown.ts). Eased in and out.
   */
  private padSlowdown(world: World, me: Robot, realDt: number, turning: boolean): number {
    const on = this.profile.data.settings.pad.slowdown && this.input.padDriving && this.roomSlowdown;
    if (!on) return (this.slowdownNow = 1);
    const target = turning ? slowdownFactor(slowdownInput(world, me, this.camera.origin, aimDir(this.camera.yaw, this.camera.pitch))) : 1;
    return (this.slowdownNow = easeSlowdown(this.slowdownNow, target, realDt));
  }

  /** The local player's input for the next tick: the autoplay brain, or keyboard + mouse. */
  private localInput(world: World): InputFrame {
    if (this.localBrain) return this.localBrain.think(world);
    const me = world.getRobot(this.localId)!;
    const aim = this.localAim ?? { yaw: me.aimYaw, pitch: me.aimPitch };
    return this.input.buildFrame(++this.seq, aim.yaw, aim.pitch, atInteractSpot(world.mode.state.objectives, me));
  }

  /** Remove battle visuals; disposes the world unless `keepWorld` (left to the background). */
  private teardownMatch(keepWorld = false): void {
    for (const v of this.robotViews.values()) v.dispose();
    this.robotViews.clear();
    this.stopReconnect();
    this.connBanner?.dispose();
    this.connBanner = null;
    this.endTelemetry();
    this.driver?.dispose();
    this.driver = null;
    this.chat?.dispose();
    this.chat = null;
    this.matchRoot.clear();
    this.worldView?.dispose();
    this.worldView = null;
    this.entities = null;
    this.vfx = null;
    this.hud?.dispose();
    this.hud = null;
    this.sfx.onPositional = null;
    if (!keepWorld) this.world?.dispose();
    this.world = null;
    this.bots = null;
    this.localBrain = null;
    this.onlineRoom = null;
    this.onlineClient = null;
    this.setPaused(false);
    this.input.releaseLock(true);
    this.syncInput();
    this.killCam = null;
    this.recapCard.hide();
    this.overlay.hide();
    this.firstRun.battleEnded();
  }

  private localAlive(): boolean {
    return !!this.world?.getRobot(this.localId)?.alive;
  }

  // ------------------------------------------------------------------ loop

  private frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    // frame pacing: a skipped callback does nothing at all; the next rendered one advances the
    // sim by the real time elapsed, so game speed is unchanged
    if (!this.perf.shouldRender(now)) return;
    this.perf.frameStart(now);
    this.advance(now);
    this.perf.frameEnd(now);
    if (this.state === 'match' && this.driver instanceof NetDriver) this.telemetry.frame(now, this.driver.stats);
  };

  /**
   * Fallback ticker: if requestAnimationFrame is throttled or paused (background tab,
   * hidden automation pane), keep the match advancing so ?autoplay=1 still progresses.
   */
  private watchdog = setInterval(() => {
    const now = performance.now();
    if (now - this.last > 150) this.advance(now);
  }, 100);

  private advance(now: number): void {
    const rawDt = this.last ? Math.min(1.0, (now - this.last) / 1000) : DT;
    const dt = rawDt * this.timeScale;
    this.last = now;
    this.stepBackground(dt);
    if (now - this.lastRouteSync > 150 && this.router) {
      // Issue #29: the address bar follows the screen (a few times a second; most calls change nothing).
      this.lastRouteSync = now;
      this.router.sync(this.currentRoute());
    }
    if (now - this.lastSnapshotAt > 3000) {
      this.lastSnapshotAt = now;
      this.saveSnapshots();
    }
    if (this.heldOnline.size && now - this.lastHeldCheck > 1000) {
      this.lastHeldCheck = now;
      this.releaseHeld();
    }
    if (now - this.lastRejoinShown > 250) {
      // Issue #26: the garage's Rejoin battle button, counting down while a battle can be taken back.
      this.lastRejoinShown = now;
      const hint = this.state === 'garage' ? this.rejoinHint() : null;
      this.garage.setRejoin(hint ? rejoinLabel(hint.msLeft) : null);
    }
    this.pollPads(now, rawDt);
    if (this.state === 'match' && this.driver && this._paused && !this.driver.online) {
      // Paused (single-player): no sim steps; keep showing the frozen frame.
      this.driver.hold();
      this.renderer.render();
    } else if (this.state === 'match' && this.driver) {
      const maxSteps = 60 * Math.max(1, Math.ceil(this.timeScale));
      // Online battles run on the server's clock (?speed= does not apply).
      this.driver.advance(this.driver.online ? rawDt : dt, maxSteps);
      if (this.driver.online) this.checkConnection();
      if (this.driver) this.renderFrame(this.driver.alpha, dt, rawDt);
    } else {
      this.stage.update(rawDt);
      // The loading screen is opaque. Behind it the battle views are built and their shaders
      // compiled (issue #71): a frame rendered now would compile them synchronously.
      if (this.state !== 'loading') this.renderer.render();
    }
    this.syncNetReadout(now);
  }

  /** The online battle on screen is over or left: its last stats window goes out while the socket is still open. */
  private endTelemetry(): void {
    if (this.driver instanceof NetDriver) this.telemetry.matchEnd(performance.now(), this.driver.stats);
  }

  /** Show, refresh or remove the network readout to match the setting and what is on screen. */
  private syncNetReadout(now: number): void {
    const drv = this.state === 'match' && this.driver instanceof NetDriver ? this.driver : null;
    if (drv && this.profile.data.settings.netOverlay) {
      this.netReadout ??= new NetReadoutOverlay(this.hud?.root.querySelector<HTMLElement>('.hz-tl') ?? document.body, () => netReadoutOf((this.driver instanceof NetDriver ? this.driver : drv).stats, performance.now()));
      this.netReadout.tick(now);
    } else if (this.netReadout) {
      this.netReadout.dispose();
      this.netReadout = null;
    }
  }

  /** Stop the loop's fallback timer (tests / hot reload). */
  dispose(): void {
    clearInterval(this.watchdog);
    this.teardownMatch();
    for (const b of this.background) b.world.dispose();
    this.background = [];
    for (const n of this.netBackground) n.driver.dispose();
    this.netBackground = [];
    this.onlineFlow.close();
    this.stage.dispose();
  }

  private handleEvents(events: SimEvent[]): void {
    const hud = this.hud!;
    const world = this.world!;
    // Effects, sound and HUD feedback live in their own modules (A3); see vfx/Vfx.ts,
    // audio/Sfx.ts and ui/hud/Hud.ts handleEvents.
    const fx = { world, localId: this.localId, camera: this.renderer.camera, views: this.robotViews, quality: this.renderer.quality.level };
    this.vfx!.handleEvents(events, fx);
    this.firstRun.battleEvents(world, this.localId, events);
    this.sfx.handleEvents(events, fx);
    hud.handleEvents(events, world, this.localId);
    this.worldView?.handleEvents(events);
    if (this.battle) (this.battle.tally ??= new BattleTally()).feed(events, this.localId);
    const me = world.getRobot(this.localId);
    this.damageLog.feed(events, world.time);
    // issue #60: rumble on the pad in use, if vibration is on (gamepad.ts skips browsers without it)
    if (this.input.device === 'pad' && this.profile.data.settings.pad.rumble && !this.localBrain) {
      const cue = rumbleCue(events, this.localId);
      if (cue) this.pads.rumble(scaleRumble(cue, this.profile.data.settings.pad.rumbleStrength), performance.now());
    }
    for (const e of events) {
      switch (e.type) {
        case 'robotDestroyed':
          // Dead: free the cursor for the spectator bar (no pause menu).
          if (e.robotId === this.localId && me) {
            this.input.releaseLock(true);
            this.input.releaseAll();
            this.syncInput();
            // issue #80: the death recap card and the kill cam (both only from what this team's view holds)
            const killer = e.killerId !== null ? world.getRobot(e.killerId) : undefined;
            this.lastRecap = buildDeathRecap(this.damageLog, e, world.time, (id) => world.getRobot(id));
            this.recapCard.show(this.lastRecap);
            this.killCam = startKillCam(me, killer, reducedMotionPreferred());
            this.deathWait = -1;
          }
          break;
        case 'moduleDestroyed':
          if (e.robotId === this.localId && e.slot !== 'body') hud.showBanner(`${e.slot.startsWith('weapon') ? 'WEAPON' : e.slot.toUpperCase()} DESTROYED`, '', 1.5);
          break;
        case 'controlsReversed':
          if (e.robotId === this.localId) hud.showBanner('HEAD DESTROYED', `Controls reversed: ${e.axis}`, 2.5);
          break;
        case 'deviceDenied':
          if (e.robotId === this.localId) {
            const why = e.reason === 'cooldown' ? 'Recharging' : e.reason === 'energy' ? 'Not enough energy' : 'No room to deploy here';
            hud.showBanner(why, '', 0.9, 'info');
          }
          break;
        case 'juryRigged':
          if (e.robotId === this.localId) hud.showBanner('CHASSIS JURY-RIGGED', 'Moving at 25%', 1.5);
          break;
        case 'matchStart':
          hud.showBanner('FIGHT', getModeInfo(world.mode.state.id)?.description ?? 'Destroy the enemy team', 4); // its keys are filled by the HUD (issue #64)
          break;
        case 'matchEnd': {
          this.input.releaseLock(true);
          this.syncInput();
          const t = e.winner === 'draw' ? 'DRAW' : me && me.team === e.winner ? 'VICTORY' : 'DEFEAT';
          // King of the Yard: why it ended and the points (holdView.ts); other modes: the reason
          const line = me ? holdResultLine(world.mode.state, me.team) : null;
          hud.showBanner(t, line ?? (e.winner === 'draw' ? e.reason : `${e.winner.toUpperCase()} wins (${e.reason})`), 4);
          break;
        }
        default:
          break;
      }
    }
  }

  /**
   * Robot the camera follows: the local robot; when it is dead, the killer during the kill cam
   * (issue #80), then a living teammate (killCam.ts pickSpectate: any robot once the match has ended).
   */
  private viewTarget(): { robot: Robot; spectating: Robot | null } {
    const world = this.world!;
    const me = world.getRobot(this.localId)!;
    if (me.alive || this.deathWait >= 0) return { robot: me, spectating: null };
    const any = (this.killCam && world.getRobot(this.killCam.killerId)) || pickSpectate(world.robots, me, world.mode.phase === 'ended', this.spectateIndex);
    return any ? { robot: any, spectating: any } : { robot: me, spectating: null };
  }

  /** One battle frame: `dt` in sim seconds (scaled by ?speed=), `realDt` in real seconds since the last one. */
  private renderFrame(alpha: number, dt: number, realDt: number): void {
    const world = this.world!;
    const vfx = this.vfx!;
    const drv = this.driver!;
    const me = world.getRobot(this.localId)!;
    for (const r of world.robots) {
      const v = this.robotViews.get(r.id);
      if (v) v.update(r, drv.prevPose(r.id), drv.curPose(r.id), alpha, dt, me.team, world);
    }
    this.entities!.sync(world, alpha, dt, me.team);

    // issue #80: the kill cam and the recap card count real seconds; the wreck hold lasts at most DEATH_EVENT_WAIT
    if (!me.alive && this.deathWait >= 0 && (this.deathWait += realDt) > DEATH_EVENT_WAIT) this.deathWait = -1;
    if (this.killCam) this.killCam = stepKillCam(this.killCam, realDt, me, world.getRobot(this.killCam.killerId));
    this.recapCard.tick(realDt);
    const { robot: follow, spectating } = this.viewTarget();
    const ended = world.mode.phase === 'ended';
    this.overlay.setSpectating(spectating ? spectating.name : null, !ended, this.killCam ? 'killcam' : ended ? 'ended' : 'team');
    const prev = drv.prevPose(follow.id);
    const cur = drv.curPose(follow.id);
    const ground: Vec3 = [
      prev.pos[0] + (cur.pos[0] - prev.pos[0]) * alpha,
      prev.pos[1] + (cur.pos[1] - prev.pos[1]) * alpha,
      prev.pos[2] + (cur.pos[2] - prev.pos[2]) * alpha,
    ];
    const manual = !this.localBrain && me.alive;
    // The first-battle controls card: away when the mouse is captured (the player is ready), 4 s
    // into the fight or 15 s after it came up, in real seconds of frames drawn (issue #117).
    // Issue #60: the first pad input counts as ready too.
    const ready = this.input.locked || this.input.device === 'pad';
    this.overlay.tickControls({ dt: realDt, fightOn: world.mode.phase !== 'countdown', mouseCaptured: ready });
    if (manual) {
      const s = this.profile.data.settings;
      const [dx, dy] = this.input.consumeLook();
      // issue #67: counts → radians (sensitivity, invert X / Y), zoomed scaled by Zoomed sensitivity
      const [myaw, mpitch] = mouseTurn(dx, dy, { sensitivity: s.sensitivity, invertX: s.aim.invertX, invertY: s.invertY }, this.camera.lookScale(s.aim.zoomSens));
      this.camera.turn(myaw, mpitch);
      this.camera.zoomed = this.input.zoom;
      // issue #60: the right stick turns at a rate, times the real seconds of this frame (#67: the
      // player's stick tuning; zoomed, the same zoom scale as the mouse)
      const zoomScale = this.camera.lookScale(s.aim.zoomSens);
      // #66: look keys and look buttons too, at the stick's full rate
      const [pyaw, ppitch] = this.input.consumeTurn(realDt);
      // issue #68: opt-in aim slowdown only scales the stick's own turn: at rest, nothing moves
      const k = this.padSlowdown(world, me, realDt, pyaw !== 0 || ppitch !== 0);
      const [dyaw, dpitch] = applySlowdown([pyaw * zoomScale, ppitch * zoomScale], k);
      this.camera.turn(dyaw, dpitch);
      // while a controller drives, the own robot's upper body is drawn against this frame's view,
      // not the sim's tick samples (RobotView.faceAim); with the mouse it is drawn as before
      if (this.input.padDriving) this.robotViews.get(this.localId)?.faceAim(this.camera.yaw);
    } else {
      this.input.consumeLook();
      this.input.restTurn();
      this.camera.zoomed = false;
      this.camera.followAim(follow.aimYaw, follow.aimPitch, dt);
    }
    // issue #61: the camera shake, recoil kick and hit-stop settings (the camera may be rebuilt for a variant)
    this.camera.shakeScale = this.motion.shakeScale;
    this.camera.recoilKick = this.motion.recoilKick;
    vfx.allowHitStop = this.motion.hitStop;
    this.camera.update(ground, follow.hoverHeight, world, dt, vfx.shake, { robot: follow, spectating: !!spectating });
    for (const v of this.robotViews.values()) applyRobotFade(v.root, this.camera.opacityOf(v.robotId));
    // robot detail by size on screen (device pixels actually rendered)
    const gl = this.renderer.renderer;
    for (const v of this.robotViews.values()) v.updateDetail(this.renderer.camera, gl.domElement.clientHeight, gl.getPixelRatio());
    this.worldView!.applyOccluderFades(this.camera.occluderFades());
    // eases in real time (not sim time) so a slowed or paused match still opens the house
    this.worldView!.updateCutaway(this.camera.cutRoom(), Math.min(0.1, realDt), this.camera.cutFocus());
    // §2.4 aim model: the aim IS the camera's view angles (the sim casts the same line from P0)
    if (manual) this.localAim = { yaw: this.camera.yaw, pitch: this.camera.pitch };
    // middle click: mark what the crosshair points at for the team (callouts)
    if (this.input.consumeCallout() && manual && world.mode.phase === 'active') {
      const t = resolveCallout(world, me, { yaw: this.camera.yaw, pitch: this.camera.pitch });
      if (t) drv.callout(t);
    }

    // All guns converge on the one centre crosshair (§2.4); each side's line of fire state
    // (blocked by cover / crosshair beyond its range) drives the crosshair's side ticks.
    const aimSides: HudFrame['aimSides'] = { L: null, R: null };
    if (me.alive) for (const side of ['L', 'R'] as const) aimSides[side] = sideFireState(world, me, side);

    vfx.update(dt);
    this.worldView!.update(dt, alpha, me.team);
    // An online battle goes on under the Esc menu: keep its words and scoreboard current (once per tick).
    if (this._paused && world.tick !== this.escMenuTick) this.syncEscMenu();
    this.hud!.update(
      {
        world,
        robot: me,
        spectating,
        aimSides,
        modeName: getModeInfo(world.mode.state.id)?.name ?? world.mode.state.id,
        mapName: world.map.name,
        scoreboard: this.input.scoreboard && this.state === 'match',
        autoplay: !!this.localBrain,
        pointerLocked: ready, // a pad needs no captured mouse: no "Click to capture" hint (issue #60)
        camera: this.renderer.camera,
        damageNumbers: this.profile.data.settings.damageNumbers,
        playerLevel: this.profile.level,
        board: this.boardOnline(),
      },
      dt,
    );
    if (this.endTimer > 0) {
      this.endTimer -= dt;
      if (this.endTimer <= 0) {
        this.finishBattle();
        return;
      }
    }
    this.renderer.render();
  }

  // ================================================================== 4. RESULTS + BACKGROUND

  /** Match over and the end banner shown: apply rewards, show the results screen. */
  private finishBattle(): void {
    const world = this.world!;
    const ctx = this.battle!;
    const data = this.buildResults(world, this.localId, ctx);
    const drv = this.driver instanceof NetDriver ? this.driver : null;
    // Issue #46: what feedback from the results says about this battle (the perf numbers of its last seconds).
    this.lastBattle = this.battleFeedback();
    if (ctx.affectsProfile && ctx.serverPays) {
      // Issue #39: the server paid this match to the pilot account (crate included): show what it
      // paid, and read the account again so the garage has it.
      this.dropPending(ctx.pendingId);
      data.reward = this.takeServerPay(drv, ctx);
      data.paidByServer = true;
      // Issue #118: the server could not pay it yet (it keeps it and pays it later): the results say so.
      data.payDelayed = !!ctx.match && !!drv?.serverPayDelayed(ctx.match);
    } else if (ctx.affectsProfile) {
      // Reached the results screen: this battle also earns the free post-match crate.
      this.dropPending(ctx.pendingId);
      data.reward = this.applyBattle(ctx.slot, { ...this.battleResult(world, this.localId, ctx), crate: true });
    }
    // Online (issue #20): the match's connection is not closed but goes back to the Online panel,
    // so the results can offer Back to lobby (custom room) or Queue again (quick play).
    const client = this.onlineClient;
    const room = this.onlineRoom;
    const players = this.pilotLevels.size;
    const back = drv && client && room ? drv.release() : null;
    this.state = 'results';
    this.input.releaseLock();
    this.teardownMatch();
    this.battle = null;
    if (back && client && room) this.onlineFlow.afterMatch(client, back, room, players);
    this.showResults(data);
  }

  /** Issue #46: the battle running now, as feedback describes it. */
  private battleFeedback(): Omit<FeedbackContext, 'state'> | null {
    const world = this.world;
    if (!world) return null;
    return { mode: world.mode.state.id, map: world.map.id, online: !!this.driver?.online, perf: feedbackPerf(this.perf.report()) };
  }

  /** Issue #46: "Send feedback" from the Esc menu (this battle) or the results (the battle just finished). */
  private openFeedback(state: FeedbackContext['state']): void {
    const r = this.lastResults;
    const battle = state === 'pause' ? this.battleFeedback() : (this.lastBattle ?? (r ? { mode: r.modeName, map: r.mapName, online: false, perf: null } : null));
    const ctx: FeedbackContext = { state, ...(battle ?? { mode: '', map: '', online: false, perf: null }) };
    openFeedbackDialog(this.uiLayer, ctx, (text, attachPerf) => sendFeedback(feedbackBody(text, ctx, attachPerf, BUILD_ID ?? 'dev'), this.account.sessionToken));
  }

  private showResults(data: ResultsData): void {
    const winners = data.rows.filter((r) => (data.winner === 'draw' ? r.team === data.myTeam : r.team === data.winner));
    this.stage.show('results');
    this.stage.setResults(
      winners.map((r) => ({
        name: r.name,
        team: r.team,
        mvp: r.mvp,
        loadout: this.resultLoadouts.get(r.id) ?? this.profile.loadout,
      })),
    );
    this.state = 'results';
    // Issue #125: Party up icons by signed-in teammates who are friends (not by anyone in the party already).
    if (!data.partyUp && this.friends.available) {
      const targets = partyUpTargets(data.rows, data.myTeam, this.friends.accepted, this.party.view?.members.map((m) => m.name) ?? []);
      if (targets.length) data = { ...data, partyUp: targets };
    }
    this.lastResults = data;
    this.partyQueueBy = null;
    this.results.show(data, postMatchChoices(this.onlineFlow.session.postMatch(), this.postMatchParty()));
  }

  /** Issue #121: the leader who just queued the party again (a member's results line says so); cleared with each results screen. */
  private partyQueueBy: string | null = null;

  /** Issue #121: the party (two or more) as the results screen needs it, else null. */
  private postMatchParty(): PostMatchParty | null {
    const p = this.party;
    if (!p.grouped) return null;
    return { leader: p.isLeader, leaderName: p.leaderName ?? 'Your party leader', blocker: p.isLeader ? p.queueBlocker : null, queueing: this.partyQueueBy !== null };
  }

  /**
   * Issue #20: the results screen's choices follow the session (seated again, connection closed…)
   * and (issue #121) the party. A party member seated by the leader's Queue again goes on to the
   * lobby by themselves (the design's "pulled from results"; issue #152: also out of a custom
   * room's lobby, when the leader takes the party on to another room).
   */
  private postMatchChanged(): void {
    if (this.state !== 'results' || !this.results.isVisible) return;
    const pm = this.onlineFlow.session.postMatch();
    if (seatedByParty(pm, this.party.grouped)) return this.resultsAction('lobby');
    this.results.setChoices(postMatchChoices(pm, this.postMatchParty()));
  }

  /**
   * Issue #121: the party's leader queued the party (`partyQueue`). A member whose online panel is
   * closed opens it to be seated with the party (from the garage, or leaving a results screen
   * whose connection has closed); one whose panel is at the room list is seated by the server.
   * Issue #152: one held in a lobby (panel closed) is taken out of it by the server and seated with
   * the party on the same connection; the session waits for that seat (OnlineFlow.followParty).
   */
  private partyQueued(by: string): void {
    this.partyQueueBy = by;
    this.postMatchChanged();
    if (this.onlineFlow.session.phase !== 'closed') return this.onlineFlow.followParty(by);
    if (this.state === 'results' && this.results.isVisible) this.resultsAction('continue');
    if (this.state !== 'garage') return;
    this.closeMenus();
    this.friendsUI?.close(); // issue #125: a friend's Join calls them into the party's room
    this.garage.toast(`${by} is queueing the party — joining them…`, 'info', 4000);
    this.openOnline(true, { kind: 'follow' });
  }

  private resultLoadouts = new Map<number, Loadout>();
  /** Online: the other pilots' levels (robot id -> level) for the results tables. */
  private pilotLevels = new Map<RobotId, number>();
  /** Online: robots flown by signed-in pilot accounts (issue #31), marked on the scoreboard. */
  private verifiedPilots = new Set<RobotId>();
  /** Issue #68: this battle allows controller aim slowdown (offline always; online unless the host turned it off). */
  private roomSlowdown = true;
  /** Issue #68: the slowdown factor applied last frame (eased, aimSlowdown.ts easeSlowdown). */
  private slowdownNow = 1;

  /**
   * A results button: every one goes to the garage first (the crate is opened, messages shown).
   * Online (issue #20) Back to lobby then shows the room's lobby, Queue again finds a new
   * quick-play room, and Garage leaves the room and closes the connection.
   */
  private resultsAction(action: PostMatchAction): void {
    if (!this.results.isVisible) return;
    this.results.hide();
    // The free crate is never lost: continuing without opening it opens it for the player.
    const crate = this.openCrateNow();
    this.showGarage('hub');
    const msg: string[] = [];
    if (crate) msg.push(`Crate opened: ${rewardText(crate)}`);
    msg.push(...this.awayMessages.splice(0));
    if (msg.length) this.garage.toast(msg.join(' · '), 'good', 5000);
    if (action !== 'continue') this.onlineFlow.afterResults(action);
    else if (this.onlineFlow.session.postMatch()) this.onlineFlow.afterResults('garage');
  }

  /**
   * Issue #37: a battle's rewards are an op like every other change: applied here, and for a
   * signed-in pilot sent to the server (which clamps and caps reported battles). Saves either way.
   */
  private applyBattle(slot: number, result: PM.BattleResult): PM.RewardSummary | null {
    const r = this.profile.apply({ op: 'battle', slot, result });
    if (r.ok) return r.value;
    this.profile.commit();
    return null;
  }

  /**
   * Issue #39: an online match the server paid to the pilot account: reads the account again (so
   * this copy gets what was paid) and returns what the server said it paid (its `reward` message;
   * null if none came).
   */
  private takeServerPay(drv: NetDriver | null, ctx: BattleContext): PM.RewardSummary | null {
    void this.account.refresh();
    const r = drv?.serverReward();
    return r && r.match === ctx.match ? rewardSummaryOf(r.summary) : null;
  }

  /** Open the waiting free crate, if any (an op, issue #37). */
  private openCrateNow(): Reward | null {
    if (!this.profile.data.meta.crate) return null;
    const r = this.profile.apply({ op: 'openCrate' });
    return r.ok ? r.value : null;
  }

  /** What the battle did to the player's robot. */
  private battleResult(world: World, localId: RobotId, ctx: BattleContext): PM.BattleResult {
    const me = world.getRobot(localId)!;
    const winner = world.mode.state.winner;
    const outcome: PM.Outcome = winner === 'draw' || winner === null ? 'draw' : winner === me.team ? 'win' : 'loss';
    const end = ctx.endTick ?? world.tick;
    return {
      outcome,
      damage: me.damageDealt,
      kills: me.kills,
      died: !me.alive,
      objectiveActions: me.objectiveActions,
      shotsFired: me.weapons.reduce((a, w) => a + w.shotsFired, 0),
      shotsHit: me.shotsHit,
      durationSec: Math.max(0, (end - ctx.startTick) * DT - COUNTDOWN_TIME),
      rank: ctx.rank,
      seed: ctx.seed,
      mode: world.mode.state.id,
      modulesDestroyed: ctx.tally?.modulesDestroyed ?? 0,
      pickups: ctx.tally?.pickups ?? 0,
      deviceUses: ctx.tally?.deviceUses ?? 0,
      ...(world.mode.state.id === 'hold' ? { pointSeconds: ctx.tally?.pointSeconds ?? 0, pointScore: ctx.tally?.pointScore ?? 0, pointCaptures: ctx.tally?.pointCaptures ?? 0 } : {}),
      day: localDay(),
      ...(ctx.match ? { match: ctx.match } : {}),
    };
  }

  private buildResults(world: World, localId: RobotId, ctx: BattleContext): ResultsData {
    const me = world.getRobot(localId)!;
    const winner = world.mode.state.winner ?? 'draw';
    const lvl = this.profile.level;
    const board = this.boardOnline();
    const score = (r: Robot): number => r.damageDealt + r.kills * 120 + r.objectiveActions * 200;
    const mvpPool = world.robots.filter((r) => winner === 'draw' || r.team === winner);
    const mvp = mvpPool.reduce<Robot | null>((a, r) => (!a || score(r) > score(a) ? r : a), null);
    this.resultLoadouts.clear();
    const rows: ResultsRow[] = world.robots.map((r) => {
      this.resultLoadouts.set(r.id, r.loadout);
      return {
        id: r.id,
        name: r.name,
        team: r.team,
        // Bots have no profile: their level is derived from their robot rank.
        level: r.id === localId ? lvl : (this.pilotLevels.get(r.id) ?? botLevel(robotRank(r.loadout), r.id)),
        rank: robotRank(r.loadout),
        kills: r.kills,
        damage: Math.round(r.damageDealt),
        alive: r.alive,
        isMe: r.id === localId,
        mvp: !!mvp && r.id === mvp.id && score(mvp) > 0,
        // Issue #24: online, bots are marked, and pilots who left (a bot flew their robot); offline everyone but you is one.
        bot: flownByBot(r, board),
        // Issue #125: flown by a signed-in pilot account (Party up is offered to friends among them).
        ...(this.verifiedPilots.has(r.id) ? { verified: true } : {}),
        // Issue #68: flown with a controller in this match (the server's word; never a bot)
        ...(board.online && !r.isBot && board.pads?.has(r.id) ? { pad: true } : {}),
      };
    });
    const res = this.battleResult(world, localId, ctx);
    return {
      outcome: res.outcome,
      winner,
      reason: holdResultLine(world.mode.state, me.team) ?? (world.mode.state.endReason || ''),
      myTeam: me.team,
      modeName: getModeInfo(world.mode.state.id)?.name ?? world.mode.state.id,
      mapName: world.map.name,
      rows,
      durationSec: res.durationSec,
      accuracy: res.shotsFired > 0 ? Math.min(1, res.shotsHit / res.shotsFired) : null,
      myKills: res.kills,
      myDamage: Math.round(res.damage),
      reward: null,
      testYard: ctx.testYard,
    };
  }

  /**
   * Leave the battle (§2.8): the match keeps running in the background (a bot drives the robot
   * if it is still alive) and its rewards are applied when it ends. The robot itself is back in
   * the garage intact and ready at once (Stage 7: no repairs). Test Yard and debug matches just end.
   */
  private leaveBattle(): void {
    const world = this.world;
    const ctx = this.battle;
    if (!world || !ctx || this.state !== 'match') return this.showGarage('hub');
    if (this.driver instanceof NetDriver) return this.leaveOnline(this.driver, ctx);
    if (ctx.affectsProfile && world.mode.phase !== 'ended') {
      const me = world.getRobot(this.localId)!;
      const brain = me.alive ? new BotBrain(this.localId, 'normal', ctx.seed + 11) : null;
      this.background.push({ world, bots: this.bots!, brain, localId: this.localId, ctx });
      this.saveSnapshots();
      this.profile.commit();
      this.battle = null;
      this.teardownMatch(true);
      this.showGarage('hub');
      const nm = this.profile.data.robots[ctx.slot]!.name;
      this.garage.toast(
        me.alive
          ? `A bot finishes that battle for ${nm}; its rewards arrive when it ends. ${nm} is ready for the next one.`
          : `${nm}'s battle is being finished off; its rewards arrive in a few seconds. ${nm} is ready for the next one.`,
        'info',
        4500,
      );
      return;
    }
    if (ctx.affectsProfile && world.mode.phase === 'ended') {
      // Already over: apply the result now and skip the results screen.
      this.dropPending(ctx.pendingId);
      this.applyBattle(ctx.slot, this.battleResult(world, this.localId, ctx));
    }
    this.battle = null;
    this.showGarage('hub');
  }

  /** Advance matches the player left; apply their results when they end. */
  private stepBackground(dt: number): void {
    if (this.netBackground.length) this.stepNetBackground();
    if (!this.background.length) return;
    // Left battles run at 8×; battles resumed after a reload run as fast as a small
    // per-frame time budget allows.
    const steps = Math.min(240, Math.ceil((dt * 8) / DT));
    for (const b of [...this.background]) {
      const t0 = performance.now();
      // A battle whose player robot is already destroyed has nothing left to watch: finish it
      // as fast as a small per-frame budget allows, like battles resumed after a reload.
      const fast = b.ctx.away || !b.world.getRobot(b.localId)?.alive;
      for (let i = 0; b.world.mode.phase !== 'ended' && (fast ? performance.now() - t0 < 12 : i < steps); i++) {
        const inputs = b.bots.computeInputs(b.world);
        if (b.brain) inputs.set(b.localId, b.brain.think(b.world));
        b.world.step(inputs);
        (b.ctx.tally ??= new BattleTally()).feed(b.world.drainEvents(), b.localId);
      }
      if (b.world.mode.phase !== 'ended') continue;
      b.ctx.endTick = b.world.tick;
      this.settleBattle(b.world, b.localId, b.ctx);
      b.world.dispose();
      this.background.splice(this.background.indexOf(b), 1);
    }
  }

  /**
   * A battle that ended off-screen: apply its result to the profile and say so. An online match
   * the server pays (issue #39, a left battle whose end the socket still brought): its reward is
   * the server's, nothing is applied here.
   */
  private settleBattle(world: World, localId: RobotId, ctx: BattleContext, drv: NetDriver | null = null): void {
    const res = this.battleResult(world, localId, ctx);
    this.dropPending(ctx.pendingId);
    const sum = ctx.serverPays ? this.takeServerPay(drv, ctx) : this.applyBattle(ctx.slot, res);
    if (!sum) {
      if (!ctx.serverPays) return;
      const note = 'Your online battle ended — the server pays its rewards to your pilot account';
      if (this.state === 'garage') this.garage.toast(note, 'info', 5000);
      else this.awayMessages.push(note);
      return;
    }
    const name = this.profile.data.robots[ctx.slot]?.name ?? 'Your robot';
    const word = res.outcome === 'win' ? 'Victory' : res.outcome === 'loss' ? 'Defeat' : 'Draw';
    const msg = `${ctx.away ? 'While you were away… ' : ''}${name}'s battle ended: ${word} · +⛁${sum.credits} · +${sum.xp} XP`;
    if (this.state === 'garage') this.garage.toast(msg, res.outcome === 'loss' ? 'bad' : 'good', 6000);
    else this.awayMessages.push(msg);
  }

  // ------------------------------------------------------------------ online (Stage 6)

  /** The online connect / lobby panel (net/OnlineFlow.ts): PLAY → Quick match or Lobbies, or ?online=1. */
  private openOnline(autoConnect = false, intent?: OnlineIntent): void {
    this.garage.ui.hideTip();
    // Seated already (the panel closed): that lobby opens again, whatever robot is selected now.
    if (this.onlineFlow.inLobby) return this.onlineFlow.open({ autoConnect, intent });
    const blocker = battleBlocker(this.profile.data);
    if (blocker) return this.garage.toast(blocker, 'bad');
    // Issue #37: the server checks a signed-in pilot's robot against the account, so changes
    // still on their way are sent first (a few seconds at most; offline it goes ahead anyway).
    if (this.account.unsynced) {
      void this.account.flush(5000).then(() => this.onlineFlow.open({ autoConnect, intent }));
      return;
    }
    this.onlineFlow.open({ autoConnect, intent });
    this.firstRun.lobbyOpened();
  }

  /**
   * Issue #125: a friend's invite (or, for a leader, an ask): a toast with Join / Dismiss; a
   * hidden tab shows "(1) Party invite · BOLTYARD" in its title and plays the UI sound (never a
   * browser notification prompt). In a battle the toast shows without a sound.
   */
  private onPartyInvite(m: InviteMessage): void {
    this.inviteTray.add(m, performance.now());
    this.inviteToasts.render();
    const hidden = document.visibilityState === 'hidden';
    if (hidden) {
      this.unseenInvites++;
      document.title = inviteTitle(this.baseTitle, this.unseenInvites);
    }
    if (hidden || this.state !== 'match') Sfx.instance?.ui('callout');
  }

  /** Issue #124: whether the tab has been hidden long enough to count as away, for friends' presence. */
  private syncPresenceStatus(): void {
    this.party.setAway(pilotStatus({ practising: this.party.practising, hiddenSince: this.hiddenSince, now: performance.now() }) === 'away');
  }

  /** Issue #124: read the friends list again (once at a time), e.g. for a friend presence named before the list had them. */
  private rereadFriends(): void {
    if (this.friendsRereading || !this.friends.available) return;
    this.friendsRereading = true;
    void this.friends.list().finally(() => (this.friendsRereading = false));
  }

  /**
   * Issue #120: who the party socket says it is: the pilot's name (?name= for automated checks,
   * the account's name when signed in) and the account's session token (helloMessage sends it only
   * to the page's own server). No robot is needed.
   */
  private partyWho(): { name: string; token?: string } {
    const p = this.profile.data;
    const name = new URLSearchParams(window.location.search).get('name') || (this.account.signedIn ? this.account.name : p.name);
    const token = this.account.enabled && this.account.signedIn ? this.account.sessionToken : '';
    return { name, ...(token ? { token } : {}) };
  }

  /** What the server gets in `hello`: the selected robot as the profile has it. */
  private onlineHello(): HelloData | string {
    const p = this.profile.data;
    const blocker = battleBlocker(p);
    if (blocker) return blocker;
    const loadout = PM.robotLoadout(p, p.selectedSlot);
    if (!loadout) return 'Pick a complete robot first';
    // ?name= overrides the pilot name (automated checks run several pilots on one profile). A
    // signed-in pilot also sends the account's session token (issue #31): the page's own server
    // then uses the account's name and level whatever these say; OnlineFlow's helloMessage
    // drops the token for any other server.
    const name = new URLSearchParams(window.location.search).get('name') || (this.account.signedIn ? this.account.name : p.name);
    const token = this.account.enabled && this.account.signedIn ? this.account.sessionToken : '';
    // Issue #121: a guest's party token tells the server which party member this is (an account
    // pilot is known by the account), so the leader's queueing seats them with the party.
    const party = token ? undefined : partyToken();
    // No ammo / condition: the robot always joins intact and fully loaded (server default).
    // Issue #68: the device of the last battle (the lobby's pad mark until this battle's frames say otherwise).
    return { name, loadout, level: this.profile.level, ...(token ? { token } : {}), ...(party ? { party } : {}), ...(this.input.lastUsed === 'pad' ? { input: 'pad' as const } : {}) };
  }

  /** Switch the battle camera to a variant (shared/cameraRig.ts) before a match is built. */
  private useCamera(variant: CameraVariant): void {
    if (this.camera.variant === variant) return;
    this.camera = new ThirdPersonCamera(this.renderer.camera, variant);
    this.camera.baseFov = this.fieldOfView(this.profile.data.settings);
  }

  /** Issue #76: the battle camera's vertical FOV: `?fov=` (checks, screenshots; clamped to the menu's range) or the setting. */
  private fieldOfView(s: PM.Settings): number {
    const param = new URLSearchParams(window.location.search).get('fov');
    return param !== null && Number.isFinite(Number(param)) ? normalizeDisplayPrefs({ fov: Number(param) }).fov : s.fov;
  }

  /** The server started the match: build the mirror World and fight with the normal battle screen. */
  private async startOnline(client: NetClient, msg: StartMessage, room: StartRoom | null, sentSlot: number | null = null): Promise<void> {
    const cfg = msg.config;
    this.firstRun.onlineMatchStarting();
    this.profile.data.flags[FLAG.firstMatch] = true; // issue #22
    const token = ++this.matchToken;
    this.state = 'loading';
    this.garage.hide();
    this.syncUpdateChip();
    this.closeMenus();
    this.results.hide();
    this.teardownMatch();
    this.stage.hide();
    this.loading.show({ mode: cfg.mode, map: cfg.map, players: cfg.players, humans: cfg.humans, localId: msg.robotId });
    // Issue #23: while the match is built, the loading screen shows who else has loaded (the
    // messages are kept for the match driver), and a ping now and then keeps the connection: the
    // server drops a client silent for 15 s, and the room may wait that long for the others.
    const early: ServerMessage[] = [];
    let earlyProgress: LoadProgress | null = null;
    client.listen((m) => {
      early.push(m);
      if (m.t === 'loading') earlyProgress = m;
    });
    this.loading.follow(() => earlyProgress);
    this.loadingKeepAlive(client, token);
    const p = this.profile.data;
    // Issue #25: back in a battle this page stored before a reload or a drop. It goes on as that
    // same stored battle (held, never finished offline meanwhile), so it counts once.
    const before = msg.rejoin ? p.pendingBattles.find((b) => b.online?.room === cfg.room && b.seed === cfg.seed && b.localId === msg.robotId) : undefined;
    if (before) this.reclaimHeld(before.id);
    // The robot could change in the lobby (issue #19): the battle counts for the platform whose
    // robot the server plays, found by its parts; the platform last sent, else the selected one.
    const served = cfg.players[msg.robotId - 1]?.loadout;
    const slot = before?.slot ?? (served && fieldedSlot(p.robots.map((_, i) => PM.robotLoadout(p, i)), served, [sentSlot, p.selectedSlot])) ?? sentSlot ?? p.selectedSlot;
    let world: World;
    try {
      this.useCamera('new'); // the server aims from the default P0
      world = await World.create({ map: cfg.map, mode: cfg.mode, players: cfg.players, seed: cfg.seed });
    } catch (err) {
      console.info('[boltyard] could not build the online match', err);
      client.close();
      this.showGarage('hub');
      this.garage.toast('Could not start the online battle. Reload the page and try again.', 'bad', 6000);
      return;
    }
    if (token !== this.matchToken) {
      world.dispose();
      client.close();
      return;
    }
    if (!(await this.loadScenery(world, token))) {
      client.close();
      return;
    }
    this.world = world;
    this.localId = msg.robotId;
    this.bots = null;
    this.pilotLevels = new Map(cfg.humans.map((id, i) => [id, cfg.levels?.[i] ?? 1]));
    this.verifiedPilots = new Set(cfg.humans.filter((_, i) => cfg.verified?.[i] === true));
    // issue #68: the room's host may have turned controller aim slowdown off
    this.roomSlowdown = cfg.slowdown !== false;
    this.localBrain = this.opts.autoplay ? new BotBrain(this.localId, 'normal', cfg.seed + 7) : null;
    const drv: NetDriver = new NetDriver({ world, localId: msg.robotId, client, seed: cfg.seed, hooks: this.driverHooks(() => this.driver === drv), pending: early });
    this.loading.follow(() => drv.loadProgress);
    this.driver = drv;
    this.onlineClient = client;
    this.telemetry.matchStart((m) => client.send(m), performance.now());
    const rank = robotRank(world.getRobot(this.localId)!.loadout);
    // Issue #39: a signed-in pilot account's match is paid by the server, from its own results,
    // even if this page goes away; a guest's is paid here as before.
    const serverPays = serverPaysMatch(cfg, this.localId);
    // Stored like an offline battle, so a reload cannot dodge it: it is then finished offline
    // by bots from the last snapshot (other pilots become bots in that copy). A battle the server
    // pays is stored too, for the way back in, but never finished or paid here (issue #39).
    // Issue #25: with the way back in (server, room, resume token), refreshed while the battle runs.
    const online: PM.OnlineSeat | undefined = msg.resume ? { server: client.url, room: cfg.room, resume: msg.resume, seenAt: Date.now() } : undefined;
    let pendingId: number;
    if (before) {
      pendingId = before.id;
      if (online) before.online = online;
      else delete before.online;
      if (serverPays) before.paidBy = cfg.match;
    } else {
      pendingId = Date.now();
      const players = cfg.players.map((pl, i) => (i + 1 === this.localId || pl.isBot ? pl : { ...pl, isBot: true, difficulty: 'normal' as const }));
      p.pendingBattles.push({ id: pendingId, slot, map: cfg.map, mode: cfg.mode, seed: cfg.seed, rank, localId: this.localId, startTick: world.tick, players: JSON.parse(JSON.stringify(players)), snapshot: null, ...(online ? { online } : {}), ...(serverPays ? { paidBy: cfg.match } : {}) });
    }
    this.profile.save();
    this.battle = { slot, rank, testYard: false, affectsProfile: true, startTick: world.tick, endTick: null, seed: cfg.seed, pendingId, match: cfg.match, serverPays };
    this.spectateIndex = 0;
    this.lastSnapshotAt = performance.now();
    this.chat = new ChatBox(this.uiLayer, {
      enabled: () => this.state === 'match' && this.driver === drv && !this._paused && canChat(this.chatPrefs(), this.onlineFlow.serverChat),
      send: (text, team) => drv.sendChat(text, team),
      changed: (open) => {
        this.input.releaseAll();
        if (open) this.input.releaseLock(true);
        this.syncInput();
        if (!open && this.localAlive() && !this.localBrain) this.input.requestLock();
      },
    });
    this.onlineRoom = room;
    await this.setupBattleView(world, false, token);
  }

  /**
   * Leave an online battle (§2.8, as offline): a bot flies the robot on the server and the
   * rewards are applied when the match ends; the robot is ready in the garage at once.
   */
  private leaveOnline(drv: NetDriver, ctx: BattleContext): void {
    const world = drv.world;
    if (world.mode.phase === 'ended' || drv.ended) {
      this.dropPending(ctx.pendingId);
      if (ctx.serverPays) this.takeServerPay(drv, ctx);
      else this.applyBattle(ctx.slot, this.battleResult(world, this.localId, ctx));
      this.battle = null;
      this.showGarage('hub');
      return;
    }
    const alive = !!world.getRobot(this.localId)?.alive;
    // Left on purpose: the server keeps no claim, so there is nothing to rejoin (issue #25).
    const pb = ctx.pendingId === null ? undefined : this.profile.data.pendingBattles.find((b) => b.id === ctx.pendingId);
    if (pb) delete pb.online;
    this.endTelemetry();
    drv.goHeadless();
    this.netBackground.push({ driver: drv, ctx });
    this.saveSnapshots();
    this.profile.commit();
    this.battle = null;
    this.driver = null; // keep the connection: snapshots bring the result
    this.teardownMatch(true);
    this.showGarage('hub');
    const nm = this.profile.data.robots[ctx.slot]!.name;
    this.garage.toast(
      alive ? `A bot finishes that online battle for ${nm}; its rewards arrive when it ends.` : `${nm}'s rewards arrive when the online battle ends.`,
      'info',
      4500,
    );
  }

  /** Online battles left in the background: apply the result when the server says it ended. */
  private stepNetBackground(): void {
    for (const nb of [...this.netBackground]) {
      nb.driver.advance(0, 0);
      const w = nb.driver.world;
      if (w.mode.phase !== 'ended' && !nb.driver.lost) continue;
      this.netBackground.splice(this.netBackground.indexOf(nb), 1);
      nb.driver.dispose();
      if (w.mode.phase !== 'ended') {
        this.finishOffline(w, nb.driver.localId, nb.ctx);
        continue;
      }
      nb.ctx.endTick = nb.ctx.endTick ?? w.tick;
      this.settleBattle(w, nb.driver.localId, nb.ctx, nb.driver);
      w.dispose();
    }
  }

  /**
   * The connection died mid-match: bots finish the battle offline from the last state. Not a
   * battle the server pays (issue #39): it plays it to its end and pays the account, so this page
   * only forgets its copy (a result reported anyway, by an older page, counts at most once).
   */
  private finishOffline(world: World, localId: RobotId, ctx: BattleContext): void {
    if (ctx.serverPays) {
      world.dispose();
      return this.leaveToServer(ctx.pendingId);
    }
    const bots = BotController.forWorld(world);
    for (const r of world.robots) if (!r.isBot && r.id !== localId && !bots.has(r.id)) bots.add(r.id, 'normal', r.team);
    const me = world.getRobot(localId);
    this.background.push({ world, bots, brain: me?.alive ? new BotBrain(localId, 'normal', ctx.seed + 11) : null, localId, ctx: { ...ctx, away: true } });
  }

  /** Issue #39: an online battle the server pays, lost to this page: its stored copy goes; the account is read again (now, and after the match has had time to end). */
  private leaveToServer(pendingId: number | null): void {
    this.dropPending(pendingId);
    this.profile.save();
    void this.account.refresh();
    window.setTimeout(() => void this.account.refresh(), 6 * 60_000);
    // (In a battle, the lost-connection notice says it already.)
    if (this.state === 'garage') this.garage.toast('The server finishes your online battle and pays its rewards to your pilot account when it ends', 'info', 6000);
  }

  /**
   * Called every frame of an online battle: the connection banner (issue #26), and a lost
   * connection. While the robot can still be taken back (issue #25's window) the battle stays on
   * screen, frozen, and reconnects by itself (connectionState.ts: which closes, how many attempts,
   * what the banner says); the player may go to the garage meanwhile (Rejoin battle is offered
   * there). Another tab that took the robot (close code 4000) plays it on, so this one lets go at
   * once and never retries. When the window closes, or the server says the seat is gone, bots
   * finish the battle offline as before.
   */
  private checkConnection(): void {
    const drv = this.driver;
    if (!(drv instanceof NetDriver)) return;
    if (drv.ended || drv.world.mode.phase === 'ended') return this.showBanner({ kind: 'none' });
    if (!drv.lost && socketGivenUp(drv.msSinceSnapshot())) drv.dropConnection('No word from the server for 8 s');
    if (!drv.lost) return this.showBanner(connectionBanner(this.connectionFacts(drv)));
    const ctx = this.battle;
    const pb = ctx?.pendingId != null ? this.profile.data.pendingBattles.find((b) => b.id === ctx.pendingId) : undefined;
    const replaced = connectionBanner(this.connectionFacts(drv)).kind === 'replaced' || drv.lostReason === SEAT_REPLACED_MESSAGE;
    if (replaced || !pb) return this.letGoOfBattle(drv, replaced ? 'replaced' : 'offline');
    if (this.reconnect?.drv !== drv) {
      // The first frame without the connection: the stored battle's rejoin window starts now.
      this.saveSnapshots();
      this.reconnect = { drv, run: canAutoRetry(drv.closeCode) ? new RetryRun(BATTLE_RETRY_MS, performance.now()) : null, attempt: null, refused: null };
      drv.headless = true;
      this.setPaused(false);
      this.chat?.close();
      this.syncInput();
      this.input.releaseLock(true);
    }
    const rc = this.reconnect;
    const msLeft = rc.refused === null ? (resumableMatch([pb], Date.now())?.msLeft ?? 0) : 0;
    const banner = connectionBanner(this.connectionFacts(drv, rc.run?.progress ?? null, msLeft));
    if (banner.kind === 'gone') return this.letGoOfBattle(drv, 'offline', rc.refused);
    if (rc.run?.due(performance.now())) void this.tryRejoin(rc, pb.online!);
    this.showBanner(banner);
  }

  /** Issue #26: what the connection of this online battle is doing, for the banner. */
  private connectionFacts(drv: NetDriver, retry: ConnectionFacts['retry'] = null, msLeft = 0): ConnectionFacts {
    return {
      socket: drv.lost ? 'closed' : 'open',
      closeCode: drv.closeCode,
      msSinceSnapshot: drv.msSinceSnapshot(),
      lastStall: drv.lastStall(),
      rttMs: drv.rttMedianMs,
      autopilot: drv.autopilot,
      retry,
      msLeft,
    };
  }

  /** Issue #26: draw the connection banner (created with the first online battle frame, removed with the battle). */
  private showBanner(b: ConnectionBanner): void {
    if (b.kind === 'none' && !this.connBanner) return;
    this.connBanner ??= new ConnectionBannerView(this.uiLayer, (a) => this.bannerAction(a));
    this.connBanner.show(b);
  }

  /** Issue #26: the banner's buttons: Rejoin battle tries again now; Garage keeps the seat (Rejoin battle waits there). */
  private bannerAction(a: BannerAction): void {
    const rc = this.reconnect;
    if (!rc || rc.drv !== this.driver) return;
    if (a === 'garage') return this.letGoOfBattle(rc.drv, 'held');
    if (rc.run && !rc.run.exhausted) return;
    rc.run = new RetryRun([0], performance.now());
  }

  /** Issue #26: one attempt to take the robot back (rejoinSocket.ts); the run decides when the next comes. */
  private async tryRejoin(rc: Reconnect, seat: PM.OnlineSeat): Promise<void> {
    const hello = this.onlineHello();
    const cfg = await fetchServerConfig();
    if (this.reconnect !== rc || !rc.run) return;
    const run = rc.run;
    if (typeof hello === 'string') {
      // Nothing to join with (no complete robot): say so, and bots finish the battle.
      run.failed(performance.now(), true);
      rc.refused = hello;
      return;
    }
    rc.attempt = new RejoinAttempt({
      url: seat.server,
      hello: helloMessage(hello, { url: seat.server, cfg, code: rememberedJoinCode() }),
      room: seat.room,
      resume: seat.resume,
      onStart: (client, msg) => {
        run.succeeded();
        rc.attempt = null;
        this.reconnect = null;
        void this.startOnline(client, msg, msg.kind ? { code: msg.config.room, kind: msg.kind } : this.onlineRoom);
      },
      onFail: (final, reason, refused) => {
        rc.attempt = null;
        run.failed(performance.now(), final);
        // The server's word that the seat is gone (the match ended, no such room): nothing to rejoin.
        // A close alone is not that: the banner then offers Rejoin battle while the window lasts.
        if (refused && this.reconnect === rc) rc.refused = reason;
      },
    });
  }

  /** Issue #26: stop reconnecting (the battle was left, rejoined or finished). */
  private stopReconnect(): void {
    this.reconnect?.attempt?.cancel();
    this.reconnect = null;
  }

  /**
   * Leave an online battle whose connection is gone, for the garage. `held`: the robot can still
   * be taken back, so the stored battle waits for its window (Rejoin battle in the garage);
   * `replaced`: another tab plays it on, so this page forgets it; `offline`: bots finish it here
   * from the last snapshot and its result counts. `why`: the server's refusal, if that was it.
   */
  private letGoOfBattle(drv: NetDriver, how: 'held' | 'replaced' | 'offline', why: string | null = null): void {
    const ctx = this.battle;
    const pb = ctx?.pendingId != null ? this.profile.data.pendingBattles.find((b) => b.id === ctx.pendingId) : undefined;
    const replaced = how === 'replaced';
    if (pb && !replaced && this.reconnect?.drv !== drv) this.saveSnapshots();
    const hold = how === 'held' && !!pb && resumableMatch([pb], Date.now()) !== null;
    // Refused by the server: the seat is gone, so the stored battle is finished here, not held.
    if (why !== null && pb) delete pb.online;
    this.stopReconnect();
    this.endTelemetry();
    this.driver = null;
    drv.dispose();
    if (hold) this.heldOnline.add(pb!.id);
    else if (ctx && !replaced) this.finishOffline(drv.world, drv.localId, ctx);
    if (hold || replaced) drv.world.dispose();
    // The tab or device that took the robot counts the battle; this page forgets its copy, so a
    // later load never finishes it offline as well.
    if (replaced && ctx) {
      this.dropPending(ctx.pendingId);
      this.profile.save();
    }
    // Issue #122: the party goes with the robot to the tab that took it (close 4000).
    if (replaced) this.party.handOff();
    this.battle = null;
    this.teardownMatch(true);
    this.showGarage('hub');
    if (replaced) this.garage.toast(`${SEAT_REPLACED_MESSAGE}.`, 'info', 7000);
    else if (hold) this.garage.toast(`Lost the connection to the server (${drv.lostReason}). A bot flies your robot for now. Press Rejoin battle, under PLAY, before the countdown ends. After that, bots finish the battle and its result still counts.`, 'bad', 8000);
    else if (ctx?.serverPays) this.garage.toast(`Lost the connection to the server (${drv.lostReason}). The server finishes your battle and pays your pilot account when it ends.`, 'bad', 7000);
    else if (why !== null) this.garage.toast(`Could not rejoin the battle (${why}). Bots finish it offline; its result still counts.`, 'bad', 7000);
    else this.garage.toast(`Lost the connection to the server (${drv.lostReason}). Bots finish your battle offline; its result still counts.`, 'bad', 7000);
  }

  /** Issue #25: the online battle this page can still rejoin (issue #26 offers it as Rejoin battle), or null. */
  rejoinHint(): ResumableMatch | null {
    if (this.state === 'match' && this.driver?.online) return null;
    return resumableMatch(this.profile.data.pendingBattles, Date.now());
  }

  /** Issue #25: rejoin that battle through the Online panel. False when there is nothing to rejoin. */
  rejoinOnline(): boolean {
    const hint = this.rejoinHint();
    if (!hint) return false;
    this.openOnline(true, { kind: 'rejoin', room: hint.room, resume: hint.resume, server: hint.server });
    return true;
  }

  /** Issue #25: a held battle is being played again: it is no longer held, nor finished offline. */
  private reclaimHeld(id: number): void {
    this.heldOnline.delete(id);
    for (const b of [...this.background]) {
      if (b.ctx.pendingId !== id) continue;
      this.background.splice(this.background.indexOf(b), 1);
      b.world.dispose();
    }
  }

  /** Issue #25: held battles whose rejoin window has closed are finished offline by bots, as before. */
  private releaseHeld(): void {
    for (const id of [...this.heldOnline]) {
      const pb = this.profile.data.pendingBattles.find((b) => b.id === id);
      if (!pb) {
        this.heldOnline.delete(id);
        continue;
      }
      if (resumableMatch([pb], Date.now())) continue;
      this.heldOnline.delete(id);
      delete pb.online;
      void this.resumePending(pb);
      // Issue #26: the Rejoin battle button goes; say why.
      if (this.state === 'garage') this.garage.toast('The time to rejoin that online battle is up. Bots finish it offline; its result still counts.', 'info', 6000);
    }
  }

  private awayMessages: string[] = [];

  /** Store the latest snapshot of every unresolved battle (current + background). */
  private saveSnapshots(): void {
    const p = this.profile.data;
    if (!p.pendingBattles.length) return;
    const live: { id: number | null; world: World }[] = this.background.map((b) => ({ id: b.ctx.pendingId, world: b.world }));
    for (const n of this.netBackground) live.push({ id: n.ctx.pendingId, world: n.driver.world });
    // Issue #26: not while reconnecting: the battle was stored when the connection dropped, and
    // refreshing it would keep moving the rejoin window (counted from then) on.
    if (this.battle && this.world && this.state === 'match' && !this.reconnect) live.push({ id: this.battle.pendingId, world: this.world });
    let changed = false;
    for (const l of live) {
      const pb = p.pendingBattles.find((x) => x.id === l.id);
      if (!pb || l.world.mode.phase === 'ended') continue;
      pb.snapshot = l.world.snapshot() as unknown as PM.PendingBattle['snapshot'];
      // Issue #25: still running here, so the rejoin window (counted from the drop) has not begun.
      if (pb.online) pb.online.seenAt = Date.now();
      changed = true;
    }
    if (changed) this.profile.save();
  }

  private dropPending(id: number | null): void {
    if (id === null) return;
    const p = this.profile.data;
    p.pendingBattles = p.pendingBattles.filter((b) => b.id !== id);
  }

  /**
   * After a reload: rebuild every stored unresolved battle from its last snapshot and let
   * bots finish it in the background; the result is applied when it ends. If a battle
   * cannot be rebuilt it counts as a loss (no dodging by reloading).
   */
  private async resumePendingBattles(): Promise<void> {
    const pending = [...this.profile.data.pendingBattles];
    for (const pb of pending) {
      // Issue #25: an online battle that can still be rejoined waits (releaseHeld finishes it later).
      if (resumableMatch([pb], Date.now())) {
        this.heldOnline.add(pb.id);
        continue;
      }
      await this.resumePending(pb);
    }
  }

  /** Rebuild one stored battle from its last snapshot and let bots finish it in the background (a loss if it cannot be rebuilt). */
  private async resumePending(pb: PM.PendingBattle): Promise<void> {
    // Issue #39: the server pays this one (it plays the match to its end without us): forget the
    // stored copy and read the account again; nothing is finished or paid here.
    if (pb.paidBy) return this.leaveToServer(pb.id);
    try {
      const world = await World.create({ map: pb.map, mode: pb.mode, players: pb.players, seed: pb.seed });
      // Rejoined online meanwhile (issue #25), or settled: nothing to finish here.
      if (this.battle?.pendingId === pb.id || !this.profile.data.pendingBattles.some((b) => b.id === pb.id)) {
        world.dispose();
        return;
      }
      if (pb.snapshot) world.applySnapshot(pb.snapshot as unknown as ReturnType<World['snapshot']>);
      const me = world.getRobot(pb.localId);
      if (!me) throw new Error('local robot missing');
      const ctx: BattleContext = { slot: pb.slot, rank: pb.rank, testYard: false, affectsProfile: true, startTick: pb.startTick, endTick: null, seed: pb.seed, pendingId: pb.id, away: true };
      this.background.push({ world, bots: BotController.forWorld(world), brain: me.alive ? new BotBrain(pb.localId, 'normal', pb.seed + 11) : null, localId: pb.localId, ctx });
    } catch (err) {
      console.info('[boltyard] could not resume a stored battle; counting it as a loss', err);
      this.dropPending(pb.id);
      this.applyBattle(pb.slot, { outcome: 'loss', damage: 0, kills: 0, died: true, objectiveActions: 0, shotsFired: 0, shotsHit: 0, durationSec: 0, rank: pb.rank, seed: pb.seed });
    }
  }

  /** `?screen=results`: a representative results screen without touching the profile (`payDelayed`: an online battle whose server pay was delayed, issue #118). */
  private showSampleResults(payDelayed = false): void {
    const l = this.profile.loadout;
    const presets = listBotPresets();
    const rows: ResultsRow[] = [];
    let id = 1;
    for (const team of ['blue', 'red'] as Team[]) {
      for (let i = 0; i < 5; i++) {
        const isMe = team === 'blue' && i === 0;
        const pr = presets[(i * 3 + (team === 'red' ? 1 : 0)) % presets.length]!;
        this.resultLoadouts.set(id, isMe ? l : pr.loadout);
        rows.push({
          id: id++,
          name: isMe ? this.profile.data.name : `${pr.name}-${team === 'red' ? 'R' : 'B'}${i + 1}`,
          team,
          level: isMe ? this.profile.level : botLevel(robotRank(pr.loadout), id),
          rank: robotRank(isMe ? l : pr.loadout),
          kills: [2, 1, 0, 1, 0][i]!,
          damage: [640, 410, 220, 380, 150][i]! + (team === 'red' ? -90 : 0),
          alive: team === 'blue' ? i < 3 : false,
          isMe,
          mvp: isMe,
          bot: false,
        });
      }
    }
    const lvl = this.profile.level;
    // Screenshot/sample data: today's missions with some progress, and (rich profile only —
    // it has its own storage key) a crate that can really be opened.
    const pd = this.profile.data;
    const roll = dayOp(pd, localDay());
    if (roll) this.profile.apply(roll);
    const sampleMissions = pd.meta.missions.map((m, index) => {
      const target = missionDef(m.id)?.target ?? 1;
      const after = index === 0 ? target : Math.min(target, Math.max(m.progress, Math.ceil(target * (index === 1 ? 0.6 : 0.2))));
      return { index, text: missionDef(m.id)?.text ?? m.id, before: index === 0 ? Math.max(0, target - 1) : Math.floor(after / 2), after, target, justDone: index === 0 && !m.claimed, claimed: m.claimed };
    });
    let sampleCrate = pd.meta.crate;
    if (this.profile.isRich && !sampleCrate) {
      sampleCrate = pd.meta.crate = rollCrate(lvl, 'win', 1234);
      this.profile.commit();
    }
    this.showResults({
      outcome: 'win',
      winner: 'blue',
      reason: 'elimination',
      myTeam: 'blue',
      modeName: getModeInfo(DEFAULT_MODE_ID)?.name ?? 'Team Deathmatch',
      mapName: hasMap(DEFAULT_MAP_ID) ? getMap(DEFAULT_MAP_ID).name : 'Arena',
      rows,
      durationSec: 187,
      accuracy: 0.42,
      myKills: 2,
      myDamage: 640,
      reward: payDelayed ? null : { credits: 320, xp: 320, components: { coils: 2, gears: 1, plates: 1 }, levelBefore: lvl, levelAfter: lvl + (lvl < 30 ? 1 : 0), xpBefore: this.profile.data.xp, xpAfter: this.profile.data.xp + 320, missions: sampleMissions, crate: sampleCrate },
      testYard: false,
      ...(payDelayed ? { paidByServer: true, payDelayed: true } : {}),
    });
    this.garage.hide();
    this.syncUpdateChip();
  }
}

/** Bots use parts a player of this level could own (+3 levels of headroom). */
export function botPartLevelFor(playerLevel: number): number {
  return playerLevel + 3;
}

/** Shown level of a bot: rank 1 ≈ levels 1–3, each rank adds ~4 levels (cap 30). */
export function botLevel(rank: number, id: number): number {
  return Math.max(1, Math.min(30, 1 + (rank - 1) * 4 + (id % 3)));
}

// ================================================================== 5. URL params

export function parseMatchParams(params: URLSearchParams): MatchOptions & { quick: boolean; screen: string | null; richProfile: boolean; online: boolean } {
  const team = params.get('team');
  const diff = params.get('difficulty');
  const size = Number(params.get('teamSize') ?? params.get('size') ?? 5);
  return {
    mode: params.get('mode') ?? DEFAULT_MODE_ID,
    map: params.get('map') ?? DEFAULT_MAP_ID,
    team: (team === 'blue' ? 'blue' : 'red') as Team,
    difficulty: (diff === 'easy' || diff === 'hard' || diff === 'mixed' ? diff : 'normal') as BotSkill,
    teamSize: Number.isFinite(size) && size >= 1 && size <= 5 ? Math.floor(size) : 5,
    autoplay: params.get('autoplay') === '1',
    quick: params.get('quick') === '1',
    seed: params.has('seed') ? Number(params.get('seed')) >>> 0 : undefined,
    screen: params.get('screen'),
    richProfile: params.get('profile') === 'rich',
    online: params.get('online') === '1',
  };
}

