// Garage hub (§2.11): UI laid over the 3D workshop. Top bar: pilot level + XP, tabs
// Robot · Store · Missions (daily missions, achievements, stats — Stage 7), the big PLAY button
// (issue #18: opens the Play panel — Quick match, Lobbies, Practice vs bots, Test Yard),
// components and credits. Bottom: numbered robot slots (+ to buy) and Test Yard / Settings. The
// middle of the screen stays free so the robot on its turntable is visible (drag to orbit).

import './garage.css';
import { COMPONENT_TYPES } from '../../../shared/catalog';
import { xpForLevel, MAX_PLAYER_LEVEL } from '../../../shared/economy';
import { pilotTitle } from '../../../shared/progression';
import type { GarageStage, PartIcons } from '../../render/api';
import type { RecentMatch } from '../../profile/account';
import type { Profile } from '../../profile/Profile';
import * as M from '../../profile/model';
import { dayOp } from '../../profile/ops';
import { moduleTipHtml, partTipHtml } from '../common/partInfo';
import { rankHtml, robotStatsHtml } from '../common/tiles';
import { actionOf, esc, fmt, h, Overlays } from '../dom';
import { BuildScreen } from './BuildScreen';
import type { GarageCtx, PilotRecordHooks, Screen, ScreenId } from './context';
import { PaintScreen } from './PaintScreen';
import { StatsScreen } from './StatsScreen';
import { UpgradeScreen } from './UpgradeScreen';
import { StoreScreen } from '../store/StoreScreen';
import { Workbench } from '../workbench/Workbench';
import * as Meta from '../../profile/meta';
import { missionRowHtml, rewardText } from '../common/meta';
import { AchievementsScreen, handleMetaAction, MissionsScreen } from './MissionsScreen';
import type { AccountUI } from './AccountUI';

export interface GarageActions {
  /** PLAY: open the Play panel (issue #18). */
  play(): void;
  /** Issue #26: Rejoin battle (shown while an online battle can still be taken back, setRejoin). */
  rejoin(): void;
  testYard(): void;
  settings(): void;
  /** Esc with nothing left to close (e.g. let Game handle it). */
  closeOverlays(): boolean;
}

const ROBOT_TABS: { id: ScreenId; label: string; tip: string }[] = [
  { id: 'build', label: 'Build robot', tip: 'Put modules on a robot' },
  { id: 'workbench', label: 'Workbench', tip: 'Make modules from parts' },
  { id: 'upgrade', label: 'Upgrade', tip: 'Level parts up (0–10)' },
  { id: 'paint', label: 'Paint', tip: 'Colour each module' },
];
/** Stage 7: Stats moved under "Missions" (daily missions · achievements · stats). */
const META_TABS: { id: ScreenId; label: string; tip: string }[] = [
  { id: 'missions', label: 'Daily missions', tip: 'Three new missions every day' },
  { id: 'achievements', label: 'Achievements', tip: 'One-time rewards in bronze, silver and gold' },
  { id: 'stats', label: 'Pilot record', tip: 'Your battle record, recent matches and pilot page' },
];
const TOP_TABS: { id: string; label: string; screen: ScreenId }[] = [
  { id: 'robot', label: 'Robot', screen: 'build' },
  { id: 'store', label: 'Store', screen: 'store' },
  { id: 'missions', label: 'Missions', screen: 'missions' },
];
/** Issue #65: the order LB / RB step through the garage's screens (the tabs, left to right). */
const SCREEN_CYCLE: readonly ScreenId[] = ['hub', ...ROBOT_TABS.map((t) => t.id), 'store', ...META_TABS.map((t) => t.id)];
const COMPONENT_LABEL: Record<string, string> = { gears: 'Gears — chassis upgrades', plates: 'Plates — body upgrades', coils: 'Coils — weapon upgrades', chips: 'Chips — head upgrades', circuits: 'Circuits — device upgrades' };
const COMPONENT_GLYPH: Record<string, string> = { gears: '⚙', plates: '▣', coils: '◎', chips: '◈', circuits: '⌁' };

/** Why the selected robot cannot fight, or null. */
export function battleBlocker(p: M.ProfileData): string | null {
  const r = p.robots[p.selectedSlot];
  if (!r) return 'Pick a robot';
  const miss = M.robotMissing(r);
  if (miss.length) return `${r.name} needs ${miss.join(', ')}`;
  return null;
}

