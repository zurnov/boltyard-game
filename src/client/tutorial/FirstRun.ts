// First-time flow controller (issue #22): carries out what onboarding.ts decides. Game calls
// check() whenever the garage comes up, and the battle hooks below; everything else (the name
// step, the Boot camp offer, the Test Yard step panel, the garage walkthrough, mode cards, the
// lobby's controls card) happens here.
//
//   fresh profile → Pilot name → "Learn the basics?" → Boot camp in the Test Yard (steps.ts)
//   → garage walkthrough (garageTour.ts) → PLAY pointed at for the first battle.
//   An invite link: Pilot name (if needed) → the online panel; Boot camp is offered later.

import type { SimEvent } from '../../sim/events';
import type { World } from '../../sim/World';
import { suggestPilotName } from '../../shared/net/pilotName';
import type { Profile } from '../profile/Profile';
import type { Overlays } from '../ui/dom';
import type { Hud } from '../ui/hud/Hud';
import { askPilotName, bootcampOfferBody, BootcampPanel, LobbyKeys, ModeCardView, Spotlight } from '../ui/tutorial/FirstRunUI';
import { BootcampRun } from './bootcamp';
import { FIRST_MATCH_STEPS, GARAGE_TOUR, TourRun, type TourStep, type TourView } from './garageTour';
import { BOOTCAMP_CREDITS, completeBootcamp, controlsCardAt, FLAG, markModeCardSeen, modeCard, nextOnboardingStep, type OnboardingStep } from './onboarding';

/** The HUD's FIGHT line (Game, 'matchStart') is up this long. */
const PANEL_DELAY_MS = 4200;

export interface FirstRunHost {
  readonly uiLayer: HTMLElement;
  readonly profile: Profile;
  /** The garage's dialogs and toasts. */
  readonly ui: Overlays;
  /** A pilot account is remembered on this device. */
  hasAccount(): boolean;
  /** The garage is on screen with nothing else in front of it (no battle, no loading). */
  inGarage(): boolean;
  /** What the walkthrough looks at; null while the garage is not on screen. */
  garageView(): TourView | null;
  /** Put an element at the top of the online panel (null: take it away). */
  showInOnlinePanel(node: HTMLElement | null): void;
  /** The page came from an invite / deep link: go on to the online panel as before. */
  continueInvite(): void;
  startBootcamp(): void;
  /** Leave the current battle to the garage (Boot camp's end). */
  leaveBattle(): void;
  hud(): Hud | null;
}

export class FirstRun {
  private invite: boolean;
  private readonly suppressed: boolean;
  /** The step on screen now (its dialog or walkthrough); check() waits while one is. */
  private current: OnboardingStep | null = null;
  private spotlight: Spotlight | null = null;
  private bootcampRun: BootcampRun | null = null;
  private finishTimer = 0;
  private panelTimer = 0;
  private panelReady = false;
  /** Mode of the battle on screen whose first-time card has not been shown yet. */
  private pendingMode: string | null = null;
  private modeCardTimer = 0;
  private readonly panel: BootcampPanel;
  private readonly modeCard: ModeCardView;
  private readonly lobbyKeys: LobbyKeys;
  private lobbyKeysShown = false;

  constructor(private readonly host: FirstRunHost, opts: { invite: boolean; suppressed: boolean }) {
    this.invite = opts.invite;
    this.suppressed = opts.suppressed;
    this.panel = new BootcampPanel(host.uiLayer, () => host.leaveBattle());
    this.modeCard = new ModeCardView(host.uiLayer);
    this.lobbyKeys = new LobbyKeys(() => this.dismissLobbyKeys());
  }

  private get flags(): Record<string, boolean> {
    return this.host.profile.data.flags;
  }

  private get controlsSeen(): boolean {
    return !!this.flags[FLAG.controlsSeen];
  }

  /** The step the flow is on now (for checks), or 'none'. */
  get step(): OnboardingStep {
    return this.current ?? 'none';
  }

  /** Issue #45: a first-time step is on screen or still to come (What's new waits for it). */
  get pending(): boolean {
    return this.current !== null || nextOnboardingStep({ flags: this.flags, hasAccount: this.host.hasAccount(), invite: this.invite, suppressed: this.suppressed }).next !== 'none';
  }

  /** Garage on screen: carry out the next first-time step, if any. */
  check(): void {
    if (this.current || !this.host.inGarage()) return;
    const plan = nextOnboardingStep({ flags: this.flags, hasAccount: this.host.hasAccount(), invite: this.invite, suppressed: this.suppressed });
    switch (plan.next) {
      case 'name':
        return this.nameStep();
      case 'bootcamp':
        return this.offerBootcamp();
      case 'tour':
        return this.walk('tour', GARAGE_TOUR, 'Boot camp · the garage', 'Skip the tour', FLAG.tourDone);
      case 'firstMatch':
        return this.walk('firstMatch', FIRST_MATCH_STEPS, 'Your first battle', 'Close', FLAG.firstMatch);
      case 'lobby':
        this.invite = false;
        return this.host.continueInvite();
      case 'none':
        return;
    }
  }

  private nameStep(): void {
    this.current = 'name';
    void askPilotName(this.host.uiLayer, suggestPilotName(Math.random)).then((name) => {
      const p = this.host.profile.data;
      p.name = name;
      p.flags[FLAG.pilotNamed] = true;
      this.host.profile.commit();
      this.current = null;
      this.check();
    });
  }

  private offerBootcamp(): void {
    this.current = 'bootcamp';
    void this.host.ui
      .confirm({
        title: 'Boot camp',
        body: bootcampOfferBody(BOOTCAMP_CREDITS),
        ok: 'Learn the basics',
        cancel: 'Skip',
      })
      .then((yes) => {
        this.current = null;
        if (yes) return this.host.startBootcamp();
        this.flags[FLAG.bootcampSkipped] = true;
        this.host.profile.commit();
        this.check();
      });
  }