export class GarageUI {
  readonly root: HTMLDivElement;
  readonly ui: Overlays;
  private readonly ctx: GarageCtx;
  private readonly screens: Record<ScreenId, Screen>;
  private current: ScreenId = 'hub';
  private main: HTMLElement;
  private top: HTMLElement;
  private bottom: HTMLElement;
  private sub: HTMLElement;
  private visible = false;
  private lastRobotKey = '';
  private lastRobotSlot = -1;
  /** Stage 9: the pilot-account chip (top bar) and hub card; null when the server has no accounts. */
  private account: AccountUI | null = null;
  private sessionChip: HTMLElement | null = null;
  /** Issue #120: the party strip, in the bottom bar between the platforms and the side buttons. */
  private partyStrip: HTMLElement | null = null;
  /** Issue #26: the Rejoin battle button's label (counting down), or null while there is nothing to rejoin. */
  private rejoinText: string | null = null;

  constructor(
    parent: HTMLElement,
    private readonly profile: Profile,
    private readonly stage: GarageStage,
    icons: PartIcons,
    private readonly actions: GarageActions,
  ) {
    this.root = h('div', 'by-screen g-root');
    this.root.style.display = 'none';
    this.top = h('header', 'g-top');
    this.sub = h('nav', 'g-sub');
    this.main = h('main', 'g-main');
    this.bottom = h('footer', 'g-bottom');
    this.root.append(this.top, this.sub, this.main, this.bottom);
    parent.appendChild(this.root);
    this.ui = new Overlays(this.root);
    this.ui.setTipProvider((el) => this.tip(el));

    this.ctx = {
      profile,
      stage,
      icons,
      ui: this.ui,
      go: (s) => this.go(s),
      act: (op, okMsg) => {
        const r = profile.apply(op);
        if (!r.ok) this.ui.toast(esc(r.error), 'bad');
        else if (okMsg) this.ui.toast(typeof okMsg === 'function' ? okMsg(r.value) : okMsg, 'good');
        return r.ok;
      },
    };
    const hub: Screen = { el: h('div', 'g-screen g-hub'), render: () => this.renderHub(hub.el) };
    this.screens = {
      hub,
      build: new BuildScreen(this.ctx),
      workbench: new Workbench(this.ctx),
      upgrade: new UpgradeScreen(this.ctx),
      paint: new PaintScreen(this.ctx),
      store: new StoreScreen(this.ctx),
      stats: new StatsScreen(this.ctx),
      missions: new MissionsScreen(this.ctx),
      achievements: new AchievementsScreen(this.ctx),
    };
    this.root.addEventListener('click', (e) => void this.onClick(e));
    profile.onChange(() => {
      if (this.visible) this.refresh();
    });
    // The Esc key comes through Game's one Esc handler (issue #29): escape().
  }

  /**
   * The online session chip (issue #19), kept across redraws at the start of the bottom bar's
   * side group, beside the robot platforms (the top bar has no width to spare at 1280 px).
   */
  setSessionChip(el: HTMLElement | null): void {
    this.sessionChip = el;
    if (this.visible) this.renderBottom();
  }

  /**
   * Issue #26: show the Rejoin battle button under PLAY with this label (it counts down), or
   * hide it (null). A new label only rewrites the button's text.
   */
  setRejoin(label: string | null): void {
    if (label === this.rejoinText) return;
    const was = this.rejoinText;
    this.rejoinText = label;
    if (!this.visible) return;
    const btn = this.top.querySelector<HTMLButtonElement>('.g-rejoin');
    if (btn && was !== null && label !== null) btn.textContent = label;
    else this.renderTop();
  }

  /** Issue #120: the party strip, kept across redraws in the bottom bar (its panel opens above it). */
  setPartyStrip(el: HTMLElement): void {
    this.partyStrip = el;
    if (this.visible) this.renderBottom();
  }

  setAccountUI(a: AccountUI): void {
    this.account = a;
    if (this.visible) this.refresh();
  }

  /** Issue #35: the pilot page for the Pilot record screen (a server with accounts). */
  setPilotPages(p: PilotRecordHooks): void {
    this.ctx.pilot = p;
  }

  /** Issue #39: where Stats gets the pilot's recent online matches (a server with accounts). */
  setRecentMatches(fn: () => Promise<RecentMatch[] | null>): void {
    this.ctx.recentMatches = fn;
  }

  get screen(): ScreenId {
    return this.current;
  }

  show(screen: ScreenId = this.current): void {
    this.visible = true;
    this.root.style.display = '';
    this.go(screen, true);
  }

  hide(): void {
    this.visible = false;
    this.screens[this.current].leave?.();
    this.ui.close(null);
    this.ui.hideTip();
    this.root.style.display = 'none';
  }

  get isVisible(): boolean {
    return this.visible;
  }

  toast(msg: string, kind: 'info' | 'good' | 'bad' = 'info', ms?: number): void {
    this.ui.toast(msg, kind, ms);
  }

  go(screen: ScreenId, force = false): void {
    if (screen === this.current && !force) {
      this.refresh();
      return;
    }
    this.screens[this.current].leave?.();
    this.current = screen;
    this.main.replaceChildren(this.screens[screen].el);
    this.stage.show(screen === 'workbench' ? 'workbench' : 'hub');
    this.screens[screen].enter?.();
    this.ui.hideTip();
    this.refresh();
  }

  /** Re-render chrome + the current screen, and keep the 3D robot in sync. */
  refresh(): void {
    // Daily missions roll over at local midnight (also while the game stays open).
    const next = dayOp(this.profile.data, Meta.localDay());
    if (next) {
      const roll = this.profile.apply(next); // re-enters refresh once; the day is then current
      if (roll.ok && roll.value) {
        if (roll.value.paid) this.ui.toast(`Yesterday's finished missions were paid out: ${esc(rewardText(roll.value.paid))}`, 'good', 5000);
        return;
      }
    }
    this.renderTop();
    this.renderSub();
    this.renderBottom();
    this.screens[this.current].render();
    // The platform shows the robot as far as it is built; parts fitted on the same platform
    // drop into place, switching platforms swaps the robot at once.
    const slot = this.profile.data.selectedSlot;
    const build = M.robotBuild(this.profile.data, slot);
    const key = JSON.stringify(build) + slot;
    if (key !== this.lastRobotKey) {
      this.lastRobotKey = key;
      this.stage.setRobot(build, { animate: slot === this.lastRobotSlot });
      this.lastRobotSlot = slot;
    }
  }

  /**
   * Issue #65 (LB / RB): the previous / next garage screen, in tab order, wrapping round; the
   * focus goes to the tab of the screen that opens.
   */
  cycleScreen(dir: 1 | -1): void {
    const at = Math.max(0, SCREEN_CYCLE.indexOf(this.current));
    this.go(SCREEN_CYCLE[(at + dir + SCREEN_CYCLE.length) % SCREEN_CYCLE.length]!);
    const tab = this.sub.querySelector<HTMLElement>('.by-tab.is-active') ?? this.top.querySelector<HTMLElement>('.g-top__tabs .by-tab.is-active');
    tab?.focus({ preventScroll: true });
  }

  /** Esc in the garage: its dialog, then the overlays (Game's closeOverlays), then the screen's own Esc, then the hub. */
  escape(): void {
    if (this.ui.modalOpen) return this.ui.close(null);
    if (this.actions.closeOverlays()) return;
    if (this.screens[this.current].onEsc?.()) return;
    if (this.current !== 'hub') this.go('hub');
  }

  // ------------------------------------------------------------------ chrome