  private walk(id: OnboardingStep, steps: readonly TourStep[], title: string, skipText: string, flag: string): void {
    this.current = id;
    this.spotlight = new Spotlight(
      this.host.uiLayer,
      new TourRun(steps),
      {
        view: () => this.host.garageView(),
        finished: () => {
          this.spotlight = null;
          this.flags[flag] = true;
          this.host.profile.commit();
          this.current = null;
          this.check();
        },
      },
      { title, skipText, total: steps.length },
    );
  }

  /** The element the walkthrough highlights now (checks), or null. */
  get spotlightTarget(): HTMLElement | null {
    return this.spotlight?.target ?? null;
  }

  /** Settings → "Boot camp": play it again (no reward the second time). */
  replayBootcamp(): void {
    this.host.startBootcamp();
  }

  /** The profile was reset: a fresh pilot starts over. */
  reset(): void {
    this.spotlight?.dispose();
    this.spotlight = null;
    this.current = null;
    this.check();
  }

  // ------------------------------------------------------------------ battles

  get bootcampActive(): boolean {
    return !!this.bootcampRun && !this.bootcampRun.done;
  }

  /**
   * A battle's view is up (offline or online). `controlsUp`: the first-battle controls card is on
   * screen; the mode card then waits for it to close (controlsClosed), never both at once.
   */
  battleStarted(modeId: string, controlsUp = false): void {
    if (modeId === 'bootcamp') {
      const run = new BootcampRun();
      this.bootcampRun = run;
      this.panelReady = false;
      // The HUD's FIGHT line holds the screen's top centre for its first 4 s; the step panel
      // comes in after it (the small banner under the timer names the step meanwhile).
      clearTimeout(this.panelTimer);
      this.panelTimer = window.setTimeout(() => {
        if (this.bootcampRun !== run) return;
        this.panelReady = true;
        if (!run.done) this.panel.show(run.view());
      }, PANEL_DELAY_MS);
      return;
    }
    this.pendingMode = modeId;
    if (!controlsUp) this.showModeCard();
  }

  /** The battle's controls card closed: the mode card's turn (one tick later, so a battle ending right now cancels it). */
  controlsClosed(): void {
    if (!this.pendingMode) return;
    clearTimeout(this.modeCardTimer);
    this.modeCardTimer = window.setTimeout(() => this.showModeCard(), 0);
  }

  private showModeCard(): void {
    const modeId = this.pendingMode;
    this.pendingMode = null;
    const card = modeId ? modeCard(modeId, this.flags) : null;
    if (!modeId || !card) return;
    markModeCardSeen(modeId, this.flags);
    this.host.profile.save();
    this.modeCard.show(card);
  }

  /** Each tick's sim events of the battle on screen. */
  battleEvents(world: World, localId: number, events: readonly SimEvent[]): void {
    const run = this.bootcampRun;
    if (!run || run.done) return;
    const before = run.view().id;
    run.update(world, localId, events);
    const v = run.view();
    if (v.id === before) return;
    if (!v.done) {
      if (this.panelReady) this.panel.show(v);
      this.host.hud()?.showBanner(`Boot camp ${v.index + 1}/${v.total}: ${v.title}`, '', this.panelReady ? 4 : 6, 'info');
      return;
    }
    const reward = completeBootcamp(this.host.profile.data);
    this.host.profile.commit();
    this.panel.show(v, reward ? `+⛁${reward.credits}, and a Grip and a Rivet to build your first module. ` : '');
    this.host.hud()?.showBanner('Boot camp complete', reward ? `+⛁${reward.credits}` : '', 3.5, 'good');
    clearTimeout(this.finishTimer);
    this.finishTimer = window.setTimeout(() => {
      if (this.bootcampRun === run) this.host.leaveBattle();
    }, 3500);
  }

  /** The battle view is gone (finished, left, or skipped). */
  battleEnded(): void {
    this.pendingMode = null;
    clearTimeout(this.modeCardTimer);
    this.modeCard.hide();
    clearTimeout(this.finishTimer);
    clearTimeout(this.panelTimer);
    const run = this.bootcampRun;
    this.bootcampRun = null;
    this.panel.hide();
    if (run && !run.done && !this.flags[FLAG.bootcampDone]) {
      this.flags[FLAG.bootcampSkipped] = true;
      this.host.profile.commit();
    }
  }

  /** The battle's first-time controls card may show (never first in an online match). */
  controlsInBattle(online: boolean, testYard: boolean): boolean {
    return controlsCardAt('battle', { controlsSeen: this.controlsSeen, online, testYard });
  }

  // ------------------------------------------------------------------ the online panel

  /** The online panel opened: the controls card shows inside it, at the top, the first time. */
  lobbyOpened(): void {
    if (!controlsCardAt('lobby', { controlsSeen: this.controlsSeen, online: true, testYard: false })) return;
    this.lobbyKeysShown = true;
    this.host.showInOnlinePanel(this.lobbyKeys.el);
  }

  /** An online match is about to start: the card was on screen in the lobby, so it counts as seen. */
  onlineMatchStarting(): void {
    if (this.lobbyKeysShown) this.dismissLobbyKeys();
  }

  private dismissLobbyKeys(): void {
    this.lobbyKeysShown = false;
    this.host.showInOnlinePanel(null);
    this.markControlsSeen();
  }

  private markControlsSeen(): void {
    if (this.flags[FLAG.controlsSeen]) return;
    this.flags[FLAG.controlsSeen] = true;
    this.host.profile.save();
  }
}