  private renderTop(): void {
    const p = this.profile.data;
    const lvl = M.playerLevel(p);
    const title = pilotTitle(lvl);
    const lo = xpForLevel(lvl);
    const hi = xpForLevel(Math.min(MAX_PLAYER_LEVEL, lvl + 1));
    const frac = lvl >= MAX_PLAYER_LEVEL ? 1 : (p.xp - lo) / Math.max(1, hi - lo);
    const activeTop = this.current === 'hub' ? '' : ROBOT_TABS.some((t) => t.id === this.current) ? 'robot' : META_TABS.some((t) => t.id === this.current) ? 'missions' : this.current;
    const claimable = Meta.claimableCount(p);
    const label = (t: (typeof TOP_TABS)[number]): string =>
      t.id === 'missions' && claimable ? `${t.label} <span class="by-tab__count" data-tip="Rewards waiting to be claimed">${claimable}</span>` : t.label;
    const target = (t: (typeof TOP_TABS)[number]): string => (t.id === 'robot' && activeTop === 'robot') || (t.id === 'missions' && activeTop === 'missions') ? this.current : t.screen;
    const blocker = battleBlocker(p);
    this.top.innerHTML = `
      <div class="g-top__left">
      ${this.account?.visible ? '<span class="g-acct-slot"></span>' : ''}
      <nav class="by-tabs g-top__tabs">
        <button class="by-tab ${this.current === 'hub' ? 'is-active' : ''}" data-action="go" data-v="hub" data-tip="Garage">⌂</button>
        ${TOP_TABS.map((t) => `<button class="by-tab ${activeTop === t.id ? 'is-active' : ''}" data-action="go" data-v="${target(t)}" data-tab="${t.id}">${label(t)}</button>`).join('')}
      </nav>
      </div>
      <div class="g-top__battle">
        <button class="by-btn by-btn--battle g-battle" data-action="play" data-nav-primary ${blocker ? 'disabled' : ''} ${blocker ? `data-tip="${esc(blocker)}"` : 'data-tip="Quick match online, lobbies, practice against bots, or the Test Yard"'}>PLAY</button>
        ${this.rejoinText === null ? '' : `<button class="by-btn g-rejoin" data-action="rejoin" data-tip="Take your robot back in the online battle you dropped out of; a bot flies it until then">${esc(this.rejoinText)}</button>`}
      </div>
      <div class="g-top__wallet">
        <div class="g-top__pilot" data-tip="${esc(p.name)}${title ? ` — ${esc(title)}` : ''} · ${lvl >= MAX_PLAYER_LEVEL ? 'max level' : `${fmt(p.xp - lo)} / ${fmt(hi - lo)} XP to level ${lvl + 1}`}">
          <span class="by-chip by-chip--level">${lvl}</span>${title ? `<span class="g-top__title by-sub" data-pilot-title>${esc(title)}</span>` : ''}
          <div class="by-bar by-bar--thin g-top__xp"><div class="by-bar__fill by-bar__fill--xp" style="width:${Math.round(frac * 100)}%"></div></div>
        </div>
        <div class="g-comps">${COMPONENT_TYPES.map((t) => `<span class="by-chip g-comp" data-tip="${COMPONENT_LABEL[t]}"><span class="g-comp__glyph">${COMPONENT_GLYPH[t]}</span>${p.components[t]}</span>`).join('')}</div>
        <span class="by-chip by-chip--credits g-credits by-num" data-tip="Credits — earned in battle">${fmt(p.credits)}</span>
      </div>`;
    this.account?.mount(this.top.querySelector<HTMLElement>('.g-acct-slot'));
  }

  private renderSub(): void {
    const robotTab = ROBOT_TABS.some((t) => t.id === this.current);
    const metaTab = META_TABS.some((t) => t.id === this.current);
    this.sub.style.display = robotTab || metaTab ? '' : 'none';
    if (metaTab) {
      this.sub.innerHTML = `<div class="by-panel by-panel--glass g-sub__bar"><div class="by-tabs by-tabs--sub">${META_TABS.map((t) => `<button class="by-tab ${t.id === this.current ? 'is-active' : ''}" data-action="go" data-v="${t.id}" data-tip="${t.tip}">${t.label}</button>`).join('')}</div></div>`;
      return;
    }
    if (!robotTab) return;
    this.sub.innerHTML = `<div class="by-panel by-panel--glass g-sub__bar"><div class="by-tabs by-tabs--sub">${ROBOT_TABS.map((t, i) => `<button class="by-tab ${t.id === this.current ? 'is-active' : ''}" data-action="go" data-v="${t.id}" data-tip="${t.tip}">${i + 1}. ${t.label}</button>`).join('')}</div>
      <span class="g-sub__flow by-chip by-sub">Parts <b>→</b> Workbench <b>→</b> Modules <b>→</b> Build <b>→</b> Robot</span></div>`;
  }

  private renderBottom(): void {
    const p = this.profile.data;
    const icons = this.ctx.icons;
    const slots = p.robots
      .map((r, i) => {
        const st = M.robotStatus(r);
        const l = M.robotLoadout(p, i);
        const status = M.isRobotEmpty(r)
          ? '<span class="by-sub">Empty</span>'
          : !st.complete
            ? '<span class="by-chip by-chip--warn">Unfinished</span>'
            : '<span class="by-chip by-chip--good">Ready</span>';
        return `<button class="by-panel g-slotcard ${l ? '' : 'g-slotcard--empty'} ${i === p.selectedSlot ? 'is-selected' : ''}" data-action="slot" data-v="${i}">
          <span class="g-slotcard__num by-num">${i + 1}</span>
          ${l ? `<img class="g-slotcard__img" src="${icons.robot(l, 96)}" alt=""/>` : ''}
          <span class="g-slotcard__info"><b>${esc(M.isRobotEmpty(r) ? `Platform ${i + 1}` : r.name)}</b><span class="g-slotcard__status">${status}${l ? rankHtml(M.robotRankOf(p, i)) : ''}</span></span>
        </button>`;
      })
      .join('');
    const price = M.nextSlotPrice(p);
    // Many platforms: the side buttons go icon-only (tooltips keep the names) so the slots fit.
    this.bottom.classList.toggle('g-bottom--crowded', p.robots.length >= 4);
    this.bottom.innerHTML = `
      <div class="g-slots-bar">${slots}
        <button class="by-panel g-slotcard g-slotcard--empty g-slotcard--buy" data-action="buy-slot" data-tip="${price ? `Buy another assembly platform for ⛁${fmt(price)}` : 'Take the free assembly platform your level has earned'}"><span class="g-slotcard__info"><b>+ Platform</b>${price ? `<span class="by-chip by-chip--credits">${fmt(price)}</span>` : '<span class="by-chip by-chip--good" data-free-platform>Free</span>'}</span></button>
      </div>
      <div class="g-side">
        <button class="by-btn" data-action="testyard" data-tip="Test Yard: practise with the selected robot on the firing range. No rewards.">🎯<span class="g-side__label"> Test Yard</span></button>
        <button class="by-btn by-btn--icon" data-action="settings" data-tip="Settings">⚙</button>
      </div>`;
    if (this.sessionChip) this.bottom.querySelector('.g-side')?.prepend(this.sessionChip);
    if (this.partyStrip) this.bottom.querySelector('.g-side')?.before(this.partyStrip);
  }

  private renderHub(el: HTMLElement): void {
    const p = this.profile.data;
    const slot = p.selectedSlot;
    const r = p.robots[slot]!;
    const st = M.robotStatus(r);
    const warn: string[] = [];
    if (!st.complete) warn.push(`<div class="by-row">🔧 Needs ${st.missing.map(esc).join(', ')}. <button class="by-btn by-btn--sm" data-action="go" data-v="build">Build</button></div>`);
    // Shown until dismissed, and never again once the player has saved a module.
    const firstTime = !p.flags.howtoDismissed && !p.flags.savedModule;
    el.innerHTML = `
      <div class="g-hubcol">
      ${this.account?.nudgeHtml() ?? ''}
      ${
        firstTime
          ? `<section class="by-panel g-left g-left--narrow g-welcome">
        <div class="by-panel__title">How robots are built <button class="by-btn by-btn--icon by-btn--sm by-btn--ghost g-dismiss" data-action="dismiss-howto" data-tip="Hide this card">✕</button></div>
        <ol class="g-howto">
          <li><b>Parts</b> come from the Store: frames, shells, mechanisms (housings) and engines, batteries, barrels (insets).</li>
          <li>On the <b>Workbench</b>, a housing + its insets becomes a <b>module</b>: chassis, body or weapon.</li>
          <li>In <b>Build robot</b>, stack modules: chassis → body → weapons, head and devices.</li>
        </ol>
        <div class="by-sub">${p.stats.battles === 0 ? 'Patch, your starter robot, is ready. Press <b>PLAY</b> to try it.' : 'Try building a module: buy a mechanism and a barrel in the Store.'}</div>
        <button class="by-btn by-btn--sm" data-action="go" data-v="workbench">Open the Workbench</button>
      </section>`
          : ''
      }
      ${this.missionsCardHtml(firstTime)}
      </div>
      <section class="by-panel g-right">
        <div class="g-hub__name"><span class="by-title by-title--sm">${esc(M.isRobotEmpty(r) ? 'Empty platform' : r.name)}</span></div>
        ${warn.length ? `<div class="by-list g-warn">${warn.join('')}</div>` : st.complete ? '<div class="by-chip by-chip--good">Ready for battle</div>' : ''}
        ${M.isRobotEmpty(r) ? '<div class="g-empty"><div>Nothing on this platform yet.</div><div class="by-sub">Place a chassis module, then a body on it.</div><button class="by-btn by-btn--primary" data-action="go" data-v="build">Build a robot</button></div>' : `<div class="g-stats">${robotStatsHtml(p, slot)}</div>`}
        <div class="g-hub__links">
          <button class="by-btn by-btn--sm" data-action="go" data-v="build">Build</button>
          <button class="by-btn by-btn--sm" data-action="go" data-v="upgrade">Upgrade</button>
          <button class="by-btn by-btn--sm" data-action="go" data-v="paint">Paint</button>
        </div>
      </section>`;
  }

  /**
   * Hub: compact "Today's missions" card (left column). While the "How robots are built" card
   * is open the missions shrink to a one-line summary so the column never reaches the slot bar.
   */
  private missionsCardHtml(belowWelcome: boolean): string {
    const p = this.profile.data;
    if (!p.meta.missions.length) return '';
    const crate = p.meta.crate ? '<button class="by-btn by-btn--sm by-btn--primary by-glow" data-action="open-crate" data-tip="Your free crate from the last battle">📦 Open crate</button>' : '';
    if (belowWelcome) {
      const claimed = p.meta.missions.filter((m) => m.claimed).length;
      const claimable = p.meta.missions.filter((m) => !m.claimed && Meta.missionDone(m)).length;
      return `<section class="by-panel g-left g-left--narrow g-hubmissions g-hubmissions--mini">
      <button class="by-btn by-btn--ghost by-btn--sm g-hubmissions__mini" data-action="go" data-v="missions" data-tip="Today's three missions — open the Missions tab">
        <b>Missions</b> <span class="by-num">${claimed}/${p.meta.missions.length}</span>${claimable ? ` · <span class="by-chip by-chip--good">${claimable} to claim</span>` : ''}<span class="g-grow"></span>→
      </button>${crate}
    </section>`;
    }
    return `<section class="by-panel g-left g-left--narrow g-hubmissions">
      <div class="by-panel__title">Today's missions</div>
      <div class="by-list">${p.meta.missions.map((_, i) => missionRowHtml(p, i, { compact: true })).join('')}</div>
      <div class="g-hubmissions__foot">${crate}<span class="g-grow"></span><button class="by-btn by-btn--sm by-btn--ghost" data-action="go" data-v="missions">All missions →</button></div>
    </section>`;
  }

  private tip(el: HTMLElement): string | null {
    const p = this.profile.data;
    const robot = p.robots[p.selectedSlot];
    if (el.dataset.tipPart) return partTipHtml(el.dataset.tipPart, p, robot);
    if (el.dataset.tipModule) {
      const [housing, ins] = el.dataset.tipModule.split('|');
      return moduleTipHtml(housing!, ins ? ins.split(',') : [], p);
    }
    return null;
  }

  private async onClick(e: MouseEvent): Promise<void> {
    const a = actionOf(e);
    if (!a) return;
    // Screen-local actions are handled by the screens themselves.
    const inHub = this.screens.hub.el.contains(a.el);
    if (!this.top.contains(a.el) && !this.bottom.contains(a.el) && !this.sub.contains(a.el) && !inHub && a.action !== 'go') return;
    if (this.current !== 'hub' && this.main.contains(a.el) && a.action === 'go' && !this.screens.hub.el.contains(a.el)) return;
    const v = a.el.dataset.v;
    switch (a.action) {
      case 'go':
        this.go(v as ScreenId);
        break;
      case 'play':
        this.actions.play();
        break;
      case 'rejoin':
        this.actions.rejoin();
        break;
      case 'dismiss-howto':
        this.profile.apply({ op: 'flag', key: 'howtoDismissed', value: true });
        break;
      case 'testyard':
        this.actions.testYard();
        break;
      case 'settings':
        this.actions.settings();
        break;
      case 'slot': {
        const i = Number(v);
        if (i === this.profile.data.selectedSlot) break;
        this.screens[this.current].leave?.();
        this.profile.apply({ op: 'select', slot: i });
        this.screens[this.current].enter?.();
        this.refresh();
        break;
      }
      case 'buy-slot': {
        const price = M.nextSlotPrice(this.profile.data);
        const yes = price
          ? await this.ui.confirm({ title: 'Buy a new platform?', body: `Another assembly platform for a robot costs ⛁${fmt(price)}.`, ok: `Buy for ⛁${fmt(price)}` })
          : await this.ui.confirm({ title: 'Take a free platform?', body: 'Your level has earned another assembly platform, free.', ok: 'Take it' });
        if (yes && this.ctx.act({ op: 'buySlot' }, 'New platform ready — build a robot on it')) {
          this.profile.apply({ op: 'select', slot: this.profile.data.robots.length - 1 });
          this.go('build');
        }
        break;
      }
      default:
        if (inHub) handleMetaAction(this.ctx, a.action, a.el);
        break;
    }
  }
}
